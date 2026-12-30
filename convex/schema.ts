import { onboardingTables } from "./onboardingSchema"
import { onboardingMailTables } from "./onboardingMailSchema"
import { billingTables } from "./billingSchema"
import { fiscalSyncTables } from "./fiscalSyncSchema"
import { fiscalTables } from "./fiscalSchema"
import { opsTables } from "./opsSchema"
import { cardsTables, cardBillFields, cardTxFields } from "./cardsSchema"
import { supplyTables } from "./supplySchema"
import { fullTables } from "./fullSchema"
import { defineSchema, defineTable } from "convex/server"
import { v } from "convex/values"

export const payableType = v.union(
  v.literal("tax"),
  v.literal("boleto"),
  v.literal("card"),
  v.literal("fixed"),
  v.literal("other"),
)

const paymentMethodValidator = v.union(
  v.literal("pix"),
  v.literal("debit"),
  v.literal("credit"),
  v.literal("boleto"),
)

const payStatusValidator = v.union(v.literal("none"), v.literal("pending"), v.literal("paid"))

const storeProductStatusValidator = v.union(
  v.literal("draft"),
  v.literal("published"),
  v.literal("archived"),
)

const storeCartStatusValidator = v.union(
  v.literal("active"),
  v.literal("ordered"),
  v.literal("expired"),
)

const storeOrderStatusValidator = v.union(
  v.literal("pending"),
  v.literal("confirmed"),
  v.literal("cancelled"),
  v.literal("payment_expired"),
)

const storePaymentStatusValidator = v.union(
  v.literal("review"),
  v.literal("refunded"),
  v.literal("pending"),
  v.literal("paid"),
  v.literal("failed"),
  v.literal("cancelled"),
  v.literal("expired"),
)

const storeFulfillmentStatusValidator = v.union(
  v.literal("unfulfilled"),
  v.literal("reserved"),
  v.literal("processing"),
  v.literal("shipped"),
  v.literal("delivered"),
  v.literal("cancelled"),
)

const storeReservationStatusValidator = v.union(
  v.literal("active"),
  v.literal("consumed"),
  v.literal("released"),
  v.literal("expired"),
)

const storeShippingRuleStatusValidator = v.union(v.literal("active"), v.literal("inactive"))

const storePaymentProviderValidator = v.union(v.literal("mercado_pago"))

export default defineSchema({
  ...billingTables,
  ...onboardingTables,
  verifiedAddresses: defineTable({
    authUserId: v.string(),
    email: v.string(),
    checkedAt: v.number(),
    until: v.number(),
  }).index("by_user", ["authUserId"]),
  ...onboardingMailTables,
  ...opsTables,
  ...cardsTables,
  ...supplyTables,
  ...fullTables,
  ...fiscalTables,
  ...fiscalSyncTables,
  shipmentCredits: defineTable({
    organizationId: v.id("organizations"),
    shipmentId: v.string(),
    credit: v.number(),
    updatedBy: v.string(),
    updatedAt: v.number(),
  }).index("by_org_shipment", ["organizationId", "shipmentId"]),
  platformOwner: defineTable({ authUserId: v.string(), boundAt: v.number() }),
  platformSupportLog: defineTable({
    authUserId: v.string(),
    organizationId: v.id("organizations"),
    at: v.number(),
    action: v.optional(v.string()),
    reason: v.optional(v.string()),
    source: v.optional(v.literal("team")),
  })
    .index("by_time", ["at"])
    .index("by_organization_and_at", ["organizationId", "at"]),
  memberVisits: defineTable({
    organizationId: v.id("organizations"),
    memberId: v.id("organizationMembers"),
    name: v.optional(v.string()),
    lastAccessAt: v.number(),
  })
    .index("by_member", ["memberId"])
    .index("by_organization", ["organizationId"]),
  organizations: defineTable({
    name: v.string(),
    slug: v.string(),
    status: v.union(v.literal("active"), v.literal("suspended"), v.literal("archived")),
    isPlatform: v.optional(v.boolean()),
    logoDataUrl: v.optional(v.string()),
    customDocumentFolders: v.optional(v.array(v.string())),
    hiddenDefaultDocumentFolders: v.optional(v.array(v.string())),
    createdByUserId: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_status", ["status"]),

  organizationMembers: defineTable({
    organizationId: v.id("organizations"),
    authUserId: v.string(),
    clerkUserId: v.optional(v.string()),
    email: v.optional(v.string()),
    normalizedEmail: v.optional(v.string()),
    role: v.union(
      v.literal("owner"),
      v.literal("admin"),
      v.literal("finance"),
      v.literal("stock"),
      v.literal("purchasing"),
      v.literal("operator"),
      v.literal("viewer"),
    ),
    status: v.union(v.literal("active"), v.literal("invited"), v.literal("disabled")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_auth_user", ["authUserId"])
    .index("by_auth_user_status", ["authUserId", "status"])
    .index("by_clerk_user_status", ["clerkUserId", "status"])
    .index("by_normalized_email_status", ["normalizedEmail", "status"])
    .index("by_organization_and_auth_user", ["organizationId", "authUserId"])
    .index("by_organization_and_normalized_email", ["organizationId", "normalizedEmail"])
    .index("by_organization_and_role", ["organizationId", "role"])
    .index("by_organization_and_role_and_status", ["organizationId", "role", "status"]),

  organizationInvitations: defineTable({
    organizationId: v.id("organizations"),
    email: v.string(),
    normalizedEmail: v.string(),
    role: v.union(
      v.literal("owner"),
      v.literal("admin"),
      v.literal("finance"),
      v.literal("stock"),
      v.literal("purchasing"),
      v.literal("operator"),
      v.literal("viewer"),
    ),
    status: v.union(v.literal("pending"), v.literal("accepted"), v.literal("cancelled")),
    invitedByUserId: v.string(),
    acceptedByUserId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    acceptedAt: v.optional(v.number()),
  })
    .index("by_organization", ["organizationId"])
    .index("by_organization_and_status", ["organizationId", "status"])
    .index("by_normalized_email_status", ["normalizedEmail", "status"])
    .index("by_organization_and_normalized_email_status", [
      "organizationId",
      "normalizedEmail",
      "status",
    ]),

  userOrganizationPreferences: defineTable({
    authUserId: v.string(),
    activeOrganizationId: v.id("organizations"),
    updatedAt: v.number(),
  })
    .index("by_auth_user", ["authUserId"])
    .index("by_active_organization", ["activeOrganizationId"]),

  categories: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    createdByUserId: v.optional(v.string()),
    name: v.string(),
    kind: v.union(v.literal("income"), v.literal("expense")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_and_kind_and_name", ["organizationId", "kind", "name"]),

  productCostVersions: defineTable({
    organizationId: v.id("organizations"),
    itemId: v.string(),
    sku: v.optional(v.string()),
    validFrom: v.string(),
    unitCost: v.number(),
    packaging: v.optional(v.number()),
    taxRate: v.optional(v.number()),
    flexCost: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_org_item_date", ["organizationId", "itemId", "validFrom"]),
  marketplaceCostDefaults: defineTable({
    organizationId: v.id("organizations"),
    validFrom: v.string(),
    packaging: v.number(),
    // Only historical rules may have a separate Full rate.
    packagingFull: v.optional(v.number()),
    taxRate: v.optional(v.number()),
    flexCost: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_org_date", ["organizationId", "validFrom"]),
  sharedProductCosts: defineTable({
    catalogId: v.string(),
    unitCost: v.number(),
    organizationId: v.id("organizations"),
    updatedAt: v.number(),
  }).index("by_catalog", ["catalogId"]),

  financeMonthClosures: defineTable({
    organizationId: v.id("organizations"),
    month: v.string(),
    closedAt: v.number(),
    closedBy: v.string(),
    reopenedAt: v.optional(v.number()),
    reopenedBy: v.optional(v.string()),
    reason: v.optional(v.string()),
    orders: v.number(),
    salesCents: v.number(),
    taxCents: v.number(),
    costCents: v.number(),
    adjustmentCents: v.number(),
    operatingCents: v.number(),
    cashBasis: v.string(),
    csv: v.string(),
    mpCheckedAt: v.string(),
  }).index("by_org_month", ["organizationId", "month"]),
  financeDreSelections: defineTable({
    organizationId: v.id("organizations"),
    month: v.string(),
    groups: v.array(v.string()),
    basis: v.string(),
    revision: v.number(),
    updatedAt: v.number(),
    updatedBy: v.string(),
  }).index("by_organizationId_and_month", ["organizationId", "month"]),
  // Inputs for estimates only. Missing revenue and an explicit zero are distinct.
  financeTaxProfiles: defineTable({
    organizationId: v.id("organizations"),
    opening: v.string(),
    revision: v.number(),
    updatedAt: v.number(),
    updatedBy: v.string(),
  }).index("by_organizationId", ["organizationId"]),
  financeTaxHistory: defineTable({
    organizationId: v.id("organizations"),
    month: v.string(),
    cents: v.number(),
    source: v.union(v.literal("manual"), v.literal("ml")),
    updatedAt: v.number(),
    updatedBy: v.string(),
  }).index("by_organizationId_and_month", ["organizationId", "month"]),
  financeSaleCosts: defineTable({
    organizationId: v.id("organizations"),
    period: v.string(),
    // An absent amount still needs confirmation. Zero is an explicit declaration.
    merchandise: v.optional(v.number()),
    taxes: v.optional(v.number()),
    other: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_organization_and_period", ["organizationId", "period"]),

  transactions: defineTable({
    ...cardTxFields,
    // Month of assessment for tax payments. The date remains the actual payment.
    taxPeriod: v.optional(v.string()),
    userId: v.string(),
    organizationId: v.id("organizations"),
    createdByUserId: v.optional(v.string()),
    kind: v.union(v.literal("income"), v.literal("expense")),
    amount: v.number(),
    date: v.string(),
    description: v.string(),
    categoryId: v.id("categories"),
    origin: v.optional(v.string()),
    expenseType: v.optional(v.union(v.literal("fixed"), v.literal("variable"))),
    periodicity: v.optional(
      v.union(
        v.literal("one_time"),
        v.literal("weekly"),
        v.literal("monthly"),
        v.literal("quarterly"),
        v.literal("semiannual"),
        v.literal("annual"),
      ),
    ),
    createdAt: v.number(),
    paymentMethod: v.optional(paymentMethodValidator),
    installmentPlanId: v.optional(v.string()),
    installmentIndex: v.optional(v.number()),
    installmentCount: v.optional(v.number()),
    payStatus: v.optional(payStatusValidator),
    payableId: v.optional(v.id("bills")),
    /** Vincula estorno/devolução ao lançamento de despesa original */
    linkedSourceTransactionId: v.optional(v.id("transactions")),
    externalSource: v.optional(v.string()),
    externalOrderId: v.optional(v.string()),
    externalItemId: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_date", ["organizationId", "date"])
    .index("by_organizationId_and_taxPeriod", ["organizationId", "taxPeriod"])
    .index("by_organization_category", ["organizationId", "categoryId"])
    .index("by_organization_plan_index", [
      "organizationId",
      "installmentPlanId",
      "installmentIndex",
    ])
    .index("by_organization_external_order_item", [
      "organizationId",
      "externalOrderId",
      "externalItemId",
    ])
    .index("by_user_date", ["userId", "date"])
    .index("by_user_category", ["userId", "categoryId"])
    .index("by_user_plan_index", ["userId", "installmentPlanId", "installmentIndex"])
    .index("by_user_external_order_item", ["userId", "externalOrderId", "externalItemId"])
    .index("by_linked_source", ["linkedSourceTransactionId"]),

  // Request receipts survive edits and deletion without retaining descriptions or amounts.
  financeRequests: defineTable({
    organizationId: v.id("organizations"),
    createdByUserId: v.string(),
    requestId: v.string(),
    operation: v.union(v.literal("manual"), v.literal("expense")),
    transactionIds: v.array(v.id("transactions")),
  }).index("by_organization_and_createdByUserId_and_requestId", [
    "organizationId",
    "createdByUserId",
    "requestId",
  ]),

  payableRequests: defineTable({
    organizationId: v.id("organizations"),
    createdByUserId: v.string(),
    requestId: v.string(),
    billIds: v.array(v.id("bills")),
  }).index("by_organization_and_createdByUserId_and_requestId", [
    "organizationId",
    "createdByUserId",
    "requestId",
  ]),

  bills: defineTable({
    ...cardBillFields,
    userId: v.string(),
    organizationId: v.id("organizations"),
    createdByUserId: v.optional(v.string()),
    title: v.string(),
    amount: v.number(),
    dueDate: v.string(),
    status: v.union(v.literal("paid"), v.literal("pending"), v.literal("overdue")),
    kind: v.union(v.literal("payable"), v.literal("receivable")),
    type: v.optional(payableType),
    dasPeriod: v.optional(v.string()),
    note: v.optional(v.string()),
    repeatIndex: v.optional(v.number()),
    repeatCount: v.optional(v.number()),
    paidOn: v.optional(v.string()),
    cashTransactionId: v.optional(v.id("transactions")),
    // At most 100 explicitly selected credit installments per payment.
    installmentIds: v.optional(v.array(v.id("transactions"))),
    categoryId: v.id("categories"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_organizationId_and_dasPeriod", ["organizationId", "dasPeriod"])
    .index("by_organization_and_kind_and_dueDate", ["organizationId", "kind", "dueDate"])
    .index("by_organization_and_kind_and_status_and_dueDate", [
      "organizationId",
      "kind",
      "status",
      "dueDate",
    ])
    .index("by_organization_due_date", ["organizationId", "dueDate"])
    .index("by_user_due_date", ["userId", "dueDate"]),

  stockProducts: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    createdByUserId: v.optional(v.string()),
    name: v.string(),
    sku: v.string(),
    mlItemId: v.optional(v.string()),
    mlItemAliases: v.optional(v.array(v.string())),
    imageUrl: v.optional(v.string()),
    category: v.string(),
    quantity: v.number(),
    minStock: v.number(),
    unitCost: v.number(),
    unitCostSource: v.optional(v.union(v.literal("manual"), v.literal("extension"))),
    stockSource: v.optional(v.union(v.literal("manual"), v.literal("ml_full"))),
    sellingPrice: v.optional(v.number()),
    kanbanStatus: v.optional(
      v.union(
        v.literal("purchased"),
        v.literal("planned"),
        v.literal("buying"),
        v.literal("in_transit"),
        v.literal("awaiting_inspection"),
        v.literal("returned"),
        v.literal("completed"),
        v.literal("in_stock"),
        v.literal("fulfillment"),
      ),
    ),
    estimatedArrival: v.optional(v.string()),
    kanbanNote: v.optional(v.string()),
    kanbanHidden: v.optional(v.boolean()),
    supplier: v.optional(v.string()),
    manualEntryDate: v.optional(v.string()),
    /** Chave composta para dedupe de entrada manual (nome+fornecedor+data) */
    manualDedupeKey: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_sku", ["organizationId", "sku"])
    .index("by_organization_ml_item", ["organizationId", "mlItemId"])
    .index("by_organization_ml_item_source", ["organizationId", "mlItemId", "stockSource"])
    .index("by_organization_manual_dedupe", ["organizationId", "manualDedupeKey"])
    .index("by_user_sku", ["userId", "sku"])
    .index("by_user_ml_item", ["userId", "mlItemId"])
    .index("by_user_ml_item_source", ["userId", "mlItemId", "stockSource"])
    .index("by_ml_item", ["mlItemId"])
    .index("by_user_manual_dedupe", ["userId", "manualDedupeKey"]),

  stockIgnoredMlItems: defineTable({
    organizationId: v.id("organizations"),
    mlItemId: v.string(),
    title: v.optional(v.string()),
    reason: v.optional(v.string()),
    ignoredByUserId: v.string(),
    ignoredAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_organization_and_ml_item", ["organizationId", "mlItemId"]),

  stockMovements: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    createdByUserId: v.optional(v.string()),
    productId: v.id("stockProducts"),
    type: v.union(v.literal("in"), v.literal("out"), v.literal("adjustment"), v.literal("sale")),
    quantity: v.number(),
    date: v.string(),
    unitPrice: v.optional(v.number()),
    note: v.optional(v.string()),
    externalSource: v.optional(v.string()),
    externalOrderId: v.optional(v.string()),
    externalItemId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_product", ["organizationId", "productId"])
    .index("by_organization_external_order_item", [
      "organizationId",
      "externalOrderId",
      "externalItemId",
    ])
    .index("by_user_product", ["userId", "productId"])
    .index("by_user_external_order_item", ["userId", "externalOrderId", "externalItemId"]),

  stockKanbanCards: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    createdByUserId: v.optional(v.string()),
    productId: v.id("stockProducts"),
    kanbanStatus: v.union(
      v.literal("purchased"),
      v.literal("planned"),
      v.literal("buying"),
      v.literal("in_transit"),
      v.literal("awaiting_inspection"),
      v.literal("returned"),
      v.literal("completed"),
      v.literal("in_stock"),
      v.literal("fulfillment"),
    ),
    quantity: v.number(),
    note: v.optional(v.string()),
    estimatedArrival: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_product", ["organizationId", "productId"])
    .index("by_organization_product_status", ["organizationId", "productId", "kanbanStatus"])
    .index("by_user_product", ["userId", "productId"])
    .index("by_user_product_status", ["userId", "productId", "kanbanStatus"]),

  /** Log de mudanças de etapa no Kanban por produto */
  productKanbanEvents: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    createdByUserId: v.optional(v.string()),
    productId: v.id("stockProducts"),
    fromStatus: v.string(),
    toStatus: v.string(),
    note: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_product", ["organizationId", "productId"])
    .index("by_user_product", ["userId", "productId"]),

  stockUserPreferences: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    kanbanColumnOrder: v.optional(v.array(v.string())),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"]),

  /** Metadados de ficheiros no Convex Storage, por lançamento */
  transactionAttachments: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    uploadedByUserId: v.optional(v.string()),
    transactionId: v.id("transactions"),
    storageId: v.string(),
    fileName: v.string(),
    byteSize: v.number(),
    mimeType: v.string(),
    dedupeKey: v.string(),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_transaction", ["transactionId"])
    .index("by_storageId", ["storageId"])
    .index("by_dedupe_key", ["dedupeKey"]),

  administrativeDocuments: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    title: v.string(),
    description: v.optional(v.string()),
    category: v.string(),
    fileName: v.string(),
    fileType: v.string(),
    fileSize: v.number(),
    storageId: v.id("_storage"),
    storagePath: v.optional(v.string()),
    uploadedBy: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    status: v.optional(v.union(v.literal("active"), v.literal("archived"))),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_status", ["organizationId", "status"])
    .index("by_organization_category", ["organizationId", "category"])
    .index("by_storageId", ["storageId"])
    .index("by_user_status", ["userId", "status"])
    .index("by_user_category", ["userId", "category"]),

  /** Devolução iniciada a partir de um lançamento (uma por lançamento origem) */
  transactionReturns: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    createdByUserId: v.optional(v.string()),
    sourceTransactionId: v.id("transactions"),
    reason: v.union(
      v.literal("defect"),
      v.literal("wrong_item"),
      v.literal("regret"),
      v.literal("other"),
    ),
    note: v.string(),
    proofStorageId: v.optional(v.string()),
    creditTransactionId: v.id("transactions"),
    productId: v.optional(v.id("stockProducts")),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_source_transaction", ["organizationId", "sourceTransactionId"])
    .index("by_source_transaction", ["userId", "sourceTransactionId"])
    .index("by_proofStorageId", ["proofStorageId"])
    .index("by_credit_transaction", ["creditTransactionId"]),

  mercadoLivreAccounts: defineTable({
    appUserId: v.string(),
    organizationId: v.id("organizations"),
    connectedByUserId: v.optional(v.string()),
    mlUserId: v.string(),
    accessToken: v.string(),
    refreshToken: v.string(),
    refreshLease: v.optional(v.object({ id: v.string(), until: v.number() })),
    tokenType: v.optional(v.string()),
    scope: v.optional(v.string()),
    expiresIn: v.number(),
    expiresAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_app_user", ["appUserId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_ml_user", ["organizationId", "mlUserId"])
    .index("by_ml_user", ["mlUserId"]),

  mercadoPagoAccounts: defineTable({
    appUserId: v.string(),
    organizationId: v.id("organizations"),
    connectedByUserId: v.optional(v.string()),
    mpUserId: v.string(),
    accessToken: v.string(),
    refreshToken: v.string(),
    tokenType: v.optional(v.string()),
    scope: v.optional(v.string()),
    publicKey: v.optional(v.string()),
    liveMode: v.optional(v.boolean()),
    expiresIn: v.number(),
    expiresAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_app_user", ["appUserId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_mp_user", ["organizationId", "mpUserId"])
    .index("by_mp_user", ["mpUserId"]),

  mpBalanceAnchors: defineTable({
    appUserId: v.string(),
    organizationId: v.id("organizations"),
    balance: v.number(),
    currencyId: v.string(),
    anchoredAt: v.string(),
    note: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_app_user", ["appUserId"])
    .index("by_organization", ["organizationId"]),

  mpAccountMovements: defineTable({
    appUserId: v.string(),
    organizationId: v.id("organizations"),
    mpUserId: v.string(),
    movementKey: v.string(),
    sourceId: v.optional(v.string()),
    externalReference: v.optional(v.string()),
    fileName: v.string(),
    date: v.string(),
    description: v.string(),
    amount: v.number(),
    type: v.union(v.literal("credit"), v.literal("debit")),
    status: v.string(),
    rawJson: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_app_user", ["appUserId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_key", ["organizationId", "movementKey"])
    .index("by_organization_date", ["organizationId", "date"])
    .index("by_app_user_key", ["appUserId", "movementKey"])
    .index("by_app_user_date", ["appUserId", "date"]),

  mpReportSyncRuns: defineTable({
    appUserId: v.string(),
    organizationId: v.id("organizations"),
    status: v.union(v.literal("success"), v.literal("pending"), v.literal("failed")),
    taskId: v.optional(v.string()),
    fileName: v.optional(v.string()),
    imported: v.number(),
    skipped: v.number(),
    message: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_app_user", ["appUserId"])
    .index("by_organization", ["organizationId"]),

  externalSyncStatus: defineTable({
    appUserId: v.string(),
    organizationId: v.id("organizations"),
    provider: v.union(
      v.literal("all"),
      v.literal("mercado_livre"),
      v.literal("mercado_pago"),
      v.literal("stock"),
    ),
    status: v.union(
      v.literal("idle"),
      v.literal("running"),
      v.literal("success"),
      v.literal("failed"),
    ),
    lastStartedAt: v.optional(v.number()),
    lastFinishedAt: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    message: v.optional(v.string()),
    statsJson: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_app_user", ["appUserId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_provider", ["organizationId", "provider"])
    .index("by_app_user_provider", ["appUserId", "provider"]),

  productAnalysisSnapshots: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    createdByUserId: v.optional(v.string()),
    receivedId: v.string(),
    itemId: v.string(),
    title: v.string(),
    catalogProductId: v.optional(v.string()),
    resolvedInputType: v.union(v.literal("catalog_product"), v.literal("item")),
    primaryItemSource: v.union(v.literal("real_item"), v.literal("synthetic_catalog_item")),
    analysisStatus: v.union(
      v.literal("success"),
      v.literal("partial"),
      v.literal("no_competitors"),
      v.literal("not_catalog"),
    ),
    price: v.number(),
    minPrice: v.optional(v.number()),
    avgPrice: v.optional(v.number()),
    buyBoxWinnerItemId: v.optional(v.string()),
    buyBoxConfirmed: v.boolean(),
    competitorCount: v.number(),
    stockFoundCount: v.number(),
    stockTotalCount: v.number(),
    totalMs: v.number(),
    dataSourcesJson: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_created_at", ["organizationId", "createdAt"])
    .index("by_organization_item", ["organizationId", "itemId"])
    .index("by_organization_catalog", ["organizationId", "catalogProductId"])
    .index("by_user_created_at", ["userId", "createdAt"])
    .index("by_user_item", ["userId", "itemId"])
    .index("by_user_catalog", ["userId", "catalogProductId"]),

  storeProducts: defineTable({
    organizationId: v.id("organizations"),
    stockProductId: v.id("stockProducts"),
    slug: v.string(),
    title: v.string(),
    subtitle: v.optional(v.string()),
    description: v.optional(v.string()),
    seoTitle: v.optional(v.string()),
    seoDescription: v.optional(v.string()),
    price: v.number(),
    compareAtPrice: v.optional(v.number()),
    status: storeProductStatusValidator,
    publishedAt: v.optional(v.number()),
    featured: v.boolean(),
    sortOrder: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_organization_status", ["organizationId", "status"])
    .index("by_organization_slug", ["organizationId", "slug"])
    .index("by_organization_stock_product", ["organizationId", "stockProductId"])
    .index("by_slug", ["slug"])
    .index("by_status", ["status"])
    .index("by_featured", ["featured"])
    .index("by_stock_product", ["stockProductId"]),

  storeProductImages: defineTable({
    organizationId: v.id("organizations"),
    storeProductId: v.id("storeProducts"),
    url: v.string(),
    alt: v.string(),
    sortOrder: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_product", ["storeProductId"]),

  storeCategories: defineTable({
    organizationId: v.id("organizations"),
    slug: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    status: storeProductStatusValidator,
    sortOrder: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_organization_slug", ["organizationId", "slug"])
    .index("by_organization_status", ["organizationId", "status"])
    .index("by_slug", ["slug"])
    .index("by_status", ["status"]),

  storeProductCategories: defineTable({
    organizationId: v.id("organizations"),
    storeProductId: v.id("storeProducts"),
    categoryId: v.id("storeCategories"),
  })
    .index("by_organization", ["organizationId"])
    .index("by_product", ["storeProductId"])
    .index("by_category", ["categoryId"]),

  storeCarts: defineTable({
    organizationId: v.id("organizations"),
    cartTokenHash: v.string(),
    clerkUserId: v.optional(v.string()),
    customerEmail: v.optional(v.string()),
    status: storeCartStatusValidator,
    expiresAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_organization_token", ["organizationId", "cartTokenHash"])
    .index("by_token", ["cartTokenHash"])
    .index("by_user", ["clerkUserId"])
    .index("by_status_expires", ["status", "expiresAt"]),

  storeCartItems: defineTable({
    organizationId: v.id("organizations"),
    cartId: v.id("storeCarts"),
    storeProductId: v.id("storeProducts"),
    quantity: v.number(),
    unitPriceSnapshot: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_cart", ["cartId"])
    .index("by_cart_product", ["cartId", "storeProductId"]),

  storeCustomers: defineTable({
    organizationId: v.id("organizations"),
    clerkUserId: v.optional(v.string()),
    email: v.string(),
    name: v.string(),
    phone: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_organization_email", ["organizationId", "email"])
    .index("by_organization_clerk_user", ["organizationId", "clerkUserId"])
    .index("by_email", ["email"])
    .index("by_clerk_user", ["clerkUserId"]),

  storeAddresses: defineTable({
    organizationId: v.id("organizations"),
    customerId: v.optional(v.id("storeCustomers")),
    name: v.string(),
    phone: v.optional(v.string()),
    zipCode: v.string(),
    street: v.string(),
    number: v.string(),
    complement: v.optional(v.string()),
    district: v.string(),
    city: v.string(),
    state: v.string(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_customer", ["customerId"]),

  storeOrders: defineTable({
    organizationId: v.id("organizations"),
    orderNumber: v.string(),
    cartId: v.id("storeCarts"),
    customerId: v.optional(v.id("storeCustomers")),
    clerkUserId: v.optional(v.string()),
    email: v.string(),
    status: storeOrderStatusValidator,
    paymentStatus: storePaymentStatusValidator,
    fulfillmentStatus: storeFulfillmentStatusValidator,
    subtotal: v.number(),
    shippingTotal: v.number(),
    discountTotal: v.number(),
    grandTotal: v.number(),
    shippingAddressId: v.id("storeAddresses"),
    mpPreferenceId: v.optional(v.string()),
    mpPaymentId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_organizationId_and_clerkUserId", ["organizationId", "clerkUserId"])
    .index("by_organization_order_number", ["organizationId", "orderNumber"])
    .index("by_organization_status", ["organizationId", "status"])
    .index("by_organization_payment", ["organizationId", "mpPreferenceId"])
    .index("by_order_number", ["orderNumber"])
    .index("by_email", ["email"])
    .index("by_user", ["clerkUserId"])
    .index("by_cart", ["cartId"])
    .index("by_status", ["status"])
    .index("by_payment", ["mpPreferenceId"]),

  storeOrderItems: defineTable({
    organizationId: v.id("organizations"),
    orderId: v.id("storeOrders"),
    storeProductId: v.id("storeProducts"),
    stockProductId: v.id("stockProducts"),
    titleSnapshot: v.string(),
    skuSnapshot: v.string(),
    quantity: v.number(),
    unitPrice: v.number(),
    total: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_order", ["orderId"])
    .index("by_stock_product", ["stockProductId"]),

  storeInventoryReservations: defineTable({
    organizationId: v.id("organizations"),
    orderId: v.optional(v.id("storeOrders")),
    cartId: v.id("storeCarts"),
    stockProductId: v.id("stockProducts"),
    quantity: v.number(),
    status: storeReservationStatusValidator,
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_organization_stock_product_status", ["organizationId", "stockProductId", "status"])
    .index("by_cart", ["cartId"])
    .index("by_order", ["orderId"])
    .index("by_stock_product_status", ["stockProductId", "status"])
    .index("by_status_expires", ["status", "expiresAt"]),

  storeShippingRules: defineTable({
    organizationId: v.id("organizations"),
    name: v.string(),
    state: v.optional(v.string()),
    minSubtotal: v.optional(v.number()),
    maxSubtotal: v.optional(v.number()),
    price: v.number(),
    estimatedDaysMin: v.number(),
    estimatedDaysMax: v.number(),
    status: storeShippingRuleStatusValidator,
  })
    .index("by_organization", ["organizationId"])
    .index("by_organization_status", ["organizationId", "status"])
    .index("by_organization_state_status", ["organizationId", "state", "status"])
    .index("by_status", ["status"])
    .index("by_state_status", ["state", "status"]),

  storePaymentAttempts: defineTable({
    organizationId: v.id("organizations"),
    orderId: v.id("storeOrders"),
    provider: storePaymentProviderValidator,
    providerPreferenceId: v.optional(v.string()),
    providerPaymentId: v.optional(v.string()),
    status: storePaymentStatusValidator,
    amount: v.number(),
    rawStatus: v.optional(v.string()),
    currency: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_organization_provider_payment", ["organizationId", "provider", "providerPaymentId"])
    .index("by_order", ["orderId"])
    .index("by_provider_payment", ["provider", "providerPaymentId"])
    .index("by_status", ["status"]),
  /** BranchNotify (Eletro Club / VTEX) — doc branchcommerce-docs/03 */
  products: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    createdByUserId: v.optional(v.string()),
    sku: v.string(),
    nome: v.string(),
    quantidade: v.number(),
    precoMaximo: v.optional(v.number()),
    ativo: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_sku", ["organizationId", "sku"])
    .index("by_organization_ativo", ["organizationId", "ativo"])
    .index("by_sku", ["sku"])
    .index("by_user_sku", ["userId", "sku"])
    .index("by_user_ativo", ["userId", "ativo"]),

  productState: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    sku: v.string(),
    disponivel: v.boolean(),
    preco: v.number(),
    precoOriginal: v.number(),
    imagemUrl: v.optional(v.string()),
    link: v.optional(v.string()),
    nomeProduto: v.optional(v.string()),
    ultimaChecagem: v.number(),
  })
    .index("by_organization_sku", ["organizationId", "sku"])
    .index("by_user_sku", ["userId", "sku"]),

  notifications: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    productId: v.id("products"),
    sku: v.string(),
    nome: v.string(),
    preco: v.number(),
    precoPix: v.number(),
    pixCode: v.string(),
    enviadoEm: v.number(),
    sucesso: v.boolean(),
    erro: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"])
    .index("by_organization_enviado", ["organizationId", "enviadoEm"])
    .index("by_user_enviado", ["userId", "enviadoEm"]),

  notifySettings: defineTable({
    userId: v.string(),
    organizationId: v.id("organizations"),
    telegramChatId: v.optional(v.string()),
    telegramEnabled: v.boolean(),
    pixChave: v.optional(v.string()),
    pixNome: v.optional(v.string()),
    pixCidade: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_organization", ["organizationId"]),

  // Internal, one entry per business record. Staged copies have no public links.
  privateFileRotations: defineTable({
    organizationId: v.id("organizations"),
    rowId: v.union(
      v.id("administrativeDocuments"),
      v.id("transactionAttachments"),
      v.id("transactionReturns"),
    ),
    original: v.id("_storage"),
    replacement: v.id("_storage"),
    bytes: v.number(),
    sha256: v.string(),
    beforeMs: v.number(),
    generation: v.number(),
    preparedAt: v.number(),
    verifiedAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
  })
    .index("by_rowId", ["rowId"])
    .index("by_replacement", ["replacement"])
    .index("by_organizationId", ["organizationId"]),
})
