import { logSupport } from "./platformOrganizations"
import { identify, profileFor } from "./onboarding"
import { platformBillingSummary } from "./platformAccountHelpers"
import {
  mailCheckout,
  mailPayment,
  mailCancelled,
  mailSchedule,
  mailReport,
} from "./onboardingMail"
import { v } from "convex/values"
import { internal } from "./_generated/api"
import {
  action,
  query,
  mutation,
  internalQuery,
  internalMutation,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { billingPlan, recurringPlan, subscriptionState, paymentState } from "./billingSchema"
import {
  billingAccess,
  day,
  environment,
  latest,
  mode,
  plusMonths,
  prices,
  summary,
  type OrgId,
} from "./billingAccess"
import {
  createCheckout,
  cancelSubscription,
  gatewayReady,
  CheckoutRejectedError,
} from "./billingGateway"
import { confirmPrimary } from "./verifiedIdentity"
import {
  requireAuthenticatedUser,
  requireEmailContext,
  requirePlatformAdmin,
  findActiveMembership,
} from "./tenant"

type Ctx = QueryCtx | MutationCtx
type Contract = Doc<"billingContracts">
const organizationId = v.id("organizations")
const purchase = { organizationId, plan: billingPlan, coupon: v.optional(v.string()) }
async function member(ctx: Ctx, id?: OrgId, owner = false) {
  const user = owner ? await requireEmailContext(ctx) : await requireAuthenticatedUser(ctx)
  const active = await findActiveMembership(ctx, user.authUserId)
  if (
    !active ||
    (id && active.organization._id !== id) ||
    (owner && active.membership.role !== "owner")
  )
    throw new Error("Acesso negado à assinatura desta empresa.")
  return { ...active, user }
}
function checkCompany(id: OrgId) {
  if (mode(id) !== "enabled")
    throw new Error("A cobrança ainda não está habilitada para esta empresa.")
}
function ready(id: OrgId) {
  return mode(id) === "enabled" && gatewayReady()
}
async function audit(
  ctx: MutationCtx,
  id: OrgId | undefined,
  event: string,
  reference?: string,
  actor?: string,
) {
  await ctx.db.insert("billingEvents", {
    env: environment(),
    organizationId: id,
    event,
    reference,
    actor,
    at: Date.now(),
  })
}
function receipt(p: Doc<"billingPayments">) {
  return {
    paymentId: p.paymentId,
    status: p.status,
    amountCents: p.amountCents,
    at: p.approvedAt ?? p.updatedAt,
  }
}
export const access = query({
  args: { organizationId: v.optional(organizationId) },
  handler: async (ctx, args) => {
    const { organization } = await member(ctx, args.organizationId)
    return billingAccess(ctx, organization._id)
  },
})
export const mine = query({
  args: { organizationId },
  handler: async (ctx, { organizationId: id }) => {
    const { membership, user } = await member(ctx, id)
    const canManage = membership.role === "owner"
    const { blocked, grantedUntil, ...info } = await summary(ctx, id)
    const payments = canManage
      ? await ctx.db
          .query("billingPayments")
          .withIndex("by_org", (q) => q.eq("env", environment()).eq("organizationId", id))
          .order("desc")
          .take(50)
      : []
    return {
      ...info,
      blocked,
      grantedUntil,
      canManage,
      selected: canManage ? ((await profileFor(ctx, id))?.selected ?? null) : null,
      trialAvailable:
        canManage && !info.renewing && !blocked && (await eligible(ctx, id, user.authUserId)),
      ready: ready(id),
      amountCents: canManage ? info.amountCents : null,
      checkoutUrl: canManage ? info.checkoutUrl : null,
      payments: payments.map(receipt),
    }
  },
})
async function byRef(ctx: Ctx, reference: string) {
  return ctx.db
    .query("billingContracts")
    .withIndex("by_reference", (q) => q.eq("env", environment()).eq("reference", reference))
    .unique()
}
async function byProvider(ctx: Ctx, providerId: string) {
  return ctx.db
    .query("billingContracts")
    .withIndex("by_provider", (q) => q.eq("env", environment()).eq("providerId", providerId))
    .unique()
}
function external(c: Contract) {
  return {
    reference: c.reference,
    providerId: c.providerId,
    plan: c.plan,
    amountCents: c.amountCents,
    createdAt: c.createdAt,
  }
}
export const lookup = internalQuery({
  args: { reference: v.optional(v.string()), providerId: v.optional(v.string()) },
  handler: async (ctx, { reference, providerId }) => {
    const c = reference
      ? await byRef(ctx, reference)
      : providerId
        ? await byProvider(ctx, providerId)
        : null
    if (!c || (providerId && c.providerId !== providerId)) return null
    if (c.plan !== "mentoria") return external(c)
    const receipt =
      (await ctx.db
        .query("billingPayments")
        .withIndex("by_coverage", (q) => q.eq("contractId", c._id).eq("status", "approved"))
        .first()) ??
      (await ctx.db
        .query("billingPayments")
        .withIndex("by_contract", (q) => q.eq("contractId", c._id))
        .order("desc")
        .first())
    return { ...external(c), paymentId: receipt?.paymentId }
  },
})
export const toReconcile = internalQuery({
  args: { cursor: v.union(v.null(), v.string()) },
  handler: async (ctx, { cursor }) => {
    const data = await ctx.db
      .query("billingContracts")
      .withIndex("by_env", (q) => q.eq("env", environment()))
      .paginate({ numItems: 10, cursor })
    return {
      ...data,
      page: data.page
        .filter((c) => (c.providerId && c.state !== "failed") || canRecover(c))
        .map(external),
    }
  },
})
// Touch the watched row at calendar boundaries. Date.now by itself does not invalidate Convex queries.
export const tick = internalMutation({
  args: { id: v.union(v.id("billingContracts"), v.id("billingGrants")) },
  handler: async (ctx, { id }) => {
    if (await ctx.db.get(id)) await ctx.db.patch(id, { tick: Date.now() })
  },
})
async function wake(
  ctx: MutationCtx,
  id: Id<"billingContracts"> | Id<"billingGrants">,
  at: number,
) {
  if (at > Date.now()) await ctx.scheduler.runAt(at, internal.billing.tick, { id })
}
function couponCode(code: string) {
  const cleaned = code.trim().toUpperCase()
  if (!/^[A-Z0-9_-]{3,32}$/.test(cleaned)) throw new Error("Código de cupom inválido.")
  return cleaned
}
async function getCoupon(ctx: Ctx, code: string) {
  return ctx.db
    .query("billingCoupons")
    .withIndex("by_code", (q) => q.eq("env", environment()).eq("code", code))
    .unique()
}
export const reserve = internalMutation({
  args: { ...purchase, reference: v.string() },
  handler: async (ctx, args) => {
    const { organizationId: id, reference, plan } = args
    const { user } = await member(ctx, id, true)
    if (!user.emailVerified || !user.email)
      throw new Error("Verifique seu e-mail antes de continuar.")
    if (!ready(id)) throw new Error("Checkout indisponível nesta empresa.")
    const current = await summary(ctx, id)
    const coupon = args.coupon?.trim() ? couponCode(args.coupon) : undefined
    if (current.blocked) {
      const c = await latest(ctx, id)
      if (current.checkoutUrl && c?.plan === plan && c.coupon === coupon)
        return { url: current.checkoutUrl }
      throw new Error("Já existe um pagamento, contrato ou acesso em andamento.")
    }
    let amountCents: number = prices[plan]
    if (coupon) {
      const offer = await getCoupon(ctx, coupon)
      if (plan !== "mentoria" || !offer || offer.until <= Date.now())
        throw new Error("Cupom indisponível para esta compra.")
      amountCents = Math.round((amountCents * (100 - offer.percent)) / 100)
    }
    const now = Date.now()
    const contract = await ctx.db.insert("billingContracts", {
      env: environment(),
      organizationId: id,
      reference,
      createdAt: now,
      createdBy: user.authUserId,
      plan,
      amountCents,
      coupon,
      state: "creating",
      stateAt: now,
    })
    await identify(ctx, id, user)
    await mailCheckout(ctx, contract)
    await wake(ctx, contract, now + 300001)
    if (plan === "mentoria") await wake(ctx, contract, now + day)
    await audit(ctx, id, "checkout", reference, user.authUserId)
    return { email: user.email, amountCents }
  },
})
export const finish = internalMutation({
  args: {
    reference: v.string(),
    result: v.union(
      v.object({ providerId: v.string(), url: v.string() }),
      v.literal("failed"),
      v.literal("uncertain"),
    ),
  },
  handler: async (ctx, { reference, result }) => {
    const c = await byRef(ctx, reference)
    if (!c || c.state !== "creating") throw new Error("Checkout não localizado.")
    if (
      typeof result !== "string" &&
      (!result.providerId || (await byProvider(ctx, result.providerId)))
    )
      throw new Error("Identificador de pagamento já vinculado.")
    const update =
      typeof result === "string" ? { state: result } : { state: "pending" as const, ...result }
    await ctx.db.patch(c._id, { ...update, stateAt: c.createdAt })
    await audit(ctx, c.organizationId, update.state, reference)
  },
})
export const checkout = action({
  args: purchase,
  handler: async (ctx, args): Promise<{ url: string }> => {
    const reference = crypto.randomUUID()
    // The mutation independently checks the verified identity before creating any charge.
    if (!(await confirmPrimary(ctx))) throw new Error("Verifique seu e-mail antes de continuar.")
    const reserved = await ctx.runMutation(internal.billing.reserve, { ...args, reference })
    if (reserved.url) return { url: reserved.url }
    if (!reserved.email || !reserved.amountCents)
      throw new Error("Dados para cobrança incompletos.")
    let result
    try {
      result = await createCheckout({
        reference,
        plan: args.plan,
        amountCents: reserved.amountCents,
        email: reserved.email,
      })
    } catch (error) {
      const failed = error instanceof CheckoutRejectedError
      await ctx.runMutation(internal.billing.finish, {
        reference,
        result: failed ? "failed" : "uncertain",
      })
      throw new Error(
        failed
          ? "O Mercado Pago recusou a criação do checkout. Confira seu cadastro."
          : "Aguardando conferência do checkout. Evite uma nova cobrança.",
      )
    }
    await ctx.runMutation(internal.billing.finish, { reference, result })
    return { url: result.url }
  },
})
export const canCancel = internalQuery({
  args: { organizationId },
  handler: async (ctx, { organizationId: id }) => {
    await member(ctx, id, true)
    const c = await latest(ctx, id)
    if (
      !gatewayReady() ||
      !c?.providerId ||
      c.plan === "mentoria" ||
      !["pending", "authorized", "paused"].includes(c.state)
    )
      throw new Error("Não há renovação disponível para cancelamento.")
    return { reference: c.reference, providerId: c.providerId }
  },
})
export const cancel = action({
  args: { organizationId },
  handler: async (ctx, args): Promise<boolean> => {
    const subscription = await ctx.runQuery(internal.billing.canCancel, args)
    await cancelSubscription(subscription.providerId, subscription.reference)
    return ctx.runMutation(internal.billing.recordSubscription, {
      ...subscription,
      status: "cancelled",
      updatedAt: Date.now(),
    })
  },
})
export const recordSubscription = internalMutation({
  args: {
    reference: v.string(),
    providerId: v.string(),
    status: subscriptionState,
    updatedAt: v.number(),
  },
  handler: async (ctx, a) => {
    const c = await byRef(ctx, a.reference)
    if (
      !c ||
      c.providerId !== a.providerId ||
      c.plan === "mentoria" ||
      !Number.isSafeInteger(a.updatedAt) ||
      a.updatedAt > Date.now() + 300000
    )
      return false
    if (c.state === "cancelled") return a.status === "cancelled"
    if (
      a.status !== "cancelled" &&
      (a.updatedAt < c.stateAt || (a.status === "pending" && c.state !== "pending"))
    )
      return false
    if (c.state === a.status && a.updatedAt === c.stateAt) return true
    await ctx.db.patch(c._id, { state: a.status, stateAt: a.updatedAt })
    if (a.status === "cancelled") await mailCancelled(ctx, c)
    await audit(ctx, c.organizationId, a.status, c.reference)
    return true
  },
})

const terminal = (s: string) => ["refunded", "charged_back"].includes(s)
export const recordPayment = internalMutation({
  args: {
    reference: v.string(),
    providerId: v.string(),
    paymentId: v.string(),
    amountCents: v.number(),
    status: paymentState,
    updatedAt: v.number(),
    approvedAt: v.optional(v.number()),
    cycleAt: v.optional(v.number()),
  },
  handler: async (ctx, p) => {
    const c = await byRef(ctx, p.reference)
    const env = environment()
    if (
      !c ||
      !p.paymentId ||
      !c.providerId ||
      c.providerId !== p.providerId ||
      p.amountCents !== c.amountCents ||
      !Number.isSafeInteger(p.updatedAt) ||
      p.updatedAt < c.createdAt - 60000 ||
      p.updatedAt > Date.now() + 300000
    )
      return false
    const old = await ctx.db
      .query("billingPayments")
      .withIndex("by_payment", (q) => q.eq("env", env).eq("paymentId", p.paymentId))
      .unique()
    if (old) {
      if (old.contractId !== c._id || old.updatedAt > p.updatedAt) return false
      if (old.status === p.status && old.updatedAt === p.updatedAt) return true
      if (
        terminal(old.status) ||
        (old.status === "approved" && ["pending", "rejected"].includes(p.status)) ||
        (old.status === "review" && !terminal(p.status) && p.updatedAt === old.updatedAt)
      )
        return false
    }
    let startsAt = old?.startsAt,
      until = old?.until
    let status = p.status
    const approvedAt = old?.approvedAt ?? p.approvedAt
    if (status === "approved") {
      if (
        !approvedAt ||
        !Number.isSafeInteger(approvedAt) ||
        approvedAt < c.createdAt - 60000 ||
        approvedAt > p.updatedAt ||
        approvedAt > Date.now() + 300000
      )
        return false
      const latestContract = await latest(ctx, c.organizationId)
      if (c.plan === "mentoria") {
        const prior = await ctx.db
          .query("billingPayments")
          .withIndex("by_coverage", (q) => q.eq("contractId", c._id).eq("status", "approved"))
          .first()
        if (prior && prior.paymentId !== p.paymentId) status = "review"
      } else {
        const base = p.cycleAt
        if (
          !base ||
          !Number.isSafeInteger(base) ||
          base < c.createdAt - 60000 ||
          base > approvedAt + 31 * day
        )
          return false
        if (startsAt !== undefined && startsAt !== base) return false
        startsAt = base
        until = plusMonths(base, 1)
        const covered = await ctx.db
          .query("billingPayments")
          .withIndex("by_coverage", (q) =>
            q.eq("contractId", c._id).eq("status", "approved").eq("until", plusMonths(base, 1)),
          )
          .take(4)
        if (covered.some((other) => other.paymentId !== p.paymentId && other.startsAt === base))
          status = "review"
        if (c.state === "cancelled" && base > c.stateAt + 60000) status = "review"
      }
      if (latestContract?._id !== c._id && old?.status !== "approved") status = "review"
      if (status === "review" && latestContract)
        await ctx.db.patch(latestContract._id, { issue: "payment_conflict" })
    }
    const values = {
      env,
      organizationId: c.organizationId,
      contractId: c._id,
      paymentId: p.paymentId,
      status,
      updatedAt: p.updatedAt,
      amountCents: p.amountCents,
      approvedAt,
      startsAt,
      until,
    }
    if (old) await ctx.db.patch(old._id, values)
    else await ctx.db.insert("billingPayments", values)
    if (status !== old?.status && (status === "approved" || status === "rejected"))
      await mailPayment(ctx, c, p.paymentId)
    if (status === "approved" && until && startsAt && old?.status !== "approved") {
      await wake(ctx, c._id, startsAt)
      await wake(ctx, c._id, until)
    }
    await audit(ctx, c.organizationId, "payment." + status + "." + p.paymentId, c.reference)
    return true
  },
})

function validateEnd(ms: number) {
  if (!Number.isSafeInteger(ms) || ms <= Date.now() || ms > Date.now() + 366 * day)
    throw new Error("Informe uma data futura em até 366 dias.")
}
export const schedule = mutation({
  args: { organizationId, startsAt: v.number() },
  handler: async (ctx, { organizationId: id, startsAt }) => {
    const user = await requirePlatformAdmin(ctx)
    checkCompany(id)
    const startOfToday = Math.floor((Date.now() - 10800000) / day) * day + 10800000
    if (
      !Number.isSafeInteger(startsAt) ||
      startsAt < startOfToday ||
      startsAt > Date.now() + 366 * day
    )
      throw new Error("Data de início inválida.")
    const c = await latest(ctx, id)
    if (
      !c ||
      c.plan !== "mentoria" ||
      c.scheduledAt !== undefined ||
      c.issue ||
      (await ctx.db.get(id))?.status !== "active"
    )
      throw new Error("Esta mentoria não pode ser agendada.")
    const paid = await ctx.db
      .query("billingPayments")
      .withIndex("by_coverage", (q) => q.eq("contractId", c._id).eq("status", "approved"))
      .unique()
    if (!paid?.approvedAt) throw new Error("Aguardando pagamento aprovado.")
    const until = plusMonths(startsAt, 3)
    await ctx.db.patch(c._id, { scheduledAt: startsAt })
    await ctx.db.patch(paid._id, { startsAt, until })
    await mailSchedule(ctx, c, paid._id)
    await wake(ctx, c._id, startsAt)
    await wake(ctx, c._id, until)
    await audit(ctx, id, "schedule." + startsAt, c.reference, user.authUserId)
    await logSupport(ctx, user.authUserId, id, "Início da mentoria agendado")
  },
})
export const grant = mutation({
  args: {
    organizationId,
    plan: v.union(recurringPlan, v.null()),
    reason: v.string(),
    until: v.number(),
  },
  handler: async (ctx, { organizationId: id, plan, until, reason }) => {
    const user = await requirePlatformAdmin(ctx)
    checkCompany(id)
    if (
      (await ctx.db.get(id))?.status !== "active" ||
      reason.trim().length < 5 ||
      reason.length > 300
    )
      throw new Error("Confira a empresa e informe um motivo com 5 a 300 caracteres.")
    if (plan) validateEnd(until)
    const grantId = await ctx.db.insert("billingGrants", {
      env: environment(),
      organizationId: id,
      actor: user.authUserId,
      plan,
      reason: reason.trim(),
      until: plan ? until : 0,
      at: Date.now(),
    })
    if (plan) await wake(ctx, grantId, until)
    await audit(ctx, id, plan ? "grant." + plan : "grant.revoked", undefined, user.authUserId)
    await logSupport(
      ctx,
      user.authUserId,
      id,
      plan
        ? "Acesso temporário concedido · " + (plan === "gestao" ? "Gestão" : "Hunter")
        : "Acesso temporário revogado",
      reason.trim(),
    )
  },
})
export const coupon = mutation({
  args: { code: v.string(), percent: v.number(), until: v.number() },
  handler: async (ctx, a) => {
    const user = await requirePlatformAdmin(ctx)
    if (!["test", "live"].includes(process.env.MP_BILLING_ENV ?? ""))
      throw new Error("Configure o ambiente de cobrança.")
    const code = couponCode(a.code)
    const existing = await getCoupon(ctx, code)
    if (a.until !== 0) validateEnd(a.until)
    if (
      (a.until === 0 && !existing) ||
      !Number.isInteger(a.percent) ||
      a.percent < 1 ||
      a.percent > 90
    )
      throw new Error("O desconto deve ficar entre 1% e 90%.")
    const values = {
      env: environment(),
      code,
      percent: a.percent,
      until: a.until,
      actor: user.authUserId,
      at: Date.now(),
    }
    if (existing) await ctx.db.patch(existing._id, values)
    else await ctx.db.insert("billingCoupons", values)
    await audit(
      ctx,
      undefined,
      "coupon." + code + "." + a.percent + "." + a.until,
      undefined,
      user.authUserId,
    )
  },
})
export const overview = query({
  args: { company: v.optional(v.string()), couponsOnly: v.optional(v.boolean()) },
  handler: async (ctx, { company, couponsOnly }) => {
    await requirePlatformAdmin(ctx)
    const env = environment()
    const scoped = company !== undefined
    // A malformed or removed company must never fall back to all customers.
    const target =
      scoped && company.length < 128 ? ctx.db.normalizeId("organizations", company) : null
    const org = target ? await ctx.db.get("organizations", target) : null
    const [orgs, receipts, offers] = await Promise.all([
      couponsOnly
        ? []
        : scoped
          ? org
            ? [org]
            : []
          : ctx.db
              .query("organizations")
              .withIndex("by_status", (q) => q.eq("status", "active"))
              .take(151),
      couponsOnly
        ? []
        : scoped
          ? org
            ? ctx.db
                .query("billingPayments")
                .withIndex("by_org", (q) => q.eq("env", env).eq("organizationId", org._id))
                .order("desc")
                .take(101)
            : []
          : ctx.db
              .query("billingPayments")
              .withIndex("by_env", (q) => q.eq("env", env))
              .order("desc")
              .take(101),
      scoped
        ? []
        : ctx.db
            .query("billingCoupons")
            .withIndex("by_code", (q) => q.eq("env", env))
            .take(101),
    ])
    const now = Date.now()
    const companies = await Promise.all(
      orgs.slice(0, 150).map(async (o) => ({
        organizationId: o._id,
        name: o.name,
        suspended: o.status !== "active",
        ...(await platformBillingSummary(ctx, o, now)),
      })),
    )
    const payments = await Promise.all(
      receipts.slice(0, 100).map(async (p) => ({
        ...receipt(p),
        at: p.status === "approved" ? (p.approvedAt ?? p.updatedAt) : p.updatedAt,
        name: org?.name ?? (await ctx.db.get(p.organizationId))?.name ?? "Empresa removida",
      })),
    )
    return {
      companies,
      mail: await mailReport(ctx),
      checks: {
        enforced: process.env.BRANCH_BILLING_MODE === "enforced" && env === "live",
        gateway: env === "live" && gatewayReady(),
        trial: process.env.BRANCH_ONBOARDING_TRIAL_ENABLED === "true",
      },
      payments,
      coupons: offers.slice(0, 100).map(({ code, percent, until }) => ({ code, percent, until })),
      partial: orgs.length > 150 || offers.length > 100 || receipts.length > 100,
    }
  },
})

function canRecover(c: Contract) {
  return (
    !c.providerId &&
    (c.state === "uncertain" || (c.state === "creating" && Date.now() - c.createdAt > 300000))
  )
}
// Only the gateway may restore this link, after an authenticated lookup by external reference.
export const bindUncertain = internalMutation({
  args: { reference: v.string(), providerId: v.string() },
  handler: async (ctx, { reference, providerId }) => {
    const c = await byRef(ctx, reference)
    if (!providerId || !c || !canRecover(c) || (await byProvider(ctx, providerId))) return false
    await ctx.db.patch(c._id, { providerId, state: "pending", stateAt: c.createdAt })
    await audit(ctx, c.organizationId, "recovered", reference)
    return true
  },
})

// Check the exemption without returning the internal organization's identity.
export const internalAccountReady = internalQuery({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const id = ctx.db.normalizeId("organizations", process.env.BRANCH_ORGANIZATION_ID ?? "")
    if (!id || mode(id) !== "internal") return false
    const organization = await ctx.db.get("organizations", id)
    return organization?.status === "active"
  },
})

async function eligible(ctx: Ctx, id: OrgId, userId: string) {
  if (process.env.BRANCH_ONBOARDING_TRIAL_ENABLED !== "true" || mode(id) !== "enabled") return false
  const [contract, grant, trial] = await Promise.all([
    latest(ctx, id),
    ctx.db
      .query("billingGrants")
      .withIndex("by_org", (q) => q.eq("env", environment()).eq("organizationId", id))
      .first(),
    ctx.db
      .query("onboardingTrials")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first(),
  ])
  return !contract && !grant && !trial
}
export const startTrial = mutation({
  args: { organizationId },
  handler: async (ctx, { organizationId: id }) => {
    const { user } = await member(ctx, id, true)
    if (!user.emailVerified || !user.email || !(await eligible(ctx, id, user.authUserId)))
      throw new Error("Período de avaliação indisponível.")
    const at = Date.now(),
      until = at + 7 * day
    await ctx.db.insert("onboardingTrials", { userId: user.authUserId, organizationId: id, at })
    const grantId = await ctx.db.insert("billingGrants", {
      env: environment(),
      organizationId: id,
      actor: user.authUserId,
      plan: "gestao",
      reason: "Avaliação de sete dias sem renovação",
      until,
      at,
    })
    await wake(ctx, grantId, until)
    await audit(ctx, id, "trial.gestao", undefined, user.authUserId)
  },
})
