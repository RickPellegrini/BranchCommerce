import { billingPlan } from "./billingSchema"
import { identify, hunterSetup } from "./onboarding"
import { mailWelcome } from "./onboardingMail"
import { v } from "convex/values"

import type { Doc, Id } from "./_generated/dataModel"
import {
  internalQuery,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"
import {
  findActiveMembership,
  requireAuthenticatedUser,
  requireEmailContext,
  requireOrgPermission,
} from "./tenant"
import { billingAccess, mode } from "./billingAccess"

const roleValidator = v.union(
  v.literal("owner"),
  v.literal("admin"),
  v.literal("finance"),
  v.literal("stock"),
  v.literal("purchasing"),
  v.literal("operator"),
  v.literal("viewer"),
)

type OrganizationRole = Doc<"organizationMembers">["role"]
type TenantCtx = QueryCtx | MutationCtx

const roleName: Record<OrganizationRole, string> = {
  owner: "Proprietário",
  admin: "Administrador",
  finance: "Financeiro",
  stock: "Estoque",
  purchasing: "Compras",
  operator: "Operador comercial",
  viewer: "Somente leitura",
}
async function logTeamChange(
  ctx: MutationCtx,
  authUserId: string,
  organizationId: Id<"organizations">,
  action: string,
  target: { role: OrganizationRole; normalizedEmail?: string; email?: string },
  next?: OrganizationRole,
) {
  const address = target.normalizedEmail || target.email
  const reason = [
    address?.slice(0, 254),
    roleName[target.role],
    next && next !== target.role ? "→ " + roleName[next] : undefined,
  ]
    .filter(Boolean)
    .join(" · ")
  await ctx.db.insert("platformSupportLog", {
    authUserId,
    organizationId,
    action,
    reason,
    source: "team",
    at: Date.now(),
  })
}

function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function normalizeEmail(value: string) {
  return value.trim().toLowerCase()
}

function assertValidEmail(email: string) {
  const normalizedEmail = normalizeEmail(email)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error("Email invalido.")
  }
  return normalizedEmail
}

async function upsertActiveOrganizationPreference(
  ctx: MutationCtx,
  authUserId: string,
  activeOrganizationId: Id<"organizations">,
) {
  const now = Date.now()
  const existing = await ctx.db
    .query("userOrganizationPreferences")
    .withIndex("by_auth_user", (q) => q.eq("authUserId", authUserId))
    .first()

  if (existing) {
    await ctx.db.patch(existing._id, { activeOrganizationId, updatedAt: now })
    return existing._id
  }

  return await ctx.db.insert("userOrganizationPreferences", {
    authUserId,
    activeOrganizationId,
    updatedAt: now,
  })
}

async function getCurrentMembership(ctx: TenantCtx, user: { authUserId: string }) {
  return findActiveMembership(ctx, user.authUserId)
}

function assertManageableRole(actorRole: OrganizationRole, targetRole: OrganizationRole) {
  if (actorRole !== "owner" && (targetRole === "owner" || targetRole === "admin")) {
    throw new Error("Somente o proprietario pode gerenciar proprietarios e administradores.")
  }
}

async function ensureNotLastOwner(
  ctx: TenantCtx,
  membership: Doc<"organizationMembers">,
  nextRole?: OrganizationRole,
) {
  if (membership.role !== "owner" || membership.status !== "active" || nextRole === "owner") return

  const activeOwners = await ctx.db
    .query("organizationMembers")
    .withIndex("by_organization_and_role_and_status", (q) =>
      q.eq("organizationId", membership.organizationId).eq("role", "owner").eq("status", "active"),
    )
    .take(2)
  const activeOwnerCount = activeOwners.filter((owner) => owner.status === "active").length

  if (activeOwnerCount <= 1) {
    throw new Error("A organizacao precisa manter pelo menos um owner ativo.")
  }
}

export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireAuthenticatedUser(ctx)
    const current = await getCurrentMembership(ctx, user)
    const memberships = await ctx.db
      .query("organizationMembers")
      .withIndex("by_auth_user_status", (q) =>
        q.eq("authUserId", user.authUserId).eq("status", "active"),
      )
      .take(50)

    const rows = []
    for (const membership of memberships) {
      const organization = await ctx.db.get(membership.organizationId)
      if (!organization || organization.status !== "active") continue
      const { logoDataUrl: _logoDataUrl, ...summary } = organization
      void _logoDataUrl
      rows.push({
        organization: summary,
        membership,
        isActive: current?.organization._id === organization._id,
      })
    }

    return rows
  },
})

export const getCurrent = query({
  args: { hunterStep: v.optional(v.union(v.literal("extension"), v.literal("simulation"))) },
  handler: async (ctx, { hunterStep }) => {
    const user = await requireAuthenticatedUser(ctx)
    const current = await getCurrentMembership(ctx, user)
    if (!current) return null
    if (
      hunterStep &&
      current.membership.role === "owner" &&
      mode(current.organization._id) === "enabled"
    )
      return { ...current, ...(await hunterSetup(ctx, current.organization._id, hunterStep)) }
    return { ...current, access: await billingAccess(ctx, current.organization._id) }
  },
})

export const getActiveOrganizationForAuthUser = internalQuery({
  args: { authUserId: v.string() },
  handler: async (ctx, args) => {
    const current = await getCurrentMembership(ctx, args)
    if (!current || !(await billingAccess(ctx, current.organization._id)).gestao) return null
    return current
  },
})

export const acceptPendingInvitations = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await requireEmailContext(ctx)
    if (!user.email || !user.emailVerified) return { accepted: 0, organizations: [] }

    const normalizedEmail = assertValidEmail(user.email)
    const invitations = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_normalized_email_status", (q) =>
        q.eq("normalizedEmail", normalizedEmail).eq("status", "pending"),
      )
      .take(20)

    const now = Date.now()
    const acceptedOrganizations: Id<"organizations">[] = []

    for (const invitation of invitations) {
      const organization = await ctx.db.get(invitation.organizationId)
      if (!organization || organization.status !== "active") continue

      const existingMembership = await ctx.db
        .query("organizationMembers")
        .withIndex("by_organization_and_auth_user", (q) =>
          q.eq("organizationId", invitation.organizationId).eq("authUserId", user.authUserId),
        )
        .unique()

      if (
        existingMembership?.status === "active" ||
        (existingMembership?.status === "disabled" &&
          invitation.updatedAt <= existingMembership.updatedAt)
      ) {
        await ctx.db.patch(invitation._id, { status: "cancelled", updatedAt: now })
        continue
      }
      const inviter = await findActiveMembership(
        ctx,
        invitation.invitedByUserId,
        invitation.organizationId,
      )
      const platformProvisioning =
        !inviter &&
        organization.isPlatform === false &&
        organization.createdByUserId === invitation.invitedByUserId &&
        invitation.role === "owner" &&
        !(await ctx.db
          .query("organizationMembers")
          .withIndex("by_organization_and_role_and_status", (q) =>
            q.eq("organizationId", organization._id).eq("role", "owner").eq("status", "active"),
          )
          .first())
      if (!platformProvisioning) {
        if (!inviter || !["owner", "admin"].includes(inviter.membership.role)) continue
        if (inviter.membership.role !== "owner" && ["owner", "admin"].includes(invitation.role))
          continue
      }

      if (existingMembership) {
        await ctx.db.patch(existingMembership._id, {
          clerkUserId: user.clerkUserId,
          email: user.email,
          normalizedEmail,
          role: invitation.role,
          status: "active",
          updatedAt: now,
        })
      } else {
        await ctx.db.insert("organizationMembers", {
          organizationId: invitation.organizationId,
          authUserId: user.authUserId,
          clerkUserId: user.clerkUserId,
          email: user.email,
          normalizedEmail,
          role: invitation.role,
          status: "active",
          createdAt: now,
          updatedAt: now,
        })
      }

      await ctx.db.patch(invitation._id, {
        status: "accepted",
        acceptedByUserId: user.authUserId,
        acceptedAt: now,
        updatedAt: now,
      })
      await logTeamChange(
        ctx,
        user.authUserId,
        invitation.organizationId,
        "Convite aceito",
        invitation,
      )
      acceptedOrganizations.push(invitation.organizationId)
    }

    if (acceptedOrganizations.length > 0 && !(await getCurrentMembership(ctx, user))) {
      await upsertActiveOrganizationPreference(ctx, user.authUserId, acceptedOrganizations[0])
    }

    return { accepted: acceptedOrganizations.length, organizations: acceptedOrganizations }
  },
})

export const setActive = mutation({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx)
    const membership = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization_and_auth_user", (q) =>
        q.eq("organizationId", args.organizationId).eq("authUserId", user.authUserId),
      )
      .unique()

    if (!membership || membership.status !== "active") {
      throw new Error("Usuario sem acesso a organizacao.")
    }

    const organization = await ctx.db.get(args.organizationId)
    if (!organization || organization.status !== "active") {
      throw new Error("Organizacao indisponivel.")
    }

    await upsertActiveOrganizationPreference(ctx, user.authUserId, args.organizationId)
    return args.organizationId
  },
})

export const createOwned = mutation({
  args: {
    name: v.string(),
    slug: v.optional(v.string()),
    profile: v.optional(
      v.object({ name: v.string(), experience: v.string(), selected: v.optional(billingPlan) }),
    ),
    logoDataUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requireEmailContext(ctx)
    if (
      process.env.BRANCH_BILLING_MODE === "enforced" &&
      (!user.emailVerified || !user.email?.trim())
    )
      throw new Error("Confirme seu e-mail antes de criar a empresa.")
    const membership = await ctx.db
      .query("organizationMembers")
      .withIndex("by_auth_user_status", (q) =>
        q.eq("authUserId", user.authUserId).eq("status", "active"),
      )
      .first()
    if (membership)
      throw new Error(
        "Você já possui acesso a uma empresa. A criação está disponível apenas no cadastro inicial.",
      )
    const { profile, logoDataUrl } = args
    if (
      profile &&
      (!profile.name.trim() ||
        profile.name.length > 100 ||
        !profile.experience.trim() ||
        profile.experience.length > 100)
    )
      throw new Error("Confira seu nome e experiência.")
    if (
      logoDataUrl !== undefined &&
      (logoDataUrl.length > 48000 ||
        !/^data:image\/(png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(logoDataUrl))
    )
      throw new Error("Logo inválido.")
    const name = args.name.trim()
    if (name.length > 120) throw new Error("Use até 120 caracteres.")
    const slug = slugify(args.slug ?? name)
    if (!name || !slug) throw new Error("Organizacao invalida.")

    const existing = await ctx.db
      .query("organizations")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .first()
    if (existing) throw new Error("Slug de organizacao ja esta em uso.")

    const now = Date.now()
    const organizationId = await ctx.db.insert("organizations", {
      name,
      logoDataUrl,
      slug,
      status: "active",
      createdByUserId: user.authUserId,
      createdAt: now,
      updatedAt: now,
    })

    await ctx.db.insert("organizationMembers", {
      organizationId,
      authUserId: user.authUserId,
      clerkUserId: user.clerkUserId,
      email: user.email,
      normalizedEmail: user.email ? normalizeEmail(user.email) : undefined,
      role: "owner",
      status: "active",
      createdAt: now,
      updatedAt: now,
    })

    await upsertActiveOrganizationPreference(ctx, user.authUserId, organizationId)
    const profileId = await identify(ctx, organizationId, user)
    if (profile)
      await ctx.db.patch(profileId, {
        name: profile.name.trim(),
        experience: profile.experience.trim(),
        selected: profile.selected,
      })
    await mailWelcome(ctx, organizationId)
    return organizationId
  },
})

export const addMember = internalMutation({
  args: {
    organizationId: v.id("organizations"),
    authUserId: v.string(),
    clerkUserId: v.optional(v.string()),
    email: v.optional(v.string()),
    role: roleValidator,
  },
  handler: async (ctx, args) => {
    const actor = await requireOrgPermission(ctx, "members:manage", args.organizationId)
    assertManageableRole(actor.role, args.role)
    const now = Date.now()
    const normalizedEmail = args.email ? assertValidEmail(args.email) : undefined
    const existing = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization_and_auth_user", (q) =>
        q.eq("organizationId", args.organizationId).eq("authUserId", args.authUserId),
      )
      .first()

    if (existing) {
      assertManageableRole(actor.role, existing.role)
      await ensureNotLastOwner(ctx, existing, args.role)
      await logTeamChange(
        ctx,
        actor.authUserId,
        args.organizationId,
        "Membro atualizado",
        existing,
        args.role,
      )
      await ctx.db.patch(existing._id, {
        email: args.email ?? existing.email,
        normalizedEmail: normalizedEmail ?? existing.normalizedEmail,
        role: args.role,
        status: "active",
        updatedAt: now,
      })
      return existing._id
    }

    await logTeamChange(ctx, actor.authUserId, args.organizationId, "Membro adicionado", args)
    return await ctx.db.insert("organizationMembers", {
      organizationId: args.organizationId,
      authUserId: args.authUserId,
      clerkUserId: args.clerkUserId,
      email: args.email,
      normalizedEmail,
      role: args.role,
      status: "active",
      createdAt: now,
      updatedAt: now,
    })
  },
})

export const inviteMember = mutation({
  args: {
    organizationId: v.id("organizations"),
    email: v.string(),
    role: roleValidator,
  },
  handler: async (ctx, args) => {
    const activeOrg = await requireOrgPermission(ctx, "members:manage", args.organizationId)
    assertManageableRole(activeOrg.role, args.role)
    const normalizedEmail = assertValidEmail(args.email)
    const now = Date.now()

    const existingMember = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization_and_normalized_email", (q) =>
        q.eq("organizationId", args.organizationId).eq("normalizedEmail", normalizedEmail),
      )
      .first()
    if (existingMember?.status === "active") {
      throw new Error("Este email ja e membro ativo da organizacao.")
    }

    const existingInvitation = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_organization_and_normalized_email_status", (q) =>
        q
          .eq("organizationId", args.organizationId)
          .eq("normalizedEmail", normalizedEmail)
          .eq("status", "pending"),
      )
      .first()

    if (existingInvitation) {
      await logTeamChange(
        ctx,
        activeOrg.authUserId,
        args.organizationId,
        "Convite atualizado",
        existingInvitation,
        args.role,
      )
      await ctx.db.patch(existingInvitation._id, {
        email: args.email.trim(),
        role: args.role,
        invitedByUserId: activeOrg.authUserId,
        updatedAt: now,
      })
      return existingInvitation._id
    }

    await logTeamChange(ctx, activeOrg.authUserId, args.organizationId, "Convite criado", args)
    return await ctx.db.insert("organizationInvitations", {
      organizationId: args.organizationId,
      email: args.email.trim(),
      normalizedEmail,
      role: args.role,
      status: "pending",
      invitedByUserId: activeOrg.authUserId,
      createdAt: now,
      updatedAt: now,
    })
  },
})

export const listMembers = query({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    await requireOrgPermission(ctx, "members:manage", args.organizationId)
    return await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization", (q) => q.eq("organizationId", args.organizationId))
      .take(100)
  },
})

export const listInvitations = query({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    await requireOrgPermission(ctx, "members:manage", args.organizationId)
    return await ctx.db
      .query("organizationInvitations")
      .withIndex("by_organization_and_status", (q) =>
        q.eq("organizationId", args.organizationId).eq("status", "pending"),
      )
      .take(100)
  },
})

export const cancelInvitation = mutation({
  args: { invitationId: v.id("organizationInvitations") },
  handler: async (ctx, args) => {
    const invitation = await ctx.db.get(args.invitationId)
    if (!invitation) throw new Error("Convite nao encontrado.")
    const actor = await requireOrgPermission(ctx, "members:manage", invitation.organizationId)
    assertManageableRole(actor.role, invitation.role)

    if (invitation.status !== "pending") return invitation._id
    await logTeamChange(
      ctx,
      actor.authUserId,
      invitation.organizationId,
      "Convite cancelado",
      invitation,
    )
    await ctx.db.patch(invitation._id, { status: "cancelled", updatedAt: Date.now() })
    return invitation._id
  },
})

export const updateMemberRole = mutation({
  args: {
    memberId: v.id("organizationMembers"),
    role: roleValidator,
  },
  handler: async (ctx, args) => {
    const membership = await ctx.db.get(args.memberId)
    if (!membership) throw new Error("Membro nao encontrado.")
    const actor = await requireOrgPermission(ctx, "members:manage", membership.organizationId)
    assertManageableRole(actor.role, membership.role)
    assertManageableRole(actor.role, args.role)
    await ensureNotLastOwner(ctx, membership, args.role)
    if (membership.role !== args.role)
      await logTeamChange(
        ctx,
        actor.authUserId,
        membership.organizationId,
        "Cargo alterado",
        membership,
        args.role,
      )
    await ctx.db.patch(membership._id, { role: args.role, updatedAt: Date.now() })
    return membership._id
  },
})

export const disableMember = mutation({
  args: { memberId: v.id("organizationMembers") },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx)
    const membership = await ctx.db.get(args.memberId)
    if (!membership) throw new Error("Membro nao encontrado.")
    const actor = await requireOrgPermission(ctx, "members:manage", membership.organizationId)
    assertManageableRole(actor.role, membership.role)

    if (membership.authUserId === user.authUserId) {
      throw new Error("Voce nao pode remover seu proprio acesso.")
    }

    await ensureNotLastOwner(ctx, membership)
    if (membership.status !== "disabled")
      await logTeamChange(
        ctx,
        actor.authUserId,
        membership.organizationId,
        "Membro desativado",
        membership,
      )
    await ctx.db.patch(membership._id, { status: "disabled", updatedAt: Date.now() })
    return membership._id
  },
})

/** A compact raster logo, stored with the company rather than a user's profile. */
export const setLogo = mutation({
  args: { organizationId: v.id("organizations"), logoDataUrl: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const scope = await requireOrgPermission(ctx, "members:manage", args.organizationId)
    const logo = args.logoDataUrl
    // Client converts to a small raster PNG or WebP. SVG, remote URLs and arbitrary HTML are not accepted.
    if (
      logo !== null &&
      (logo.length > 48000 || !/^data:image\/(png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(logo))
    ) {
      throw new Error("Logo inválido ou muito grande.")
    }
    await ctx.db.patch(scope.organizationId, {
      logoDataUrl: logo ?? undefined,
      updatedAt: Date.now(),
    })
  },
})
