import type { Id, Doc } from "./_generated/dataModel"
import type { QueryCtx, MutationCtx } from "./_generated/server"
import { getBranchOrganizationId } from "./branchOrganization"
type Ctx = QueryCtx | MutationCtx
export type OrgId = Id<"organizations">
export type Plan = Doc<"billingContracts">["plan"]
export const prices = { hunter: 1990, gestao: 5990, mentoria: 75000 } as const
export const day = 86400000
export const environment = () =>
  process.env.MP_BILLING_ENV === "live" ? ("live" as const) : ("test" as const)

export function mode(org: OrgId) {
  if (getBranchOrganizationId() === org) return "internal"
  const flag = process.env.BRANCH_BILLING_MODE
  if (!flag || flag === "off") return "disabled"
  if (
    flag === "pilot" &&
    !(process.env.BRANCH_BILLING_ORG_IDS ?? "")
      .split(",")
      .map((x) => x.trim())
      .includes(org)
  )
    return "disabled"
  if (
    (flag === "pilot" && ["test", "live"].includes(process.env.MP_BILLING_ENV ?? "")) ||
    (flag === "enforced" && environment() === "live")
  )
    return "enabled"
  return "invalid"
}

// Calendar anniversaries at the same local time in São Paulo (UTC−3).
export function plusMonths(ms: number, months: number) {
  const offset = 10800000
  const d = new Date(ms - offset)
  const date = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const end = new Date(d)
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  d.setUTCDate(Math.min(date, end.getUTCDate()))
  return d.getTime() + offset
}
export async function latest(ctx: Ctx, org: OrgId) {
  return ctx.db
    .query("billingContracts")
    .withIndex("by_org", (q) => q.eq("env", environment()).eq("organizationId", org))
    .order("desc")
    .first()
}
export async function summary(ctx: Ctx, org: OrgId) {
  const rollout = mode(org)
  const now = Date.now()
  const [contract, grant] = await Promise.all([
    latest(ctx, org),
    ctx.db
      .query("billingGrants")
      .withIndex("by_org", (q) => q.eq("env", environment()).eq("organizationId", org))
      .order("desc")
      .first(),
  ])
  const [periods, last] = contract
    ? await Promise.all([
        ctx.db
          .query("billingPayments")
          .withIndex("by_coverage", (q) =>
            q.eq("contractId", contract._id).eq("status", "approved"),
          )
          .order("desc")
          .take(4),
        ctx.db
          .query("billingPayments")
          .withIndex("by_contract", (q) => q.eq("contractId", contract._id))
          .order("desc")
          .first(),
      ])
    : [null, null]
  const paid =
    periods?.find(
      (p) =>
        p.startsAt !== undefined && p.startsAt <= now && p.until !== undefined && p.until > now,
    ) ?? periods?.[0]
  const manual = grant && grant.until > now ? grant : null
  const free = rollout === "internal" || rollout === "disabled"
  const startsAt = paid?.startsAt ?? null
  const until = paid?.until ?? null
  const active = startsAt !== null && startsAt <= now && until !== null && until > now
  const scheduled = !!paid && (startsAt === null || startsAt > now)
  const plan = contract?.plan ?? null
  const recurring = !!contract && plan !== "mentoria"
  const renewing =
    !!contract?.providerId &&
    recurring &&
    ["pending", "authorized", "paused"].includes(contract.state)
  const expiredLink =
    plan === "mentoria" &&
    !!contract &&
    contract.createdAt + day <= now &&
    last?.status !== "pending"
  const pending =
    contract?.state === "creating" ||
    last?.status === "pending" ||
    (contract?.state === "pending" &&
      !expiredLink &&
      !paid &&
      !["refunded", "charged_back"].includes(last?.status ?? ""))
  const review =
    !!contract?.issue ||
    contract?.state === "uncertain" ||
    last?.status === "review" ||
    rollout === "invalid" ||
    (contract?.state === "creating" && now > contract.createdAt + 300000)
  const status = free
    ? rollout
    : review
      ? "review"
      : scheduled
        ? "scheduled"
        : active
          ? contract?.state === "cancelled"
            ? "cancelled"
            : "active"
          : manual?.plan
            ? "granted"
            : renewing && (last?.status === "rejected" || contract?.state === "paused" || !!paid)
              ? "late"
              : pending || renewing
                ? "pending"
                : contract?.state === "cancelled"
                  ? "cancelled"
                  : contract
                    ? "expired"
                    : "none"
  const enabled = rollout === "enabled"
  return {
    hunter: free || (enabled && (active || !!manual?.plan)),
    gestao: free || (enabled && ((active && plan !== "hunter") || manual?.plan === "gestao")),
    enforced: !free,
    plan: active || scheduled || renewing || pending ? plan : (manual?.plan ?? plan),
    status,
    until: !active && !scheduled && manual ? manual.until : until,
    startsAt,
    renewing,
    amountCents: contract?.amountCents ?? null,
    grantedUntil: manual?.until ?? null,
    checkoutUrl:
      !review && pending && contract?.state === "pending" && !paid && last?.status !== "pending"
        ? (contract.url ?? null)
        : null,
    blocked: !!(review || active || scheduled || renewing || pending || manual?.plan),
  }
}
export async function billingAccess(
  ctx: Ctx,
  organizationId: OrgId,
): Promise<{ hunter: boolean; gestao: boolean; enforced: boolean }> {
  const flag = mode(organizationId)
  if (flag === "internal" || flag === "disabled")
    return { hunter: true, gestao: true, enforced: false }
  const { hunter, gestao, enforced } = await summary(ctx, organizationId)
  return { hunter, gestao, enforced }
}
