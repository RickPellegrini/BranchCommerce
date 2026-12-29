/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { it, expect, beforeEach, afterEach, vi } from "vitest"
import { api } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import schema from "./schema"
import { day, prices } from "./billingAccess"
import { platformAccount, platformPayments } from "./platformAccountHelpers"

const modules = import.meta.glob("./**/*.ts")
const now = Date.parse("2026-12-29T10:30:00-03:00")
const issuer = "https://accounts.example.test"
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  vi.stubEnv("MP_BILLING_ENV", "live")
  vi.stubEnv("BRANCH_BILLING_MODE", "enforced")
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Error("No external requests")))
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
function fixture(i: number) {
  return {
    name: "Empresa " + i,
    slug: "empresa-" + i,
    status: "active" as const,
    createdAt: now - 45 * day,
    updatedAt: now,
    createdByUserId: "owner",
  }
}

async function setup(plan: Doc<"billingContracts">["plan"] = "gestao", extra = 0) {
  const t = convexTest(schema, modules)
  const admin = t.withIdentity({
    issuer,
    subject: "root",
    email: "ricardo@branchcommercehub.com",
    emailVerified: true,
  })
  const ordinary = t.withIdentity({
    issuer,
    subject: "ordinary",
    email: "ordinary@example.test",
    emailVerified: true,
  })
  const { org, id, other } = await t.run(async (ctx) => {
    await ctx.db.insert("platformOwner", { authUserId: issuer + "|root", boundAt: now })
    const other = await ctx.db.insert("organizations", fixture(0))
    for (let i = 1; i <= extra; i++) await ctx.db.insert("organizations", fixture(i))
    const org = await ctx.db.insert("organizations", fixture(extra + 1))
    const id = await ctx.db.insert("billingContracts", {
      organizationId: org,
      env: "live",
      plan,
      amountCents: prices[plan],
      createdAt: now - 45 * day,
      createdBy: "other",
      state: "authorized",
      stateAt: now - day,
      providerId: "mp",
      url: "private-checkout",
      reference: "private-contract",
    })
    return { org, id, other }
  })
  const pay = (overrides: Partial<Doc<"billingPayments">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("billingPayments", {
        env: "live",
        organizationId: org,
        contractId: id,
        amountCents: prices[plan],
        paymentId: "ok",
        approvedAt: now - day,
        updatedAt: now - day,
        status: "approved",
        startsAt: now - day,
        until: now + 30 * day,
        ...overrides,
      }),
    )
  const read = () =>
    t.run(async (ctx) => platformAccount(ctx, (await ctx.db.get(org))!, Date.now()))
  const history = () => t.run(async (ctx) => platformPayments(ctx, (await ctx.db.get(org))!))
  return { t, admin, ordinary, pay, read, history, org, id, other }
}
it("separa a vigência do pagamento antigo, inclusive com cortesia e renovação cancelada", async () => {
  const { read, pay, t, id, org } = await setup()
  await pay({ startsAt: now - 31 * day, approvedAt: now - 31 * day, until: now })
  expect(await read()).toMatchObject({
    paymentStatus: "late",
    paidUntil: null,
    gestao: false,
    lastPaidAt: now - 31 * day,
    onboarding: { paid: true },
  })
  await t.run(async (ctx) => {
    await ctx.db.patch(id, { state: "cancelled" })
    await ctx.db.insert("billingGrants", {
      organizationId: org,
      env: "live",
      plan: "hunter",
      actor: "root",
      until: now + 12 * day,
      reason: "Atendimento",
      at: now,
    })
  })
  expect(await read()).toMatchObject({
    status: "granted",
    paymentStatus: "granted",
    renewing: false,
    renewalStatus: "cancelled",
    paidUntil: null,
    hunter: true,
    gestao: false,
  })
})
it("mantém a vigência paga do Hunter separada do acesso temporário à Gestão", async () => {
  const { t, org, read, pay } = await setup("hunter")
  await pay()
  await t.run((ctx) =>
    ctx.db.insert("billingGrants", {
      organizationId: org,
      env: "live",
      plan: "gestao",
      actor: "root",
      until: now + 40 * day,
      reason: "Atendimento",
      at: now,
    }),
  )
  expect(await read()).toMatchObject({
    plan: "hunter",
    status: "active",
    paymentStatus: "approved",
    paidUntil: now + 30 * day,
    grantedUntil: now + 40 * day,
    renewing: true,
    renewalStatus: "authorized",
    gestao: true,
  })
  vi.setSystemTime(now + 30 * day)
  expect(await read()).toMatchObject({
    status: "granted",
    paymentStatus: "granted",
    paidUntil: null,
    grantedUntil: now + 40 * day,
    renewing: true,
    renewalStatus: "authorized",
    gestao: true,
  })
})
it("preserva o período pago após cancelar e encerra o acesso na virada do período", async () => {
  const { t, id, read, pay } = await setup()
  await pay()
  await t.run((ctx) => ctx.db.patch(id, { state: "cancelled" }))
  expect(await read()).toMatchObject({
    paymentStatus: "approved",
    status: "cancelled",
    renewing: false,
    gestao: true,
    paidUntil: now + 30 * day,
  })
  vi.setSystemTime(now + 30 * day)
  expect(await read()).toMatchObject({ paymentStatus: "expired", gestao: false, paidUntil: null })
})
it.each(["refunded", "charged_back"] as const)(
  "não conta %s no ciclo pago e preserva data do evento",
  async (status) => {
    const { t, read, pay, history } = await setup()
    const p = await pay()
    await t.run((ctx) => ctx.db.patch(p, { status, updatedAt: now }))
    expect(await read()).toMatchObject({
      paymentStatus: status,
      paidUntil: null,
      lastPaidAt: null,
      gestao: false,
    })
    expect(await history()).toEqual([{ status, at: now, paymentId: "ok", amountCents: 5990 }])
  },
)
it("mostra a mentoria paga à espera de início, sem inventar vigência", async () => {
  const { read, pay } = await setup("mentoria")
  await pay({ startsAt: undefined, until: undefined })
  expect(await read()).toMatchObject({
    plan: "mentoria",
    paymentStatus: "scheduled",
    hunter: false,
    renewalStatus: "none",
    paidUntil: null,
    alerts: ["Mentoria sem data"],
  })
})
it("mantém conta suspensa visível, bloqueia o acesso efetivo e avisa da renovação", async () => {
  const { t, pay, read, org, admin } = await setup()
  await pay()
  await t.run((ctx) => ctx.db.patch(org, { status: "suspended" }))
  const row = await read()
  expect(row).toMatchObject({
    gestao: false,
    hunter: false,
    renewalStatus: "authorized",
    renewing: true,
    paymentStatus: "approved",
  })
  expect(row.alerts).toContain("Empresa suspensa com renovação ativa")
  expect(row.alerts).toContain("Pagamento vigente sem acesso")
  expect(row).not.toHaveProperty("checkoutUrl")
  expect(row.onboarding).not.toHaveProperty("goal")
  expect(JSON.stringify(row)).not.toContain("private-")
  expect((await admin.query(api.billing.overview, { company: org })).companies).toMatchObject([
    { organizationId: org, suspended: true },
  ])
})
it("identifica a data mais recente por aprovação em vez da ordem de importação", async () => {
  const { read, pay } = await setup()
  await pay()
  await pay({
    paymentId: "previous",
    approvedAt: now - 28 * day,
    updatedAt: now,
    startsAt: now - 28 * day,
    until: now - day,
  })
  expect(await read()).toMatchObject({ lastPaidAt: now - day, paymentStatus: "approved" })
})
it("isola o histórico por empresa e ambiente, inclusive em uma URL inválida ou sem autorização", async () => {
  const { pay, admin, ordinary, org, other, history } = await setup()
  await pay()
  await pay({ paymentId: "test", env: "test", status: "rejected" })
  await pay({ paymentId: "another-company", organizationId: other, status: "rejected" })
  const expected = [{ status: "approved", amountCents: 5990, paymentId: "ok", at: now - day }]
  expect(await history()).toEqual(expected)
  expect((await admin.query(api.billing.overview, { company: org })).payments).toMatchObject(
    expected,
  )
  for (const company of ["", "invalid-id", "x".repeat(500)]) {
    expect(await admin.query(api.billing.overview, { company })).toMatchObject({
      companies: [],
      payments: [],
      coupons: [],
    })
  }
  await expect(ordinary.query(api.billing.overview, { company: org })).rejects.toThrow()
  await expect(ordinary.query(api.billing.overview, { couponsOnly: true })).rejects.toThrow()
})
it("abre exatamente a empresa solicitada mesmo fora das primeiras 150", async () => {
  const { admin, org } = await setup("hunter", 155)
  const result = await admin.query(api.billing.overview, { company: org })
  expect(result.companies).toMatchObject([{ organizationId: org }])
  expect(result.partial).toBe(false)
})
