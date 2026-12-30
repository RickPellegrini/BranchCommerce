import { defineTable } from "convex/server"
import { v } from "convex/values"

const organizationId = v.id("organizations")
export const fileKind = v.union(
  v.literal("invoice"),
  v.literal("evidence"),
  v.literal("proof"),
  v.literal("personalReceipt"),
  v.literal("label"),
  v.literal("boleto"),
  v.literal("statement"),
)
const status = v.union(
  v.literal("open"),
  v.literal("approved"),
  v.literal("returned"),
  v.literal("rejected"),
  v.literal("closed"),
)
export const area = v.union(
  v.literal("stock"),
  v.literal("finance"),
  v.literal("full"),
  v.literal("purchases"),
)
export const opsTables = {
  opsTasks: defineTable({
    organizationId,
    area,
    kind: v.union(
      v.literal("adjustment"),
      v.literal("discrepancy"),
      v.literal("full"),
      v.literal("payment"),
      v.literal("reimbursement"),
      v.literal("followup"),
    ),
    status,
    ref: v.string(),
    title: v.string(),
    detail: v.optional(v.string()),
    dueDate: v.optional(v.string()),
    files: v.optional(v.array(v.id("opsFiles"))),
    amountCents: v.optional(v.number()),
    author: v.string(),
    beneficiary: v.optional(v.string()),
    personalExpense: v.optional(
      v.object({
        requestId: v.string(),
        date: v.string(),
        description: v.string(),
        category: v.string(),
        payee: v.string(),
        billId: v.optional(v.id("bills")),
      }),
    ),
    assignee: v.optional(v.string()),
    version: v.number(),
    updatedAt: v.number(),
    decidedBy: v.optional(v.string()),
    reason: v.optional(v.string()),
  })
    .index("by_org_status", ["organizationId", "status"])
    .index("by_org_ref", ["organizationId", "ref"])
    .index("by_org_area_status", ["organizationId", "area", "status"])
    .index("by_org_author", ["organizationId", "author"])
    .index("by_organizationId_and_author_and_kind", ["organizationId", "author", "kind"])
    .index("by_organizationId_and_author_and_personalExpense_requestId", [
      "organizationId",
      "author",
      "personalExpense.requestId",
    ])
    .index("by_org_assignee", ["organizationId", "assignee"]),
  opsEvents: defineTable({
    organizationId,
    taskId: v.id("opsTasks"),
    actor: v.string(),
    version: v.number(),
    action: v.string(),
    reason: v.optional(v.string()),
    assignee: v.optional(v.string()),
    dueDate: v.optional(v.string()),
  }).index("by_task", ["taskId"]),
  opsFiles: defineTable({
    organizationId,
    storageId: v.id("_storage"),
    kind: fileKind,
    name: v.string(),
    contentType: v.optional(v.string()),
    size: v.number(),
    author: v.string(),
    reader: v.optional(v.string()),
    ref: v.optional(v.string()),
    photoProductId: v.optional(v.id("supplyInventory")),
    boundAt: v.optional(v.number()),
  })
    .index("by_storageId", ["storageId"])
    .index("by_org_ref", ["organizationId", "ref"])
    .index("by_organizationId_and_kind_and_photoProductId_and_boundAt", [
      "organizationId",
      "kind",
      "photoProductId",
      "boundAt",
    ])
    .index("by_boundAt", ["boundAt"]),
  opsSettings: defineTable({
    organizationId,
    reviewAdjustments: v.boolean(),
    alertDays: v.array(v.number()),
    dasStartMonth: v.optional(v.string()),
    changedBy: v.string(),
  }).index("by_org", ["organizationId"]),
}
