import { defineTable } from "convex/server"
import { v } from "convex/values"

export const recurringPlan = v.union(v.literal("hunter"), v.literal("gestao"))
export const billingPlan = v.union(recurringPlan, v.literal("mentoria"))
export const subscriptionState = v.union(
  v.literal("pending"),
  v.literal("authorized"),
  v.literal("paused"),
  v.literal("cancelled"),
)
export const paymentState = v.union(
  v.literal("approved"),
  v.literal("pending"),
  v.literal("rejected"),
  v.literal("refunded"),
  v.literal("charged_back"),
  v.literal("review"),
)
const env = v.union(v.literal("test"), v.literal("live"))
const organizationId = v.id("organizations")
export const billingTables = {
  billingContracts: defineTable({
    env,
    organizationId,
    reference: v.string(),
    plan: billingPlan,
    amountCents: v.number(),
    coupon: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    providerId: v.optional(v.string()),
    url: v.optional(v.string()),
    state: v.union(
      subscriptionState,
      v.literal("creating"),
      v.literal("failed"),
      v.literal("uncertain"),
    ),
    stateAt: v.number(),
    scheduledAt: v.optional(v.number()),
    issue: v.optional(v.string()),
    tick: v.optional(v.number()),
  })
    .index("by_org", ["env", "organizationId"])
    .index("by_reference", ["env", "reference"])
    .index("by_provider", ["env", "providerId"])
    .index("by_env", ["env"]),
  billingPayments: defineTable({
    env,
    organizationId,
    contractId: v.id("billingContracts"),
    paymentId: v.string(),
    amountCents: v.number(),
    status: paymentState,
    updatedAt: v.number(),
    approvedAt: v.optional(v.number()),
    startsAt: v.optional(v.number()),
    until: v.optional(v.number()),
  })
    .index("by_org_status", ["env", "organizationId", "status"])
    .index("by_env_and_organizationId_and_status_and_approvedAt", [
      "env",
      "organizationId",
      "status",
      "approvedAt",
    ])
    .index("by_payment", ["env", "paymentId"])
    .index("by_org", ["env", "organizationId", "updatedAt"])
    .index("by_env", ["env", "updatedAt"])
    .index("by_contract", ["contractId", "updatedAt"])
    .index("by_coverage", ["contractId", "status", "until"]),
  billingGrants: defineTable({
    env,
    organizationId,
    plan: v.union(recurringPlan, v.null()),
    until: v.number(),
    actor: v.string(),
    reason: v.string(),
    at: v.number(),
    tick: v.optional(v.number()),
  }).index("by_org", ["env", "organizationId"]),
  billingCoupons: defineTable({
    env,
    code: v.string(),
    percent: v.number(),
    until: v.number(),
    actor: v.string(),
    at: v.number(),
  }).index("by_code", ["env", "code"]),
  billingEvents: defineTable({
    env,
    organizationId: v.optional(organizationId),
    reference: v.optional(v.string()),
    event: v.string(),
    actor: v.optional(v.string()),
    at: v.number(),
  }).index("by_org", ["env", "organizationId", "at"]),
}
