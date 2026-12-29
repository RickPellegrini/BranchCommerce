import { defineTable } from "convex/server"
import { v } from "convex/values"

const organizationId = v.id("organizations")
export const xmlKind = v.union(v.literal("invoice"), v.literal("cancel"))
export const matchSource = v.union(v.literal("faturador"), v.literal("envio"))
const items = v.array(v.object({ sku: v.string(), name: v.string(), qty: v.string() }))
const fields = {
  key: v.string(),
  number: v.string(),
  series: v.string(),
  date: v.string(),
  protocol: v.string(),
  amountCents: v.number(),
  software: v.string(),
  reference: v.string(),
  items,
}
export const inputXml = v.object({
  ...fields,
  kind: xmlKind,
  issuer: v.string(),
  raw: v.bytes(),
  hash: v.string(),
  eventSequence: v.string(),
  eventProtocol: v.string(),
})
export const issueSale = {
  organizationId,
  issuer: v.string(),
  sellerId: v.string(),
  orderId: v.string(),
  shipmentId: v.string(),
  packId: v.optional(v.string()),
}
export const issueOutcome = v.union(v.literal("confirmed"), v.literal("uncertain"))

export const fiscalTables = {
  // Locks follow a Mercado Livre seller across workspace changes. They never expire.
  fiscalAttempts: defineTable({
    ...issueSale,
    actor: v.string(),
    revision: v.number(),
    fingerprint: v.string(),
    outcome: v.optional(issueOutcome),
    finishedAt: v.optional(v.number()),
  })
    .index("by_sellerId_and_orderId", ["sellerId", "orderId"])
    .index("by_sellerId_and_shipmentId", ["sellerId", "shipmentId"])
    .index("by_sellerId_and_packId", ["sellerId", "packId"]),
  fiscalProfiles: defineTable({
    organizationId,
    issuer: v.string(),
    total: v.number(),
    canceled: v.number(),
    activeCents: v.number(),
    matched: v.number(),
    revision: v.number(),
  }).index("by_organizationId", ["organizationId"]),
  fiscalInvoices: defineTable({
    ...fields,
    organizationId,
    invoiceFile: v.id("fiscalOriginals"),
    hash: v.string(),
    canceledAt: v.optional(v.string()),
    cancelFile: v.optional(v.id("fiscalOriginals")),
    cancelHash: v.optional(v.string()),
    cancelSequence: v.optional(v.string()),
    cancelProtocol: v.optional(v.string()),
    orderId: v.optional(v.string()),
    sellerId: v.optional(v.string()),
    source: v.optional(matchSource),
  })
    .index("by_organizationId_and_reference", ["organizationId", "reference"])
    .index("by_organizationId_and_orderId", ["organizationId", "orderId"])
    .index("by_organizationId_and_key", ["organizationId", "key"])
    .index("by_organizationId_and_canceledAt", ["organizationId", "canceledAt"])
    .index("by_organizationId_and_date", ["organizationId", "date"])
    .index("by_organizationId_and_series_and_number", ["organizationId", "series", "number"])
    .index("by_organizationId_and_sellerId_and_orderId", ["organizationId", "sellerId", "orderId"]),
  // Bounded bytes are isolated from list reads, public URLs and orphan upload cleanup.
  fiscalOriginals: defineTable({
    organizationId,
    key: v.string(),
    kind: xmlKind,
    raw: v.bytes(),
    hash: v.string(),
  }),
  fiscalHistory: defineTable({
    organizationId,
    invoiceId: v.id("fiscalInvoices"),
    action: v.union(
      v.literal("invoice"),
      v.literal("cancel"),
      v.literal("download-invoice"),
      v.literal("download-cancel"),
      v.literal("match"),
    ),
    actor: v.string(),
    at: v.number(),
    digest: v.optional(v.string()),
  }).index("by_organizationId_and_invoiceId", ["organizationId", "invoiceId"]),
}
