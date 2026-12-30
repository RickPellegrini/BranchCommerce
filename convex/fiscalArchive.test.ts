/// <reference types="vite/client" />
import { createHash } from "node:crypto"
import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import { archiveFullInvoice } from "./fiscalImport"
import schema from "./schema"
import * as xml from "../lib/fiscal/parse"

const modules = import.meta.glob("./**/*.ts")
const issuer = "12345678000195"
const sellerId = "42"
const orderId = "1000000000000009"
const packId = "1000000000000008"
const key = "35260112345678000195550010000000121123456786"
const serverKey = "test-only"
const raw = new Uint8Array([1, 2, 3])
const invoice = {
  issuer,
  key,
  series: "1",
  number: "12",
  date: "2026-01-31",
  amountCents: 12999,
  protocol: "100000000000001",
  reference: "",
  kind: "invoice" as const,
  items: [{ sku: "A", name: "Produto de teste", qty: "1" }],
  raw: raw.buffer,
  hash: createHash("sha256").update(raw).digest("hex"),
  eventSequence: "",
  eventProtocol: "",
  software: "fixture",
}
const cancellation = {
  ...invoice,
  kind: "cancel" as const,
  date: "2026-02-01",
  amountCents: 0,
  raw: new Uint8Array([4, 5]).buffer,
  hash: "a".repeat(64),
  eventSequence: "1",
  eventProtocol: "100000000000002",
  items: [],
}
const different = {
  ...invoice,
  key: key.slice(0, 33) + "3" + key.slice(34),
  number: "13",
  hash: "b".repeat(64),
}
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function fixture() {
  vi.stubEnv("STORE_SERVER_KEY", serverKey)
  const t = convexTest(schema, modules)
  const user = (subject: string) =>
    t.withIdentity({
      subject,
      issuer: "https://test.invalid",
      emailVerified: true,
      email: subject + "@example.test",
    })
  const owner = user("owner")
  const organizationId = await owner.mutation(api.organizations.createOwned, {
    name: "Arquivo Full",
  })
  vi.stubEnv("BRANCH_ORGANIZATION_ID", organizationId)
  const now = Date.now()
  const lease = now + 90_000
  const { accountId, profileId, jobId } = await t.run(async (ctx) => {
    const accountId = await ctx.db.insert("mercadoLivreAccounts", {
      organizationId,
      appUserId: "owner",
      mlUserId: sellerId,
      accessToken: "fixture",
      refreshToken: "fixture",
      expiresIn: 3600,
      expiresAt: now + 3600000,
      createdAt: now,
      updatedAt: now,
    })
    const profileId = await ctx.db.insert("fiscalProfiles", {
      organizationId,
      issuer,
      total: 0,
      matched: 0,
      canceled: 0,
      activeCents: 0,
      revision: 0,
    })
    const jobId = await ctx.db.insert("fiscalSyncJobs", {
      organizationId,
      accountId,
      sellerId,
      issuer,
      lease,
      history: true,
      since: 0,
      from: 0,
      to: now,
      offset: 0,
      firstScan: now,
      nextAt: now,
      failures: 0,
      counts: { queued: 0, linked: 0, other: 0, review: 0, canceled: 0, pending: 0, retry: 0 },
    })
    return { accountId, profileId, jobId }
  })
  const scope = { jobId, lease, organizationId, accountId, sellerId, issuer, orderId, packId, key }
  const args = { ...scope, invoice }
  const archive = () => t.mutation(internal.fiscal.archiveFull, args)
  const manual = {
    organizationId,
    documents: [invoice],
    confirmIssuer: issuer,
    revision: 0,
    digest: "batch",
  }
  const snapshot = () =>
    t.run(async (ctx) => ({
      totals: await ctx.db.get(profileId),
      invoices: await ctx.db.query("fiscalInvoices").take(10),
      originals: await ctx.db.query("fiscalOriginals").take(10),
      history: await ctx.db.query("fiscalHistory").take(10),
      stock: await ctx.db.query("supplyInventory").first(),
      sales: await ctx.db.query("fullOrderLines").first(),
      attempts: await ctx.db.query("fiscalAttempts").first(),
    }))
  return { t, owner, user, args, scope, archive, manual, snapshot, profileId }
}

it("serializa duas importações, preserva os originais e invalida prévias antigas sem estoque ou emissão", async () => {
  const { owner, manual, archive, snapshot } = await fixture()
  const preview = await owner.mutation(internal.fiscal.applyBatch, {
    ...manual,
    confirmIssuer: undefined,
  })
  expect(preview.newInvoices).toBe(1)
  expect((await Promise.all([archive(), archive()])).sort()).toEqual(["duplicate", "imported"])
  await expect(owner.mutation(internal.fiscal.applyBatch, manual)).rejects.toThrow(
    /histórico mudou/,
  )
  expect(
    await owner.mutation(internal.fiscal.applyBatch, { ...manual, revision: 1 }),
  ).toMatchObject({ duplicates: 1, newInvoices: 0 })
  const result = await snapshot()
  expect(result.totals).toMatchObject({
    total: 1,
    activeCents: 12999,
    matched: 1,
    revision: 1,
    canceled: 0,
  })
  expect(result.invoices).toHaveLength(1)
  expect(result.invoices[0]).toMatchObject({ sellerId, orderId, source: "faturador", key })
  expect(result.originals).toHaveLength(1)
  expect(result.originals[0].raw).toEqual(invoice.raw)
  expect(result.history.map((x) => x.action).sort()).toEqual(["invoice", "match"])
  expect(result.stock).toBeNull()
  expect(result.sales).toBeNull()
  expect(result.attempts).toBeNull()
})

it("vincula uma nota histórica já importada sem regravar seus bytes nem somar novamente", async () => {
  const { owner, t, manual, archive, snapshot } = await fixture()
  await owner.mutation(internal.fiscal.applyBatch, manual)
  const first = await snapshot()
  expect(await archive()).toBe("linked")
  expect(await archive()).toBe("duplicate")
  const report = await snapshot()
  expect(report.totals).toMatchObject({ total: 1, activeCents: 12999, matched: 1, revision: 2 })
  expect(report.originals).toEqual(first.originals)
  const record = {
    organizationId: manual.organizationId,
    serverKey,
    sellerId,
    orderId,
    key,
    invoiceId: report.invoices[0]._id,
    source: "faturador" as const,
  }
  await owner.mutation(api.fiscal.recordMatch, record)
  expect(await snapshot()).toEqual(report)
  expect(await t.run((ctx) => ctx.db.query("fiscalInvoices").unique())).toMatchObject({ orderId })
})

it("importação manual simultânea e automática chegam à mesma nota vinculada", async () => {
  const { owner, manual, archive, snapshot } = await fixture()
  const settled = await Promise.allSettled([
    owner.mutation(internal.fiscal.applyBatch, manual),
    archive(),
  ])
  expect(settled[1].status).toBe("fulfilled")
  const report = await snapshot()
  expect(report.totals).toMatchObject({ total: 1, activeCents: 12999, matched: 1 })
  expect(report.invoices[0]).toMatchObject({ orderId })
  expect(report.originals).toHaveLength(1)
  expect(report.history).toHaveLength(2)
})

it("não aceita outra chave para o pedido ou número, vendedor alterado, nem arquivos conflitantes", async () => {
  const { t, args, archive, snapshot } = await fixture()
  await archive()
  const first = await snapshot()
  const alternativeKey = key.slice(0, 43) + "7"
  for (const change of [
    { invoice: { ...invoice, hash: "d".repeat(64) } },
    { orderId: "1234" },
    { invoice: different, key: different.key },
    { invoice: { ...invoice, key: alternativeKey }, key: alternativeKey, orderId: "1234" },
    { invoice: { ...invoice, reference: "1234" } },
    { invoice: { ...invoice, amountCents: 100 } },
    { invoice: { ...invoice, issuer: "99999999000011" } },
    { invoice: { ...invoice, protocol: "100000000000002" } },
    { invoice: { ...invoice, raw: new ArrayBuffer(0) } },
    { invoice: { ...invoice, items: [] } },
  ])
    expect(await t.mutation(internal.fiscal.archiveFull, { ...args, ...change })).toBe("review")
  expect(await snapshot()).toEqual(first)
})

it.each([orderId, packId])(
  "não duplica pedido ou pacote %s referido pelo XML de outro emissor",
  async (reference) => {
    const { owner, manual, archive, snapshot } = await fixture()
    await owner.mutation(internal.fiscal.applyBatch, {
      ...manual,
      documents: [{ ...different, reference }],
    })
    const first = await snapshot()
    expect(await archive()).toBe("review")
    expect(await snapshot()).toEqual(first)
  },
)

it("recusa reativação e eventos inconsistentes, baixa o total uma vez e conserva o vínculo histórico", async () => {
  const { t, args, archive, snapshot } = await fixture()
  await archive()
  const active = await snapshot()
  for (const change of [
    { key: different.key },
    { issuer: "9900" },
    { protocol: "100000000000099" },
    { date: "2026-01-30" },
    { eventProtocol: "" },
  ]) {
    expect(
      await t.mutation(internal.fiscal.archiveFull, {
        ...args,
        cancellation: { ...cancellation, ...change },
      }),
    ).toBe("review")
    expect(await snapshot()).toEqual(active)
  }
  const withEvent = { ...args, cancellation }
  expect(await t.mutation(internal.fiscal.archiveFull, withEvent)).toBe("canceled")
  const canceled = await snapshot()
  expect(canceled.totals).toMatchObject({
    total: 1,
    matched: 0,
    canceled: 1,
    activeCents: 0,
    revision: 2,
  })
  expect(canceled.invoices[0]).toMatchObject({ orderId, canceledAt: cancellation.date })
  expect(canceled.originals).toHaveLength(2)
  expect(await archive()).toBe("review")
  expect(await t.mutation(internal.fiscal.archiveFull, withEvent)).toBe("duplicate")
  expect(await snapshot()).toEqual(canceled)
})

it("arquiva juntos original e evento verificados, sem somar vendas canceladas", async () => {
  const { t, args, snapshot } = await fixture()
  expect(await t.mutation(internal.fiscal.archiveFull, { ...args, cancellation })).toBe("canceled")
  const report = await snapshot()
  expect(report.totals).toMatchObject({
    total: 1,
    matched: 0,
    canceled: 1,
    activeCents: 0,
    revision: 1,
  })
  expect(report.originals).toHaveLength(2)
  expect(report.history.map((x) => x.action).sort()).toEqual(["cancel", "invoice", "match"])
})

it("revalida a empresa, vendedor, conta, CNPJ e concessão do trabalho antes de escrever", async () => {
  const { t, user, args, owner, snapshot, profileId, archive } = await fixture()
  const other = await user("other").mutation(api.organizations.createOwned, { name: "Outra loja" })
  const connection = { organizationId: args.organizationId, serverKey }
  expect(await owner.query(api.fiscal.connection, connection)).toMatchObject({
    branch: true,
    issuer,
    sellerId,
  })
  for (const change of [
    { organizationId: other },
    { lease: args.lease + 1 },
    { sellerId: "111" },
    { issuer: "99999999999999" },
  ]) {
    await expect(t.mutation(internal.fiscal.archiveFull, { ...args, ...change })).rejects.toThrow()
  }
  vi.stubEnv("BRANCH_ORGANIZATION_ID", other)
  expect(await owner.query(api.fiscal.connection, connection)).toMatchObject({ branch: false })
  await expect(archive()).rejects.toThrow()
  vi.stubEnv("BRANCH_ORGANIZATION_ID", args.organizationId)
  await t.run((ctx) => ctx.db.patch(args.organizationId, { status: "suspended" }))
  await expect(archive()).rejects.toThrow()
  const expired = Date.now() - 1
  await t.run(async (ctx) => {
    await ctx.db.patch(args.organizationId, { status: "active" })
    await ctx.db.patch(args.jobId, { lease: expired })
  })
  await expect(
    t.mutation(internal.fiscal.archiveFull, { ...args, lease: expired }),
  ).rejects.toThrow()
  await t.run((ctx) => ctx.db.patch(args.jobId, { lease: args.lease }))
  await t.run((ctx) => ctx.db.patch(profileId, { issuer: "99999999999999" }))
  await expect(archive()).rejects.toThrow()
  await t.run(async (ctx) => {
    await ctx.db.patch(profileId, { issuer })
    await ctx.db.patch(args.accountId, { mlUserId: "88" })
  })
  await expect(archive()).rejects.toThrow()
  expect((await snapshot()).originals).toHaveLength(0)
})

it("recusa conteúdo inválido e falha de chave na fronteira Node antes de chamar o banco", async () => {
  const { scope } = await fixture()
  const runMutation = vi.fn()
  for (const bytes of [
    new Uint8Array(),
    new Uint8Array([0x50, 0x4b]),
    raw,
    new Uint8Array(307201),
  ]) {
    expect(await archiveFullInvoice({ runMutation }, { ...scope, bytes })).toBe("review")
  }
  const parse = vi.spyOn(xml, "parseFiscalUpload")
  parse.mockReturnValueOnce([{ ...invoice, raw, key: different.key }])
  expect(await archiveFullInvoice({ runMutation }, { ...scope, bytes: raw })).toBe("review")
  expect(runMutation).not.toHaveBeenCalled()
  parse.mockReturnValueOnce([{ ...invoice, raw }])
  runMutation.mockResolvedValueOnce("imported")
  expect(await archiveFullInvoice({ runMutation }, { ...scope, bytes: raw })).toBe("imported")
  expect(runMutation.mock.calls[0][1]).toMatchObject({ ...scope, invoice })
})

it("detecta referência ativa duplicada após um vínculo, sem duplicar a nota na consulta ou desfazer o vínculo", async () => {
  const { t, owner, user, args, manual, archive, snapshot } = await fixture()
  const { organizationId } = manual
  const query = { organizationId, orderId }
  await t.mutation(internal.fiscal.archiveFull, {
    ...args,
    invoice: { ...invoice, reference: orderId },
  })
  expect((await owner.query(api.fiscal.orderHistory, query)).rows).toHaveLength(1)
  await owner.mutation(internal.fiscal.applyBatch, {
    ...manual,
    revision: 1,
    documents: [{ ...different, reference: orderId }],
  })
  const before = await snapshot()
  expect(await archive()).toBe("review")
  const report = await owner.query(api.fiscal.orderHistory, query)
  expect(report.rows).toHaveLength(2)
  expect(report.rows.filter((row) => row.orderId === orderId)).toHaveLength(1)
  expect(JSON.stringify(report)).not.toMatch(/sellerId|protocol|hash|raw/)
  const pending = await owner.query(api.fiscal.list, {
    organizationId,
    unmatched: true,
    paginationOpts: { cursor: null, numItems: 40 },
  })
  expect(pending.page.map((x) => x.number)).toEqual(["13"])
  await expect(user("other").query(api.fiscal.orderHistory, query)).rejects.toThrow()
  expect(await snapshot()).toEqual(before)
})
