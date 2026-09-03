import { v } from "convex/values"

import type { Doc } from "./_generated/dataModel"
import { mutation, query, type QueryCtx } from "./_generated/server"
import { isPlatformAdminUser, requireAuthenticatedUser, requirePlatformAdmin } from "./tenant"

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

async function listOrganizationsByStatus(ctx: QueryCtx, status: Doc<"organizations">["status"]) {
  return await ctx.db
    .query("organizations")
    .withIndex("by_status", (q) => q.eq("status", status))
    .take(100)
}

export const listCustomers = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireAuthenticatedUser(ctx)
    if (!isPlatformAdminUser(user)) {
      return { authorized: false, organizations: [] }
    }

    const organizations = [
      ...(await listOrganizationsByStatus(ctx, "active")),
      ...(await listOrganizationsByStatus(ctx, "suspended")),
      ...(await listOrganizationsByStatus(ctx, "archived")),
    ].sort((a, b) => b.createdAt - a.createdAt)

    return { authorized: true, organizations }
  },
})

export const createCustomerWithOwnerInvite = mutation({
  args: {
    name: v.string(),
    slug: v.optional(v.string()),
    ownerEmail: v.string(),
  },
  handler: async (ctx, args) => {
    const admin = await requirePlatformAdmin(ctx)
    const name = args.name.trim()
    const slug = slugify(args.slug ?? name)
    const normalizedEmail = assertValidEmail(args.ownerEmail)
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
      isPlatform: false,
      createdByUserId: admin.authUserId,
      createdAt: now,
      updatedAt: now,
    })

    const invitationId = await ctx.db.insert("organizationInvitations", {
      organizationId,
      email: args.ownerEmail.trim(),
      normalizedEmail,
      role: "owner",
      status: "pending",
      invitedByUserId: admin.authUserId,
      createdAt: now,
      updatedAt: now,
    })

    return { organizationId, invitationId }
  },
})

export const suspendOrganization = mutation({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    await requirePlatformAdmin(ctx)
    const organization = await ctx.db.get(args.organizationId)
    if (!organization) throw new Error("Organizacao nao encontrada.")
    if (organization.isPlatform)
      throw new Error("A organizacao da plataforma nao pode ser suspensa.")

    await ctx.db.patch(args.organizationId, {
      status: "suspended",
      updatedAt: Date.now(),
    })
    return args.organizationId
  },
})

export const reactivateOrganization = mutation({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    await requirePlatformAdmin(ctx)
    const organization = await ctx.db.get(args.organizationId)
    if (!organization) throw new Error("Organizacao nao encontrada.")

    await ctx.db.patch(args.organizationId, {
      status: "active",
      updatedAt: Date.now(),
    })
    return args.organizationId
  },
})
