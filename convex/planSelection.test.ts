/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import { prices, type Plan } from "./billingAccess"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const plans = ["hunter", "gestao", "mentoria"] as const
const issuer = "https://auth.example.test"
const identity = (subject: string) => ({
  issuer,
  subject,
  email: subject + "@example.test",
  emailVerified: true,
})
// Synthetic issuer and subject, with the same allowlist literal used in tenantIsolation.test.ts.
const platformIdentity = {
  ...identity("user_platformFixture"),
  email: "ricardo@branchcommercehub.com",
}
const start = Date.parse("2027-01-31T14:30:00-03:00")
const monthEnd = Date.parse("2027-02-28T14:30:00-03:00")
const materialUrl = "https://example.test/aulas"
const locked = { hunter: false, gestao: false, enforced: true }
const gateway = vi.fn<typeof fetch>()

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(start)
  for (const [name, value] of Object.entries({
    BRANCH_BILLING_MODE: "pilot",
    MP_BILLING_ENV: "test",
    MP_BILLING_ACCESS_TOKEN: "fixture-only",
    MP_BILLING_COLLECTOR_ID: "321",
    MP_BILLING_WEBHOOK_SECRET: "fixture-only",
    APP_URL: "https://example.test",
    BRANCH_ORGANIZATION_ID: "",
    BRANCH_ONBOARDING_TRIAL_ENABLED: "false",
    ONBOARDING_EMAIL_ENABLED: "false",
    ONBOARDING_MATERIALS_URL: materialUrl,
    ONBOARDING_WHATSAPP: "5511900000000",
  }))
    vi.stubEnv(name, value)
  // No network fallback. A missing stub must never reach the provider.
  gateway.mockReset().mockRejectedValue(new Error("Requisição sem resposta simulada."))
  vi.stubGlobal("fetch", gateway)
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function setup(selected: Plan) {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity(identity("alfa"))
  const other = t.withIdentity(identity("beta"))
  const profile = { name: "Aluno", experience: "Iniciante", selected }
  const org = {
    organizationId: await owner.mutation(api.organizations.createOwned, {
      name: "Loja Alfa",
      profile,
    }),
  }
  const second = {
    organizationId: await other.mutation(api.organizations.createOwned, {
      name: "Loja Beta",
      profile,
    }),
  }
  vi.stubEnv("BRANCH_BILLING_ORG_IDS", [org.organizationId, second.organizationId].join(","))
  const mine = () => owner.query(api.billing.mine, org)
  const access = () => owner.query(api.billing.access, org)
  const journey = () => owner.query(api.onboarding.mine, org)
  // Simulate the preference changing independently from a contract, only in memory.
  async function prefer(plan: Plan) {
    await t.run(async (ctx) => {
      const current = await ctx.db
        .query("onboardingProfiles")
        .withIndex("by_organization", (q) => q.eq("organizationId", org.organizationId))
        .unique()
      if (!current) throw new Error("Perfil de teste ausente.")
      await ctx.db.patch(current._id, { selected: plan })
    })
  }
  async function checkout(plan: Plan) {
    const providerId = "fixture-" + plan
    const bodyUrl = "https://www.mercadopago.com.br/checkout/" + providerId
    gateway.mockImplementationOnce(async (_, init) => {
      const body = JSON.parse(String(init?.body)) as { external_reference: string }
      return Response.json({
        id: providerId,
        external_reference: body.external_reference,
        collector_id: 321,
        status: "pending",
        init_point: bodyUrl,
      })
    })
    expect(await owner.action(api.billing.checkout, { ...org, plan })).toEqual({ url: bodyUrl })
    const contract = await t.run((ctx) =>
      ctx.db
        .query("billingContracts")
        .withIndex("by_org", (q) => q.eq("env", "test").eq("organizationId", org.organizationId))
        .unique(),
    )
    if (!contract) throw new Error("Contrato de teste ausente.")
    expect(contract).toMatchObject({
      plan,
      amountCents: prices[plan],
      providerId,
      state: "pending",
    })
    const [url, init] = gateway.mock.calls[0]
    expect(init?.method).toBe("POST")
    const body: unknown = JSON.parse(String(init?.body))
    const amount = prices[plan] / 100
    const recurring = {
      frequency: 1,
      frequency_type: "months",
      currency_id: "BRL",
      transaction_amount: amount,
    }
    if (plan === "mentoria") {
      expect(String(url)).toMatch(/\/checkout\/preferences$/)
      expect(body).toMatchObject({
        external_reference: contract.reference,
        items: [{ id: plan, quantity: 1, currency_id: "BRL", unit_price: amount }],
      })
      expect(body).not.toHaveProperty("auto_recurring")
    } else {
      expect(String(url)).toMatch(/\/preapproval$/)
      expect(body).toMatchObject({
        external_reference: contract.reference,
        reason: plan === "hunter" ? "Branch Hunter" : "Branch Gestão",
        auto_recurring: recurring,
      })
    }
    const confirm = async (receivedCents: number) => {
      const timestamp = new Date(start).toISOString()
      const receipt = {
        id: 444,
        collector_id: 321,
        external_reference: contract.reference,
        status: "approved",
        date_approved: timestamp,
        date_last_updated: timestamp,
        transaction_amount: receivedCents / 100,
        currency_id: "BRL",
        live_mode: false,
      }
      const reply = (data: object) => gateway.mockResolvedValueOnce(Response.json(data))
      if (plan === "mentoria") {
        reply({ ...receipt, order: { id: 400 } })
        reply({
          id: 400,
          preference_id: providerId,
          external_reference: contract.reference,
          payments: [{ id: receipt.id }],
        })
        await t.action(internal.billingGateway.process, {
          topic: "payment",
          id: String(receipt.id),
          attempt: 3,
        })
      } else {
        reply({
          id: 333,
          preapproval_id: providerId,
          payment: { id: receipt.id, status: "approved" },
          currency_id: "BRL",
          transaction_amount: amount,
          debit_date: timestamp,
        })
        reply({
          id: providerId,
          external_reference: contract.reference,
          collector_id: 321,
          status: "authorized",
          auto_recurring: recurring,
          last_modified: timestamp,
        })
        reply(receipt)
        await t.action(internal.billingGateway.process, {
          topic: "subscription_authorized_payment",
          id: "333",
          attempt: 3,
        })
      }
    }
    return { confirm }
  }
  return { t, org, owner, other, second, mine, access, journey, prefer, checkout }
}

describe("Preferência de cadastro e acesso contratado", () => {
  it.each(plans)("selecionar %s não inicia cobrança, avaliação nem jornada", async (selected) => {
    vi.stubEnv("BRANCH_ONBOARDING_TRIAL_ENABLED", "true")
    const { t, owner, org, mine, journey, access } = await setup(selected)
    expect(await mine()).toMatchObject({
      ...locked,
      selected,
      plan: null,
      status: "none",
      trialAvailable: true,
      grantedUntil: null,
      amountCents: null,
      checkoutUrl: null,
      payments: [],
    })
    expect(await access()).toEqual(locked)
    expect((await owner.query(api.organizations.getCurrent, {}))?.access).toEqual(locked)
    expect(await journey()).toBeNull()
    await expect(owner.query(api.finance.getHunterFlexCost, org)).rejects.toThrow(/plano/)
    await expect(owner.query(api.cards.overview, org)).rejects.toThrow(/plano/)
    await expect(
      owner.mutation(api.onboarding.update, { ...org, collapsed: true }),
    ).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.query("billingContracts").first())).toBeNull()
    expect(await t.run((ctx) => ctx.db.query("onboardingTrials").first())).toBeNull()
    expect(gateway).not.toHaveBeenCalled()
  })

  it.each([
    { selected: "mentoria", plan: "hunter", changed: "gestao" },
    { selected: "gestao", plan: "hunter", changed: "mentoria" },
    { selected: "hunter", plan: "gestao", changed: "mentoria" },
    { selected: "mentoria", plan: "gestao", changed: "hunter" },
  ] as const)(
    "cobra $plan mesmo com preferência $selected, e alterar para $changed não altera o período",
    async ({ selected, plan, changed }) => {
      const { checkout, mine, prefer, owner, org, access, journey } = await setup(selected)
      const { confirm } = await checkout(plan)
      expect(await mine()).toMatchObject({
        ...locked,
        selected,
        plan,
        status: "pending",
        amountCents: prices[plan],
      })
      expect(await journey()).toBeNull()
      await confirm(prices[selected])
      expect(await mine()).toMatchObject({ ...locked, payments: [] })
      expect(await journey()).toBeNull()
      await confirm(prices[plan])
      const expected = { enforced: true, hunter: true, gestao: plan === "gestao" }
      expect(await access()).toEqual(expected)
      await prefer(changed)
      await confirm(prices[plan])
      expect(await mine()).toMatchObject({
        ...expected,
        selected: changed,
        plan,
        status: "active",
        amountCents: prices[plan],
        startsAt: start,
        until: monthEnd,
        payments: [{ status: "approved", amountCents: prices[plan] }],
      })
      expect(await journey()).toMatchObject({
        plan,
        active: true,
        materialUrl: null,
        whatsapp: null,
      })
      expect((await owner.query(api.organizations.getCurrent, {}))?.access).toEqual(expected)
      await owner.query(api.finance.getHunterFlexCost, org)
      if (plan === "gestao") await owner.query(api.cards.overview, org)
      else await expect(owner.query(api.cards.overview, org)).rejects.toThrow(/plano/)
      await expect(owner.action(api.billing.checkout, { ...org, plan: changed })).rejects.toThrow()
      expect(gateway.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1)
      vi.setSystemTime(monthEnd - 1)
      expect(await access()).toEqual(expected)
      vi.setSystemTime(monthEnd)
      expect(await access()).toEqual(locked)
      expect(await mine()).toMatchObject({ status: "late", selected: changed, plan })
      expect(await journey()).toBeNull()
      await expect(owner.query(api.finance.getHunterFlexCost, org)).rejects.toThrow(/plano/)
    },
  )

  it("mentoria confirmada aguarda agendamento e expira sem trocar para a preferência mensal", async () => {
    const { t, org, checkout, mine, access, journey, prefer } = await setup("hunter")
    const { confirm } = await checkout("mentoria")
    await prefer("gestao")
    await confirm(prices.gestao)
    expect(await access()).toEqual(locked)
    expect(await journey()).toBeNull()
    await confirm(prices.mentoria)
    expect(await mine()).toMatchObject({
      ...locked,
      selected: "gestao",
      plan: "mentoria",
      status: "scheduled",
      renewing: false,
      amountCents: prices.mentoria,
    })
    expect(await journey()).toMatchObject({ plan: "mentoria", active: false, materialUrl: null })
    const startsAt = Date.parse("2027-02-01T12:00:00-03:00")
    const until = Date.parse("2027-05-01T12:00:00-03:00")
    const admin = t.withIdentity(platformIdentity)
    await admin.mutation(api.platformOrganizations.activateOwner, {})
    await admin.mutation(api.billing.schedule, { ...org, startsAt })
    expect(await mine()).toMatchObject({ ...locked, startsAt, until, status: "scheduled" })
    vi.setSystemTime(startsAt)
    await prefer("hunter")
    expect(await access()).toEqual({ hunter: true, gestao: true, enforced: true })
    expect(await journey()).toMatchObject({ plan: "mentoria", active: true, materialUrl })
    vi.setSystemTime(until)
    expect(await mine()).toMatchObject({
      ...locked,
      selected: "hunter",
      status: "expired",
      renewing: false,
      checkoutUrl: null,
    })
    expect(await journey()).toBeNull()
    expect(gateway.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1)
  })

  it("duas empresas com a mesma seleção permanecem isoladas antes e depois de pagar", async () => {
    const { owner, org, other, second, checkout, prefer, journey } = await setup("mentoria")
    const { confirm } = await checkout("gestao")
    await expect(other.query(api.billing.mine, org)).rejects.toThrow()
    await expect(other.action(api.billing.checkout, { ...org, plan: "gestao" })).rejects.toThrow()
    await confirm(prices.gestao)
    await prefer("hunter")
    await owner.mutation(api.onboarding.update, { ...org, step: "tour", action: "done" })
    expect((await journey())?.done).toContain("tour")
    await expect(other.query(api.onboarding.mine, org)).rejects.toThrow()
    await expect(other.query(api.billing.access, org)).rejects.toThrow()
    await expect(
      other.mutation(api.onboarding.update, { ...org, collapsed: true }),
    ).rejects.toThrow()
    await expect(owner.query(api.billing.mine, second)).rejects.toThrow()
    expect(await other.query(api.billing.mine, second)).toMatchObject({
      ...locked,
      selected: "mentoria",
      status: "none",
      payments: [],
    })
    expect(await other.query(api.onboarding.mine, second)).toBeNull()
    expect((await journey())?.collapsed).toBe(false)
  })
  it("o membro da empresa tem acesso contratado sem administrar a escolha ou ver a cobrança", async () => {
    const { t, org, checkout } = await setup("mentoria")
    const profile = identity("operador")
    const operator = t.withIdentity(profile)
    await t.run((ctx) =>
      ctx.db.insert("organizationMembers", {
        ...org,
        authUserId: issuer + "|" + profile.subject,
        role: "operator",
        status: "active",
        createdAt: start,
        updatedAt: start,
      }),
    )
    const { confirm } = await checkout("hunter")
    expect(await operator.query(api.billing.mine, org)).toMatchObject({
      ...locked,
      selected: null,
      canManage: false,
      checkoutUrl: null,
    })
    await expect(
      operator.action(api.billing.checkout, { ...org, plan: "hunter" }),
    ).rejects.toThrow()
    await confirm(prices.hunter)
    expect(await operator.query(api.billing.mine, org)).toMatchObject({
      selected: null,
      canManage: false,
      plan: "hunter",
      hunter: true,
      gestao: false,
      amountCents: null,
      payments: [],
    })
    await expect(operator.query(api.onboarding.mine, org)).rejects.toThrow()
    await expect(
      operator.mutation(api.onboarding.update, { ...org, collapsed: true }),
    ).rejects.toThrow()
    // A Hunter entitlement never adds the reports:view permission of a manager.
    await expect(operator.query(api.finance.getHunterFlexCost, org)).rejects.toThrow(/permissao/)
  })
})

describe("Acesso ao simulador de planos", () => {
  it("consultar o simulador não vincula o titular nem grava operações", async () => {
    const t = convexTest(schema, modules)
    const admin = t.withIdentity(platformIdentity)
    const state = () =>
      t.run(async (ctx) => ({
        binding: await ctx.db.query("platformOwner").unique(),
        companies: await ctx.db.query("organizations").first(),
        profiles: await ctx.db.query("onboardingProfiles").first(),
        trials: await ctx.db.query("onboardingTrials").first(),
        grants: await ctx.db.query("billingGrants").first(),
        contracts: await ctx.db.query("billingContracts").first(),
        payments: await ctx.db.query("billingPayments").first(),
        events: await ctx.db.query("billingEvents").first(),
        messages: await ctx.db.query("onboardingMailJobs").first(),
      }))
    const empty = await state()
    expect(empty.binding).toBeNull()
    await expect(t.query(api.platformOrganizations.canPractice, {})).rejects.toThrow()
    expect(await admin.query(api.platformOrganizations.canPractice, {})).toBe(false)
    expect(await state()).toEqual(empty)
    const id = await t.run((ctx) =>
      ctx.db.insert("platformOwner", {
        authUserId: issuer + "|" + platformIdentity.subject,
        boundAt: start,
      }),
    )
    const linked = await state()
    expect(linked.binding?._id).toBe(id)
    for (let i = 0; i < 2; i++)
      expect(await admin.query(api.platformOrganizations.canPractice, {})).toBe(true)
    for (const claims of [
      { ...platformIdentity, subject: "user_syntheticOther" },
      { ...platformIdentity, issuer: "https://another.example.test" },
      { ...platformIdentity, email: "other@example.test" },
      { ...platformIdentity, emailVerified: false },
      identity("ordinary"),
    ]) {
      expect(await t.withIdentity(claims).query(api.platformOrganizations.canPractice, {})).toBe(
        false,
      )
    }
    expect(await state()).toEqual(linked)
    expect(gateway).not.toHaveBeenCalled()
  })
  it("bloqueia empresas externas se o modo de cobrança estiver ausente em live", async () => {
    const { owner, org, other, second, access, journey, mine } = await setup("gestao")
    // Local configuration only. The stub rejects every outbound call.
    vi.stubEnv("BRANCH_BILLING_MODE", undefined)
    vi.stubEnv("MP_BILLING_ENV", "live")
    vi.stubEnv("CONVEX_CLOUD_URL", "https://example.test")
    vi.stubEnv("BRANCH_ORGANIZATION_ID", second.organizationId)
    expect(await access()).toEqual(locked)
    expect(await mine()).toMatchObject({ ...locked, ready: false, status: "review", blocked: true })
    expect(await journey()).toBeNull()
    await expect(owner.query(api.finance.getHunterFlexCost, org)).rejects.toThrow(/plano/)
    await expect(owner.query(api.cards.overview, org)).rejects.toThrow(/plano/)
    await expect(owner.action(api.billing.checkout, { ...org, plan: "gestao" })).rejects.toThrow()
    expect(await other.query(api.billing.access, second)).toEqual({
      hunter: true,
      gestao: true,
      enforced: false,
    })
    expect(gateway).not.toHaveBeenCalled()
  })
})
