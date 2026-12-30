import { defineTable } from "convex/server"
import { v } from "convex/values"

const org = { organizationId: v.id("organizations") }
const card = { ...org, cardId: v.id("paymentCards") }
const file = v.id("opsFiles")
export const cardBillFields = {
  approvalSnapshot: v.optional(v.string()),
  agendaOnly: v.optional(v.boolean()),
  approvalId: v.optional(v.id("opsTasks")),
  account: v.optional(v.string()),
  payee: v.optional(v.string()),
  approvedInstallments: v.optional(v.array(v.id("transactions"))),
  submittedFile: v.optional(file),
  evidenceFile: v.optional(file),
  cardCycleId: v.optional(v.id("cardCycles")),
  beneficiary: v.optional(v.string()),
  // Preserve the payment history after a personal reimbursement is reversed.
  // The bill becomes payable again only after a fresh approval.
  reimbursementOnHold: v.optional(v.boolean()),
  sourcePurchase: v.optional(v.string()),
  paidCents: v.optional(v.number()),
  stockCents: v.optional(v.number()),
  feeCents: v.optional(v.number()),
  recognitionOnly: v.optional(v.boolean()),
}
export const cardTxFields = {
  stockCents: v.optional(v.number()),
  feeCents: v.optional(v.number()),
}
export const cardInput = {
  alias: v.string(),
  memberId: v.id("organizationMembers"),
  ownership: v.union(v.literal("business"), v.literal("personal")),
  mixed: v.boolean(),
  payer: v.union(v.literal("company"), v.literal("holder")),
  closes: v.number(),
  due: v.number(),
  account: v.string(),
  lastFour: v.optional(v.string()),
  budgetCents: v.optional(v.number()),
}
export const cardsTables = {
  // Statements settled before tracking started. Never a payable or a cash movement.
  cardPaymentHistory: defineTable({
    ...card,
    month: v.string(),
    payments: v.array(v.number()),
    actor: v.string(),
  }).index("by_organizationId_and_cardId_and_month", ["organizationId", "cardId", "month"]),
  cardLineCorrections: defineTable({
    ...org,
    actor: v.string(),
    lineId: v.id("cardLines"),
    previousCycle: v.id("cardCycles"),
    nextCycle: v.id("cardCycles"),
    previousDate: v.string(),
    nextDate: v.string(),
    previousStock: v.boolean(),
    nextStock: v.boolean(),
  }).index("by_organization_and_line", ["organizationId", "lineId"]),
  cardSubscriptions: defineTable({
    ...card,
    title: v.string(),
    titleKey: v.string(),
    amountCents: v.number(),
    date: v.string(),
    firstDate: v.string(),
    dueDay: v.number(),
    nextDate: v.string(),
    nextDue: v.string(),
    runOn: v.optional(v.string()),
    actor: v.string(),
    clerkUserId: v.string(),
    requestId: v.string(),
    active: v.boolean(),
    issue: v.optional(v.string()),
    endedAt: v.optional(v.number()),
    endedBy: v.optional(v.string()),
  })
    .index("by_card_active_title", ["organizationId", "cardId", "active", "titleKey"])
    .index("by_request", ["organizationId", "actor", "requestId"])
    .index("by_run", ["runOn"]),
  paymentCards: defineTable({
    ...org,
    ...cardInput,
    holder: v.string(),
    holderName: v.string(),
    archived: v.boolean(),
    updatedAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_org_archived", ["organizationId", "archived"])
    .index("by_organization_and_alias", ["organizationId", "alias"])
    .index("by_organization_and_holder", ["organizationId", "holder"])
    .index("by_organization_and_holder_and_payer_and_archived", [
      "organizationId",
      "holder",
      "payer",
      "archived",
    ]),
  cardCycles: defineTable({
    ...card,
    month: v.string(),
    dueDate: v.string(),
    total: v.number(),
    stockCents: v.number(),
    feeCents: v.number(),
    billId: v.optional(v.id("bills")),
    statementId: v.optional(file),
    claimedOn: v.optional(v.string()),
    reason: v.optional(v.string()),
    sourceFile: v.optional(file),
    proofFile: v.optional(file),
    claimant: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_organization_and_card_and_month", ["organizationId", "cardId", "month"]),
  cardLines: defineTable({
    fingerprint: v.optional(v.string()),
    ...card,
    cycleId: v.id("cardCycles"),
    actor: v.string(),
    requestId: v.string(),
    date: v.string(),
    title: v.string(),
    amount: v.number(),
    interest: v.number(),
    stock: v.boolean(),
    installment: v.number(),
    count: v.number(),
    purchaseId: v.optional(v.string()),
    fileId: v.optional(file),
    creditFor: v.optional(v.id("cardLines")),
    credited: v.optional(v.number()),
    voided: v.optional(v.boolean()),
    legacyId: v.optional(v.id("transactions")),
  })
    .index("by_organization_and_cycle", ["organizationId", "cycleId"])
    .index("by_organization_and_request", ["organizationId", "requestId"]),
  cardImports: defineTable({
    ...card,
    cycleId: v.id("cardCycles"),
    batch: v.string(),
    actor: v.string(),
    key: v.string(),
    lineId: v.id("cardLines"),
    date: v.string(),
    description: v.string(),
    amount: v.number(),
    decision: v.union(v.literal("match"), v.literal("new")),
    undone: v.optional(v.number()),
    undoneBy: v.optional(v.string()),
  })
    .index("by_organization_and_card_and_key", ["organizationId", "cardId", "key"])
    .index("by_organization_and_cycle", ["organizationId", "cycleId"])
    .index("by_organization_and_line", ["organizationId", "lineId"]),
  supplierCharges: defineTable({
    advance: v.optional(v.number()),
    ...org,
    actor: v.string(),
    purchaseId: v.string(),
    amount: v.number(),
    billIds: v.array(v.id("bills")),
    cardId: v.optional(v.id("paymentCards")),
    fileId: v.optional(file),
  }).index("by_organization_and_purchase", ["organizationId", "purchaseId"]),
  billPayments: defineTable({
    ...org,
    billId: v.id("bills"),
    actor: v.string(),
    date: v.string(),
    amount: v.number(),
    account: v.string(),
    payee: v.string(),
    approvalId: v.id("opsTasks"),
    proof: v.optional(file),
    transactionId: v.optional(v.id("transactions")),
    linked: v.boolean(),
    reversed: v.optional(v.number()),
    reversedBy: v.optional(v.string()),
    reason: v.optional(v.string()),
    requestId: v.string(),
  })
    .index("by_organization_and_bill", ["organizationId", "billId"])
    .index("by_organization_and_request", ["organizationId", "requestId"]),
}
