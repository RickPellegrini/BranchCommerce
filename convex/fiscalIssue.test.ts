/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const issuer = "12345678000195"
const fingerprint = "a8".repeat(32)
const serverKey = "offline-test"
const sale = {
  sellerId: "7777",
  shipmentId: "10001",
  orderId: "2000012345678901",
  packId: "2000012345678902",
  issuer,
  serverKey,
}

async function setup() {
  vi.stubEnv("STORE_SERVER_KEY", serverKey)
  vi.stubEnv("BRANCH_BILLING_MODE", "off")
  const t = convexTest(schema, modules)
  const as = (subject: string) =>
    t.withIdentity({
      subject,
      issuer: "https://offline.invalid",
      tokenIdentifier: "https://offline.invalid|" + subject,
      emailVerified: true,
      email: subject + "@example.test",
    })
  const owner = as("owner")
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Empresa A" })
  async function link(organizationId: Id<"organizations">, mlUserId = sale.sellerId) {
    const now = Date.now()
    return t.run(async (ctx) => {
      const account = await ctx.db.insert("mercadoLivreAccounts", {
        organizationId,
        mlUserId,
        appUserId: "owner",
        accessToken: "fixture",
        refreshToken: "fixture",
        expiresIn: 3600,
        expiresAt: now + 3600000,
        createdAt: now,
        updatedAt: now,
      })
      const profile = await ctx.db.insert("fiscalProfiles", {
        organizationId,
        issuer,
        total: 1,
        matched: 0,
        canceled: 0,
        activeCents: 100,
        revision: 1,
      })
      return { profile, account }
    })
  }
  vi.stubEnv("BRANCH_ORGANIZATION_ID", organizationId)
  const { account, profile } = await link(organizationId)
  const check = { ...sale, organizationId }
  const claim = { ...check, revision: 1, fingerprint }
  const reserve = () => owner.mutation(api.fiscal.issueClaim, claim)
  return { t, owner, as, link, check, claim, reserve, account, profile }
}
afterEach(() => vi.unstubAllEnvs())

it("serializa confirmações concorrentes e só permite finalizar uma vez", async () => {
  const { t, owner, check, claim, reserve } = await setup()
  expect(await owner.query(api.fiscal.issueCheck, check)).toEqual({ revision: 1, blocked: null })
  const attempts = await Promise.allSettled([reserve(), reserve()])
  expect(attempts.filter((x) => x.status === "fulfilled")).toHaveLength(1)
  const stored = await t.run((ctx) => ctx.db.query("fiscalAttempts").unique())
  expect(stored).not.toHaveProperty("serverKey")
  expect(stored).not.toHaveProperty("outcome")
  expect(await owner.query(api.fiscal.issueCheck, check)).toMatchObject({ blocked: "attempt" })
  const done = { ...check, attemptId: stored!._id, fingerprint, outcome: "confirmed" as const }
  const closes = await Promise.allSettled([
    owner.mutation(api.fiscal.issueFinish, done),
    owner.mutation(api.fiscal.issueFinish, done),
  ])
  expect(closes.filter((x) => x.status === "fulfilled")).toHaveLength(1)
  expect(await owner.query(api.fiscal.issueCheck, check)).toEqual({
    revision: 1,
    blocked: "confirmed",
  })
  await expect(
    owner.mutation(api.fiscal.issueFinish, { ...done, outcome: "uncertain" }),
  ).rejects.toThrow()
  await expect(
    owner.mutation(api.fiscal.issueClaim, { ...claim, fingerprint: "a".repeat(64) }),
  ).rejects.toThrow()
})

it.each(["orderId", "shipmentId", "packId"] as const)(
  "reserva sem expiração por %s após resultado incerto",
  async (field) => {
    const { owner, check, reserve } = await setup()
    const { attemptId } = await reserve()
    const done = { ...check, attemptId, fingerprint }
    expect(
      await owner.mutation(api.fiscal.issueFinish, { ...done, outcome: "uncertain" }),
    ).toBeNull()
    await expect(
      owner.mutation(api.fiscal.issueFinish, { ...done, outcome: "confirmed" }),
    ).rejects.toThrow()
    const overlap = {
      ...check,
      orderId: "11",
      shipmentId: "12",
      packId: "13",
      [field]: sale[field],
    }
    expect(await owner.query(api.fiscal.issueCheck, overlap)).toMatchObject({ blocked: "attempt" })
    await expect(
      owner.mutation(api.fiscal.issueClaim, { ...overlap, revision: 1, fingerprint }),
    ).rejects.toThrow()
  },
)

it("não trata dois pedidos sem carrinho como uma mesma emissão", async () => {
  const { owner, claim } = await setup()
  const first = { ...claim, packId: undefined }
  const second = { ...first, orderId: "22", shipmentId: "23", fingerprint: "0".repeat(64) }
  const a = await owner.mutation(api.fiscal.issueClaim, first)
  const b = await owner.mutation(api.fiscal.issueClaim, second)
  expect(a.attemptId).not.toEqual(b.attemptId)
})

it.each(["orderId", "packId", "matched"] as const)(
  "bloqueia nota cancelada por %s, inclusive sem vínculo atual",
  async (field) => {
    const { owner, t, check, reserve } = await setup()
    const { organizationId } = check
    await t.run(async (ctx) => {
      const invoiceFile = await ctx.db.insert("fiscalOriginals", {
        organizationId,
        key: "sample",
        kind: "invoice",
        raw: new ArrayBuffer(1),
        hash: "sample",
      })
      await ctx.db.insert("fiscalInvoices", {
        organizationId,
        invoiceFile,
        key: "sample",
        hash: "sample",
        number: "45",
        series: "2",
        date: "2026-12-01",
        canceledAt: "2026-12-02",
        protocol: "sample",
        amountCents: 100,
        items: [],
        software: "fixture",
        reference: field === "matched" ? "" : check[field],
        orderId: field === "matched" ? check.orderId : undefined,
        sellerId: field === "matched" ? "999" : undefined,
      })
    })
    expect(await owner.query(api.fiscal.issueCheck, check)).toMatchObject({ blocked: "history" })
    await expect(reserve()).rejects.toThrow()
  },
)

it("nega mudança de CNPJ, vendedor, perfil, credencial, revisão ou identificação inválida", async () => {
  const { owner, t, check, claim, profile, reserve } = await setup()
  for (const invalid of [
    { serverKey: "wrong" },
    { issuer: "11111111000111" },
    { sellerId: "2" },
    { shipmentId: "002" },
    { orderId: "1.2" },
    { packId: "" },
  ]) {
    await expect(owner.query(api.fiscal.issueCheck, { ...check, ...invalid })).rejects.toThrow()
    await expect(owner.mutation(api.fiscal.issueClaim, { ...claim, ...invalid })).rejects.toThrow()
  }
  await expect(
    owner.mutation(api.fiscal.issueClaim, { ...claim, fingerprint: "x".repeat(64) }),
  ).rejects.toThrow()
  await t.run((ctx) => ctx.db.patch(profile, { revision: 2 }))
  await expect(reserve()).rejects.toThrow(/mudou/)
  await t.run((ctx) => ctx.db.delete(profile))
  await expect(owner.query(api.fiscal.issueCheck, check)).rejects.toThrow(/CNPJ/)
  expect(await t.run((ctx) => ctx.db.query("fiscalAttempts").first())).toBeNull()
})

it("confere autoria, corpo, impressões digitais, identidade e acesso ao finalizar", async () => {
  const { owner, as, check, reserve } = await setup()
  const { attemptId } = await reserve()
  const done = { ...check, attemptId, fingerprint, outcome: "confirmed" as const }
  for (const invalid of [
    { serverKey: "wrong" },
    { fingerprint: "0".repeat(64) },
    { issuer: "11111111000111" },
    { sellerId: "2" },
    { shipmentId: "1" },
    { orderId: "3" },
    { packId: undefined },
  ])
    await expect(owner.mutation(api.fiscal.issueFinish, { ...done, ...invalid })).rejects.toThrow()
  const secondOwner = as("second")
  await owner.mutation(internal.organizations.addMember, {
    organizationId: check.organizationId,
    authUserId: "https://offline.invalid|second",
    role: "owner",
  })
  await expect(secondOwner.query(api.fiscal.issueCheck, check)).resolves.toMatchObject({
    blocked: "attempt",
  })
  await expect(secondOwner.mutation(api.fiscal.issueFinish, done)).rejects.toThrow()
  await expect(owner.mutation(api.fiscal.issueFinish, done)).resolves.toBeNull()
})

it("apenas proprietário, na empresa ativa, com Gestão e chave de servidor", async () => {
  const { owner, t, as, check, claim, reserve } = await setup()
  const admin = as("admin")
  await owner.mutation(internal.organizations.addMember, {
    organizationId: check.organizationId,
    authUserId: "https://offline.invalid|admin",
    role: "admin",
  })
  const other = as("other")
  await other.mutation(api.organizations.createOwned, { name: "Empresa B" })
  for (const user of [admin, other, t]) {
    await expect(user.query(api.fiscal.issueCheck, check)).rejects.toThrow()
    await expect(user.mutation(api.fiscal.issueClaim, claim)).rejects.toThrow()
  }
  vi.stubEnv("BRANCH_ORGANIZATION_ID", undefined)
  vi.stubEnv("BRANCH_BILLING_MODE", "enforced")
  vi.stubEnv("MP_BILLING_ENV", "live")
  await expect(reserve()).rejects.toThrow(/plano/)
  expect(await t.run((ctx) => ctx.db.query("fiscalAttempts").first())).toBeNull()
})

it("confere a empresa interna na consulta, reserva e finalização mesmo para proprietário com acesso", async () => {
  const { owner, check, reserve } = await setup()
  const connection = () =>
    owner.query(api.fiscal.connection, { organizationId: check.organizationId, serverKey })
  expect(await connection()).toMatchObject({ branch: true })
  vi.stubEnv("BRANCH_ORGANIZATION_ID", undefined)
  expect(await connection()).toMatchObject({ branch: false })
  await expect(owner.query(api.fiscal.issueCheck, check)).rejects.toThrow()
  await expect(reserve()).rejects.toThrow()
  vi.stubEnv("BRANCH_ORGANIZATION_ID", check.organizationId)
  const { attemptId } = await reserve()
  vi.stubEnv("BRANCH_ORGANIZATION_ID", "outra")
  await expect(
    owner.mutation(api.fiscal.issueFinish, {
      ...check,
      attemptId,
      fingerprint,
      outcome: "confirmed",
    }),
  ).rejects.toThrow()
})

it("impede conflitos e repetições mesmo se a conta do vendedor for transferida", async () => {
  const { owner, t, as, link, check, claim, account, reserve } = await setup()
  const { attemptId } = await reserve()
  const done = { ...check, attemptId, fingerprint, outcome: "confirmed" as const }
  await owner.mutation(api.fiscal.issueFinish, done)
  const other = as("other")
  const organizationId = await other.mutation(api.organizations.createOwned, { name: "Empresa B" })
  await link(organizationId)
  await expect(owner.query(api.fiscal.issueCheck, check)).rejects.toThrow()
  await expect(
    other.mutation(api.fiscal.issueClaim, { ...claim, organizationId }),
  ).rejects.toThrow()
  await t.run((ctx) => ctx.db.delete(account))
  await expect(owner.query(api.fiscal.issueCheck, check)).rejects.toThrow()
  await expect(other.query(api.fiscal.issueCheck, { ...check, organizationId })).rejects.toThrow()
  vi.stubEnv("BRANCH_ORGANIZATION_ID", organizationId)
  expect(await other.query(api.fiscal.issueCheck, { ...check, organizationId })).toEqual({
    revision: 1,
    blocked: "attempt",
  })
  await expect(
    other.mutation(api.fiscal.issueClaim, { ...claim, organizationId }),
  ).rejects.toThrow()
  await expect(
    other.mutation(api.fiscal.issueFinish, { ...done, organizationId }),
  ).rejects.toThrow()
})
