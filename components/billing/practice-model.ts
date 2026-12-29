import type { SubscriptionData } from "./subscription"
import type { Plan } from "./shared"
import type { JourneyData, JourneyChange } from "@/components/onboarding/journey"
import { journeySteps, dateWindow } from "@/components/onboarding/journey-steps"
import { prices, plusMonths } from "@/lib/billing/terms"
import { dateAt, businessDate } from "./overview"

// No organization, authentication, gateway or payment identifiers are accepted.
// This model exists only in memory and is never passed to the billing service.
export type PracticeCompany = { name: string; person: string; experience: string }
export type PracticeState = {
  company: PracticeCompany
  now: number
  billing: SubscriptionData
  journey: JourneyData
  screen: "signup" | "subscription" | "journey"
  note: string
}
const defaults = { name: "Loja Exemplo", person: "Ana", experience: "Vou começar do zero" }

function initialJourney(company: PracticeCompany, plan: Plan): JourneyData {
  return {
    plan,
    name: company.person,
    experience: company.experience,
    goal: "",
    budget: "",
    requestedDate: "",
    startsAt: null,
    until: null,
    active: false,
    done: [],
    skipped: [],
    collapsed: false,
    materialUrl: null,
    whatsapp: null,
  }
}
export function initialPractice(selected: Plan, now: number, company = defaults): PracticeState {
  return {
    company,
    now,
    screen: "signup",
    note: "",
    journey: initialJourney(company, selected),
    billing: {
      canManage: true,
      blocked: false,
      ready: true,
      selected,
      plan: null,
      status: "none",
      hunter: false,
      gestao: false,
      enforced: true,
      renewing: false,
      until: null,
      startsAt: null,
      amountCents: null,
      grantedUntil: null,
      checkoutUrl: null,
      trialAvailable: false,
      payments: [],
    },
  }
}
type PracticeAction =
  | { type: "created"; company: PracticeCompany }
  | { type: "order"; plan: Plan; coupon: string }
  | { type: "update"; change: JourneyChange }
  | {
      type:
        | "approve"
        | "reject"
        | "review"
        | "schedule"
        | "begin"
        | "cancel"
        | "expire"
        | "renew"
        | "late"
        | "refund"
        | "open"
        | "subscription"
    }

export function practiceStep(s: PracticeState, action: PracticeAction): PracticeState {
  const { billing: b, journey: j, now } = s
  const { plan, status, amountCents } = b
  const monthly = plan !== "mentoria"
  const invoice = (paymentStatus: "approved" | "rejected") => ({
    status: paymentStatus,
    amountCents: amountCents ?? 0,
    at: now,
    paymentId: "Simulação " + (b.payments.length + 1),
  })
  if (action.type === "created") {
    return {
      ...initialPractice(b.selected ?? "hunter", now, action.company),
      screen: "subscription",
    }
  }
  if (action.type === "order") {
    if (b.blocked || s.screen === "signup") return s
    const code = action.plan === "mentoria" ? action.coupon.trim().toUpperCase() : ""
    if (code && code !== "TESTE10")
      return {
        ...s,
        note: "Para simular o desconto de 10%, use TESTE10 ou deixe o cupom em branco.",
      }
    const price = prices[action.plan]
    return {
      ...s,
      screen: "subscription",
      note: "",
      journey: initialJourney(s.company, action.plan),
      billing: {
        ...b,
        selected: action.plan,
        plan: action.plan,
        amountCents: code ? Math.round(price * 0.9) : price,
        status: "pending",
        blocked: true,
        until: null,
        startsAt: null,
        renewing: action.plan !== "mentoria",
        hunter: false,
        gestao: false,
      },
    }
  }
  if (!plan) return s
  function activated(at: number, paid = false): PracticeState {
    const until = plusMonths(at, monthly ? 1 : 3)
    return {
      ...s,
      screen: "subscription",
      note: "",
      now: at,
      journey: { ...j, active: true, startsAt: at, until },
      billing: {
        ...b,
        startsAt: at,
        until,
        renewing: monthly,
        hunter: true,
        gestao: plan !== "hunter",
        status: "active",
        blocked: true,
        payments: paid ? [{ ...invoice("approved"), at }, ...b.payments] : b.payments,
      },
    }
  }
  switch (action.type) {
    case "review":
      if (status !== "pending") return s
      return { ...s, billing: { ...b, status: "review", renewing: false } }
    case "approve":
      if (!["pending", "review", "late"].includes(status)) return s
      if (monthly) return activated(now, true)
      return {
        ...s,
        screen: "subscription",
        billing: { ...b, status: "scheduled", payments: [invoice("approved"), ...b.payments] },
      }
    case "reject":
      if (!["pending", "review"].includes(status)) return s
      return {
        ...s,
        screen: "subscription",
        note: "Pagamento recusado. Nenhum acesso foi liberado.",
        billing: {
          ...b,
          status: monthly ? "late" : "expired",
          renewing: monthly,
          blocked: monthly,
          payments: [invoice("rejected"), ...b.payments],
        },
      }
    case "schedule": {
      if (monthly || status !== "scheduled" || b.startsAt || !j.requestedDate) return s
      const start = dateAt(j.requestedDate)
      if (!Number.isFinite(start)) return s
      const period = { startsAt: start, until: plusMonths(start, 3) }
      return { ...s, billing: { ...b, ...period }, journey: { ...j, ...period } }
    }
    case "begin":
      if (monthly || status !== "scheduled" || !b.startsAt) return s
      return activated(b.startsAt)
    case "cancel":
      if (!b.renewing) return s
      return {
        ...s,
        screen: "subscription",
        note: "Renovação cancelada na simulação.",
        billing: { ...b, status: "cancelled", renewing: false, blocked: b.hunter },
      }
    case "expire":
    case "refund": {
      if (!b.hunter && status !== "scheduled") return s
      const refund = action.type === "refund"
      return {
        ...s,
        screen: "subscription",
        now: refund ? now : (b.until ?? now),
        note: refund
          ? "Estorno simulado. O acesso terminou."
          : "O período terminou. Escolha outro plano para continuar.",
        journey: initialJourney(s.company, plan),
        billing: {
          ...b,
          status: "expired",
          until: refund ? now : b.until,
          renewing: false,
          hunter: false,
          gestao: false,
          blocked: false,
          payments: refund
            ? b.payments.map((p, i) => (i === 0 ? { ...p, status: "refunded" as const } : p))
            : b.payments,
        },
      }
    }
    case "renew":
    case "late":
      if (!b.renewing || !b.until || status !== "active") return s
      if (action.type === "renew") return activated(b.until, true)
      return {
        ...s,
        screen: "subscription",
        now: b.until,
        journey: { ...j, active: false },
        billing: {
          ...b,
          status: "late",
          hunter: false,
          gestao: false,
          payments: [{ ...invoice("rejected"), at: b.until }, ...b.payments],
        },
      }
    case "open":
      return b.hunter ? { ...s, screen: "journey" } : s
    case "subscription":
      return { ...s, screen: "subscription" }
    case "update": {
      if (!b.hunter && status !== "scheduled") return s
      const { change } = action
      const done = new Set(j.done),
        skipped = new Set(j.skipped)
      if (change.step) {
        const step = journeySteps[plan].find((step) => step.id === change.step)
        if (!step || (step.needsStart && !j.active) || ["profile", "meeting"].includes(step.id))
          return s
        if (change.action === "done") done.add(step.id)
        if (change.action === "skip" && step.optional) {
          skipped.add(step.id)
          done.delete(step.id)
        } else skipped.delete(step.id)
      }
      if (change.profile && plan === "mentoria") done.add("profile")
      if (!monthly && !b.startsAt && change.requestedDate !== undefined) {
        const d = change.requestedDate
        const bounds = dateWindow(now)
        if (
          d < bounds.min ||
          d > bounds.max ||
          !Number.isFinite(dateAt(d)) ||
          businessDate(dateAt(d)) !== d
        )
          return s
      }
      const requestedDate =
        !monthly && !b.startsAt ? (change.requestedDate ?? j.requestedDate) : j.requestedDate
      return {
        ...s,
        journey: {
          ...j,
          ...(monthly ? {} : change.profile),
          requestedDate,
          done: [...done],
          skipped: [...skipped],
          collapsed: change.collapsed ?? j.collapsed,
        },
      }
    }
  }
}

export function paidPractice(plan: Plan, now: number) {
  let s = initialPractice(plan, now)
  s = practiceStep(s, { type: "created", company: s.company })
  s = practiceStep(s, { type: "order", plan, coupon: "" })
  s = practiceStep(s, { type: "approve" })
  return plan === "mentoria" ? s : practiceStep(s, { type: "open" })
}
