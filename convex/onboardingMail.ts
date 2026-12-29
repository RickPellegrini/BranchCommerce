import { requireEmailContext } from "./tenant"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import {
  internalAction,
  internalMutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { day, latest, mode, summary, type OrgId } from "./billingAccess"
import { onboardingComplete, profileFor } from "./onboarding"
import { isTeamMail, mailCopy, type MailKind } from "./onboardingMailCopy"

type Contract = Doc<"billingContracts">
type Job = Doc<"onboardingMailJobs">
type Recipient = Pick<Job, "organizationId" | "memberId" | "contractId" | "paymentId">
type Delivery = ReturnType<typeof mailCopy> & { to: string; attempt: number }
const hour = day / 24
const limit = 5
const address = (email?: string) => email?.trim().toLowerCase() ?? ""
function valid(value: string) {
  return (
    value.length <= 254 &&
    /^[a-z0-9._+'%-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(value) &&
    !/(?:^\.|\.\.|\.@|@\.|\+clerk_test@)/.test(value) &&
    !/@(?:[\w-]+\.)*(?:testuser\.com|example\.(?:com|net|org)|resend\.dev)$|\.(?:test|invalid|localhost|example)$/i.test(
      value,
    )
  )
}

// Explicit opt-in on the real deployment only. No fallback to store or tenant credentials.
function settings() {
  const key = process.env.RESEND_API_KEY?.trim()
  const sender = address(process.env.ONBOARDING_EMAIL_FROM)
  const admin = address(process.env.ONBOARDING_EMAIL_ADMIN)
  if (
    process.env.ONBOARDING_EMAIL_ENABLED !== "true" ||
    process.env.MP_BILLING_ENV !== "live" ||
    process.env.BRANCH_BILLING_MODE !== "enforced" ||
    process.env.CONVEX_CLOUD_URL !== "https://adorable-cheetah-84.convex.cloud" ||
    process.env.APP_URL?.replace(/\/$/, "") !== "https://branchcommercehub.com" ||
    !key?.startsWith("re_") ||
    !valid(sender) ||
    !valid(admin) ||
    !/@(?:[a-z0-9-]+\.)*branchcommercehub\.com$/.test(sender) ||
    !admin.endsWith("@branchcommercehub.com")
  )
    return null
  return { key, sender, admin }
}

export async function mailReport(ctx: QueryCtx | MutationCtx) {
  const failed = await ctx.db
    .query("onboardingMailJobs")
    .withIndex("by_status_and_nextAt", (q) => q.eq("status", "failed"))
    .take(101)
  return {
    configured: !!settings(),
    failed: Math.min(100, failed.length),
    limited: failed.length > 100,
  }
}

async function owner(ctx: MutationCtx, id: OrgId) {
  if (mode(id) !== "enabled") return null
  const profile = await profileFor(ctx, id)
  const email = address(profile?.verifiedEmail)
  if (!profile || !valid(email)) return null
  const member = await ctx.db
    .query("organizationMembers")
    .withIndex("by_organization_and_auth_user", (q) =>
      q.eq("organizationId", id).eq("authUserId", profile.ownerId),
    )
    .first()
  if (
    !member ||
    member.role !== "owner" ||
    member.status !== "active" ||
    address(member.email) !== email
  )
    return null
  return { member, profile }
}

async function verifiedActor(ctx: MutationCtx, id: OrgId) {
  const user = await requireEmailContext(ctx)
  if (user?.emailVerified !== true) return null
  const member = (await owner(ctx, id))?.member
  return member &&
    user.authUserId === member.authUserId &&
    address(user.email) === address(member.email)
    ? member
    : null
}
async function find(ctx: MutationCtx, key: string) {
  return ctx.db
    .query("onboardingMailJobs")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique()
}
async function enqueue(ctx: MutationCtx, kind: MailKind, who: Recipient, when = Date.now()) {
  const key = kind + "/" + (who.paymentId ?? who.contractId ?? who.organizationId)
  if (await find(ctx, key)) return
  const nextAt = Math.max(Date.now(), when)
  // Limit all retries to less than the provider's 24-hour idempotency window.
  await ctx.db.insert("onboardingMailJobs", {
    ...who,
    key,
    kind,
    nextAt,
    expiresAt: nextAt + 12 * hour,
    status: "pending",
    attempts: 0,
  })
}
export async function mailWelcome(ctx: MutationCtx, organizationId: OrgId) {
  if (!settings()) return
  const member = await verifiedActor(ctx, organizationId)
  if (member) await enqueue(ctx, "welcome", { organizationId, memberId: member._id })
}

export async function mailCheckout(ctx: MutationCtx, contractId: Id<"billingContracts">) {
  if (!settings()) return
  const c = await ctx.db.get(contractId)
  if (!c || c.env !== "live" || c.state !== "creating") return
  const member = await verifiedActor(ctx, c.organizationId)
  if (member && c.createdBy === member.authUserId)
    await enqueue(
      ctx,
      "checkout",
      { organizationId: c.organizationId, memberId: member._id, contractId },
      c.createdAt + 2 * hour,
    )
}

// A checkout reserved while delivery was enabled is the enrollment record.
// Reconciliation of older contracts never triggers a retrospective campaign.
async function enrolled(ctx: MutationCtx, c: Contract): Promise<Recipient | null> {
  if (!settings() || c.env !== "live" || mode(c.organizationId) !== "enabled") return null
  const job = await find(ctx, "checkout/" + c._id)
  if (!job || job.organizationId !== c.organizationId || job.contractId !== c._id) return null
  return { memberId: job.memberId, organizationId: c.organizationId, contractId: c._id }
}

export async function mailPayment(ctx: MutationCtx, c: Contract, paymentId: string) {
  const who = await enrolled(ctx, c)
  if (!who) return
  const paid = await ctx.db
    .query("billingPayments")
    .withIndex("by_payment", (q) => q.eq("env", "live").eq("paymentId", paymentId))
    .unique()
  if (!paid || paid.contractId !== c._id || paid.organizationId !== c.organizationId) return
  const target = { ...who, paymentId: paid._id }
  if (paid.status === "rejected") return enqueue(ctx, "rejected", target)
  if (paid.status !== "approved") return
  const previous = await ctx.db
    .query("billingPayments")
    .withIndex("by_coverage", (q) => q.eq("contractId", c._id).eq("status", "approved"))
    .take(2)
  if (previous.some((p) => p._id !== paid._id && (p.startsAt ?? 0) < (paid.startsAt ?? 0)))
    return enqueue(ctx, "renewed", target)
  await enqueue(ctx, "approved", target)
  await enqueue(ctx, "newSale", target)
  if (c.plan !== "mentoria")
    await enqueue(ctx, "incomplete", target, Math.max(Date.now(), paid.startsAt ?? 0) + day)
}

export async function mailCancelled(ctx: MutationCtx, c: Contract) {
  const who = await enrolled(ctx, c)
  if (who) await enqueue(ctx, "cancelled", who)
}
export async function mailMeeting(
  ctx: MutationCtx,
  organizationId: OrgId,
  requestedDate: string | number,
) {
  if (!settings() || !requestedDate) return
  const c = await latest(ctx, organizationId)
  if (!c || c.plan !== "mentoria" || c.scheduledAt !== undefined) return
  const who = await enrolled(ctx, c)
  if (who) await enqueue(ctx, "meeting", who)
}

export async function mailSchedule(
  ctx: MutationCtx,
  c: Contract,
  paymentId: Id<"billingPayments">,
) {
  const who = await enrolled(ctx, c)
  if (!who || c.plan !== "mentoria") return
  const p = await ctx.db.get(paymentId)
  if (!p || p.status !== "approved" || p.contractId !== c._id || !p.startsAt || !p.until) return
  const target = { ...who, paymentId }
  await enqueue(ctx, "scheduled", target)
  await enqueue(ctx, "incomplete", target, p.startsAt + day)
  await enqueue(ctx, "ending", target, p.until - 7 * day)
  await enqueue(ctx, "adminEnding", target, p.until - 7 * day)
  await enqueue(ctx, "ended", target, p.until)
}

async function eligible(ctx: MutationCtx, job: Job, c: Contract, p: Doc<"billingPayments"> | null) {
  if (
    c.env !== "live" ||
    c._id !== job.contractId ||
    c.organizationId !== job.organizationId ||
    c.issue
  )
    return false
  if (
    job.paymentId &&
    (!p || p.contractId !== c._id || p.organizationId !== c.organizationId || p.env !== "live")
  )
    return false
  switch (job.kind) {
    case "welcome":
      return false
    case "checkout": {
      if (c.state !== "pending" || !c.url) return false
      const payment = await ctx.db
        .query("billingPayments")
        .withIndex("by_contract", (q) => q.eq("contractId", c._id))
        .first()
      if (payment) return false
      const state = await summary(ctx, c.organizationId)
      return state.status === "pending" && !!state.checkoutUrl
    }
    case "meeting":
      return (
        c.plan === "mentoria" &&
        c.scheduledAt === undefined &&
        (await summary(ctx, c.organizationId)).status === "scheduled"
      )
    case "cancelled":
      return c.state === "cancelled"
    case "rejected": {
      const last = await ctx.db
        .query("billingPayments")
        .withIndex("by_contract", (q) => q.eq("contractId", c._id))
        .order("desc")
        .first()
      return p?.status === "rejected" && last?._id === p._id && c.state !== "cancelled"
    }
    case "approved":
    case "newSale":
    case "renewed":
      return p?.status === "approved" && (p.until === undefined || p.until > Date.now())
    case "incomplete":
      return (
        p?.status === "approved" &&
        c.state !== "cancelled" &&
        (await summary(ctx, c.organizationId)).status === "active" &&
        !(await onboardingComplete(ctx, c.organizationId))
      )
    case "scheduled":
    case "adminEnding":
    case "ending":
    case "ended":
      return (
        c.plan === "mentoria" &&
        p?.status === "approved" &&
        !!p.until &&
        !!p.startsAt &&
        c.scheduledAt === p.startsAt &&
        (job.kind === "ended" ? p.until <= Date.now() : p.until > Date.now())
      )
  }
}

const sendId = v.id("onboardingMailJobs")
const attempts = [120000, 600000, 1800000, 7200000]

// A short atomic lease also covers process crashes after the HTTP call. Delivery
// rechecks the owner and current business state, including for delayed reminders.
export const claim = internalMutation({
  args: { id: sendId },
  returns: v.union(
    v.null(),
    v.object({
      to: v.string(),
      subject: v.string(),
      html: v.string(),
      text: v.string(),
      attempt: v.number(),
    }),
  ),
  handler: async (ctx, { id }): Promise<Delivery | null> => {
    const job = await ctx.db.get(id)
    const now = Date.now()
    if (!job || job.status !== "pending" || job.nextAt > now) return null
    const skip = async () => {
      await ctx.db.patch(id, { status: job.attempts > 0 ? "failed" : "skipped" })
      return null
    }
    const config = settings()
    if (!config || job.expiresAt <= now || job.attempts >= limit) return skip()
    const recipient = await owner(ctx, job.organizationId)
    const org = await ctx.db.get(job.organizationId)
    if (!org || org.status !== "active" || org.isPlatform || recipient?.member._id !== job.memberId)
      return skip()
    const { member, profile } = recipient
    if (job.kind === "meeting" && (!profile.requestedDate || profile.requestFor !== job.contractId))
      return skip()
    const c = await latest(ctx, job.organizationId)
    const p = job.paymentId ? await ctx.db.get(job.paymentId) : null
    if (
      job.kind !== "welcome" &&
      (!c || c.createdBy !== member.authUserId || !(await eligible(ctx, job, c, p)))
    )
      return skip()
    const attempt = job.attempts + 1
    await ctx.db.patch(id, { attempts: attempt, lastAttemptAt: now, nextAt: now + 300000 })
    const copy = mailCopy({
      kind: job.kind,
      company: org.name,
      plan: c?.plan,
      amountCents: p?.amountCents,
      startsAt: p?.startsAt,
      until: p?.until,
      requestedDate: job.kind === "meeting" ? profile.requestedDate : undefined,
    })
    return { ...copy, to: isTeamMail(job.kind) ? config.admin : address(member.email), attempt }
  },
})
export const finish = internalMutation({
  args: { id: sendId, attempt: v.number(), status: v.number(), accepted: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { id, attempt, status, accepted }) => {
    const job = await ctx.db.get(id)
    if (!job || job.status !== "pending" || attempt !== job.attempts) return null
    const nextAt = Date.now() + (attempts[attempt - 1] ?? 0)
    const retry =
      (status === 0 ||
        status === 408 ||
        status === 409 ||
        status === 429 ||
        status >= 500 ||
        (status >= 200 && status < 300)) &&
      attempt < limit &&
      nextAt < job.expiresAt
    await ctx.db.patch(id, {
      status: accepted ? "accepted" : retry ? "pending" : "failed",
      httpStatus: status,
      nextAt,
    })
    return null
  },
})
export const deliver = internalAction({
  args: { id: sendId },
  returns: v.null(),
  handler: async (ctx, { id }): Promise<null> => {
    const delivery: Delivery | null = await ctx.runMutation(internal.onboardingMail.claim, { id })
    if (!delivery) return null
    const config = settings()
    let status = 0
    let accepted = false
    if (config) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 9000)
      try {
        const { to, subject, html, text } = delivery
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          redirect: "error",
          signal: controller.signal,
          headers: {
            Authorization: "Bearer " + config.key,
            "Content-Type": "application/json",
            "Idempotency-Key": "branch/" + id,
          },
          body: JSON.stringify({
            from: "Branch <" + config.sender + ">",
            to: [to],
            subject,
            html,
            text,
          }),
        })
        status = res.status
        if (res.ok) {
          const result = (await res.json()) as { id?: unknown }
          accepted = typeof result?.id === "string" && result.id.length > 0
        }
      } catch {
        // Do not surface provider payloads, email addresses or credentials.
      } finally {
        clearTimeout(timer)
      }
    }
    await ctx.runMutation(internal.onboardingMail.finish, {
      id,
      attempt: delivery.attempt,
      status,
      accepted,
    })
    return null
  },
})

export const dispatch = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const due = await ctx.db
      .query("onboardingMailJobs")
      .withIndex("by_status_and_nextAt", (q) => q.eq("status", "pending").lte("nextAt", Date.now()))
      .take(50)
    for (const [index, job] of due.entries()) {
      if (!settings()) await ctx.db.patch(job._id, { status: "skipped" })
      else
        await ctx.scheduler.runAfter(index * 1000, internal.onboardingMail.deliver, { id: job._id })
    }
    return null
  },
})
