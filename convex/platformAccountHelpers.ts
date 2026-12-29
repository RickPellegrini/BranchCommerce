import type { Doc } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"
import { day, environment, latest, summary } from "./billingAccess"
import { metrics } from "./onboarding"

type Organization = Doc<"organizations">
type Contract = Doc<"billingContracts">
type Payment = Doc<"billingPayments">
type Account = Awaited<ReturnType<typeof summary>>

// Plain read helpers. The caller must verify the platform owner before loading any company.
type RenewalStatus = "none" | "authorized" | "pending" | "paused" | "cancelled"
type PaymentStatus =
  | Payment["status"]
  | "scheduled"
  | "late"
  | "none"
  | "expired"
  | "internal"
  | "disabled"
  | "granted"
function renewal(c: Contract | null): RenewalStatus {
  if (!c || c.plan === "mentoria") return "none"
  if (c.state === "cancelled") return "cancelled"
  if (!c.providerId) return "none"
  if (c.state === "authorized" || c.state === "paused" || c.state === "pending") return c.state
  return "none"
}

function periodStatus(
  info: Account,
  covered: Payment | null,
  recent: Payment | null,
  now: number,
): PaymentStatus {
  if (info.status === "internal" || info.status === "disabled") return info.status
  if (info.status === "review") return "review"
  if (covered) {
    if (covered.approvedAt === undefined || covered.approvedAt > now) return "review"
    if (info.status === "scheduled") return "scheduled"
    if (
      covered.startsAt !== undefined &&
      covered.startsAt <= now &&
      covered.until !== undefined &&
      covered.until > now
    )
      return "approved"
  }
  if (["scheduled", "active"].includes(info.status)) return "review"
  if (recent?.status === "refunded" || recent?.status === "charged_back") return recent.status
  if (recent?.status === "pending") return "pending"
  if (info.status === "late") return "late"
  if (recent?.status === "rejected") return "rejected"
  if (info.status === "granted") return "granted"
  if (info.status === "pending") return "pending"
  if (info.status === "expired" || recent?.status === "approved") return "expired"
  return "none"
}

// Reuse the entitlement calculation. A receipt from an older contract, an expired
// period or an access grant must never be evidence for a current payment.
export async function platformBillingSummary(ctx: QueryCtx, o: Organization, now: number) {
  const id = o._id
  const [info, contract] = await Promise.all([summary(ctx, id), latest(ctx, id)])
  const checkCoverage =
    info.status === "active" ||
    info.status === "scheduled" ||
    (info.status === "cancelled" && info.until !== null && info.until > now)
  const [onboarding, recent, coverage] = await Promise.all([
    metrics(ctx, o, info),
    contract
      ? ctx.db
          .query("billingPayments")
          .withIndex("by_contract", (q) => q.eq("contractId", contract._id))
          .order("desc")
          .first()
      : null,
    contract && checkCoverage
      ? ctx.db
          .query("billingPayments")
          .withIndex("by_coverage", (q) =>
            q
              .eq("contractId", contract._id)
              .eq("status", "approved")
              .eq("until", info.until ?? undefined),
          )
          .order("desc")
          .take(4)
      : [],
  ])
  const matches = (p: Payment) =>
    p.organizationId === id && p.env === environment() && p.amountCents === contract?.amountCents
  const covered = coverage.find((p) => matches(p) && (p.startsAt ?? null) === info.startsAt) ?? null
  const paymentStatus = periodStatus(info, covered, recent && matches(recent) ? recent : null, now)
  const { plan, status, startsAt, until, amountCents, renewing, grantedUntil, enforced } = info
  return {
    plan,
    status,
    startsAt,
    until,
    amountCents,
    renewing,
    grantedUntil,
    enforced,
    onboarding,
    paymentStatus,
    renewalStatus: renewal(contract),
    paidUntil:
      paymentStatus === "approved" || paymentStatus === "scheduled"
        ? (covered?.until ?? null)
        : null,
    hunter: o.status === "active" && info.hunter,
    gestao: o.status === "active" && info.gestao,
    coupon: contract?.coupon ?? null,
    contractCreatedAt: contract?.createdAt ?? null,
    contractStateAt: contract?.stateAt ?? null,
  }
}

export async function platformAccount(ctx: QueryCtx, o: Organization, now: number) {
  const [account, last] = await Promise.all([
    platformBillingSummary(ctx, o, now),
    ctx.db
      .query("billingPayments")
      .withIndex("by_env_and_organizationId_and_status_and_approvedAt", (q) =>
        q
          .eq("env", environment())
          .eq("organizationId", o._id)
          .eq("status", "approved")
          .lte("approvedAt", now),
      )
      .order("desc")
      .first(),
  ])
  const { onboarding, ...fields } = account
  const alerts: string[] = []
  if (account.renewing && o.status !== "active")
    alerts.push(
      account.renewalStatus === "authorized"
        ? "Empresa suspensa com renovação ativa"
        : "Conferir renovação da empresa suspensa",
    )
  if (account.paymentStatus === "approved" && !account.hunter)
    alerts.push("Pagamento vigente sem acesso")
  if (account.paymentStatus === "late") alerts.push("Cobrança em atraso")
  if (account.paymentStatus === "rejected") alerts.push("Pagamento recusado")
  if (account.paymentStatus === "charged_back") alerts.push("Pagamento contestado")
  if (account.paymentStatus === "refunded") alerts.push("Pagamento estornado")
  if (account.paymentStatus === "review") alerts.push("Conferir pagamento e contrato")
  if (account.status === "scheduled" && account.plan === "mentoria" && !account.startsAt)
    alerts.push(onboarding?.requestedDate ? "Confirmar data da mentoria" : "Mentoria sem data")
  if (
    account.status === "active" &&
    account.plan === "mentoria" &&
    account.until !== null &&
    account.until <= now + 30 * day
  )
    alerts.push("Mentoria termina em até 30 dias")
  if (onboarding?.abandonedAt && onboarding.abandonedAt <= now)
    alerts.push("Checkout sem conclusão há mais de 24 h")
  if (
    account.paymentStatus === "approved" &&
    onboarding?.tracking &&
    !onboarding.firstUseAt &&
    account.startsAt &&
    account.startsAt <= now - day &&
    account.hunter
  )
    alerts.push("Pagamento confirmado sem primeiro uso")
  return {
    ...fields,
    lastPaidAt: last?.approvedAt ?? null,
    alerts,
    // Keep private onboarding answers inside the existing privileged mentor view.
    onboarding: onboarding && {
      percent: onboarding.percent,
      paid: onboarding.paid,
      tracking: onboarding.tracking,
      firstUseAt: onboarding.firstUseAt,
      lastSeen: onboarding.lastSeen,
      createdAt: onboarding.createdAt,
      abandonedAt: onboarding.abandonedAt,
      cancelled: onboarding.cancelled,
      requestedDate: onboarding.requestedDate,
    },
  }
}

export async function platformPayments(ctx: QueryCtx, o: Organization) {
  const rows = await ctx.db
    .query("billingPayments")
    .withIndex("by_org", (q) => q.eq("env", environment()).eq("organizationId", o._id))
    .order("desc")
    .take(100)
  return rows.map(({ paymentId, amountCents, status, approvedAt, updatedAt }) => ({
    paymentId,
    amountCents,
    status,
    at: status === "approved" ? (approvedAt ?? updatedAt) : updatedAt,
  }))
}
