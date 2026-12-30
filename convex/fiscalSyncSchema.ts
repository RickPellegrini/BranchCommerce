import { defineTable } from "convex/server"
import { v } from "convex/values"

export const fullDifferenceFields = v.object({
  number: v.string(),
  series: v.string(),
  invoiceCents: v.number(),
  orderCents: v.optional(v.number()),
  invoiceUnits: v.optional(v.number()),
  orderUnits: v.optional(v.number()),
  codes: v.optional(v.boolean()),
})

export const checkState = v.union(
  v.literal("queued"),
  v.literal("linked"),
  v.literal("other"),
  v.literal("review"),
  v.literal("canceled"),
  v.literal("pending"),
  v.literal("retry"),
)
export const syncCounts = v.object({
  queued: v.number(),
  linked: v.number(),
  other: v.number(),
  review: v.number(),
  canceled: v.number(),
  pending: v.number(),
  retry: v.number(),
})
export const fiscalSyncTables = {
  fiscalSyncJobs: defineTable({
    organizationId: v.id("organizations"),
    accountId: v.id("mercadoLivreAccounts"),
    sellerId: v.string(),
    issuer: v.string(),
    since: v.number(),
    from: v.number(),
    to: v.number(),
    offset: v.number(),
    history: v.boolean(),
    expected: v.optional(v.number()),
    firstScan: v.number(),
    lastScan: v.optional(v.number()),
    lastRun: v.optional(v.number()),
    lastManual: v.optional(v.number()),
    recheckBefore: v.optional(v.number()),
    lastReview: v.optional(v.number()),
    lease: v.number(),
    nextAt: v.number(),
    failures: v.number(),
    error: v.optional(v.string()),
    counts: syncCounts,
  }).index("by_organizationId", ["organizationId"]),
  fiscalSyncOrders: defineTable({
    jobId: v.id("fiscalSyncJobs"),
    orderId: v.string(),
    state: checkState,
    reason: v.optional(v.string()),
    difference: v.optional(fullDifferenceFields),
    attempts: v.number(),
    checkedAt: v.optional(v.number()),
    due: v.number(),
  })
    .index("by_jobId_and_orderId", ["jobId", "orderId"])
    .index("by_jobId_and_due", ["jobId", "due"])
    .index("by_jobId_and_state", ["jobId", "state"])
    .index("by_jobId_and_state_and_checkedAt", ["jobId", "state", "checkedAt"]),
}
