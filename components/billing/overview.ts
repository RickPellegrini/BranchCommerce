import type { Id } from "@/convex/_generated/dataModel"
import type { Plan } from "./shared"

export type Company = {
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
  const paid = companies.filter((c) => c.status === "active" && (!c.until || c.until > now))
  const recurring = paid.filter((c) => c.renewing && (c.plan === "gestao" || c.plan === "hunter"))
  const mrr = recurring.reduce((sum, c) => sum + (c.amountCents ?? 0), 0)
  return {
    mrr,
    arr: mrr * 12,
    hunter: paid.filter((c) => c.plan === "hunter").length,
    gestao: paid.filter((c) => c.plan === "gestao").length,
    mentoring: paid.filter((c) => c.plan === "mentoria").length,
    ending: companies.filter((c) => endingSoon(c, now)).length,
    late: companies.filter((c) => c.status === "late").length,
    cancelled: companies.filter((c) => c.status === "cancelled").length,
  }
}
