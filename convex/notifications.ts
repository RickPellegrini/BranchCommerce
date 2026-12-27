import { v } from "convex/values"

import { internalMutation, query, type QueryCtx } from "./_generated/server"
import { requireOrgPermission } from "./tenant"

async function resolveNotificationScope(ctx: QueryCtx) {
  const activeOrg = await requireOrgPermission(ctx, "integrations:manage")
  return { userId: activeOrg.authUserId, organizationId: activeOrg.organizationId }
}

export const listRecent = query({
  args: { userId: v.optional(v.string()), limit: v.optional(v.number()) },
  handler: async (ctx, { limit = 50 }) => {
    const scope = await resolveNotificationScope(ctx)
    const n = Math.min(100, Math.max(1, limit))
    return ctx.db
      .query("notifications")
      .withIndex("by_organization_enviado", (q) => q.eq("organizationId", scope.organizationId))
      .order("desc")
      .take(n)
  },
})

export const criar = internalMutation({
  args: {
    userId: v.string(),
    organizationId: v.id("organizations"),
    productId: v.id("products"),
    sku: v.string(),
    nome: v.string(),
    preco: v.number(),
    precoPix: v.number(),
    pixCode: v.string(),
    enviadoEm: v.number(),
    sucesso: v.boolean(),
    erro: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return ctx.db.insert("notifications", args)
  },
})
