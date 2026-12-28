/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest"
import { api, internal } from "./_generated/api"
import schema from "./schema"
import { day, plusMonths } from "./billingAccess"

const modules = import.meta.glob("./**/*.ts")
const identity = (subject: string, email = subject + "@example.test") => ({
  subject,
  email,
  issuer: "https://auth.example.test",
  emailVerified: true,
})
const now = Date.parse("2026-12-28T14:30:00-03:00")
const mock = vi.fn<typeof fetch>()
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  vi.stubEnv("MP_BILLING_ENV", "test")
  vi.stubEnv("MP_BILLING_ACCESS_TOKEN", "fixture")
  vi.stubEnv("MP_BILLING_WEBHOOK_SECRET", "fixture")
  vi.stubEnv("MP_BILLING_COLLECTOR_ID", "123")
  vi.stubEnv("BRANCH_BILLING_MODE", "pilot")
  vi.stubEnv("APP_URL", "https://example.test")
  vi.stubGlobal("fetch", mock)
  mock.mockReset().mockImplementation(async (url, params) => {
    const body = JSON.parse(String(params?.body))
    const id = String(url).endsWith("preapproval") ? "monthly" : "once"
    return Response.json({
      id,
      external_reference: body.external_reference,
      collector_id: 123,
      status: "pending",
      init_point: "https://www.mercadopago.com.br/checkout/" + id,
    })
  })
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
async function setup() {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity(identity("a"))
  const other = t.withIdentity(identity("b"))
  const id = await owner.mutation(api.organizations.createOwned, { name: "Empresa A" })
  const second = await other.mutation(api.organizations.createOwned, { name: "Empresa B" })
  const admin = t.withIdentity(identity("root", "ricardo@branchcommercehub.com"))
  await t.run((ctx) =>
    ctx.db.insert("platformOwner", { authUserId: "https://auth.example.test|root", boundAt: now }),
  )
  vi.stubEnv("BRANCH_BILLING_ORG_IDS", id + "," + second)
  const org = { organizationId: id }
  const mine = () => owner.query(api.billing.mine, org)
  const start = async (plan: "hunter" | "gestao" | "mentoria" = "hunter", coupon?: string) => {
    await owner.action(api.billing.checkout, { ...org, plan, coupon })
    const c = await t.run((ctx) => ctx.db.query("billingContracts").order("desc").first())
    return {
      reference: c!.reference,
      providerId: c!.providerId!,
      amountCents: c!.amountCents,
      paymentId: "1001",
      status: "approved" as const,
      updatedAt: now,
      approvedAt: now,
      ...(plan === "mentoria" ? {} : { cycleAt: now }),
    }
  }
  return { t, owner, other, org, admin, second, mine, start }
}
describe("Acesso pago por organização", () => {
  it("separa administração, empresa interna e piloto, exige e-mail verificado", async () => {
    const { t, other, org, owner, mine } = await setup()
    await expect(other.query(api.billing.mine, org)).rejects.toThrow()
    await expect(other.action(api.billing.checkout, { ...org, plan: "hunter" })).rejects.toThrow()
    await expect(owner.query(api.billing.overview, {})).rejects.toThrow()
    await expect(
      t
        .withIdentity({ ...identity("a"), emailVerified: false })
        .action(api.billing.checkout, { ...org, plan: "hunter" }),
    ).rejects.toThrow()
    vi.stubEnv("BRANCH_ORGANIZATION_ID", org.organizationId)
    expect(await mine()).toMatchObject({
      status: "internal",
      hunter: true,
      gestao: true,
      ready: false,
    })
    await expect(owner.action(api.billing.checkout, { ...org, plan: "hunter" })).rejects.toThrow()
    expect(mock).not.toHaveBeenCalled()
  })
  it("um POST por empresa, sem somar meses por repetição da confirmação", async () => {
    const { t, owner, org, start, mine } = await setup()
    const p = await start()
    await owner.action(api.billing.checkout, { ...org, plan: "hunter" })
    await expect(owner.action(api.billing.checkout, { ...org, plan: "gestao" })).rejects.toThrow()
    expect(mock).toHaveBeenCalledTimes(1)
    expect(await mine()).toMatchObject({ hunter: false, status: "pending", amountCents: 1990 })
    await t.mutation(internal.billing.recordSubscription, {
      reference: p.reference,
      providerId: p.providerId,
      status: "authorized",
      updatedAt: now,
    })
    expect((await mine()).hunter).toBe(false)
    for (const wrong of [
      { providerId: "unknown" },
      { amountCents: 1 },
      { cycleAt: undefined },
      { approvedAt: undefined },
    ])
      expect(await t.mutation(internal.billing.recordPayment, { ...p, ...wrong })).toBe(false)
    for (let i = 0; i < 3; i++) await t.mutation(internal.billing.recordPayment, p)
    const m = await mine()
    expect(m).toMatchObject({
      hunter: true,
      gestao: false,
      status: "active",
      until: plusMonths(now, 1),
    })
    expect(m.payments).toHaveLength(1)
  })
  it("termina no aniversário após cancelamento e impede restauração por notificação atrasada", async () => {
    const { t, start, mine, org, owner } = await setup()
    const p = await start("gestao")
    await t.mutation(internal.billing.recordPayment, p)
    const sub = { id: p.providerId, collector_id: 123, external_reference: p.reference }
    mock
      .mockResolvedValueOnce(Response.json({ ...sub, status: "authorized" }))
      .mockResolvedValueOnce(Response.json({ ...sub, status: "cancelled" }))
    expect(await owner.action(api.billing.cancel, org)).toBe(true)
    await t.mutation(internal.billing.recordSubscription, {
      reference: p.reference,
      providerId: p.providerId,
      status: "authorized",
      updatedAt: now + 1,
    })
    expect(await mine()).toMatchObject({
      status: "cancelled",
      gestao: true,
      renewing: false,
      blocked: true,
    })
    vi.setSystemTime(plusMonths(now, 1))
    expect(await mine()).toMatchObject({ gestao: false, hunter: false, blocked: false })
  })
  it("distingue recusa na renovação, recuperação do pagamento e estorno tardio", async () => {
    const { t, start, mine } = await setup()
    const p = await start("gestao")
    await t.mutation(internal.billing.recordPayment, p)
    const next = plusMonths(now, 1)
    vi.setSystemTime(next)
    const p2 = { ...p, paymentId: "1002", cycleAt: next, updatedAt: next, approvedAt: undefined }
    await t.mutation(internal.billing.recordPayment, { ...p2, status: "rejected" })
    expect(await mine()).toMatchObject({ status: "late", gestao: false })
    vi.setSystemTime(next + day)
    await t.mutation(internal.billing.recordPayment, {
      ...p2,
      approvedAt: next + day,
      updatedAt: next + day,
    })
    await t.mutation(internal.billing.recordPayment, {
      ...p,
      status: "refunded",
      updatedAt: next + day,
    })
    expect(await mine()).toMatchObject({
      status: "active",
      until: plusMonths(next, 1),
      gestao: true,
    })
    await t.mutation(internal.billing.recordPayment, {
      ...p2,
      status: "charged_back",
      updatedAt: next + day,
    })
    await t.mutation(internal.billing.recordPayment, {
      ...p2,
      approvedAt: next,
      updatedAt: next + day + 1,
    })
    expect((await mine()).gestao).toBe(false)
  })
  it("agenda compra única com cupom só após aprovação, expira sem renovar", async () => {
    const { t, admin, owner, org, start, mine } = await setup()
    await admin.mutation(api.billing.coupon, { code: "MENTOR", percent: 10, until: now + day })
    await expect(start("hunter", "MENTOR")).rejects.toThrow()
    const p = await start("mentoria", "mentor")
    expect(p.amountCents).toBe(67500)
    const schedule = { ...org, startsAt: now + day }
    await expect(admin.mutation(api.billing.schedule, schedule)).rejects.toThrow()
    await t.mutation(internal.billing.recordPayment, p)
    expect(await mine()).toMatchObject({ status: "scheduled", gestao: false, renewing: false })
    await expect(owner.mutation(api.billing.schedule, schedule)).rejects.toThrow()
    await admin.mutation(api.billing.schedule, schedule)
    await expect(admin.mutation(api.billing.schedule, schedule)).rejects.toThrow()
    vi.setSystemTime(schedule.startsAt)
    expect(await mine()).toMatchObject({ status: "active", gestao: true, renewing: false })
    vi.setSystemTime(plusMonths(schedule.startsAt, 3))
    expect(await mine()).toMatchObject({
      status: "expired",
      hunter: false,
      gestao: false,
      blocked: false,
    })
    expect(mock).toHaveBeenCalledTimes(1)
  })
  it("restringe e mantém histórico de concessões sem misturar ambientes", async () => {
    const { t, admin, owner, org, mine } = await setup()
    const grant = { ...org, plan: "hunter" as const, until: now + day, reason: "Piloto controlado" }
    await expect(owner.mutation(api.billing.grant, grant)).rejects.toThrow()
    await admin.mutation(api.billing.grant, grant)
    expect(await mine()).toMatchObject({ status: "granted", gestao: false, hunter: true })
    vi.stubEnv("MP_BILLING_ENV", "live")
    expect((await mine()).hunter).toBe(false)
    vi.stubEnv("MP_BILLING_ENV", "test")
    await admin.mutation(api.billing.grant, { ...grant, plan: null, until: 0 })
    expect((await mine()).hunter).toBe(false)
    expect(await t.run((ctx) => ctx.db.query("billingGrants").take(5))).toHaveLength(2)
    expect((await admin.query(api.billing.overview, {})).companies).toHaveLength(2)
  })
  it("libera nova tentativa apenas com rejeição definitiva e retém resposta ambígua", async () => {
    const { start, mine } = await setup()
    mock
      .mockResolvedValueOnce(new Response(null, { status: 400 }))
      .mockRejectedValueOnce(new Error("timeout"))
    await expect(start()).rejects.toThrow()
    expect((await mine()).blocked).toBe(false)
    await expect(start()).rejects.toThrow()
    expect(await mine()).toMatchObject({ status: "review", blocked: true, hunter: false })
    await expect(start()).rejects.toThrow()
    expect(mock).toHaveBeenCalledTimes(2)
  })
  it("separa duas cobranças com IDs diferentes para o mesmo ciclo e mantém a segunda em análise", async () => {
    const { t, start, mine } = await setup()
    const p = await start()
    await t.mutation(internal.billing.recordPayment, p)
    await t.mutation(internal.billing.recordPayment, { ...p, paymentId: "2001" })
    const state = await mine()
    expect(state.status).toBe("review")
    expect(state.payments.filter((x) => x.status === "approved")).toHaveLength(1)
    await t.mutation(internal.billing.recordPayment, {
      ...p,
      status: "refunded",
      updatedAt: now + 1,
    })
    expect((await mine()).hunter).toBe(false)
  })
  it("identifica uma aprovação atrasada da mentoria anterior sem liberar o contrato novo", async () => {
    const { t, start, mine } = await setup()
    const p = await start("mentoria")
    await t.mutation(internal.billing.recordPayment, {
      ...p,
      status: "rejected",
      approvedAt: undefined,
    })
    vi.setSystemTime(now + day + 1)
    await start("hunter")
    await t.mutation(internal.billing.recordPayment, {
      ...p,
      updatedAt: Date.now(),
      approvedAt: Date.now(),
    })
    expect(await mine()).toMatchObject({ status: "review", hunter: false, blocked: true })
  })
  it("preserva o dia local na passagem de mês curto em São Paulo", () => {
    expect(new Date(plusMonths(Date.parse("2028-02-01T01:30:00Z"), 1)).toISOString()).toBe(
      "2028-03-01T01:30:00.000Z",
    )
  })
})
