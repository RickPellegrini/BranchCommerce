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
    const scope = await resolveIntegrationScope(ctx, "reports:view", args.organizationId)
    return ctx.db
      .query("mercadoPagoAccounts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .first()
  },
})

export const getConnectionByMpUser = query({
  args: { mpUserId: v.string(), serverKey: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireIntegrationServerKey(args.serverKey)
    const scope = await resolveIntegrationScope(ctx, "reports:view")
    const account = await ctx.db
      .query("mercadoPagoAccounts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .first()
    return account?.mpUserId === args.mpUserId ? account : null
  },
})

export const upsertConnection = mutation({
  args: {
    appUserId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    serverKey: v.optional(v.string()),
    mpUserId: v.string(),
    accessToken: v.string(),
    refreshToken: v.string(),
    tokenType: v.optional(v.string()),
    scope: v.optional(v.string()),
    publicKey: v.optional(v.string()),
    liveMode: v.optional(v.boolean()),
    expiresIn: v.number(),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    requireIntegrationServerKey(args.serverKey)
    const scope = await resolveIntegrationScope(ctx, "integrations:manage", args.organizationId)
    const linkedAccounts = await ctx.db
      .query("mercadoPagoAccounts")
      .withIndex("by_mp_user", (q) => q.eq("mpUserId", args.mpUserId))
      .take(2)
    if (
      linkedAccounts.some((account) => account.organizationId !== scope.organizationId) ||
      linkedAccounts.length > 1
    ) {
      throw new Error("Conta marketplace ja vinculada a outra empresa.")
    }
    const now = Date.now()
    const existing = await ctx.db
      .query("mercadoPagoAccounts")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .first()

    if (existing) {
      await ctx.db.patch(existing._id, {
        mpUserId: args.mpUserId,
        accessToken: args.accessToken,
        refreshToken: args.refreshToken,
        tokenType: args.tokenType,
        scope: args.scope,
        publicKey: args.publicKey,
        liveMode: args.liveMode,
        expiresIn: args.expiresIn,
        expiresAt: args.expiresAt,
        updatedAt: now,
      })
      return existing._id
    }

    return ctx.db.insert("mercadoPagoAccounts", {
      appUserId: scope.appUserId,
      organizationId: scope.organizationId,
      connectedByUserId: scope.appUserId,
      mpUserId: args.mpUserId,
      accessToken: args.accessToken,
      refreshToken: args.refreshToken,
      tokenType: args.tokenType,
      scope: args.scope,
      publicKey: args.publicKey,
      liveMode: args.liveMode,
      expiresIn: args.expiresIn,
      expiresAt: args.expiresAt,
      createdAt: now,
      updatedAt: now,
    })
  },
})

export const updateTokens = mutation({
  args: {
    accountId: v.optional(v.id("mercadoPagoAccounts")),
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
    const scope = await resolveIntegrationScope(ctx, "reports:view", args.organizationId)
    const existing = await ctx.db
      .query("mercadoPagoAccounts")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .first()

    if (!existing || !args.accountId || existing._id !== args.accountId) {
      throw new Error("Conta do Mercado Pago nao conectada.")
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
      .query("mercadoPagoAccounts")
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

const mpMovementTypeValidator = v.union(v.literal("credit"), v.literal("debit"))

function dateToTime(value: string | undefined) {
  if (!value) return 0
  const normalized = value.includes("T") ? value : `${value.slice(0, 10)}T00:00:00.000Z`
  const time = Date.parse(normalized)
  return Number.isFinite(time) ? time : 0
}

function affectsAvailableBalance(movement: { description: string; rawJson: string }) {
  const description = movement.description.trim().toUpperCase()
  if (description === "PAYOUTS" || description === "PAYOUT") return false

  try {
    const raw = JSON.parse(movement.rawJson) as Record<string, unknown>
    const type = String(raw.TRANSACTION_TYPE ?? raw.transaction_type ?? "").toUpperCase()
    if (type === "PAYOUTS" || type === "PAYOUT") return false
  } catch {
    // Keep movement in the ledger if raw metadata is unavailable.
  }

  return true
}

export const getLedger = query({
  args: {
    appUserId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveIntegrationScope(ctx, "reports:view")
    const anchor = await ctx.db
      .query("mpBalanceAnchors")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .first()

    const movements = await ctx.db
      .query("mpAccountMovements")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    const anchorTime = dateToTime(anchor?.anchoredAt)
    const movementsAfterAnchor = movements.filter((movement) => {
      if (!affectsAvailableBalance(movement)) return false
      return anchorTime ? dateToTime(movement.date) > anchorTime : true
    })
    const movementNet = movementsAfterAnchor.reduce(
      (sum, movement) => sum + (movement.type === "credit" ? movement.amount : -movement.amount),
      0,
    )
    const availableBalance = anchor ? anchor.balance + movementNet : movementNet
    const recentLimit = Math.max(1, Math.min(args.limit ?? 100, 500))
    const recentMovements = [...movements]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, recentLimit)

    const lastSync = await ctx.db
      .query("mpReportSyncRuns")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    return {
      anchor: anchor ?? null,
      balance: {
        availableBalance,
        unavailableBalance: 0,
        totalAmount: availableBalance,
        currencyId: anchor?.currencyId ?? "BRL",
      },
      movements: recentMovements,
      movementCount: movements.length,
      movementNet,
      lastSync: lastSync.sort((a, b) => b.createdAt - a.createdAt)[0] ?? null,
    }
  },
})

export const setBalanceAnchor = mutation({
  args: {
    appUserId: v.optional(v.string()),
    balance: v.number(),
    currencyId: v.string(),
    anchoredAt: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveIntegrationScope(ctx, "finance:manage")
    const now = Date.now()
    const existing = await ctx.db
      .query("mpBalanceAnchors")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .first()

    if (existing) {
      await ctx.db.patch(existing._id, {
        balance: args.balance,
        currencyId: args.currencyId,
        anchoredAt: args.anchoredAt,
        note: args.note,
        updatedAt: now,
      })
      return existing._id
    }

    return ctx.db.insert("mpBalanceAnchors", {
      appUserId: scope.appUserId,
      organizationId: scope.organizationId,
      balance: args.balance,
      currencyId: args.currencyId,
      anchoredAt: args.anchoredAt,
      note: args.note,
      createdAt: now,
      updatedAt: now,
    })
  },
})

export const upsertReportMovements = mutation({
  args: {
    appUserId: v.optional(v.string()),
    mpUserId: v.string(),
    fileName: v.string(),
    movements: v.array(
      v.object({
        movementKey: v.string(),
        sourceId: v.optional(v.string()),
        externalReference: v.optional(v.string()),
        date: v.string(),
        description: v.string(),
        amount: v.number(),
        type: mpMovementTypeValidator,
        status: v.string(),
        rawJson: v.string(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const scope = await resolveIntegrationScope(ctx, "integrations:manage")
    const now = Date.now()
    let imported = 0
    let skipped = 0

    for (const movement of args.movements) {
      const existing = await ctx.db
        .query("mpAccountMovements")
        .withIndex("by_organization_key", (queryBuilder) =>
          queryBuilder
            .eq("organizationId", scope.organizationId)
            .eq("movementKey", movement.movementKey),
        )
        .first()

      if (existing) {
        skipped += 1
        await ctx.db.patch(existing._id, {
          mpUserId: args.mpUserId,
          sourceId: movement.sourceId,
          externalReference: movement.externalReference,
          fileName: args.fileName,
          date: movement.date,
          description: movement.description,
          amount: movement.amount,
          type: movement.type,
          status: movement.status,
          rawJson: movement.rawJson,
          updatedAt: now,
        })
        continue
      }

      imported += 1
      await ctx.db.insert("mpAccountMovements", {
        appUserId: scope.appUserId,
        organizationId: scope.organizationId,
        mpUserId: args.mpUserId,
        movementKey: movement.movementKey,
        sourceId: movement.sourceId,
        externalReference: movement.externalReference,
        fileName: args.fileName,
        date: movement.date,
        description: movement.description,
        amount: movement.amount,
        type: movement.type,
        status: movement.status,
        rawJson: movement.rawJson,
        createdAt: now,
        updatedAt: now,
      })
    }

    await ctx.db.insert("mpReportSyncRuns", {
      appUserId: scope.appUserId,
      organizationId: scope.organizationId,
      status: "success",
      fileName: args.fileName,
      imported,
      skipped,
      createdAt: now,
    })

    return { imported, skipped }
  },
})

export const addReportSyncRun = mutation({
  args: {
    appUserId: v.optional(v.string()),
    status: v.union(v.literal("success"), v.literal("pending"), v.literal("failed")),
    taskId: v.optional(v.string()),
    fileName: v.optional(v.string()),
    imported: v.number(),
    skipped: v.number(),
    message: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveIntegrationScope(ctx, "integrations:manage")
    return ctx.db.insert("mpReportSyncRuns", {
      ...args,
      appUserId: scope.appUserId,
      organizationId: scope.organizationId,
      createdAt: Date.now(),
    })
  },
})

export const getLatestPendingReportSyncRun = query({
  args: { appUserId: v.optional(v.string()) },
  handler: async (ctx) => {
    const scope = await resolveIntegrationScope(ctx, "reports:view")
    const runs = await ctx.db
      .query("mpReportSyncRuns")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    return (
      runs.filter((run) => run.status === "pending").sort((a, b) => b.createdAt - a.createdAt)[0] ??
      null
    )
  },
})

export const getSuccessfulReportSyncRunByFile = query({
  args: {
    appUserId: v.optional(v.string()),
    fileName: v.string(),
  },
  handler: async (ctx, args) => {
    const scope = await resolveIntegrationScope(ctx, "reports:view")
    const runs = await ctx.db
      .query("mpReportSyncRuns")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    return (
      runs
        .filter((run) => run.status === "success" && run.fileName === args.fileName)
        .sort((a, b) => b.createdAt - a.createdAt)[0] ?? null
    )
  },
})

export const updateReportSyncRunByTask = mutation({
  args: {
    appUserId: v.optional(v.string()),
    taskId: v.string(),
    status: v.union(v.literal("success"), v.literal("pending"), v.literal("failed")),
    fileName: v.optional(v.string()),
    imported: v.optional(v.number()),
    skipped: v.optional(v.number()),
    message: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveIntegrationScope(ctx, "integrations:manage")
    const runs = await ctx.db
      .query("mpReportSyncRuns")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()
    const run = runs
      .filter((item) => item.taskId === args.taskId)
      .sort((a, b) => b.createdAt - a.createdAt)[0]

    if (!run) return null

    await ctx.db.patch(run._id, {
      status: args.status,
      fileName: args.fileName,
      imported: args.imported ?? run.imported,
      skipped: args.skipped ?? run.skipped,
      message: args.message,
    })

    return run._id
  },
})

const syncProviderValidator = v.union(
  v.literal("all"),
  v.literal("mercado_livre"),
  v.literal("mercado_pago"),
  v.literal("stock"),
)

const syncStatusValidator = v.union(
  v.literal("idle"),
  v.literal("running"),
  v.literal("success"),
  v.literal("failed"),
)

export const getSyncStatuses = query({
  args: { appUserId: v.optional(v.string()) },
  handler: async (ctx) => {
    const scope = await resolveIntegrationScope(ctx, "reports:view")
    return ctx.db
      .query("externalSyncStatus")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()
  },
})

export const upsertSyncStatus = mutation({
  args: {
    appUserId: v.optional(v.string()),
    provider: syncProviderValidator,
    status: syncStatusValidator,
    lastStartedAt: v.optional(v.number()),
    lastFinishedAt: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    message: v.optional(v.string()),
    statsJson: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveIntegrationScope(ctx, "integrations:manage")
    const now = Date.now()
    const existing = await ctx.db
      .query("externalSyncStatus")
      .withIndex("by_organization_provider", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId).eq("provider", args.provider),
      )
      .first()

    const patch = {
      status: args.status,
      updatedAt: now,
      ...(args.lastStartedAt !== undefined && { lastStartedAt: args.lastStartedAt }),
      ...(args.lastFinishedAt !== undefined && { lastFinishedAt: args.lastFinishedAt }),
      ...(args.lastSuccessAt !== undefined && { lastSuccessAt: args.lastSuccessAt }),
      ...(args.message !== undefined && { message: args.message }),
      ...(args.statsJson !== undefined && { statsJson: args.statsJson }),
    }

    if (existing) {
      await ctx.db.patch(existing._id, patch)
      return existing._id
    }

    return ctx.db.insert("externalSyncStatus", {
      appUserId: scope.appUserId,
      organizationId: scope.organizationId,
      provider: args.provider,
      ...patch,
    })
  },
})
