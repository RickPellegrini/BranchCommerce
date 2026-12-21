import { v } from "convex/values"
import { requireIntegrationServerKey } from "./integrationAccess"

import { mutation, query } from "./_generated/server"
import type { Id } from "./_generated/dataModel"
import type { MutationCtx, QueryCtx } from "./_generated/server"
import { requireActiveOrg, requireOrgPermission, type OrganizationPermission } from "./tenant"

type IntegrationCtx = QueryCtx | MutationCtx
type IntegrationScope = {
  appUserId: string
  organizationId: Id<"organizations">
}

async function resolveIntegrationScope(
  ctx: IntegrationCtx,
  permission?: OrganizationPermission,
  organizationId?: Id<"organizations">,
): Promise<IntegrationScope> {
  const activeOrg = permission
    ? await requireOrgPermission(ctx, permission, organizationId)
    : await requireActiveOrg(ctx, organizationId)
  return { appUserId: activeOrg.authUserId, organizationId: activeOrg.organizationId }
}

export const getConnectionByAppUser = query({
  args: {
    appUserId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    serverKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireIntegrationServerKey(args.serverKey)
    const scope = await resolveIntegrationScope(ctx, "marketplace:view", args.organizationId)
    return ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .first()
  },
})

export const getConnectionByMlUser = query({
  args: { mlUserId: v.string(), serverKey: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireIntegrationServerKey(args.serverKey)
    const scope = await resolveIntegrationScope(ctx, "marketplace:view")
    const account = await ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .first()
    return account?.mlUserId === args.mlUserId ? account : null
  },
})

/** Legacy name; never returns the first account of another company. */
export const getAnyConnection = query({
  args: { serverKey: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireIntegrationServerKey(args.serverKey)
    const scope = await resolveIntegrationScope(ctx, "marketplace:view")
    return ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .first()
  },
})

export const upsertConnection = mutation({
  args: {
    appUserId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    serverKey: v.optional(v.string()),
    mlUserId: v.string(),
    accessToken: v.string(),
    refreshToken: v.string(),
    tokenType: v.optional(v.string()),
    scope: v.optional(v.string()),
    expiresIn: v.number(),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    requireIntegrationServerKey(args.serverKey)
    const scope = await resolveIntegrationScope(ctx, "integrations:manage", args.organizationId)
    const linkedAccounts = await ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_ml_user", (q) => q.eq("mlUserId", args.mlUserId))
      .take(2)
    if (
      linkedAccounts.some((account) => account.organizationId !== scope.organizationId) ||
      linkedAccounts.length > 1
    ) {
      throw new Error("Conta marketplace ja vinculada a outra empresa.")
    }
    const now = Date.now()
    const existing = await ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .first()

    if (existing) {
      await ctx.db.patch(existing._id, {
        mlUserId: args.mlUserId,
        accessToken: args.accessToken,
        refreshToken: args.refreshToken,
        tokenType: args.tokenType,
        scope: args.scope,
        expiresIn: args.expiresIn,
        expiresAt: args.expiresAt,
        updatedAt: now,
      })
      return existing._id
    }

    return ctx.db.insert("mercadoLivreAccounts", {
      appUserId: scope.appUserId,
      organizationId: scope.organizationId,
      connectedByUserId: scope.appUserId,
      mlUserId: args.mlUserId,
      accessToken: args.accessToken,
      refreshToken: args.refreshToken,
      tokenType: args.tokenType,
      scope: args.scope,
      expiresIn: args.expiresIn,
      expiresAt: args.expiresAt,
      createdAt: now,
      updatedAt: now,
    })
  },
})

export const updateTokens = mutation({
  args: {
    accountId: v.optional(v.id("mercadoLivreAccounts")),
    appUserId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    serverKey: v.optional(v.string()),
    accessToken: v.string(),
    refreshToken: v.string(),
    tokenType: v.optional(v.string()),
    scope: v.optional(v.string()),
    expiresIn: v.number(),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    requireIntegrationServerKey(args.serverKey)
    const scope = await resolveIntegrationScope(ctx, "marketplace:view", args.organizationId)
    const existing = await ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .first()

    if (!existing || !args.accountId || existing._id !== args.accountId) {
      throw new Error("Conta do Mercado Livre nao conectada.")
    }

    await ctx.db.patch(existing._id, {
      accessToken: args.accessToken,
      refreshToken: args.refreshToken,
      tokenType: args.tokenType,
      scope: args.scope,
      expiresIn: args.expiresIn,
      expiresAt: args.expiresAt,
      updatedAt: Date.now(),
    })
  },
})

export const disconnectConnection = mutation({
  args: { appUserId: v.optional(v.string()), organizationId: v.optional(v.id("organizations")) },
  handler: async (ctx, args) => {
    const scope = await resolveIntegrationScope(ctx, "integrations:manage", args.organizationId)
    const existing = await ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .first()

    if (!existing) {
      return { removed: false }
    }

    await ctx.db.delete(existing._id)
    return { removed: true }
  },
})
