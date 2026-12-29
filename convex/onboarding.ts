import { v } from "convex/values"
import { query, mutation, type MutationCtx, type QueryCtx } from "./_generated/server"
import type { Doc } from "./_generated/dataModel"
import { day, environment, latest, mode, summary, type OrgId, type Plan } from "./billingAccess"
import { findActiveMembership, requireAuthenticatedUser } from "./tenant"
import { mailMeeting } from "./onboardingMail"

type Ctx = MutationCtx | QueryCtx
type State = Awaited<ReturnType<typeof summary>>
const organizationId = v.id("organizations")
const steps: Record<Plan, string[]> = {
  hunter: ["extension", "connect", "costs", "simulation"],
  gestao: ["connect", "sync", "tax", "costs", "stock", "finance", "tour", "extension"],
  mentoria: ["profile", "meeting", "contact", "program", "materials", "setup"],
}
const optional: Record<Plan, string[]> = {
  hunter: ["costs"],
  gestao: ["tax", "costs", "stock", "finance", "extension"],
  mentoria: ["contact"],
}
async function owner(ctx: Ctx, id: OrgId) {
  const user = await requireAuthenticatedUser(ctx)
  const current = await findActiveMembership(ctx, user.authUserId)
  if (!current || current.membership.role !== "owner" || current.organization._id !== id)
    throw new Error("Apenas o proprietário da empresa selecionada pode continuar.")
  return user
}
export function profileFor(ctx: Ctx, id: OrgId) {
  return ctx.db
    .query("onboardingProfiles")
    .withIndex("by_organization", (q) => q.eq("organizationId", id))
    .unique()
}
export async function identify(
  ctx: MutationCtx,
  id: OrgId,
  user: Awaited<ReturnType<typeof requireAuthenticatedUser>>,
) {
  const profile = await profileFor(ctx, id)
  const values = {
    ownerId: user.authUserId,
    verifiedEmail: user.emailVerified && user.email ? user.email : undefined,
  }
  if (!profile)
    return ctx.db.insert("onboardingProfiles", {
      organizationId: id,
      ...values,
      createdAt: Date.now(),
    })
  if (profile.ownerId !== values.ownerId || profile.verifiedEmail !== values.verifiedEmail)
    await ctx.db.patch(profile._id, values)
  return profile._id
}
function journeyPlan(info: State): Plan | null {
  if (info.status === "review") return null
  if (info.plan === "mentoria" && (info.status === "scheduled" || info.status === "active"))
    return "mentoria"
  return info.gestao ? "gestao" : info.hunter ? "hunter" : null
}
async function saved(ctx: Ctx, id: OrgId, plan: Plan) {
  const row = await ctx.db
    .query("onboardingJourneys")
    .withIndex("by_org_plan", (q) => q.eq("organizationId", id).eq("plan", plan))
    .unique()
  const contract = plan === "mentoria" ? (await latest(ctx, id))?._id : undefined
  const same = row?.contract === contract
  return {
    row,
    contract,
    done: same ? (row?.done ?? []) : [],
    skipped: same ? (row?.skipped ?? []) : [],
    collapsed: same && !!row?.collapsed,
  }
}
// Read progress in the existing authenticated lookup to avoid an extra request for each quote.
export async function hunterSetup(ctx: Ctx, id: OrgId, step: "extension" | "simulation") {
  const info = await summary(ctx, id)
  const { hunter, gestao, enforced } = info
  const plan = journeyPlan(info)
  let pending = false
  if ((plan === "hunter" || plan === "gestao") && steps[plan].includes(step)) {
    const { done } = await saved(ctx, id, plan)
    pending = !done.includes(step)
  }
  return { access: { hunter, gestao, enforced }, hunterSetup: pending }
}
async function progress(ctx: Ctx, id: OrgId, plan: Plan, info: State) {
  const { done, skipped, contract, collapsed } = await saved(ctx, id, plan)
  const completed = new Set(done)
  if (plan === "mentoria") {
    if (info.startsAt !== null) completed.add("meeting")
  } else {
    const linked = await ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_organization", (q) => q.eq("organizationId", id))
      .first()
    if (linked) completed.add("connect")
    const cost = await ctx.db
      .query("productCostVersions")
      .withIndex("by_org_item_date", (q) => q.eq("organizationId", id))
      .first()
    if (cost) completed.add("costs")
    if (plan === "gestao") {
      const [defaults, stock, card, ml, all] = await Promise.all([
        ctx.db
          .query("marketplaceCostDefaults")
          .withIndex("by_org_date", (q) => q.eq("organizationId", id))
          .order("desc")
          .first(),
        ctx.db
          .query("stockProducts")
          .withIndex("by_organization", (q) => q.eq("organizationId", id))
          .first(),
        ctx.db
          .query("paymentCards")
          .withIndex("by_org_archived", (q) => q.eq("organizationId", id).eq("archived", false))
          .first(),
        ...(["mercado_livre", "all"] as const).map((provider) =>
          ctx.db
            .query("externalSyncStatus")
            .withIndex("by_organization_provider", (q) =>
              q.eq("organizationId", id).eq("provider", provider),
            )
            .order("desc")
            .first(),
        ),
      ])
      if (defaults?.taxRate !== undefined) completed.add("tax")
      if (stock) completed.add("stock")
      if (card && !card.archived) completed.add("finance")
      if (linked && (ml?.lastSuccessAt || all?.lastSuccessAt)) completed.add("sync")
    }
  }
  const omitted = skipped.filter((s) => !completed.has(s))
  const total = steps[plan].length
  return {
    contract,
    done: [...completed],
    skipped: omitted,
    collapsed,
    percent: Math.round((100 * (completed.size + omitted.length)) / total),
  }
}
export async function onboardingComplete(ctx: Ctx, id: OrgId): Promise<boolean> {
  if (mode(id) !== "enabled") return true
  const info = await summary(ctx, id)
  const plan = journeyPlan(info)
  return !plan || (await progress(ctx, id, plan, info)).percent === 100
}
function materials() {
  try {
    const u = new URL(process.env.ONBOARDING_MATERIALS_URL ?? "")
    return u.protocol === "https:" && !u.username && !u.password ? u.href : null
  } catch {
    return null
  }
}
function contact() {
  const phone = process.env.ONBOARDING_WHATSAPP?.replace(/[\s()+-]/g, "")
  return phone && /^[1-9]\d{9,14}$/.test(phone) ? phone : "5511932359206"
}
export const mine = query({
  args: { organizationId },
  handler: async (ctx, { organizationId: id }) => {
    await owner(ctx, id)
    if (mode(id) !== "enabled") return null
    const info = await summary(ctx, id)
    const plan = journeyPlan(info)
    if (!plan) return null
    const [p, state] = await Promise.all([profileFor(ctx, id), progress(ctx, id, plan, info)])
    const mentor = plan === "mentoria"
    const active = !mentor || info.status === "active"
    return {
      plan,
      name: p?.name ?? "",
      experience: p?.experience ?? "",
      goal: mentor && p?.profileForContract === state.contract ? (p?.goal ?? "") : "",
      budget: mentor && p?.profileForContract === state.contract ? (p?.budget ?? "") : "",
      requestedDate: mentor && p?.requestFor === state.contract ? (p?.requestedDate ?? "") : "",
      startsAt: info.startsAt,
      until: info.until,
      active,
      done: state.done,
      skipped: state.skipped,
      collapsed: state.collapsed,
      materialUrl: mentor && active ? materials() : null,
      whatsapp: mentor ? contact() : null,
    }
  },
})
export const visit = mutation({
  args: { organizationId, product: v.boolean() },
  handler: async (ctx, { organizationId: id, product }) => {
    const user = await owner(ctx, id)
    if (mode(id) !== "enabled") return
    const profile = await profileFor(ctx, id)
    const now = Date.now()
    const recent = profile?.lastSeen && now - profile.lastSeen < 15 * 60000
    if (recent && (!product || profile.firstUseAt)) return
    const first = product && !profile?.firstUseAt && (await summary(ctx, id)).hunter
    if (recent && !first) return
    const key = profile?._id ?? (await identify(ctx, id, user))
    await ctx.db.patch(key, { lastSeen: now, ...(first ? { firstUseAt: now } : {}) })
  },
})
function validDate(s: string) {
  const now = Date.now() - 3 * 3600000
  const iso = (at: number) => new Date(at).toISOString().slice(0, 10)
  const ms = Date.parse(s + "T00:00:00Z")
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(ms) &&
    iso(ms) === s &&
    s > iso(now) &&
    s <= iso(now + 180 * day)
  )
}
export const update = mutation({
  args: {
    organizationId,
    step: v.optional(v.string()),
    action: v.optional(v.union(v.literal("done"), v.literal("skip"), v.literal("undo"))),
    collapsed: v.optional(v.boolean()),
    profile: v.optional(v.object({ experience: v.string(), goal: v.string(), budget: v.string() })),
    requestedDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { organizationId: id, profile, step, action, requestedDate } = args
    const user = await owner(ctx, id)
    const info = await summary(ctx, id)
    const plan = journeyPlan(info)
    if (mode(id) !== "enabled" || !plan)
      throw new Error("O plano não está disponível nesta empresa.")
    const old = await saved(ctx, id, plan)
    const done = new Set(old.done),
      skipped = new Set(old.skipped)
    const invalid = () => new Error("Etapa indisponível neste plano.")
    if (step !== undefined || action !== undefined) {
      if (
        !step ||
        !action ||
        !steps[plan].includes(step) ||
        ["connect", "profile", "meeting"].includes(step) ||
        (action !== "done" && !optional[plan].includes(step)) ||
        (plan === "mentoria" && info.status !== "active" && ["materials", "setup"].includes(step))
      )
        throw invalid()
      if (
        action === "done" &&
        done.has(step) &&
        !profile &&
        !requestedDate &&
        args.collapsed === undefined
      )
        return
      done.delete(step)
      skipped.delete(step)
      if (action === "done") done.add(step)
      if (action === "skip") skipped.add(step)
    }
    if (profile || requestedDate !== undefined) {
      if (plan !== "mentoria" || !old.contract) throw invalid()
      const key = (await profileFor(ctx, id))?._id ?? (await identify(ctx, id, user))
      if (profile) {
        const { experience, goal, budget } = profile
        if (
          !experience.trim() ||
          experience.length > 100 ||
          !goal.trim() ||
          goal.length > 500 ||
          budget.length > 80
        )
          throw new Error("Revise sua experiência e seu objetivo.")
        await ctx.db.patch(key, {
          profileForContract: old.contract,
          experience: experience.trim(),
          goal: goal.trim(),
          budget: budget.trim(),
        })
        done.add("profile")
      }
      if (requestedDate !== undefined) {
        if (info.startsAt !== null || !validDate(requestedDate))
          throw new Error(
            "Escolha uma data entre amanhã e os próximos 180 dias, antes da confirmação da equipe.",
          )
        const prev = await ctx.db.get(key)
        if (prev?.requestedDate !== requestedDate || prev.requestFor !== old.contract) {
          await ctx.db.patch(key, { requestedDate, requestFor: old.contract })
          await mailMeeting(ctx, id, requestedDate)
        }
      }
    }
    const data = {
      organizationId: id,
      plan,
      contract: old.contract,
      done: [...done],
      skipped: [...skipped],
      collapsed: args.collapsed ?? old.collapsed,
      updatedAt: Date.now(),
    }
    if (old.row) await ctx.db.patch(old.row._id, data)
    else await ctx.db.insert("onboardingJourneys", data)
  },
})
export async function metrics(ctx: QueryCtx, o: Doc<"organizations">, info: State) {
  const id = o._id
  if (mode(id) !== "enabled") return null
  const plan = journeyPlan(info)
  const [p, state, paid, contract] = await Promise.all([
    profileFor(ctx, id),
    plan ? progress(ctx, id, plan, info) : null,
    ctx.db
      .query("billingPayments")
      .withIndex("by_org_status", (q) =>
        q.eq("env", environment()).eq("organizationId", id).eq("status", "approved"),
      )
      .first(),
    latest(ctx, id),
  ])
  return {
    percent: state?.percent ?? null,
    paid: !!paid,
    tracking: !!p?.lastSeen,
    firstUseAt: p?.firstUseAt ?? null,
    lastSeen: p?.lastSeen ?? null,
    createdAt: o.createdAt,
    abandonedAt:
      contract &&
      contract.state === "pending" &&
      ((info.checkoutUrl && info.status === "pending") ||
        (info.status === "expired" && contract.plan === "mentoria" && !paid))
        ? contract.createdAt + day
        : null,
    cancelled: contract?.state === "cancelled",
    requestedDate:
      plan === "mentoria" && p?.requestFor === state?.contract ? (p?.requestedDate ?? null) : null,
    goal:
      plan === "mentoria" && p?.profileForContract === state?.contract ? (p?.goal ?? null) : null,
    budget:
      plan === "mentoria" && p?.profileForContract === state?.contract ? (p?.budget ?? null) : null,
    experience: p?.experience ?? null,
    name: p?.name ?? null,
  }
}
