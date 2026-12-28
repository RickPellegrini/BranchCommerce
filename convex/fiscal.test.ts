/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { it, expect, vi, afterEach } from "vitest"
import { api, internal } from "./_generated/api"
import schema from "./schema"
import { allowedPage } from "../lib/tenant/navigation"
const modules = import.meta.glob("./**/*.ts")
const invoice = {
  issuer: "12345678000195",
  key: "test-key",
  series: "2",
  number: "12",
  date: "2026-11-30",
  amountCents: 5990,
  protocol: "p",
  reference: "2000000000000123",
  kind: "invoice" as const,
  items: [{ sku: "A", qty: "1", name: "Produto de teste" }],
  raw: new Uint8Array([1, 2, 3]).buffer,
  hash: "fake-digest",
  eventSequence: "",
  eventProtocol: "",
  software: "fixture",
}
const cancel = {
  ...invoice,
  kind: "cancel" as const,
  date: "2026-12-01",
  amountCents: 0,
  raw: new Uint8Array([3, 4]).buffer,
  hash: "second",
  eventSequence: "1",
  eventProtocol: "q",
  items: [],
}
const serverKey = "test-only"
async function fixture() {
  vi.stubEnv("STORE_SERVER_KEY", serverKey)
  const t = convexTest(schema, modules)
  const user = (subject: string) =>
    t.withIdentity({
      subject,
      issuer: "https://invoice.invalid",
      email: subject + "@example.test",
      emailVerified: true,
    })
  const owner = user("owner")
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Fiscal A" })
  const key = { organizationId }
  const list = () =>
    owner.query(api.fiscal.list, { ...key, paginationOpts: { cursor: null, numItems: 40 } })
  const summary = () => owner.query(api.fiscal.summary, key)
  const write = {
    ...key,
    documents: [invoice],
    confirmIssuer: invoice.issuer,
    revision: 0,
    digest: "batch",
  }
  const apply = async () => {
    await owner.mutation(internal.fiscal.applyBatch, write)
    return { ...key, serverKey, invoiceId: (await list()).page[0]._id }
  }
  async function invite(
    role: "finance" | "admin" | "stock" | "purchasing" | "viewer" | "operator",
  ) {
    const client = user(role)
    await owner.mutation(api.organizations.inviteMember, {
      ...key,
      email: role + "@example.test",
      role,
    })
    await client.mutation(api.organizations.acceptPendingInvitations, {})
    await client.mutation(api.organizations.setActive, key)
    return client
  }
  return { owner, user, t, key, apply, invite, list, summary, write }
}
afterEach(() => vi.unstubAllEnvs())

it("previews and replays unordered documents without extra originals, sales or downloads", async () => {
  const { owner, t, write, summary, list } = await fixture()
  const batch = { ...write, documents: [cancel, invoice] }
  const preview = await owner.mutation(internal.fiscal.applyBatch, {
    ...batch,
    confirmIssuer: undefined,
  })
  expect(preview).toMatchObject({
    newInvoices: 1,
    newCancellations: 1,
    activeDeltaCents: 0,
    confirmed: false,
  })
  expect((await summary()).total).toBe(0)
  await owner.mutation(internal.fiscal.applyBatch, batch)
  await expect(owner.mutation(internal.fiscal.applyBatch, batch)).rejects.toThrow(/histórico/)
  expect(await owner.mutation(internal.fiscal.applyBatch, { ...batch, revision: 1 })).toMatchObject(
    { newInvoices: 0, newCancellations: 0, duplicates: 2 },
  )
  expect(await summary()).toMatchObject({ active: 0, canceled: 1, total: 1, activeCents: 0 })
  const { page } = await list()
  expect(page[0]).toMatchObject({ number: "12", canceledAt: cancel.date })
  for (const privateField of ["invoiceFile", "hash", "key", "protocol", "raw", "cancelFile"])
    expect(page[0]).not.toHaveProperty(privateField)
  await t.run(async (ctx) => {
    expect(await ctx.db.query("fiscalOriginals").take(5)).toHaveLength(2)
    expect(await ctx.db.query("fiscalHistory").take(5)).toHaveLength(2)
    expect(await ctx.db.query("fullOrderLines").first()).toBeNull()
    expect(await ctx.db.query("supplyInventory").first()).toBeNull()
  })
})
it("fails atomically on key collisions, mixed issuers, orphan and inconsistent cancellations", async () => {
  const { owner, write, summary, t } = await fixture()
  for (const documents of [
    [cancel],
    [invoice, { ...invoice, key: "collision" }],
    [invoice, { ...invoice, hash: "tampered" }],
    [invoice, { ...cancel, issuer: "other" }],
    [invoice, { ...cancel, protocol: "wrong" }],
    [invoice, { ...cancel, date: "2026-01-01" }],
  ]) {
    await expect(
      owner.mutation(internal.fiscal.applyBatch, { ...write, documents }),
    ).rejects.toThrow()
  }
  expect((await summary()).total).toBe(0)
  expect(await t.run((ctx) => ctx.db.query("fiscalOriginals").first())).toBeNull()
  await owner.mutation(internal.fiscal.applyBatch, write)
  await expect(
    owner.mutation(internal.fiscal.applyBatch, {
      ...write,
      revision: 1,
      documents: [{ ...invoice, issuer: "other" }],
      confirmIssuer: "other",
    }),
  ).rejects.toThrow(/CNPJ/)
})
it("separates active companies, roles and server credentials on every route", async () => {
  const { user, apply, owner, key, invite, write } = await fixture()
  const ref = await apply()
  const download = { ...ref, kind: "invoice" as const }
  const stranger = user("outsider")
  const own = await stranger.mutation(api.organizations.createOwned, { name: "Fiscal B" })
  await expect(stranger.query(api.fiscal.summary, key)).rejects.toThrow()
  expect(
    await stranger.mutation(api.fiscal.download, { ...download, organizationId: own }),
  ).toBeNull()
  await expect(
    owner.mutation(api.fiscal.download, { ...download, serverKey: "forged" }),
  ).rejects.toThrow()
  for (const role of ["stock", "purchasing", "operator", "viewer", "finance", "admin"] as const) {
    const member = await invite(role)
    const reader = role === "admin" || role === "finance"
    expect(allowedPage(role, "fiscal")).toBe(reader)
    if (reader) {
      expect((await member.query(api.fiscal.summary, key)).total).toBe(1)
      expect((await member.mutation(api.fiscal.download, download))?.bytes).toEqual(invoice.raw)
    } else {
      await expect(member.query(api.fiscal.summary, key)).rejects.toThrow()
      await expect(member.mutation(api.fiscal.download, download)).rejects.toThrow()
      await expect(
        member.mutation(api.fiscal.exportPage, {
          ...key,
          serverKey,
          month: "2026-11",
          cursor: null,
          events: false,
        }),
      ).rejects.toThrow()
    }
    if (role !== "admin") {
      await expect(
        member.mutation(internal.fiscal.applyBatch, { ...write, revision: 1 }),
      ).rejects.toThrow()
      await expect(member.query(internal.fiscal.importScope, key)).rejects.toThrow()
    }
  }
})
it("exports monthly originals and late cancellations, stops on stale revisions", async () => {
  const { owner, key, apply, write } = await fixture()
  const ref = await apply()
  const args = { ...key, serverKey, month: "2026-11", events: false, cursor: null }
  const first = await owner.mutation(api.fiscal.exportPage, args)
  expect(first.files).toHaveLength(1)
  await owner.mutation(internal.fiscal.applyBatch, { ...write, revision: 1, documents: [cancel] })
  await expect(
    owner.mutation(api.fiscal.exportPage, { ...args, revision: first.revision }),
  ).rejects.toThrow(/mudou/)
  expect((await owner.mutation(api.fiscal.exportPage, args)).files).toHaveLength(2)
  expect(
    (await owner.mutation(api.fiscal.exportPage, { ...args, events: true, month: "2026-12" }))
      .files,
  ).toHaveLength(1)
  expect((await owner.mutation(api.fiscal.download, { ...ref, kind: "cancel" }))?.bytes).toEqual(
    cancel.raw,
  )
  await expect(owner.query(api.fiscal.matchTarget, ref)).rejects.toThrow()
})
it("requires the connected seller, the exact key and an uncanceled note for order matches", async () => {
  const { t, owner, key, apply, write, summary } = await fixture()
  const ref = await apply()
  const now = Date.now()
  const account = await t.run((ctx) =>
    ctx.db.insert("mercadoLivreAccounts", {
      ...key,
      mlUserId: "42",
      appUserId: "owner",
      accessToken: "offline",
      refreshToken: "offline",
      expiresIn: 3600,
      expiresAt: now + 3600000,
      createdAt: now,
      updatedAt: now,
    }),
  )
  const target = await owner.query(api.fiscal.matchTarget, ref)
  const match = {
    ...ref,
    sellerId: target.sellerId,
    key: target.key,
    orderId: "21",
    source: "envio" as const,
  }
  await expect(
    owner.mutation(api.fiscal.recordMatch, { ...match, key: "another" }),
  ).rejects.toThrow()
  await expect(
    owner.mutation(api.fiscal.recordMatch, { ...match, sellerId: "43" }),
  ).rejects.toThrow()
  await owner.mutation(api.fiscal.recordMatch, match)
  await owner.mutation(api.fiscal.recordMatch, match)
  expect((await summary()).matched).toBe(1)
  await expect(
    owner.mutation(api.fiscal.recordMatch, { ...match, orderId: "22" }),
  ).rejects.toThrow()
  await t.run((ctx) => ctx.db.patch(account, { mlUserId: "44" }))
  await expect(owner.mutation(api.fiscal.recordMatch, match)).rejects.toThrow()
  await owner.mutation(internal.fiscal.applyBatch, { ...write, revision: 2, documents: [cancel] })
  expect((await summary()).matched).toBe(0)
})
