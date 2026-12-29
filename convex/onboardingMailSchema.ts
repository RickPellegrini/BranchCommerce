import { defineTable } from "convex/server"
import { v } from "convex/values"

export const onboardingMailKind = v.union(
  v.literal("welcome"),
  v.literal("checkout"),
  v.literal("approved"),
  v.literal("newSale"),
  v.literal("renewed"),
  v.literal("rejected"),
  v.literal("cancelled"),
  v.literal("meeting"),
  v.literal("scheduled"),
  v.literal("incomplete"),
  v.literal("ending"),
  v.literal("adminEnding"),
  v.literal("ended"),
)

// No email addresses, tokens, redirect URLs, raw errors or rendered messages in the queue.
export const onboardingMailTables = {
  onboardingMailJobs: defineTable({
    key: v.string(),
    kind: onboardingMailKind,
    organizationId: v.id("organizations"),
    memberId: v.id("organizationMembers"),
    contractId: v.optional(v.id("billingContracts")),
    paymentId: v.optional(v.id("billingPayments")),
    nextAt: v.number(),
    expiresAt: v.number(),
    attempts: v.number(),
    status: v.union(
      v.literal("pending"),
      v.literal("accepted"),
      v.literal("skipped"),
      v.literal("failed"),
    ),
    lastAttemptAt: v.optional(v.number()),
    httpStatus: v.optional(v.number()),
  })
    .index("by_key", ["key"])
    .index("by_status_and_nextAt", ["status", "nextAt"]),
}
