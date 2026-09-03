import { v } from "convex/values"

import type { Doc, Id } from "./_generated/dataModel"
import {
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"
import { requireAuthenticatedUser, requireOrgPermission } from "./tenant"

const roleValidator = v.union(
  v.literal("owner"),
  v.literal("admin"),
  v.literal("finance"),
  v.literal("stock"),
  v.literal("operator"),
  v.literal("viewer"),
)

type OrganizationRole = Doc<"organizationMembers">["role"]
type TenantCtx = QueryCtx | MutationCtx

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

type MembershipLookupUser = {
  authUserId: string
  clerkUserId?: string
  email?: string
}

async function getCurrentMembership(ctx: TenantCtx, user: MembershipLookupUser) {
  const preference = await ctx.db
    .query("userOrganizationPreferences")
    .withIndex("by_auth_user", (q) => q.eq("authUserId", user.authUserId))
    .first()

  if (preference) {
    const preferredMembership = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization_and_auth_user", (q) =>
        q.eq("organizationId", preference.activeOrganizationId).eq("authUserId", user.authUserId),
      )
      .unique()

    if (preferredMembership?.status === "active") {
      const organization = await ctx.db.get(preferredMembership.organizationId)
      if (organization?.status === "active") {
        return { organization, membership: preferredMembership }
      }
    }
  }

  const fallbackMembership = await ctx.db
    .query("organizationMembers")
    .withIndex("by_auth_user_status", (q) =>
      q.eq("authUserId", user.authUserId).eq("status", "active"),
    )
    .first()

  const clerkMembership =
    fallbackMembership ??
    (user.clerkUserId
      ? await ctx.db
          .query("organizationMembers")
          .withIndex("by_clerk_user_status", (q) =>
            q.eq("clerkUserId", user.clerkUserId).eq("status", "active"),
          )
          .first()
      : null)

  const normalizedEmail = user.email ? normalizeEmail(user.email) : undefined
  const emailMembership =
    clerkMembership ??
    (normalizedEmail
      ? await ctx.db
          .query("organizationMembers")
          .withIndex("by_normalized_email_status", (q) =>
            q.eq("normalizedEmail", normalizedEmail).eq("status", "active"),
          )
          .first()
      : null)

  if (!emailMembership) return null
  const organization = await ctx.db.get(emailMembership.organizationId)
  if (!organization || organization.status !== "active") return null
  return { organization, membership: emailMembership }
}

async function ensureNotLastOwner(
  ctx: TenantCtx,
  membership: Doc<"organizationMembers">,
  nextRole?: OrganizationRole,
) {
  if (membership.role !== "owner" || nextRole === "owner") return

  const activeOwners = await ctx.db
    .query("organizationMembers")
    .withIndex("by_organization_and_role", (q) =>
      q.eq("organizationId", membership.organizationId).eq("role", "owner"),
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
      rows.push({
        organization,
        membership,
        isActive: current?.organization._id === organization._id,
      })
    }

    return rows
  },
})

export const getCurrent = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireAuthenticatedUser(ctx)
    return await getCurrentMembership(ctx, user)
  },
})

export const getActiveOrganizationForAuthUser = internalQuery({
  args: { authUserId: v.string() },
  handler: async (ctx, args) => await getCurrentMembership(ctx, { authUserId: args.authUserId }),
})

export const acceptPendingInvitations = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await requireAuthenticatedUser(ctx)
    if (!user.email) return { accepted: 0, organizations: [] }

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
      acceptedOrganizations.push(invitation.organizationId)
    }

    if (acceptedOrganizations.length > 0) {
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
  },
  handler: async (ctx, args) => {
    const user = await requireAuthenticatedUser(ctx)
    const name = args.name.trim()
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
    return organizationId
  },
})

export const addMember = mutation({
  args: {
    organizationId: v.id("organizations"),
    authUserId: v.string(),
    clerkUserId: v.optional(v.string()),
    email: v.optional(v.string()),
    role: roleValidator,
  },
  handler: async (ctx, args) => {
    await requireOrgPermission(ctx, "members:manage", args.organizationId)
    const now = Date.now()
    const normalizedEmail = args.email ? assertValidEmail(args.email) : undefined
    const existing = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization_and_auth_user", (q) =>
        q.eq("organizationId", args.organizationId).eq("authUserId", args.authUserId),
      )
      .first()

    if (existing) {
      await ensureNotLastOwner(ctx, existing, args.role)
      await ctx.db.patch(existing._id, {
        email: args.email ?? existing.email,
        normalizedEmail: normalizedEmail ?? existing.normalizedEmail,
        role: args.role,
        status: "active",
        updatedAt: now,
      })
      return existing._id
    }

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
      await ctx.db.patch(existingInvitation._id, {
        email: args.email.trim(),
        role: args.role,
        invitedByUserId: activeOrg.authUserId,
        updatedAt: now,
      })
      return existingInvitation._id
    }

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
    await requireOrgPermission(ctx, "members:manage", invitation.organizationId)

    if (invitation.status !== "pending") return invitation._id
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
    await requireOrgPermission(ctx, "members:manage", membership.organizationId)
    await ensureNotLastOwner(ctx, membership, args.role)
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
    await requireOrgPermission(ctx, "members:manage", membership.organizationId)

    if (membership.authUserId === user.authUserId) {
      throw new Error("Voce nao pode remover seu proprio acesso.")
    }

    await ensureNotLastOwner(ctx, membership)
    await ctx.db.patch(membership._id, { status: "disabled", updatedAt: Date.now() })
    return membership._id
  },
})
