import { v } from "convex/values"

import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { requireActiveOrg, requireOrgPermission } from "./tenant"

async function resolveSettingsScope(ctx: QueryCtx | MutationCtx) {
  const activeOrg = await requireActiveOrg(ctx)
  return { userId: activeOrg.authUserId, organizationId: activeOrg.organizationId }
}

export const get = query({
  args: { userId: v.optional(v.string()) },
  handler: async (ctx) => {
    const scope = await resolveSettingsScope(ctx)
    return ctx.db
      .query("notifySettings")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .first()
  },
})

export const upsert = mutation({
  args: {
    userId: v.optional(v.string()),
    telegramEnabled: v.boolean(),
    telegramChatId: v.optional(v.string()),
    pixChave: v.optional(v.string()),
    pixNome: v.optional(v.string()),
    pixCidade: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveSettingsScope(ctx)
    await requireOrgPermission(ctx, "integrations:manage", scope.organizationId)
    const existing = await ctx.db
      .query("notifySettings")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .first()
    const row = {
      userId: scope.userId,
      organizationId: scope.organizationId,
      telegramEnabled: args.telegramEnabled,
      telegramChatId: args.telegramChatId,
      pixChave: args.pixChave,
      pixNome: args.pixNome,
      pixCidade: args.pixCidade,
    }
    if (existing) {
      await ctx.db.patch(existing._id, row)
      return existing._id
    }
    return ctx.db.insert("notifySettings", row)
  },
})
