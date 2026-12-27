import { defineTable } from "convex/server"
import { v } from "convex/values"

const organizationId = v.id("organizations")
const productId = v.id("supplyInventory")
const sellerId = v.string()
export const linkKey = { itemId: v.string(), variationId: v.string() }
export const demandLine = v.object({ ...linkKey, quantity: v.number() })
export const orderKind = v.union(
  v.literal("reserve"),
  v.literal("sent"),
  v.literal("cancel"),
  v.literal("return"),
  v.literal("full"),
  v.literal("review"),
)
export const shipmentLine = v.object({
  productId,
  quantity: v.number(),
  received: v.number(),
  blocked: v.number(),
  returned: v.number(),
})
export const fullTables = {
  fullRemittances: defineTable({
    organizationId,
    sellerId,
    requestId: v.string(),
    name: v.string(),
    origin: v.string(),
    destination: v.string(),
    date: v.string(),
    inboundId: v.optional(v.string()),
    notes: v.string(),
    boxes: v.number(),
    pallets: v.number(),
    owner: v.string(),
    createdBy: v.string(),
    updatedBy: v.string(),
    updatedAt: v.number(),
    version: v.number(),
    stage: v.union(
      v.literal("draft"),
      v.literal("approval"),
      v.literal("reserved"),
      v.literal("packed"),
      v.literal("moving"),
      v.literal("closed"),
      v.literal("canceled"),
    ),
    taskId: v.optional(v.id("opsTasks")),
    issueId: v.optional(v.id("opsTasks")),
    label: v.optional(v.id("opsFiles")),
    invoice: v.optional(v.id("opsFiles")),
    sheet: v.optional(v.id("opsFiles")),
    items: v.array(shipmentLine),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_and_stage_and_date", ["organizationId", "stage", "date"])
    .index("by_organizationId_and_requestId", ["organizationId", "requestId"])
    .index("by_organizationId_and_sellerId_and_inboundId", [
      "organizationId",
      "sellerId",
      "inboundId",
    ]),
  fullHistory: defineTable({
    organizationId,
    shipmentId: v.id("fullRemittances"),
    actor: v.string(),
    event: v.string(),
    time: v.number(),
    evidence: v.optional(v.id("opsFiles")),
    items: v.array(shipmentLine),
  }).index("by_shipmentId", ["shipmentId"]),
  fullLinks: defineTable({
    organizationId,
    sellerId,
    productId,
    ...linkKey,
    thumbnail: v.optional(v.string()),
    permalink: v.optional(v.string()),
    inventoryId: v.optional(v.string()),
    userProductId: v.optional(v.string()),
    createdBy: v.string(),
    verifiedAt: v.optional(v.number()),
    issue: v.optional(v.string()),
    checkedAt: v.optional(v.number()),
    available: v.optional(v.number()),
    unavailable: v.optional(v.number()),
    suggested: v.optional(v.number()),
    deadline: v.optional(v.string()),
  })
    .index("by_organizationId_and_sellerId", ["organizationId", "sellerId"])
    .index("by_organizationId_and_sellerId_and_itemId_and_variationId", [
      "organizationId",
      "sellerId",
      "itemId",
      "variationId",
    ])
    .index("by_productId", ["productId"])
    .index("by_organizationId_and_sellerId_and_inventoryId", [
      "organizationId",
      "sellerId",
      "inventoryId",
    ]),
  fullCountReviews: defineTable({
    organizationId,
    sellerId,
    productId,
    taskId: v.id("opsTasks"),
    recordedBy: v.string(),
    recordedAt: v.number(),
    reported: v.number(),
    officialAvailable: v.number(),
    officialUnavailable: v.number(),
    note: v.string(),
    open: v.boolean(),
    resolutionNote: v.optional(v.string()),
    revisedCount: v.optional(v.number()),
    resolvedBy: v.optional(v.string()),
    resolvedAt: v.optional(v.number()),
  }).index("by_organizationId_and_sellerId_and_open_and_productId", [
    "organizationId",
    "sellerId",
    "open",
    "productId",
  ]),
  fullConfig: defineTable({
    organizationId,
    sellerId,
    enabled: v.boolean(),
    actor: v.string(),
    liveAt: v.optional(v.number()),
    busyUntil: v.optional(v.number()),
    cursor: v.optional(v.number()),
    lastSync: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    lastWarning: v.optional(v.string()),
    historyAt: v.optional(v.number()),
    rotation: v.optional(v.number()),
    reservationCursor: v.optional(v.object({ after: v.string(), through: v.string() })),
    updatedAt: v.number(),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_enabled", ["enabled"]),
  fullOrderLines: defineTable({
    organizationId,
    sellerId,
    orderId: v.string(),
    ...linkKey,
    quantity: v.number(),
    productId: v.optional(productId),
    created: v.number(),
    observed: v.number(),
    changed: v.number(),
    kind: orderKind,
    returnLimit: v.optional(v.number()),
    returnedQuantity: v.optional(v.number()),
    mismatch: v.optional(v.boolean()),
    needsReview: v.optional(v.boolean()),
    state: v.union(
      v.literal("shadow"),
      v.literal("reserved"),
      v.literal("sent"),
      v.literal("canceled"),
      v.literal("returned"),
      v.literal("full"),
      v.literal("pending"),
    ),
    reason: v.optional(v.string()),
    taskId: v.optional(v.id("opsTasks")),
    proof: v.optional(v.id("opsFiles")),
    actor: v.optional(v.string()),
  })
    .index("by_organizationId_and_sellerId_and_orderId", ["organizationId", "sellerId", "orderId"])
    .index("by_organizationId_and_sellerId_and_needsReview", [
      "organizationId",
      "sellerId",
      "needsReview",
    ])
    .index("by_organizationId_and_sellerId_and_observed", [
      "organizationId",
      "sellerId",
      "observed",
    ])
    .index("by_organizationId_and_sellerId_and_state", ["organizationId", "sellerId", "state"])
    .index("by_organizationId_and_sellerId_and_state_and_orderId", [
      "organizationId",
      "sellerId",
      "state",
      "orderId",
    ]),
  fullInbox: defineTable({
    organizationId,
    sellerId,
    resource: v.string(),
    version: v.number(),
    attempts: v.number(),
    taskId: v.optional(v.id("opsTasks")),
  })
    .index("by_organizationId_and_sellerId_and_attempts", [
      "organizationId",
      "sellerId",
      "attempts",
    ])
    .index("by_organizationId_and_sellerId_and_resource", [
      "organizationId",
      "sellerId",
      "resource",
    ]),
  fullOperations: defineTable({
    organizationId,
    sellerId,
    operationId: v.string(),
    inventoryId: v.string(),
    inboundId: v.string(),
    quantity: v.number(),
    observed: v.number(),
    kind: v.string(),
  })
    .index("by_organizationId_and_sellerId_and_operationId", [
      "organizationId",
      "sellerId",
      "operationId",
    ])
    .index("by_organizationId_and_sellerId_and_inboundId", [
      "organizationId",
      "sellerId",
      "inboundId",
    ]),
  fullDemand: defineTable({
    organizationId,
    sellerId,
    productId,
    periodEnd: v.string(),
    units: v.number(),
    complete: v.boolean(),
    seenAt: v.number(),
  }).index("by_productId", ["productId"]),
}
