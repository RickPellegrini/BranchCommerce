import { v } from "convex/values"
import {
  requireIntegrationServerKey,
  workspaceMlAccount,
  claimRefresh,
  finishRefresh,
  refreshGuard,
} from "./integrationAccess"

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
  feature: "gestao" | "hunter" = "gestao",
): Promise<IntegrationScope> {
  const activeOrg = permission
    ? await requireOrgPermission(ctx, permission, organizationId, feature)
    : await requireActiveOrg(ctx, organizationId, feature)
  return { appUserId: activeOrg.authUserId, organizationId: activeOrg.organizationId }
}

// Never let an existing automation follow a relink or an older credential
// that becomes the first row after an administrator disconnects the account.
async function pauseFull(ctx: MutationCtx, scope: IntegrationScope) {
  const cfg = await ctx.db
    .query("fullConfig")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", scope.organizationId))
    .unique()
  if (cfg?.enabled)
    await ctx.db.patch(cfg._id, {
      enabled: false,
      busyUntil: undefined,
      actor: scope.appUserId,
      updatedAt: Date.now(),
    })
}

export const getConnectionByAppUser = query({
  args: {
    appUserId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    feature: v.optional(v.literal("hunter")),
    serverKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireIntegrationServerKey(args.serverKey)
    const scope = await resolveIntegrationScope(
      ctx,
      "marketplace:view",
      args.organizationId,
      args.feature,
    )
    return workspaceMlAccount(ctx, scope.organizationId)
  },
})

export const getConnectionByMlUser = query({
  args: { mlUserId: v.string(), serverKey: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireIntegrationServerKey(args.serverKey)
    const scope = await resolveIntegrationScope(ctx, "marketplace:view")
    const account = await workspaceMlAccount(ctx, scope.organizationId)
    return account?.mlUserId === args.mlUserId ? account : null
  },
})

/** Legacy name; never returns the first account of another company. */
export const getAnyConnection = query({
  args: { serverKey: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireIntegrationServerKey(args.serverKey)
    const scope = await resolveIntegrationScope(ctx, "marketplace:view")
    return workspaceMlAccount(ctx, scope.organizationId)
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
    const scope = await resolveIntegrationScope(
      ctx,
      "integrations:manage",
      args.organizationId,
      "hunter",
    )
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
    const existing = await workspaceMlAccount(ctx, scope.organizationId)

    if (existing) {
      if (existing.mlUserId !== args.mlUserId) await pauseFull(ctx, scope)
      await ctx.db.patch(existing._id, {
        mlUserId: args.mlUserId,
        accessToken: args.accessToken,
        refreshToken: args.refreshToken,
        tokenType: args.tokenType,
        scope: args.scope,
        expiresIn: args.expiresIn,
        expiresAt: args.expiresAt,
        updatedAt: Math.max(now, existing.updatedAt + 1),
        refreshLease: undefined,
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

const serverRefresh = {
  ...refreshGuard,
  organizationId: v.id("organizations"),
  serverKey: v.string(),
}
async function refreshAccount(
  ctx: MutationCtx,
  a: { serverKey: string; organizationId: Id<"organizations"> },
) {
  requireIntegrationServerKey(a.serverKey)
  const scope = await resolveIntegrationScope(ctx, "marketplace:view", a.organizationId, "hunter")
  return workspaceMlAccount(ctx, scope.organizationId)
}
export const beginTokenRefresh = mutation({
  args: serverRefresh,
  handler: async (ctx, a) => claimRefresh(ctx, await refreshAccount(ctx, a), a),
})
export const releaseTokenRefresh = mutation({
  args: serverRefresh,
  handler: async (ctx, a) => finishRefresh(ctx, await refreshAccount(ctx, a), a),
})
export const updateTokens = mutation({
  args: {
    ...serverRefresh,
    // Older in-flight clients must never overwrite a rotated credential.
    appUserId: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    mlUserId: v.optional(v.string()),
    updatedAt: v.optional(v.number()),
    refreshId: v.optional(v.string()),
    accessToken: v.string(),
    refreshToken: v.string(),
    tokenType: v.optional(v.string()),
    scope: v.optional(v.string()),
    expiresIn: v.number(),
  },
  handler: async (ctx, a) => {
    const account = await refreshAccount(ctx, a)
    if (!account) throw new Error("Conta do Mercado Livre nao conectada.")
    const { mlUserId, updatedAt, refreshId } = a
    if (!mlUserId || updatedAt === undefined || !refreshId)
      throw new Error(
        "Atualização da integração em andamento. Atualize a página e tente novamente.",
      )
    return finishRefresh(
      ctx,
      account,
      { accountId: a.accountId, mlUserId, updatedAt, refreshId },
      a,
    )
  },
})

export const disconnectConnection = mutation({
  args: { appUserId: v.optional(v.string()), organizationId: v.optional(v.id("organizations")) },
  handler: async (ctx, args) => {
    const scope = await resolveIntegrationScope(
      ctx,
      "integrations:manage",
      args.organizationId,
      "hunter",
    )
    const existing = await workspaceMlAccount(ctx, scope.organizationId)

    if (!existing) {
      return { removed: false }
    }

    await pauseFull(ctx, scope)
    await ctx.db.delete(existing._id)
    return { removed: true }
  },
})
