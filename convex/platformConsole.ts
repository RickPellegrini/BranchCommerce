import { paginationOptsValidator } from "convex/server"
import { v } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import { mutation, query, type QueryCtx } from "./_generated/server"
import { environment } from "./billingAccess"
import { profileFor } from "./onboarding"
import { platformAccount, platformPayments } from "./platformAccountHelpers"
import { logSupport, organizationCosts, platformCompany } from "./platformOrganizations"
import { findActiveMembership, requireAuthenticatedUser, requirePlatformAdmin } from "./tenant"

const organizationId = v.id("organizations")
const teamLimit = 200
const tenMinutes = 600_000

// This is the only operation here for ordinary logins. A browser may only
// record its own visit on the active membership; never use the supplied ID to
// select a different company. No clerkUserId is returned to the directory.
export const visit = mutation({
  args: { organizationId },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx)
    const active = await findActiveMembership(ctx, user.authUserId)
    if (!active || active.organization._id !== args.organizationId) return false
    const memberId = active.membership._id
    const last = await ctx.db
      .query("memberVisits")
      .withIndex("by_member", (q) => q.eq("memberId", memberId))
      .unique()
    const now = Date.now()
    if (last && now - last.lastAccessAt < tenMinutes) return false
    const name = user.name?.trim().slice(0, 120) || undefined
    if (last) await ctx.db.patch(last._id, { lastAccessAt: now, name })
    else
      await ctx.db.insert("memberVisits", {
        organizationId: args.organizationId,
        memberId,
        name,
        lastAccessAt: now,
      })
    return true
  },
})

function contact(m: Doc<"organizationMembers">) {
  return (m.normalizedEmail?.trim() || m.email?.trim())?.toLowerCase() || null
}

function memberRow(
  m: Doc<"organizationMembers">,
  seen: Doc<"memberVisits"> | null | undefined,
  profile: Doc<"onboardingProfiles"> | null,
  holdsCard: boolean,
) {
  const ownerProfile = m.role === "owner" && profile?.ownerId === m.authUserId ? profile : null
  return {
    id: m._id,
    role: m.role,
    status: m.status,
    email: contact(m),
    name: seen?.name || ownerProfile?.name || null,
    lastAccessAt: seen?.lastAccessAt ?? null,
    reimbursements: m.status === "active" && holdsCard,
  }
}
function invitationRow(i: Doc<"organizationInvitations">) {
  return { id: i._id, email: i.normalizedEmail, role: i.role }
}

const pageArgs = { paginationOpts: paginationOptsValidator }

// Larger teams can be loaded incrementally in the selected company's drawer.
// Re-evaluate access on every page and never join members by e-mail.
export const members = query({
  args: { organizationId, ...pageArgs },
  handler: async (ctx, { organizationId: id, paginationOpts }) => {
    await requirePlatformAdmin(ctx)
    const [result, profile] = await Promise.all([
      ctx.db
        .query("organizationMembers")
        .withIndex("by_organization", (q) => q.eq("organizationId", id))
        .paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, 50) }),
      profileFor(ctx, id),
    ])
    const page = await Promise.all(
      result.page.map(async (m) => {
        const [seen, card] = await Promise.all([
          ctx.db
            .query("memberVisits")
            .withIndex("by_member", (q) => q.eq("memberId", m._id))
            .unique(),
          ctx.db
            .query("paymentCards")
            .withIndex("by_organization_and_holder_and_payer_and_archived", (q) =>
              q
                .eq("organizationId", id)
                .eq("holder", m.authUserId)
                .eq("payer", "holder")
                .eq("archived", false),
            )
            .first(),
        ])
        return memberRow(m, seen?.organizationId === id ? seen : null, profile, !!card)
      }),
    )
    return { ...result, page }
  },
})
export const invitations = query({
  args: { organizationId, ...pageArgs },
  handler: async (ctx, { organizationId: id, paginationOpts }) => {
    await requirePlatformAdmin(ctx)
    const page = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_organization_and_status", (q) =>
        q.eq("organizationId", id).eq("status", "pending"),
      )
      .paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, 50) })
    return { ...page, page: page.page.map(invitationRow) }
  },
})

async function team(ctx: QueryCtx, id: Id<"organizations">) {
  const [rows, invited, visits, profile, cards] = await Promise.all([
    ctx.db
      .query("organizationMembers")
      .withIndex("by_organization", (q) => q.eq("organizationId", id))
      .take(teamLimit + 1),
    ctx.db
      .query("organizationInvitations")
      .withIndex("by_organization_and_status", (q) =>
        q.eq("organizationId", id).eq("status", "pending"),
      )
      .take(teamLimit + 1),
    ctx.db
      .query("memberVisits")
      .withIndex("by_organization", (q) => q.eq("organizationId", id))
      .take(teamLimit + 1),
    profileFor(ctx, id),
    ctx.db
      .query("paymentCards")
      .withIndex("by_org_archived", (q) => q.eq("organizationId", id).eq("archived", false))
      .take(teamLimit + 1),
  ])
  const teamPartial = [rows, invited, visits, cards].some((page) => page.length > teamLimit)
  const holders = new Set(cards.filter((c) => c.payer === "holder").map((c) => c.holder))
  const byMember = new Map(visits.map((v) => [v.memberId, v]))
  const members = rows
    .slice(0, teamLimit)
    .map((m) => memberRow(m, byMember.get(m._id), profile, holders.has(m.authUserId)))
  const invitations = invited.slice(0, teamLimit).map(invitationRow)
  const active = members.filter((m) => m.status === "active")
  const owners = active.filter((m) => m.role === "owner")
  const pendingOwner = invitations.find((i) => i.role === "owner")
  // Group by e-mail for reporting only. Distinct login records retain their
  // individual roles, and a missing address must never merge two users.
  const memberCount = new Set(active.map((m) => (m.email ? "email:" + m.email : "id:" + m.id))).size
  return {
    memberCount,
    loginCount: active.length,
    pendingCount: invitations.length,
    teamPartial,
    ownerEmail: owners.length
      ? (owners.find((m) => m.email)?.email ?? null)
      : (pendingOwner?.email ?? null),
    ownerPending: !owners.length && !!pendingOwner,
    members,
    invitations,
  }
}

export const directory = query({
  args: pageArgs,
  handler: async (ctx, { paginationOpts }) => {
    await requirePlatformAdmin(ctx)
    const page = await ctx.db
      .query("organizations")
      .order("desc")
      .paginate({
        ...paginationOpts,
        numItems: Math.min(paginationOpts.numItems, 20),
        maximumBytesRead: 2_000_000,
      })
    const now = Date.now()
    const companies = await Promise.all(
      page.page.map(async (o) => {
        const [account, staff, connection] = await Promise.all([
          platformAccount(ctx, o, now),
          team(ctx, o._id),
          ctx.db
            .query("mercadoLivreAccounts")
            .withIndex("by_organization", (q) => q.eq("organizationId", o._id))
            .first(),
        ])
        return {
          ...account,
          ...staff,
          organizationId: o._id,
          name: o.name,
          slug: o.slug,
          createdAt: o.createdAt,
          organizationStatus: o.status,
          isPlatform: platformCompany(o),
          linked: !!connection,
        }
      }),
    )
    return { ...page, page: companies }
  },
})

function supportEntry(log: Doc<"platformSupportLog">, name: string) {
  return {
    id: log._id,
    organizationId: log.organizationId,
    name,
    at: log.at,
    actor: log.source === "team" ? "Equipe" : "Super Admin",
    // Earlier log entries were created exclusively by inspectCosts.
    action: log.action ?? "Diagnóstico de custos consultado",
    reason: log.reason ?? null,
  }
}
export const audit = query({
  args: pageArgs,
  handler: async (ctx, { paginationOpts }) => {
    await requirePlatformAdmin(ctx)
    const result = await ctx.db
      .query("platformSupportLog")
      .withIndex("by_time")
      .order("desc")
      .paginate({
        ...paginationOpts,
        numItems: Math.min(paginationOpts.numItems, 20),
      })
    const names = new Map<Id<"organizations">, string>()
    await Promise.all(
      [...new Set(result.page.map((e) => e.organizationId))].map(async (id) => {
        names.set(id, (await ctx.db.get(id))?.name ?? "Empresa removida")
      }),
    )
    return {
      ...result,
      page: result.page.map((e) =>
        supportEntry(e, names.get(e.organizationId) ?? "Empresa removida"),
      ),
    }
  },
})

const actions: Record<string, string> = {
  creating: "Início da contratação",
  checkout: "Contratação iniciada",
  pending: "Contratação pendente",
  authorized: "Renovação autorizada",
  paused: "Renovação pausada",
  cancelled: "Renovação cancelada",
  failed: "Falha na contratação",
  uncertain: "Contratação em análise",
  recovered: "Vínculo da contratação confirmado",
  "trial.gestao": "Avaliação iniciada",
  "payment.approved": "Pagamento aprovado",
  "payment.pending": "Pagamento pendente",
  "payment.rejected": "Pagamento recusado",
  "payment.refunded": "Pagamento devolvido",
  "payment.charged_back": "Pagamento contestado",
  "payment.review": "Pagamento em análise",
}

// Opening a detail is intentionally an audited mutation. No impersonation,
// membership updates, gateway calls or raw integration messages are involved.
export const inspect = mutation({
  args: { organizationId },
  handler: async (ctx, { organizationId: id }) => {
    const admin = await requirePlatformAdmin(ctx)
    const company = await ctx.db.get(id)
    if (!company) throw new Error("Empresa não encontrada.")
    await logSupport(ctx, admin.authUserId, id, "Ficha da empresa consultada")
    const [costs, payments, logs, billing, syncs] = await Promise.all([
      organizationCosts(ctx, company),
      platformPayments(ctx, company),
      ctx.db
        .query("platformSupportLog")
        .withIndex("by_organization_and_at", (q) => q.eq("organizationId", id))
        .order("desc")
        .take(50),
      ctx.db
        .query("billingEvents")
        .withIndex("by_org", (q) => q.eq("env", environment()).eq("organizationId", id))
        .order("desc")
        .take(50),
      ctx.db
        .query("externalSyncStatus")
        .withIndex("by_organization", (q) => q.eq("organizationId", id))
        .order("desc")
        .take(12),
    ])
    const history = [
      ...logs.map((e) => supportEntry(e, company.name)),
      ...billing.flatMap((e) => {
        const event = e.event.split(".").slice(0, 2).join(".")
        // Whitelist business events, dropping internal identifiers, API
        // responses and redundant copies of support actions.
        if (!Object.hasOwn(actions, event)) return []
        return [
          {
            id: e._id,
            organizationId: id,
            name: company.name,
            at: e.at,
            actor: e.actor ? "Cliente" : "Sistema",
            action: actions[event],
            reason: null,
          },
        ]
      }),
    ]
      .sort((a, b) => b.at - a.at)
      .slice(0, 50)
    return {
      ...costs,
      payments,
      history,
      syncs: syncs.map((s) => ({
        provider: s.provider,
        status: s.status,
        updatedAt: s.updatedAt,
        lastSuccessAt: s.lastSuccessAt ?? null,
      })),
    }
  },
})
