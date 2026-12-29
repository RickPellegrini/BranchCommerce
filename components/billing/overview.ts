import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { Plan } from "./shared"

type BillingOverview = FunctionReturnType<typeof api.billing.overview>
export type EmailReport = BillingOverview["mail"]

export type Company = {
  onboarding?: BillingOverview["companies"][number]["onboarding"]
  paymentStatus?: BillingOverview["companies"][number]["paymentStatus"]
  renewalStatus?: BillingOverview["companies"][number]["renewalStatus"]
  suspended?: boolean
  organizationId: Id<"organizations">
  name: string
  plan: Plan | null
  status: string
  startsAt: number | null
  until: number | null
  amountCents: number | null
  renewing: boolean
  grantedUntil: number | null
}

export const DAY = 86_400_000

export function businessDate(value: number) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(value)
}

export function dateAt(date: string, end = false) {
  return Date.parse(`${date}T${end ? "23:59:59.999" : "00:00:00"}-03:00`)
}

export function endingSoon(company: Company, now: number) {
  return (
    company.plan === "mentoria" &&
    company.status === "active" &&
    company.until !== null &&
    company.until > now &&
    company.until <= now + 30 * DAY
  )
}

export function totals(companies: Company[], now: number) {
  const paid = companies.filter(
    (c) =>
      !c.suspended &&
      c.status === "active" &&
      (!c.until || c.until > now) &&
      (!c.paymentStatus || c.paymentStatus === "approved"),
  )
  const recurring = paid.filter(
    (c) =>
      c.renewing &&
      (!c.renewalStatus || c.renewalStatus === "authorized") &&
      (c.plan === "gestao" || c.plan === "hunter"),
  )
  const mrr = recurring.reduce((sum, c) => sum + (c.amountCents ?? 0), 0)
  return {
    mrr,
    arr: mrr * 12,
    hunter: recurring.filter((c) => c.plan === "hunter").length,
    gestao: recurring.filter((c) => c.plan === "gestao").length,
    mentoring: paid.filter((c) => c.plan === "mentoria").length,
    ending: companies.filter((c) => endingSoon(c, now)).length,
    late: companies.filter((c) => c.status === "late").length,
    cancelled: companies.filter((c) => c.status === "cancelled").length,
  }
}

export function matchesActivation(company: Company, filter: string, now: number) {
  const info = company.onboarding
  if (!filter) return true
  if (!info) return false
  switch (filter) {
    case "abandoned":
      return info.abandonedAt !== null && info.abandonedAt <= now
    case "never":
      return (
        info.tracking &&
        info.firstUseAt === null &&
        info.paid &&
        company.status === "active" &&
        (company.until === null || company.until > now)
      )
    case "unknown":
      return !info.tracking
    case "cancelled":
      return info.cancelled
    case "paid":
      return info.paid
    case "used":
      return info.paid && info.firstUseAt !== null
    case "complete":
      return info.paid && info.firstUseAt !== null && info.percent === 100
    case "requested":
      return !!info.requestedDate && !company.startsAt && company.status === "scheduled"
    default:
      return false
  }
}

export const activationFilters = {
  abandoned: "Checkout aberto há 24 h ou mais",
  never: "Planos ativos sem uso registrado",
  unknown: "Sem histórico de visitas",
  requested: "Data sugerida para confirmar",
  cancelled: "Contrato cancelado",
  paid: "Com pagamento aprovado no histórico",
  used: "Pagou e usou",
  complete: "Pagou, usou e concluiu",
}

export function activationSummary(companies: Company[], now: number) {
  const eligible = companies.filter((c) => c.onboarding)
  const count = (filter: keyof typeof activationFilters) =>
    eligible.filter((c) => matchesActivation(c, filter, now)).length
  return {
    eligible: eligible.length,
    paid: count("paid"),
    used: count("used"),
    complete: count("complete"),
    abandoned: count("abandoned"),
    never: count("never"),
    unknown: count("unknown"),
    cancelled: count("cancelled"),
    requested: count("requested"),
  }
}

export function activationRate(count: number, total: number) {
  return total
    ? new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 }).format(
        count / total,
      )
    : "—"
}

export function suggestedStart(company: Company, now: number) {
  const date = company.onboarding?.requestedDate
  if (
    !date ||
    company.status !== "scheduled" ||
    company.startsAt !== null ||
    company.plan !== "mentoria"
  )
    return ""
  const value = dateAt(date)
  if (
    !Number.isFinite(value) ||
    businessDate(value) !== date ||
    date < businessDate(now) ||
    date > businessDate(now + 366 * DAY)
  )
    return ""
  return date
}
