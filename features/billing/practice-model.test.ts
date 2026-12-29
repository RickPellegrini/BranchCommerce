import { describe, expect, it } from "vitest"
import {
  initialPractice,
  paidPractice,
  practiceStep,
  type PracticeState,
} from "@/components/billing/practice-model"
import type { Plan } from "@/components/billing/shared"

const now = Date.parse("2027-01-31T22:40:00-03:00")
const anniversary = Date.parse("2027-02-28T22:40:00-03:00")
const company = { name: "Loja simulada", person: "Lia", experience: "Já vendo online" }
const plans = ["hunter", "gestao", "mentoria"] as const
const monthly = ["hunter", "gestao"] as const
const prices = { hunter: 1990, gestao: 5990, mentoria: 75000 }
type Action = Parameters<typeof practiceStep>[1]
type Command = Exclude<Action["type"], "created" | "order" | "update">
const act = (state: PracticeState, type: Command) => practiceStep(state, { type })
const edit = (state: PracticeState, change: Extract<Action, { type: "update" }>["change"]) =>
  practiceStep(state, { type: "update", change })
const order = (state: PracticeState, plan: Plan, coupon = "") =>
  practiceStep(state, { type: "order", plan, coupon })
const created = (plan: Plan) =>
  practiceStep(initialPractice(plan, now), { type: "created", company })
const locked = { hunter: false, gestao: false }
const profile = { experience: "Iniciante", goal: "Publicar o primeiro anúncio", budget: "R$ 900" }

describe("Simulador local de primeira compra", () => {
  it.each(plans)("separa a escolha %s, o cadastro, a análise e a aprovação", (plan) => {
    const initial = initialPractice(plan, now)
    expect(initial.screen).toBe("signup")
    expect(initial.billing).toMatchObject({
      ...locked,
      selected: plan,
      plan: null,
      status: "none",
      blocked: false,
      payments: [],
      checkoutUrl: null,
    })
    expect(order(initial, plan)).toBe(initial)
    expect(act(initial, "approve")).toBe(initial)
    const account = created(plan)
    expect(account.journey).toMatchObject({
      name: "Lia",
      experience: company.experience,
      active: false,
    })
    expect(act(account, "open")).toBe(account)
    const pending = order(account, plan)
    expect(pending.billing).toMatchObject({
      ...locked,
      plan,
      status: "pending",
      amountCents: prices[plan],
      blocked: true,
      checkoutUrl: null,
      payments: [],
    })
    expect(order(pending, "gestao")).toBe(pending)
    const review = act(pending, "review")
    expect(review.billing).toMatchObject({ ...locked, status: "review", renewing: false })
    expect(act(review, "open")).toBe(review)
    expect(edit(review, { collapsed: true })).toBe(review)
    const approved = act(review, "approve")
    expect(approved.billing.payments).toEqual([
      { paymentId: "Simulação 1", amountCents: prices[plan], status: "approved", at: now },
    ])
    expect(approved.billing.status).toBe(plan === "mentoria" ? "scheduled" : "active")
    expect(act(approved, "approve")).toBe(approved)
    expect(act(approved, "reject")).toBe(approved)
    expect(order(approved, "hunter")).toBe(approved)
    expect(pending.billing.payments).toEqual([])
  })

  it("usa o plano efetivamente comprado e limita o cupom à mentoria", () => {
    const initial = created("mentoria")
    const rejected = order(initial, "mentoria", "outro")
    expect(rejected.note).toContain("TESTE10")
    expect(rejected.billing).toEqual(initial.billing)
    expect(order(rejected, "mentoria", " teste10 ").billing.amountCents).toBe(67500)
    for (const plan of monthly) {
      const active = act(order(initial, plan, "TESTE10"), "approve")
      expect(active.billing).toMatchObject({
        selected: plan,
        plan,
        amountCents: prices[plan],
        gestao: plan === "gestao",
      })
      expect(active.journey.plan).toBe(plan)
    }
  })
  it.each(plans)("mantém o histórico de %s na recusa e não libera as ferramentas", (plan) => {
    const rejected = act(order(created(plan), plan), "reject")
    expect(rejected.billing).toMatchObject({
      ...locked,
      status: plan === "mentoria" ? "expired" : "late",
      payments: [{ status: "rejected", amountCents: prices[plan] }],
    })
    expect(act(rejected, "open")).toBe(rejected)
    expect(act(rejected, "renew")).toBe(rejected)
    const retry = plan === "mentoria" ? order(rejected, plan) : rejected
    const accepted = act(retry, "approve")
    expect(accepted.billing.payments.map((p) => p.status)).toEqual(["approved", "rejected"])
    expect(accepted.billing.status).toBe(plan === "mentoria" ? "scheduled" : "active")
  })
})

describe("Períodos pagos de Hunter e Gestão", () => {
  it.each(monthly)(
    "cancela %s antes da primeira cobrança sem gerar recibo ou cobertura",
    (plan) => {
      const pending = order(created(plan), plan)
      const cancelled = act(pending, "cancel")
      expect(cancelled.billing).toMatchObject({
        ...locked,
        blocked: false,
        status: "cancelled",
        renewing: false,
        payments: [],
      })
      expect(act(cancelled, "approve")).toBe(cancelled)
      expect(act(cancelled, "renew")).toBe(cancelled)
      expect(act(cancelled, "open")).toBe(cancelled)
      expect(order(cancelled, "mentoria").billing.status).toBe("pending")
    },
  )
  it.each(monthly)(
    "aplica os direitos de %s e renova no último dia do mês curto em São Paulo",
    (plan) => {
      const active = paidPractice(plan, now)
      expect(active.screen).toBe("journey")
      expect(active.billing).toMatchObject({
        hunter: true,
        gestao: plan === "gestao",
        status: "active",
        renewing: true,
        startsAt: now,
        until: anniversary,
      })
      expect(act(active, "schedule")).toBe(active)
      const renewed = act(active, "renew")
      expect(renewed.now).toBe(anniversary)
      expect(renewed.billing.until).toBe(Date.parse("2027-03-28T22:40:00-03:00"))
      expect(renewed.billing.payments.map((p) => [p.paymentId, p.at, p.amountCents])).toEqual([
        ["Simulação 2", anniversary, prices[plan]],
        ["Simulação 1", now, prices[plan]],
      ])
      expect(active.billing.payments).toHaveLength(1)
      expect(act(renewed, "subscription").screen).toBe("subscription")
    },
  )
  it.each(monthly)(
    "preserva %s até o fim pago depois de cancelar e só então permite trocar",
    (plan) => {
      const active = paidPractice(plan, now)
      const cancelled = act(active, "cancel")
      expect(cancelled.billing).toMatchObject({
        hunter: true,
        gestao: plan === "gestao",
        status: "cancelled",
        renewing: false,
        blocked: true,
        until: anniversary,
      })
      expect(act(cancelled, "cancel")).toBe(cancelled)
      expect(act(cancelled, "renew")).toBe(cancelled)
      expect(act(cancelled, "open").screen).toBe("journey")
      expect(order(cancelled, "mentoria")).toBe(cancelled)
      const expired = act(cancelled, "expire")
      expect(expired.now).toBe(anniversary)
      expect(expired.billing).toMatchObject({ ...locked, blocked: false, status: "expired" })
      expect(act(expired, "open")).toBe(expired)
      expect(order(expired, "mentoria").billing.status).toBe("pending")
    },
  )
  it("suspende por recusa na renovação, recupera e estorna somente o pagamento mais recente", () => {
    const active = paidPractice("gestao", now)
    const late = act(active, "late")
    expect(late.now).toBe(anniversary)
    expect(late.billing).toMatchObject({ ...locked, status: "late", blocked: true })
    expect(late.journey.active).toBe(false)
    expect(act(late, "open")).toBe(late)
    const recovered = act(late, "approve")
    expect(recovered.billing).toMatchObject({ status: "active", gestao: true, hunter: true })
    const refund = act(recovered, "refund")
    expect(refund.now).toBe(recovered.now)
    expect(refund.billing).toMatchObject({
      ...locked,
      until: recovered.now,
      renewing: false,
      blocked: false,
      status: "expired",
    })
    expect(refund.billing.payments.map((p) => p.status)).toEqual([
      "refunded",
      "rejected",
      "approved",
    ])
    expect(recovered.billing.payments[0].status).toBe("approved")
    expect(act(refund, "refund")).toBe(refund)
  })
  it("mantém as etapas no plano correspondente e distingue conclusão de etapa opcional pulada", () => {
    const hunter = paidPractice("hunter", now)
    expect(edit(hunter, { step: "stock", action: "done" })).toBe(hunter)
    expect(edit(hunter, { step: "extension", action: "skip" }).journey.skipped).toEqual([])
    const skipped = edit(hunter, { step: "costs", action: "skip", collapsed: true })
    expect(skipped.journey).toMatchObject({ collapsed: true, skipped: ["costs"], done: [] })
    const restored = edit(skipped, { step: "costs", action: "undo" })
    expect(restored.journey.skipped).toEqual([])
    const done = edit(skipped, { step: "costs", action: "done" })
    expect(edit(done, { step: "costs", action: "done" }).journey).toMatchObject({
      done: ["costs"],
      skipped: [],
    })
    expect(edit(done, { step: "costs", action: "skip" }).journey).toMatchObject({
      done: [],
      skipped: ["costs"],
    })
    expect(edit(done, { profile, requestedDate: "2027-02-20" }).journey).toMatchObject({
      goal: "",
      requestedDate: "",
    })
  })
})

describe("Mentoria e isolamento do simulador", () => {
  it.each(["2027-02-01", "2027-07-30"])(
    "permite o dia %s nos limites de um a 180 dias em São Paulo",
    (requestedDate) => {
      const selected = edit(paidPractice("mentoria", now), { requestedDate })
      expect(selected.journey.requestedDate).toBe(requestedDate)
      expect(act(selected, "schedule").billing.startsAt).toBe(
        Date.parse(requestedDate + "T00:00:00-03:00"),
      )
    },
  )
  it.each(["2027-01-30", "2027-01-31", "2027-02-30", "2027-07-31", "invalida"])(
    "recusa %s antes de agendar e preserva a preferência anterior",
    (requestedDate) => {
      const paid = paidPractice("mentoria", now)
      const first = edit(paid, { requestedDate })
      expect(first.journey.requestedDate).toBe("")
      expect(act(first, "schedule").billing.startsAt).toBeNull()
      const valid = edit(paid, { requestedDate: "2027-04-12" })
      expect(edit(valid, { requestedDate }).journey.requestedDate).toBe("2027-04-12")
    },
  )
  it("libera as ferramentas apenas no início agendado e encerra após três meses sem renovar", () => {
    const paid = paidPractice("mentoria", now)
    expect(paid.billing).toMatchObject({
      ...locked,
      status: "scheduled",
      startsAt: null,
      until: null,
      renewing: false,
    })
    for (const type of ["open", "cancel", "renew", "begin", "schedule"] as const)
      expect(act(paid, type)).toBe(paid)
    for (const step of ["profile", "meeting", "setup", "materials"])
      expect(edit(paid, { step, action: "done" })).toBe(paid)
    const invalid = edit(paid, { requestedDate: "invalida" })
    expect(act(invalid, "schedule").billing.startsAt).toBeNull()
    const requested = edit(paid, { profile, requestedDate: "2027-02-12" })
    expect(requested.journey).toMatchObject({ ...profile, done: ["profile"] })
    const scheduled = act(requested, "schedule")
    const start = Date.parse("2027-02-12T00:00:00-03:00")
    const end = Date.parse("2027-05-12T00:00:00-03:00")
    expect(scheduled.billing).toMatchObject({
      ...locked,
      status: "scheduled",
      startsAt: start,
      until: end,
    })
    expect(edit(scheduled, { requestedDate: "2027-02-14" }).journey.requestedDate).toBe(
      "2027-02-12",
    )
    expect(act(scheduled, "schedule")).toBe(scheduled)
    const active = act(scheduled, "begin")
    expect(active.now).toBe(start)
    expect(active.billing).toMatchObject({
      hunter: true,
      gestao: true,
      renewing: false,
      status: "active",
      until: end,
    })
    expect(active.billing.payments).toHaveLength(1)
    expect(act(active, "renew")).toBe(active)
    expect(act(active, "cancel")).toBe(active)
    const materials = edit(active, { step: "materials", action: "done" })
    expect(materials.journey.done).toContain("materials")
    const expired = act(materials, "expire")
    expect(expired.now).toBe(end)
    expect(expired.billing).toMatchObject({ ...locked, blocked: false, renewing: false })
    expect(expired.journey).toMatchObject({
      active: false,
      goal: "",
      budget: "",
      requestedDate: "",
      done: [],
    })
    expect(order(expired, "gestao").billing.status).toBe("pending")
  })
  it("permite estornar a mentoria antes da primeira aula sem conceder acesso", () => {
    const refunded = act(paidPractice("mentoria", now), "refund")
    expect(refunded.billing).toMatchObject({
      ...locked,
      blocked: false,
      payments: [{ status: "refunded" }],
    })
    expect(act(refunded, "begin")).toBe(refunded)
  })
  it("limpa empresa, respostas, recibos e progresso ao reiniciar, sem alterar a sessão anterior", () => {
    const paid = act(order(created("gestao"), "mentoria", "TESTE10"), "approve")
    const filled = edit(paid, { profile, requestedDate: "2027-02-15", collapsed: true })
    const reset = initialPractice("hunter", now)
    expect(reset.company.name).not.toBe(company.name)
    expect(reset.screen).toBe("signup")
    expect(reset.billing).toMatchObject({
      ...locked,
      selected: "hunter",
      plan: null,
      amountCents: null,
      payments: [],
      status: "none",
    })
    const another = { name: "Outra loja", person: "Bia", experience: "Primeiro dia" }
    const restarted = practiceStep(filled, { type: "created", company: another })
    expect(restarted.billing.payments).toEqual([])
    expect(restarted.journey).toMatchObject({
      name: "Bia",
      experience: another.experience,
      goal: "",
      budget: "",
      requestedDate: "",
      done: [],
      skipped: [],
      collapsed: false,
      active: false,
    })
    expect(filled.journey).toMatchObject({ ...profile, done: ["profile"], collapsed: true })
    expect(filled.billing.payments[0].amountCents).toBe(67500)
  })
})
