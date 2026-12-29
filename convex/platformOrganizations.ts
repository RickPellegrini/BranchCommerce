import { v } from "convex/values"

import { getBranchOrganizationId } from "./branchOrganization"
import type { Doc, Id } from "./_generated/dataModel"
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import {
  eligiblePlatformOwner,
  isPlatformAdminUser,
  requireEmailContext,
  requirePlatformAdmin,
} from "./tenant"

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

// Read-only guard for the simulator. Never creates a binding or loads tenant data.
export const canPractice = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => isPlatformAdminUser(ctx, await requireEmailContext(ctx)),
})

export const activateOwner = mutation({
  args: {},
  handler: async (ctx) => {
    const user = await requireEmailContext(ctx)
    if (!eligiblePlatformOwner(user))
      throw new Error("O e-mail verificado do titular não foi confirmado na sessão.")
    const bound = await ctx.db.query("platformOwner").unique()
    if (bound && bound.authUserId !== user.authUserId)
      throw new Error("Acesso vinculado a outra identidade.")
    if (!bound)
      await ctx.db.insert("platformOwner", { authUserId: user.authUserId, boundAt: Date.now() })
    return true
  },
})
export function platformCompany(organization: Doc<"organizations">) {
  return organization.isPlatform === true || organization._id === getBranchOrganizationId()
}

export async function logSupport(
  ctx: MutationCtx,
  authUserId: string,
  organizationId: Id<"organizations">,
  action: string,
  reason?: string,
) {
  await ctx.db.insert("platformSupportLog", {
    authUserId,
    organizationId,
    at: Date.now(),
    action,
    reason,
  })
}

export async function organizationCosts(ctx: QueryCtx, org: Doc<"organizations">) {
  const organizationId = org._id
  const rule = await ctx.db
    .query("marketplaceCostDefaults")
    .withIndex("by_org_date", (q) => q.eq("organizationId", organizationId))
    .order("desc")
    .first()
  const account = await ctx.db
    .query("mercadoLivreAccounts")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
    .first()
  const rows = await ctx.db
    .query("productCostVersions")
    .withIndex("by_org_item_date", (q) => q.eq("organizationId", organizationId))
    .take(501)
  return {
    name: org.name,
    linked: !!account,
    rule: rule
      ? {
          since: rule.validFrom,
          pack: rule.packaging,
          full: rule.packagingFull ?? rule.packaging,
          tax: rule.taxRate ?? null,
          flex: rule.flexCost ?? null,
        }
      : null,
    items: new Set(rows.map((r) => r.itemId)).size,
    partial: rows.length > 500,
  }
}
export const inspectCosts = mutation({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, { organizationId }) => {
    const admin = await requirePlatformAdmin(ctx)
    const org = await ctx.db.get(organizationId)
    if (!org) throw new Error("Empresa não encontrada.")
    await logSupport(ctx, admin.authUserId, organizationId, "Diagnóstico de custos consultado")
    return organizationCosts(ctx, org)
  },
})

export const listCustomers = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireEmailContext(ctx)
    if (!(await isPlatformAdminUser(ctx, user))) {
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

    await logSupport(
      ctx,
      admin.authUserId,
      organizationId,
      "Empresa criada com convite ao proprietário",
    )
    return { organizationId, invitationId }
  },
})

// A suspension is a local access decision. It must neither mutate contracts nor
// resurrect archived accounts. Reject stale confirmations from another tab.
const changeArgs = { organizationId: v.id("organizations"), reason: v.optional(v.string()) }
async function changeStatus(
  ctx: MutationCtx,
  { organizationId, reason }: { organizationId: Id<"organizations">; reason?: string },
  status: "active" | "suspended",
) {
  const admin = await requirePlatformAdmin(ctx)
  const org = await ctx.db.get(organizationId)
  if (!org) throw new Error("Empresa não encontrada.")
  if (platformCompany(org))
    throw new Error("Não é possível alterar a situação da empresa da plataforma.")
  if (org.status !== (status === "active" ? "suspended" : "active"))
    throw new Error("A situação da empresa mudou. Confira o cadastro.")
  const note = reason?.trim() ?? ""
  if (note.length < 5 || note.length > 300)
    throw new Error("Informe um motivo com 5 a 300 caracteres.")
  await ctx.db.patch(organizationId, { status, updatedAt: Date.now() })
  await logSupport(
    ctx,
    admin.authUserId,
    organizationId,
    status === "active" ? "Empresa reativada" : "Empresa suspensa",
    note,
  )
  return organizationId
}
export const suspendOrganization = mutation({
  args: changeArgs,
  handler: (ctx, args) => changeStatus(ctx, args, "suspended"),
})
export const reactivateOrganization = mutation({
  args: changeArgs,
  handler: (ctx, args) => changeStatus(ctx, args, "active"),
})
