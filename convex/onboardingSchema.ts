import { defineTable } from "convex/server"
import { v } from "convex/values"
import { billingPlan } from "./billingSchema"
const organizationId = v.id("organizations")
const optionalText = v.optional(v.string())
export const onboardingTables = {
  onboardingProfiles: defineTable({
    organizationId,
    ownerId: v.string(),
    verifiedEmail: optionalText,
    name: optionalText,
    experience: optionalText,
    selected: v.optional(billingPlan),
    goal: optionalText,
    budget: optionalText,
    requestedDate: optionalText,
    profileForContract: v.optional(v.id("billingContracts")),
    requestFor: v.optional(v.id("billingContracts")),
    firstUseAt: v.optional(v.number()),
    lastSeen: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_organization", ["organizationId"]),
  onboardingJourneys: defineTable({
    organizationId,
    plan: billingPlan,
    contract: v.optional(v.id("billingContracts")),
    done: v.array(v.string()),
    skipped: v.array(v.string()),
    collapsed: v.boolean(),
    updatedAt: v.number(),
  }).index("by_org_plan", ["organizationId", "plan"]),
  onboardingTrials: defineTable({ userId: v.string(), organizationId, at: v.number() }).index(
    "by_user",
    ["userId"],
  ),
}
