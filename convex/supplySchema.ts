import { defineTable } from "convex/server"
import { v } from "convex/values"

const org = { organizationId: v.id("organizations") }
const actor = { ...org, actor: v.string() }
const product = { productId: v.id("supplyInventory") }
const purchase = { purchaseId: v.id("supplyOrders") }
const optional = v.optional(v.string())
const n = v.number()
const optionalFile = v.optional(v.id("opsFiles"))
export const paymentMethod = v.union(
  v.literal("unknown"),
  v.literal("card"),
  v.literal("pending"),
  v.literal("paid"),
)
export const supplyTables = {
  supplyInventory: defineTable({
    ...org,
    sku: v.string(),
    variation: v.string(),
    name: v.string(),
    photoId: optionalFile,
    photoReference: v.optional(v.boolean()),
    legacyId: v.optional(v.id("stockProducts")),
    boxSize: v.optional(n),
    barcode: optional,
    quantity: n,
    reserved: n,
    transit: n,
    full: n,
    fullBlocked: n,
    blocked: n,
    version: n,
    coverageDays: n,
    unitCost: v.optional(n),
    pendingCost: v.optional(v.boolean()),
    pendingFrom: v.optional(n),
    lastReceiptId: v.optional(v.id("supplyMovements")),
    updatedAt: n,
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_legacyId", ["legacyId"])
    .index("by_organizationId_and_sku_and_variation", ["organizationId", "sku", "variation"]),
  supplySuppliers: defineTable({
    ...actor,
    name: v.string(),
    registration: optional,
    contact: optional,
    terms: optional,
    leadDays: v.optional(n),
    channel: optional,
    updatedAt: n,
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_and_registration", ["organizationId", "registration"]),
  supplyOrders: defineTable({
    ...actor,
    buyer: v.string(),
    supplierId: v.optional(v.id("supplySuppliers")),
    channel: v.string(),
    number: v.string(),
    reference: v.string(),
    date: v.string(),
    freightCents: n,
    method: paymentMethod,
    cardId: v.optional(v.id("paymentCards")),
    fileId: optionalFile,
    amountCents: v.optional(n),
    paidCents: v.optional(n),
    originalFile: optionalFile,
    confirmedBy: optional,
    financialTask: v.optional(v.id("opsTasks")),
    dueDate: optional,
    installments: v.optional(n),
    status: v.union(
      v.literal("ordered"),
      v.literal("in_transit"),
      v.literal("partial"),
      v.literal("received"),
      v.literal("closed"),
    ),
    version: n,
    canceledReason: optional,
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_and_buyer", ["organizationId", "buyer"])
    .index("by_organizationId_and_reference", ["organizationId", "reference"]),
  supplyLines: defineTable({
    ...org,
    ...product,
    ...purchase,
    quantity: n,
    received: n,
    pending: n,
    damaged: n,
    dueDate: optional,
    code: optional,
    unitCents: v.optional(n),
    allocatedFreight: v.optional(n),
  })
    .index("by_purchaseId", ["purchaseId"])
    .index("by_productId", ["productId"])
    .index("by_productId_and_pending", ["productId", "pending"])
    .index("by_organizationId_and_pending", ["organizationId", "pending"]),
  supplyCodes: defineTable({
    ...org,
    ...product,
    supplierId: v.id("supplySuppliers"),
    code: v.string(),
  })
    .index("by_organizationId_and_supplierId_and_code", ["organizationId", "supplierId", "code"])
    .index("by_organizationId", ["organizationId"]),
  supplyInvoices: defineTable({
    ...actor,
    ...purchase,
    reference: v.string(),
    number: v.string(),
    key: optional,
    document: optional,
    series: optional,
    fileId: v.id("opsFiles"),
  })
    .index("by_organizationId_and_reference", ["organizationId", "reference"])
    .index("by_organizationId_and_document", ["organizationId", "document"])
    .index("by_purchaseId", ["purchaseId"]),
  supplyReceipts: defineTable({
    ...actor,
    ...purchase,
    invoiceId: v.id("supplyInvoices"),
    note: optional,
    date: v.string(),
    evidence: optionalFile,
    lines: v.array(v.object({ lineId: v.id("supplyLines"), good: n, damaged: n })),
    discrepancy: v.boolean(),
  })
    .index("by_purchaseId", ["purchaseId"])
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_and_date", ["organizationId", "date"]),
  supplyMovements: defineTable({
    ...actor,
    ...product,
    before: n,
    after: n,
    reason: v.string(),
    kind: v.union(
      v.literal("opening"),
      v.literal("receipt"),
      v.literal("adjustment"),
      v.literal("ml"),
      v.literal("full"),
      v.literal("store"),
    ),
    fileId: optionalFile,
    corrects: v.optional(v.id("supplyMovements")),
    lineId: v.optional(v.id("supplyLines")),
    totalCostCents: v.optional(n),
    receiptId: v.optional(v.id("supplyReceipts")),
    base: v.optional(n),
    costBefore: v.optional(n),
    version: v.optional(n),
  })
    .index("by_productId", ["productId"])
    .index("by_productId_and_kind", ["productId", "kind"])
    .index("by_lineId", ["lineId"]),
  supplyCostVersions: defineTable({
    ...actor,
    ...product,
    itemId: v.string(),
    sku: v.string(),
    unitCost: n,
    effectiveAt: n,
    detached: v.optional(v.boolean()),
    pending: v.optional(v.boolean()),
    variationId: optional,
    movementId: v.optional(v.id("supplyMovements")),
  })
    .index("by_movementId", ["movementId"])
    .index("by_organizationId_and_itemId_and_variationId_and_effectiveAt", [
      "organizationId",
      "itemId",
      "variationId",
      "effectiveAt",
    ])
    .index("by_organizationId_and_itemId", ["organizationId", "itemId"])
    .index("by_organizationId", ["organizationId"]),
  supplyRequests: defineTable({
    ...actor,
    requestId: v.string(),
    payload: v.string(),
    result: v.string(),
  }).index("by_organizationId_and_actor_and_requestId", ["organizationId", "actor", "requestId"]),
}
