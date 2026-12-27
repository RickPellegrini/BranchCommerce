import { Migrations } from "@convex-dev/migrations"
import type { ComponentApi } from "@convex-dev/migrations/_generated/component.js"
import { v } from "convex/values"

import { components } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { internalMutation, type MutationCtx } from "./_generated/server"
import schema from "./schema"

const BRANCH_ORGANIZATION_SLUG = "branch-commerce-hub"
const BRANCH_ORGANIZATION_NAME = "Branch Commerce Hub"

const roleValidator = v.union(
  v.literal("owner"),
  v.literal("admin"),
  v.literal("finance"),
  v.literal("stock"),
  v.literal("purchasing"),
  v.literal("operator"),
  v.literal("viewer"),
)

const migrationsComponent = (components as { migrations: ComponentApi }).migrations

export const migrations = new Migrations(migrationsComponent, {
  internalMutation,
  schema,
  migrationsLocationPrefix: "migrations:",
})

type DbCtx = Pick<MutationCtx, "db">

async function ensureBranchOrganization(ctx: DbCtx) {
  const existing = await ctx.db
    .query("organizations")
    .withIndex("by_slug", (q) => q.eq("slug", BRANCH_ORGANIZATION_SLUG))
    .first()

  if (existing) return existing._id

  const now = Date.now()
  return await ctx.db.insert("organizations", {
    name: BRANCH_ORGANIZATION_NAME,
    slug: BRANCH_ORGANIZATION_SLUG,
    status: "active",
    isPlatform: true,
    createdByUserId: "system:migration",
    createdAt: now,
    updatedAt: now,
  })
}

async function ensureBranchMember(
  ctx: DbCtx,
  args: {
    organizationId: Id<"organizations">
    authUserId: string
    clerkUserId?: string
    email?: string
    role: "owner" | "admin" | "finance" | "stock" | "purchasing" | "operator" | "viewer"
  },
) {
  const existing = await ctx.db
    .query("organizationMembers")
    .withIndex("by_organization_and_auth_user", (q) =>
      q.eq("organizationId", args.organizationId).eq("authUserId", args.authUserId),
    )
    .first()

  const now = Date.now()
  if (existing) {
    await ctx.db.patch(existing._id, {
      email: args.email ?? existing.email,
      clerkUserId: args.clerkUserId ?? existing.clerkUserId,
      role: args.role,
      status: "active",
      normalizedEmail: args.email?.trim().toLowerCase() ?? existing.normalizedEmail,
      updatedAt: now,
    })
    return existing._id
  }

  return await ctx.db.insert("organizationMembers", {
    organizationId: args.organizationId,
    authUserId: args.authUserId,
    clerkUserId: args.clerkUserId,
    email: args.email,
    normalizedEmail: args.email?.trim().toLowerCase(),
    role: args.role,
    status: "active",
    createdAt: now,
    updatedAt: now,
  })
}

export const seedBranchOrganizationMember = internalMutation({
  args: {
    authUserId: v.string(),
    clerkUserId: v.optional(v.string()),
    email: v.optional(v.string()),
    role: roleValidator,
  },
  handler: async (ctx, args) => {
    const organizationId = await ensureBranchOrganization(ctx)
    const memberId = await ensureBranchMember(ctx, { organizationId, ...args })
    return { organizationId, memberId }
  },
})

export const seedBranchOrganizationMemberForClerkUser = internalMutation({
  args: {
    clerkUserId: v.string(),
    email: v.optional(v.string()),
    role: roleValidator,
  },
  handler: async (ctx, args) => {
    const issuer = process.env.CLERK_JWT_ISSUER_DOMAIN
    if (!issuer) {
      throw new Error("CLERK_JWT_ISSUER_DOMAIN nao configurado.")
    }

    const organizationId = await ensureBranchOrganization(ctx)
    const memberId = await ensureBranchMember(ctx, {
      organizationId,
      authUserId: `${issuer}|${args.clerkUserId}`,
      clerkUserId: args.clerkUserId,
      email: args.email,
      role: args.role,
    })

    return { organizationId, memberId }
  },
})

export const removeBranchOrganizationMemberByAuthUserId = internalMutation({
  args: { authUserId: v.string() },
  handler: async (ctx, args) => {
    const organizationId = await ensureBranchOrganization(ctx)
    const member = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization_and_auth_user", (q) =>
        q.eq("organizationId", organizationId).eq("authUserId", args.authUserId),
      )
      .first()

    if (!member) return { removed: false, organizationId }

    await ctx.db.delete(member._id)
    return { removed: true, organizationId, memberId: member._id }
  },
})

function backfillOrganization<TableName extends Parameters<typeof migrations.define>[0]["table"]>(
  table: TableName,
) {
  return migrations.define({
    table,
    migrateOne: async (ctx, doc) => {
      if ("organizationId" in doc && doc.organizationId !== undefined) return
      const organizationId = await ensureBranchOrganization(ctx)
      const patch = { organizationId } as unknown as Partial<typeof doc>
      await ctx.db.patch(doc._id, patch)
    },
  })
}

export const backfillCategoriesOrganization = backfillOrganization("categories")
export const backfillTransactionsOrganization = backfillOrganization("transactions")
export const backfillBillsOrganization = backfillOrganization("bills")
export const backfillStockProductsOrganization = backfillOrganization("stockProducts")
export const backfillStockMovementsOrganization = backfillOrganization("stockMovements")
export const backfillStockKanbanCardsOrganization = backfillOrganization("stockKanbanCards")
export const backfillProductKanbanEventsOrganization = backfillOrganization("productKanbanEvents")
export const backfillStockUserPreferencesOrganization = backfillOrganization("stockUserPreferences")
export const backfillTransactionAttachmentsOrganization =
  backfillOrganization("transactionAttachments")
export const backfillAdministrativeDocumentsOrganization =
  backfillOrganization("administrativeDocuments")
export const backfillTransactionReturnsOrganization = backfillOrganization("transactionReturns")
export const backfillMercadoLivreAccountsOrganization = backfillOrganization("mercadoLivreAccounts")
export const backfillMercadoPagoAccountsOrganization = backfillOrganization("mercadoPagoAccounts")
export const backfillMpBalanceAnchorsOrganization = backfillOrganization("mpBalanceAnchors")
export const backfillMpAccountMovementsOrganization = backfillOrganization("mpAccountMovements")
export const backfillMpReportSyncRunsOrganization = backfillOrganization("mpReportSyncRuns")
export const backfillExternalSyncStatusOrganization = backfillOrganization("externalSyncStatus")
export const backfillProductAnalysisSnapshotsOrganization = backfillOrganization(
  "productAnalysisSnapshots",
)
export const backfillStoreProductsOrganization = backfillOrganization("storeProducts")
export const backfillStoreProductImagesOrganization = backfillOrganization("storeProductImages")
export const backfillStoreCategoriesOrganization = backfillOrganization("storeCategories")
export const backfillStoreProductCategoriesOrganization =
  backfillOrganization("storeProductCategories")
export const backfillStoreCartsOrganization = backfillOrganization("storeCarts")
export const backfillStoreCartItemsOrganization = backfillOrganization("storeCartItems")
export const backfillStoreCustomersOrganization = backfillOrganization("storeCustomers")
export const backfillStoreAddressesOrganization = backfillOrganization("storeAddresses")
export const backfillStoreOrdersOrganization = backfillOrganization("storeOrders")
export const backfillStoreOrderItemsOrganization = backfillOrganization("storeOrderItems")
export const backfillStoreInventoryReservationsOrganization = backfillOrganization(
  "storeInventoryReservations",
)
export const backfillStoreShippingRulesOrganization = backfillOrganization("storeShippingRules")
export const backfillStorePaymentAttemptsOrganization = backfillOrganization("storePaymentAttempts")
export const backfillBranchNotifyProductsOrganization = backfillOrganization("products")
export const backfillBranchNotifyProductStateOrganization = backfillOrganization("productState")
export const backfillNotificationsOrganization = backfillOrganization("notifications")
export const backfillNotifySettingsOrganization = backfillOrganization("notifySettings")

export const run = migrations.runner()
