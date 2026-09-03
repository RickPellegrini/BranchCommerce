import { v } from "convex/values"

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
): Promise<IntegrationScope> {
  const activeOrg = permission
    ? await requireOrgPermission(ctx, permission)
    : await requireActiveOrg(ctx)
  return { appUserId: activeOrg.authUserId, organizationId: activeOrg.organizationId }
}

export const getConnectionByAppUser = query({
  args: { appUserId: v.optional(v.string()) },
  handler: async (ctx) => {
    const scope = await resolveIntegrationScope(ctx)
    return ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .first()
  },
})

export const getConnectionByMlUser = query({
  args: {
    mlUserId: v.string(),
  },
  handler: async (ctx, args) => {
    return ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_ml_user", (queryBuilder) => queryBuilder.eq("mlUserId", args.mlUserId))
      .first()
  },
})

export const getAnyConnection = query({
  args: {},
  handler: async (ctx) => {
    return ctx.db.query("mercadoLivreAccounts").first()
  },
})

export const upsertConnection = mutation({
  args: {
    appUserId: v.optional(v.string()),
    mlUserId: v.string(),
    accessToken: v.string(),
    refreshToken: v.string(),
    tokenType: v.optional(v.string()),
    scope: v.optional(v.string()),
    expiresIn: v.number(),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    const scope = await resolveIntegrationScope(ctx, "integrations:manage")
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
    appUserId: v.optional(v.string()),
    accessToken: v.string(),
    refreshToken: v.string(),
    tokenType: v.optional(v.string()),
    scope: v.optional(v.string()),
    expiresIn: v.number(),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    const scope = await resolveIntegrationScope(ctx)
    const existing = await ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .first()

    if (!existing) {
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
  args: { appUserId: v.optional(v.string()) },
  handler: async (ctx) => {
    const scope = await resolveIntegrationScope(ctx, "integrations:manage")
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
