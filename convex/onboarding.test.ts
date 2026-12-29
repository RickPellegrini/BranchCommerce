/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest"
import schema from "./schema"
import { api, internal } from "./_generated/api"
import { day, prices, plusMonths, type Plan } from "./billingAccess"
import { onboardingComplete } from "./onboarding"

const modules = import.meta.glob("./**/*.ts")
const now = Date.parse("2027-01-01T02:59:00Z")
const issuer = "https://auth.example.test"
const identity = (subject: string, email = subject + "@example.test") => ({
  subject,
  issuer,
  email,
  emailVerified: true,
})
const env = {
  MP_BILLING_ENV: "test",
  MP_BILLING_ACCESS_TOKEN: "fixture",
  MP_BILLING_WEBHOOK_SECRET: "fixture",
  MP_BILLING_COLLECTOR_ID: "123",
  APP_URL: "https://example.test",
  BRANCH_BILLING_MODE: "pilot",
  BRANCH_ONBOARDING_TRIAL_ENABLED: "false",
  ONBOARDING_EMAIL_ENABLED: "false",
  ONBOARDING_WHATSAPP: "+55 (11) 90000-0000",
  ONBOARDING_MATERIALS_URL: "https://example.test/materiais",
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(Error("Acesso externo indevido")))
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
async function setup() {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity(identity("owner"))
  const other = t.withIdentity(identity("other"))
  const admin = t.withIdentity(identity("root", "ricardo@branchcommercehub.com"))
  const organizationId = await owner.mutation(api.organizations.createOwned, {
    name: "Loja A",
    profile: { name: " Jo ", experience: " Começando ", selected: "gestao" },
  })
  const second = await other.mutation(api.organizations.createOwned, { name: "Loja B" })
  await t.run((ctx) =>
    ctx.db.insert("platformOwner", { authUserId: issuer + "|root", boundAt: now }),
  )
  vi.stubEnv("BRANCH_BILLING_ORG_IDS", organizationId + "," + second)
  const org = { organizationId }
  const mine = () => owner.query(api.onboarding.mine, org)
  const bill = () => owner.query(api.billing.mine, org)
  const stats = async () =>
    (await admin.query(api.billing.overview, {})).companies.find(
      (c) => c.organizationId === organizationId,
    )?.onboarding
  const grant = (plan: "gestao" | "hunter" | null) =>
    admin.mutation(api.billing.grant, {
      ...org,
      plan,
      reason: "Teste local",
      until: Date.now() + day,
    })
  const step = (step: string, action: "done" | "skip" | "undo" = "done") =>
    owner.mutation(api.onboarding.update, { ...org, step, action })
  const date = (requestedDate: string) =>
    owner.mutation(api.onboarding.update, { ...org, requestedDate })
  const complete = () => t.run((ctx) => onboardingComplete(ctx, organizationId))
  let serial = 100
  async function reserve(plan: Plan) {
    const reference = "reference-" + ++serial,
      providerId = "provider-" + serial
    await owner.mutation(internal.billing.reserve, { ...org, plan, reference })
    await t.mutation(internal.billing.finish, {
      reference,
      result: { providerId, url: "https://www.mercadopago.com.br/checkout/example" },
    })
    return {
      reference,
      providerId,
      paymentId: String(serial),
      status: "approved" as const,
      amountCents: prices[plan],
      updatedAt: Date.now(),
      approvedAt: Date.now(),
      ...(plan === "mentoria" ? {} : { cycleAt: Date.now() }),
    }
  }
  async function pay(plan: Plan) {
    const payment = await reserve(plan)
    expect(await t.mutation(internal.billing.recordPayment, payment)).toBe(true)
    return payment
  }
  return {
    t,
    owner,
    other,
    admin,
    org,
    second,
    mine,
    bill,
    stats,
    grant,
    step,
    date,
    complete,
    reserve,
    pay,
  }
}
describe("Cadastro e acesso à jornada", () => {
  it("sinaliza conclusão pendente apenas uma vez por etapa e plano da empresa ativa", async () => {
    const { owner, grant, step } = await setup()
    const current = async (hunterStep: "simulation" | "extension") => {
      const c = await owner.query(api.organizations.getCurrent, { hunterStep })
      return !!(c && "hunterSetup" in c && c.hunterSetup)
    }
    expect(await current("simulation")).toBe(false)
    await grant("hunter")
    expect(await current("extension")).toBe(true)
    await step("extension")
    expect(await current("extension")).toBe(false)
    expect(await current("simulation")).toBe(true)
    await step("simulation")
    expect(await current("simulation")).toBe(false)
    await grant("gestao")
    expect(await current("extension")).toBe(true)
    expect(await current("simulation")).toBe(false)
  })
  it("valida o cadastro antes de gravar e não libera módulos pelo plano escolhido", async () => {
    const { t, bill, mine, stats, step } = await setup()
    const visitor = t.withIdentity(identity("visitor"))
    const name = "Loja C"
    await expect(
      visitor.mutation(api.organizations.createOwned, {
        name,
        profile: { name: "   ", experience: "abc" },
      }),
    ).rejects.toThrow()
    await expect(
      visitor.mutation(api.organizations.createOwned, {
        name,
        profile: { name: "Jo", experience: "x".repeat(101) },
      }),
    ).rejects.toThrow()
    await expect(
      visitor.mutation(api.organizations.createOwned, {
        name,
        logoDataUrl: "data:image/svg+xml;base64,AA==",
      }),
    ).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.query("organizations").take(10))).toHaveLength(2)
    expect(await bill()).toMatchObject({ selected: "gestao", hunter: false, gestao: false })
    expect(await mine()).toBeNull()
    await expect(step("tour")).rejects.toThrow()
    expect(await stats()).toMatchObject({
      name: "Jo",
      experience: "Começando",
      paid: false,
      percent: null,
      tracking: false,
    })
  })
  it("restringe acesso e alteração ao proprietário ativo e as métricas à administração da plataforma", async () => {
    const { t, org, other, owner, grant, mine } = await setup()
    await grant("gestao")
    await expect(t.query(api.onboarding.mine, org)).rejects.toThrow()
    await expect(other.query(api.onboarding.mine, org)).rejects.toThrow()
    await expect(
      other.mutation(api.onboarding.update, { ...org, collapsed: true }),
    ).rejects.toThrow()
    await expect(other.mutation(api.onboarding.visit, { ...org, product: true })).rejects.toThrow()
    await expect(owner.query(api.billing.overview, {})).rejects.toThrow()
    const member = t.withIdentity(identity("member"))
    await t.run((ctx) =>
      ctx.db.insert("organizationMembers", {
        ...org,
        role: "admin",
        authUserId: issuer + "|member",
        status: "active",
        createdAt: now,
        updatedAt: now,
      }),
    )
    await expect(member.query(api.onboarding.mine, org)).rejects.toThrow()
    await expect(
      member.mutation(api.onboarding.update, { ...org, step: "tax", action: "done" }),
    ).rejects.toThrow()
    expect(await mine()).toMatchObject({ collapsed: false, done: [] })
    vi.stubEnv("BRANCH_ORGANIZATION_ID", org.organizationId)
    expect(await mine()).toBeNull()
  })
  it("separa visita de uso real e limita atualizações para a mesma visita", async () => {
    const { org, owner, grant, stats } = await setup()
    const visit = () => owner.mutation(api.onboarding.visit, { ...org, product: true })
    await visit()
    expect(await stats()).toMatchObject({ firstUseAt: null, lastSeen: now, tracking: true })
    await grant("hunter")
    vi.setSystemTime(now + 1000)
    await visit()
    vi.setSystemTime(now + 3000)
    await visit()
    expect(await stats()).toMatchObject({ firstUseAt: now + 1000, lastSeen: now + 1000 })
    vi.setSystemTime(now + 16 * 60000)
    await visit()
    expect(await stats()).toMatchObject({ firstUseAt: now + 1000, lastSeen: now + 16 * 60000 })
  })
  it("desativa a avaliação por padrão e concede só uma semana por usuário elegível", async () => {
    const { t, bill, org, owner, mine } = await setup()
    const trial = () => owner.mutation(api.billing.startTrial, org)
    expect((await bill()).trialAvailable).toBe(false)
    await expect(trial()).rejects.toThrow()
    vi.stubEnv("BRANCH_ONBOARDING_TRIAL_ENABLED", "true")
    expect((await bill()).trialAvailable).toBe(true)
    await expect(
      t
        .withIdentity({ ...identity("owner"), emailVerified: false })
        .mutation(api.billing.startTrial, org),
    ).rejects.toThrow()
    await trial()
    expect(await bill()).toMatchObject({
      trialAvailable: false,
      gestao: true,
      hunter: true,
      renewing: false,
      until: now + 7 * day,
    })
    expect(await mine()).toMatchObject({ plan: "gestao" })
    await expect(trial()).rejects.toThrow()
    vi.setSystemTime(now + 7 * day)
    expect(await mine()).toBeNull()
    await expect(trial()).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.query("onboardingTrials").take(3))).toHaveLength(1)
    expect(await t.run((ctx) => ctx.db.query("billingGrants").take(3))).toHaveLength(1)
    expect(await t.run((ctx) => ctx.db.query("billingPayments").take(3))).toHaveLength(0)
  })
})
describe("Progresso por empresa e plano", () => {
  it("preserva o progresso dos planos recorrentes sem misturar etapas ou permitir confirmações indevidas", async () => {
    const { owner, org, grant, mine, stats, step, date } = await setup()
    await grant("hunter")
    await expect(step("connect")).rejects.toThrow()
    await expect(step("extension", "skip")).rejects.toThrow()
    await expect(step("tour")).rejects.toThrow()
    await expect(date("2027-01-02")).rejects.toThrow()
    await step("extension")
    await step("extension")
    await step("costs", "skip")
    expect(await stats()).toMatchObject({ percent: 50 })
    await step("costs", "undo")
    await owner.mutation(api.onboarding.update, { ...org, collapsed: true })
    await grant("gestao")
    expect(await mine()).toMatchObject({ plan: "gestao", done: [], skipped: [], collapsed: false })
    await step("tour")
    await grant("hunter")
    expect(await mine()).toMatchObject({
      plan: "hunter",
      done: ["extension"],
      skipped: [],
      collapsed: true,
    })
    await grant(null)
    expect(await mine()).toBeNull()
  })
  it("reconhece dados reais da empresa certa, ignora cartão arquivado e não duplica etapas puladas", async () => {
    const { t, org, second, other, admin, grant, mine, step, stats, complete } = await setup()
    await grant("gestao")
    await admin.mutation(api.billing.grant, {
      organizationId: second,
      plan: "gestao",
      reason: "Teste local",
      until: now + day,
    })
    await step("costs", "skip")
    const connection = await t.run(async (ctx) => {
      const appUserId = issuer + "|owner",
        updatedAt = now,
        createdAt = now,
        validFrom = "2026-12-30"
      const member = await ctx.db
        .query("organizationMembers")
        .withIndex("by_organization", (q) => q.eq("organizationId", org.organizationId))
        .first()
      const card = {
        ...org,
        holder: appUserId,
        holderName: "Jo",
        memberId: member!._id,
        ownership: "business" as const,
        payer: "company" as const,
        mixed: false,
        closes: 15,
        due: 21,
        account: "Conta",
        updatedAt,
      }
      await ctx.db.insert("paymentCards", { ...card, alias: "Antigo", archived: true })
      await ctx.db.insert("paymentCards", { ...card, alias: "Novo", archived: false })
      await ctx.db.insert("marketplaceCostDefaults", {
        ...org,
        packaging: 1,
        taxRate: 0,
        validFrom,
        updatedAt,
      })
      await ctx.db.insert("stockProducts", {
        ...org,
        userId: appUserId,
        name: "Produto",
        sku: "abc",
        category: "Outro",
        quantity: 2,
        minStock: 0,
        unitCost: 5,
        createdAt,
        updatedAt,
      })
      await ctx.db.insert("productCostVersions", {
        ...org,
        itemId: "abc",
        unitCost: 5,
        validFrom,
        updatedAt,
      })
      await ctx.db.insert("externalSyncStatus", {
        ...org,
        appUserId,
        provider: "all",
        status: "success",
        updatedAt,
        lastSuccessAt: now,
      })
      return ctx.db.insert("mercadoLivreAccounts", {
        ...org,
        appUserId,
        mlUserId: "1",
        accessToken: "fixture",
        refreshToken: "fixture",
        expiresIn: 3600,
        expiresAt: now + 3600000,
        createdAt,
        updatedAt,
      })
    })
    expect(await other.query(api.onboarding.mine, { organizationId: second })).toMatchObject({
      done: [],
      skipped: [],
    })
    expect((await mine())?.done.sort()).toEqual([
      "connect",
      "costs",
      "finance",
      "stock",
      "sync",
      "tax",
    ])
    expect(await mine()).toMatchObject({ skipped: [] })
    expect(await stats()).toMatchObject({ percent: 75 })
    await step("tour")
    await step("extension", "skip")
    expect(await complete()).toBe(true)
    await t.run((ctx) => ctx.db.delete(connection))
    expect(await complete()).toBe(false)
    expect((await mine())?.done).not.toContain("sync")
  })
  it("aguarda aprovação, conserva etapas na renovação e revoga o acesso com estorno", async () => {
    const { t, reserve, stats, mine, step } = await setup()
    const p = await reserve("hunter")
    expect(await mine()).toBeNull()
    await t.mutation(internal.billing.recordPayment, p)
    expect(await stats()).toMatchObject({ paid: true, percent: 0 })
    await step("simulation")
    const renewal = plusMonths(now, 1)
    vi.setSystemTime(renewal)
    expect(await mine()).toBeNull()
    const next = {
      ...p,
      paymentId: "201",
      cycleAt: renewal,
      approvedAt: renewal,
      updatedAt: renewal,
    }
    expect(await t.mutation(internal.billing.recordPayment, next)).toBe(true)
    expect(await mine()).toMatchObject({ done: ["simulation"], plan: "hunter" })
    await t.mutation(internal.billing.recordPayment, {
      ...next,
      status: "refunded",
      updatedAt: renewal + 1,
    })
    expect(await mine()).toBeNull()
  })
})
describe("Da compra da mentoria ao início combinado", () => {
  it("mantém materiais protegidos até a data confirmada e rejeita dados fora dos limites", async () => {
    const { org, owner, admin, pay, mine, step, date, stats } = await setup()
    await pay("mentoria")
    expect(await mine()).toMatchObject({
      plan: "mentoria",
      active: false,
      materialUrl: null,
      whatsapp: "5511900000000",
    })
    for (const id of ["profile", "meeting", "connect", "materials", "setup"])
      await expect(step(id)).rejects.toThrow()
    const profile = { experience: " Novo ", goal: " Vender ", budget: "" }
    for (const invalid of [
      { experience: " " },
      { experience: "x".repeat(101) },
      { goal: " " },
      { goal: "x".repeat(501) },
      { budget: "x".repeat(81) },
    ]) {
      await expect(
        owner.mutation(api.onboarding.update, { ...org, profile: { ...profile, ...invalid } }),
      ).rejects.toThrow()
    }
    await owner.mutation(api.onboarding.update, { ...org, profile })
    for (const invalid of ["", "2026-12-31", "2027-02-29", "2027-06-30", "2027-01-01T10:00Z"])
      await expect(date(invalid)).rejects.toThrow()
    await date("2027-01-01")
    await date("2027-06-29")
    expect(await mine()).toMatchObject({
      requestedDate: "2027-06-29",
      goal: "Vender",
      experience: "Novo",
      done: ["profile"],
    })
    expect(await stats()).toMatchObject({
      paid: true,
      percent: 17,
      goal: "Vender",
      requestedDate: "2027-06-29",
    })
    const startsAt = now + day
    await expect(owner.mutation(api.billing.schedule, { ...org, startsAt })).rejects.toThrow()
    await admin.mutation(api.billing.schedule, { ...org, startsAt })
    await expect(date("2027-01-04")).rejects.toThrow()
    expect(await mine()).toMatchObject({
      active: false,
      startsAt,
      done: ["profile", "meeting"],
      materialUrl: null,
    })
    vi.setSystemTime(startsAt)
    expect(await mine()).toMatchObject({
      active: true,
      until: plusMonths(startsAt, 3),
      materialUrl: env.ONBOARDING_MATERIALS_URL,
    })
    await step("setup")
    await step("materials")
    vi.stubEnv("ONBOARDING_MATERIALS_URL", "javascript:void(0)")
    expect((await mine())?.materialUrl).toBeNull()
  })
  it("separa nova mentoria por contrato e não reutiliza a data pedida anteriormente", async () => {
    const { org, owner, admin, pay, mine, step, date } = await setup()
    await pay("mentoria")
    await step("program")
    await owner.mutation(api.onboarding.update, {
      ...org,
      profile: { experience: "Novo", goal: "Vender", budget: "1000" },
    })
    await date("2027-01-05")
    await admin.mutation(api.billing.schedule, { ...org, startsAt: now })
    vi.setSystemTime(plusMonths(now, 3) + day)
    expect(await mine()).toBeNull()
    await pay("mentoria")
    expect(await mine()).toMatchObject({
      requestedDate: "",
      goal: "",
      budget: "",
      startsAt: null,
      active: false,
      done: [],
    })
  })
})
