import { paginationOptsValidator } from "convex/server"
import { v } from "convex/values"

import type { Doc, Id } from "./_generated/dataModel"
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"

import { manualStockDedupeKey, normalizeMlItemIdForStock } from "./dedupeHelpers"
import { requireOrgPermission } from "./tenant"

const kanbanStatusValidator = v.union(
  v.literal("purchased"),
  v.literal("planned"),
  v.literal("buying"),
  v.literal("in_transit"),
  v.literal("awaiting_inspection"),
  v.literal("returned"),
  v.literal("completed"),
  v.literal("in_stock"),
  v.literal("fulfillment"),
)

type StockScope = {
  userId: string
  organizationId: Id<"organizations">
}

async function requireStockManageScope(ctx: QueryCtx | MutationCtx) {
  const { authUserId, organizationId, role } = await requireOrgPermission(ctx, "stock:manage")
  return { userId: authUserId, organizationId, role }
}

// The legacy dashboard contains costs, supplier notes and prices. Listing costs
// also depend on SKU, MLB and alias links, including links changed by ML imports.
async function requireStockAdminScope(ctx: QueryCtx | MutationCtx) {
  const scope = await requireStockManageScope(ctx)
  if (scope.role !== "owner" && scope.role !== "admin") {
    throw new Error("Usuario sem permissao para esta operacao.")
  }
  return scope
}

function belongsToStockScope(doc: { organizationId: Id<"organizations"> }, scope: StockScope) {
  return doc.organizationId === scope.organizationId
}

function validUnitCost(value: number) {
  return Number.isFinite(value) && value >= 0
}

function getProductMlItemIds(product: Pick<Doc<"stockProducts">, "mlItemId" | "mlItemAliases">) {
  return [
    ...new Set(
      [product.mlItemId, ...(product.mlItemAliases ?? [])]
        .map((mlItemId) => normalizeMlItemIdForStock(mlItemId ?? ""))
        .filter(Boolean),
    ),
  ]
}

async function getIgnoredMlItem(
  ctx: QueryCtx | MutationCtx,
  organizationId: Id<"organizations">,
  mlItemId: string,
) {
  return ctx.db
    .query("stockIgnoredMlItems")
    .withIndex("by_organization_and_ml_item", (q) =>
      q.eq("organizationId", organizationId).eq("mlItemId", mlItemId),
    )
    .unique()
}

async function markMlItemIgnored(
  ctx: MutationCtx,
  params: {
    organizationId: Id<"organizations">
    mlItemId: string
    ignoredByUserId: string
    title?: string
    reason?: string
    now: number
  },
) {
  const normalizedMlItemId = normalizeMlItemIdForStock(params.mlItemId)
  if (!normalizedMlItemId) return

  const existing = await getIgnoredMlItem(ctx, params.organizationId, normalizedMlItemId)
  const patch = {
    ...(params.title !== undefined ? { title: params.title } : {}),
    ...(params.reason !== undefined ? { reason: params.reason } : {}),
    ignoredByUserId: params.ignoredByUserId,
    ignoredAt: params.now,
    updatedAt: params.now,
  }

  if (existing) {
    await ctx.db.patch(existing._id, patch)
    return
  }

  await ctx.db.insert("stockIgnoredMlItems", {
    organizationId: params.organizationId,
    mlItemId: normalizedMlItemId,
    createdAt: params.now,
    ...patch,
  })
}

async function unignoreMlItem(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  mlItemId: string,
) {
  const normalizedMlItemId = normalizeMlItemIdForStock(mlItemId)
  if (!normalizedMlItemId) return

  const ignored = await getIgnoredMlItem(ctx, organizationId, normalizedMlItemId)
  if (ignored) {
    await ctx.db.delete(ignored._id)
  }
}

export const listOperationalProducts = query({
  args: {
    organizationId: v.id("organizations"),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { organizationId, paginationOpts }) => {
    const scope = await requireStockManageScope(ctx)
    if (scope.organizationId !== organizationId) {
      throw new Error("Organizacao selecionada mudou.")
    }
    const { numItems } = paginationOpts
    if (!Number.isInteger(numItems) || numItems < 1 || numItems > 100) {
      throw new Error("Solicite de 1 a 100 produtos por pagina.")
    }
    const result = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .paginate({ ...paginationOpts, maximumRowsRead: 100 })
    return {
      ...result,
      page: result.page.map((product) => ({
        _id: product._id,
        name: product.name,
        sku: product.sku,
        quantity: product.quantity,
        minStock: product.minStock,
        stockSource: product.stockSource,
        kanbanStatus: product.kanbanStatus,
      })),
    }
  },
})

export const getDashboardData = query({
  args: {
    userId: v.string(),
  },
  handler: async (ctx) => {
    const scope = await requireStockAdminScope(ctx)
    const products = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    const movements = await ctx.db
      .query("stockMovements")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    const kanbanEvents = await ctx.db
      .query("productKanbanEvents")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    const kanbanCards = await ctx.db
      .query("stockKanbanCards")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    const latestKanbanCardByProductStatus = new Map<string, (typeof kanbanCards)[number]>()
    for (const card of kanbanCards) {
      const key = `${card.productId}:${card.kanbanStatus}`
      const current = latestKanbanCardByProductStatus.get(key)
      if (
        !current ||
        card.updatedAt > current.updatedAt ||
        (card.updatedAt === current.updatedAt && card._creationTime > current._creationTime)
      ) {
        latestKanbanCardByProductStatus.set(key, card)
      }
    }

    const preferences = await ctx.db
      .query("stockUserPreferences")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .first()

    return {
      products,
      movements,
      kanbanEvents,
      kanbanCards: [...latestKanbanCardByProductStatus.values()],
      preferences,
    }
  },
})

export const saveKanbanColumnOrder = mutation({
  args: {
    userId: v.string(),
    columnOrder: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockManageScope(ctx)
    const normalizedOrder = [...new Set(args.columnOrder.filter(Boolean))]
    const now = Date.now()
    const existing = await ctx.db
      .query("stockUserPreferences")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .first()

    if (existing) {
      await ctx.db.patch(existing._id, {
        kanbanColumnOrder: normalizedOrder,
        updatedAt: now,
      })
      return existing._id
    }

    return await ctx.db.insert("stockUserPreferences", {
      userId: scope.userId,
      organizationId: scope.organizationId,
      kanbanColumnOrder: normalizedOrder,
      updatedAt: now,
    })
  },
})

export const addProduct = mutation({
  args: {
    userId: v.string(),
    name: v.string(),
    sku: v.optional(v.string()),
    category: v.string(),
    quantity: v.number(),
    minStock: v.number(),
    unitCost: v.number(),
    sellingPrice: v.optional(v.number()),
    imageUrl: v.optional(v.string()),
    mlItemId: v.string(),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockAdminScope(ctx)
    const normalizedMl = normalizeMlItemIdForStock(args.mlItemId)
    const normalizedName = args.name.trim()
    const normalizedCategory = args.category.trim()

    if (!normalizedMl || !normalizedName || !normalizedCategory) {
      throw new Error("Preencha nome, MLB ID e categoria do produto.")
    }
    if (args.quantity < 0 || args.minStock < 0 || !validUnitCost(args.unitCost)) {
      throw new Error("Quantidade, estoque minimo e custo devem ser maiores ou iguais a zero.")
    }

    const duplicate = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization_ml_item", (q) =>
        q.eq("organizationId", scope.organizationId).eq("mlItemId", normalizedMl),
      )
      .first()
    if (duplicate) {
      throw new Error("MLB ID ja cadastrado em outro produto.")
    }

    const now = Date.now()
    const today = new Date().toISOString().slice(0, 10)

    const productId = await ctx.db.insert("stockProducts", {
      userId: scope.userId,
      organizationId: scope.organizationId,
      createdByUserId: scope.userId,
      name: normalizedName,
      sku: args.sku?.trim() || normalizedMl,
      category: normalizedCategory,
      quantity: args.quantity,
      minStock: args.minStock,
      unitCost: args.unitCost,
      unitCostSource: "manual",
      stockSource: "manual",
      sellingPrice: args.sellingPrice,
      ...(args.imageUrl?.trim() && { imageUrl: args.imageUrl.trim() }),
      mlItemId: normalizedMl,
      kanbanStatus: args.quantity > 0 ? "in_stock" : "purchased",
      createdAt: now,
      updatedAt: now,
    })

    if (args.quantity > 0) {
      await ctx.db.insert("stockMovements", {
        userId: scope.userId,
        organizationId: scope.organizationId,
        createdByUserId: scope.userId,
        productId,
        type: "in",
        quantity: args.quantity,
        date: today,
        note: "Cadastro manual",
        createdAt: now,
      })
    }

    await unignoreMlItem(ctx, scope.organizationId, normalizedMl)

    return productId
  },
})

async function logKanbanTransition(
  ctx: MutationCtx,
  args: {
    userId: string
    organizationId: Id<"organizations">
    productId: Id<"stockProducts">
    fromStatus: string
    toStatus: string
    note?: string
  },
) {
  // Histórico do Kanban é observabilidade: não pode bloquear o fluxo principal.
  try {
    await ctx.db.insert("productKanbanEvents", {
      userId: args.userId,
      organizationId: args.organizationId,
      createdByUserId: args.userId,
      productId: args.productId,
      fromStatus: args.fromStatus,
      toStatus: args.toStatus,
      note: args.note,
      createdAt: Date.now(),
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    console.error(
      `[stock.logKanbanTransition] failed user=${args.userId} product=${args.productId} ${args.fromStatus}->${args.toStatus}: ${reason}`,
    )
  }
}

async function upsertKanbanCardForStatus(
  ctx: MutationCtx,
  args: {
    userId: string
    organizationId: Id<"organizations">
    productId: Id<"stockProducts">
    kanbanStatus:
      | "purchased"
      | "planned"
      | "buying"
      | "in_transit"
      | "awaiting_inspection"
      | "returned"
      | "completed"
      | "in_stock"
      | "fulfillment"
    quantity: number
    note?: string
  },
) {
  const existing = await ctx.db
    .query("stockKanbanCards")
    .withIndex("by_organization_product_status", (q) =>
      q
        .eq("organizationId", args.organizationId)
        .eq("productId", args.productId)
        .eq("kanbanStatus", args.kanbanStatus),
    )
    .first()
  const now = Date.now()
  if (existing) {
    await ctx.db.patch(existing._id, {
      quantity: args.quantity,
      ...(args.note !== undefined && { note: args.note }),
      updatedAt: now,
    })
    return existing._id
  }
  return await ctx.db.insert("stockKanbanCards", {
    userId: args.userId,
    organizationId: args.organizationId,
    createdByUserId: args.userId,
    productId: args.productId,
    kanbanStatus: args.kanbanStatus,
    quantity: args.quantity,
    note: args.note,
    createdAt: now,
    updatedAt: now,
  })
}

export const updateProduct = mutation({
  args: {
    userId: v.string(),
    productId: v.id("stockProducts"),
    name: v.string(),
    sku: v.optional(v.string()),
    category: v.string(),
    quantity: v.number(),
    minStock: v.number(),
    unitCost: v.number(),
    sellingPrice: v.optional(v.number()),
    kanbanStatus: v.optional(kanbanStatusValidator),
    kanbanNote: v.optional(v.string()),
    estimatedArrival: v.optional(v.string()),
    mlItemId: v.optional(v.string()),
    mlItemAliases: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockAdminScope(ctx)
    const product = await ctx.db.get(args.productId)
    if (!product || !belongsToStockScope(product, scope)) {
      throw new Error("Produto nao encontrado.")
    }
    const normalizedName = args.name.trim()
    const normalizedCategory = args.category.trim()

    if (!normalizedName || !normalizedCategory) {
      throw new Error("Preencha nome e categoria do produto.")
    }
    if (args.quantity < 0 || args.minStock < 0 || !validUnitCost(args.unitCost)) {
      throw new Error("Quantidade, estoque minimo e custo devem ser maiores ou iguais a zero.")
    }

    const prevKanban = product.kanbanStatus ?? "purchased"
    const movedToMissing = product.quantity > 0 && args.quantity === 0
    const nextKanbanStatus = movedToMissing ? "in_stock" : args.kanbanStatus
    const transitionTarget = movedToMissing ? "em_falta" : nextKanbanStatus
    if (transitionTarget !== undefined && transitionTarget !== prevKanban) {
      await logKanbanTransition(ctx, {
        userId: scope.userId,
        organizationId: scope.organizationId,
        productId: args.productId,
        fromStatus: prevKanban,
        toStatus: transitionTarget,
        note: args.kanbanNote,
      })
    }

    let mlSuffix: { mlItemId: string; sku: string } | Record<string, never> = {}
    if (args.mlItemId !== undefined && args.mlItemId.trim()) {
      const nid = normalizeMlItemIdForStock(args.mlItemId)
      mlSuffix = { mlItemId: nid, sku: nid }
    }

    let aliasesPatch: { mlItemAliases: string[] } | Record<string, never> = {}
    if (args.mlItemAliases !== undefined) {
      const normalized = [...new Set(args.mlItemAliases.map(normalizeMlItemIdForStock))]
      const primaryId = mlSuffix.mlItemId ?? product.mlItemId
      const clean = normalized.filter((a) => a !== primaryId)

      const allProducts = await ctx.db
        .query("stockProducts")
        .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
        .collect()
      for (const alias of clean) {
        for (const other of allProducts) {
          if (other._id === args.productId) continue
          if (other.mlItemId === alias) {
            throw new Error(
              `O alias ${alias} ja esta vinculado como ID principal de outro produto.`,
            )
          }
          if ((other.mlItemAliases ?? []).includes(alias)) {
            throw new Error(`O alias ${alias} ja esta como alias de outro produto.`)
          }
        }
      }
      aliasesPatch = { mlItemAliases: clean }
    }

    await assertNotMigrated(ctx, args.productId)
    await ctx.db.patch(args.productId, {
      name: normalizedName,
      category: normalizedCategory,
      quantity: args.quantity,
      minStock: args.minStock,
      unitCost: args.unitCost,
      unitCostSource: "manual",
      sellingPrice: args.sellingPrice,
      ...(nextKanbanStatus !== undefined && { kanbanStatus: nextKanbanStatus }),
      ...(args.kanbanNote !== undefined && { kanbanNote: args.kanbanNote }),
      ...(args.estimatedArrival !== undefined && { estimatedArrival: args.estimatedArrival }),
      ...mlSuffix,
      ...aliasesPatch,
      updatedAt: Date.now(),
    })
  },
})

export const addKanbanCard = mutation({
  args: {
    userId: v.string(),
    productId: v.id("stockProducts"),
    kanbanStatus: kanbanStatusValidator,
    quantity: v.number(),
    note: v.optional(v.string()),
    estimatedArrival: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockManageScope(ctx)
    const product = await ctx.db.get(args.productId)
    if (!product || !belongsToStockScope(product, scope)) {
      throw new Error("Produto nao encontrado.")
    }
    if (args.quantity < 0) {
      throw new Error("Quantidade deve ser zero ou positiva.")
    }

    const cardId = await upsertKanbanCardForStatus(ctx, {
      userId: scope.userId,
      organizationId: scope.organizationId,
      productId: args.productId,
      kanbanStatus: args.kanbanStatus,
      quantity: args.quantity,
      note: args.note?.trim() || undefined,
    })

    if (args.estimatedArrival !== undefined) {
      await ctx.db.patch(cardId, {
        estimatedArrival: args.estimatedArrival,
        updatedAt: Date.now(),
      })
    }

    await logKanbanTransition(ctx, {
      userId: scope.userId,
      organizationId: scope.organizationId,
      productId: args.productId,
      fromStatus: "novo-card",
      toStatus: args.kanbanStatus,
      note: args.note,
    })

    return cardId
  },
})

export const updateKanbanCard = mutation({
  args: {
    userId: v.string(),
    kanbanCardId: v.id("stockKanbanCards"),
    kanbanStatus: v.optional(kanbanStatusValidator),
    quantity: v.optional(v.number()),
    note: v.optional(v.string()),
    estimatedArrival: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockManageScope(ctx)
    const card = await ctx.db.get(args.kanbanCardId)
    if (!card || !belongsToStockScope(card, scope)) {
      throw new Error("Card do Kanban nao encontrado.")
    }
    if (args.quantity !== undefined && args.quantity < 0) {
      throw new Error("Quantidade deve ser zero ou positiva.")
    }

    const nextStatus = args.kanbanStatus ?? card.kanbanStatus
    if (args.kanbanStatus !== undefined && args.kanbanStatus !== card.kanbanStatus) {
      await logKanbanTransition(ctx, {
        userId: scope.userId,
        organizationId: scope.organizationId,
        productId: card.productId,
        fromStatus: card.kanbanStatus,
        toStatus: args.kanbanStatus,
        note: args.note,
      })
    }

    await ctx.db.patch(args.kanbanCardId, {
      kanbanStatus: nextStatus,
      ...(args.quantity !== undefined && { quantity: args.quantity }),
      ...(args.note !== undefined && { note: args.note.trim() || undefined }),
      ...(args.estimatedArrival !== undefined && { estimatedArrival: args.estimatedArrival }),
      updatedAt: Date.now(),
    })
  },
})

export const deleteKanbanCard = mutation({
  args: {
    userId: v.string(),
    kanbanCardId: v.id("stockKanbanCards"),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockManageScope(ctx)
    const card = await ctx.db.get(args.kanbanCardId)
    if (!card || !belongsToStockScope(card, scope)) {
      throw new Error("Card do Kanban nao encontrado.")
    }
    await ctx.db.delete(args.kanbanCardId)
  },
})

export const updateProductKanban = mutation({
  args: {
    userId: v.string(),
    productId: v.id("stockProducts"),
    kanbanStatus: kanbanStatusValidator,
    kanbanNote: v.optional(v.string()),
    estimatedArrival: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockManageScope(ctx)
    const product = await ctx.db.get(args.productId)
    if (!product || !belongsToStockScope(product, scope)) {
      throw new Error("Produto nao encontrado.")
    }

    const prev = product.kanbanStatus ?? "purchased"
    if (prev !== args.kanbanStatus) {
      await logKanbanTransition(ctx, {
        userId: scope.userId,
        organizationId: scope.organizationId,
        productId: args.productId,
        fromStatus: prev,
        toStatus: args.kanbanStatus,
        note: args.kanbanNote,
      })
    }

    await assertNotMigrated(ctx, args.productId)
    await ctx.db.patch(args.productId, {
      kanbanStatus: args.kanbanStatus,
      updatedAt: Date.now(),
      ...(args.kanbanNote !== undefined && { kanbanNote: args.kanbanNote }),
      ...(args.estimatedArrival !== undefined && { estimatedArrival: args.estimatedArrival }),
    })
  },
})

const kanbanMoveTargetValidator = v.union(v.literal("em_falta"), kanbanStatusValidator)

function stockSourceForProduct(product: { stockSource?: string; kanbanStatus?: string }) {
  return product.stockSource ?? (product.kanbanStatus === "fulfillment" ? "ml_full" : "manual")
}

function isMlFullStockProduct(product: { stockSource?: string; kanbanStatus?: string }) {
  return stockSourceForProduct(product) === "ml_full"
}

function isMlListingActiveForStock(status?: string) {
  return (status ?? "active").toLowerCase() === "active"
}

function normalizedMergeSku(sku?: string) {
  const normalized = sku?.trim().toLowerCase() ?? ""
  return /^mlb\d+$/i.test(normalized) ? "" : normalized
}

function hasRealSku(sku?: string) {
  return Boolean(normalizedMergeSku(sku))
}

function nextSkuPreservingManual(
  currentSku: string | undefined,
  mlItemId: string,
  sellerSku?: string,
) {
  const cleanSellerSku = sellerSku?.trim()
  if (cleanSellerSku) return cleanSellerSku
  if (hasRealSku(currentSku)) return currentSku?.trim()
  return currentSku?.trim() || mlItemId
}

function hasConflictingRealSku(left?: string, right?: string) {
  const leftSku = normalizedMergeSku(left)
  const rightSku = normalizedMergeSku(right)
  return Boolean(leftSku && rightSku && leftSku !== rightSku)
}

async function createStockProductFromMlListing(
  ctx: MutationCtx,
  params: {
    userId: string
    organizationId: Id<"organizations">
    now: number
    today: string
    mlItemId: string
    title: string
    sku?: string
    imageUrl?: string
    price: number
    quantity: number
    isFull: boolean
  },
) {
  const productId = await ctx.db.insert("stockProducts", {
    userId: params.userId,
    organizationId: params.organizationId,
    createdByUserId: params.userId,
    name: params.title,
    sku: nextSkuPreservingManual(undefined, params.mlItemId, params.sku) ?? params.mlItemId,
    mlItemId: params.mlItemId,
    imageUrl: params.imageUrl,
    category: "Mercado Livre",
    quantity: params.quantity,
    minStock: 0,
    unitCost: 0,
    stockSource: params.isFull ? "ml_full" : "manual",
    sellingPrice: params.price,
    kanbanStatus: params.isFull ? "fulfillment" : "completed",
    createdAt: params.now,
    updatedAt: params.now,
  })

  await upsertKanbanCardForStatus(ctx, {
    userId: params.userId,
    organizationId: params.organizationId,
    productId,
    kanbanStatus: params.isFull ? "fulfillment" : "completed",
    quantity: params.quantity,
    note: params.isFull
      ? `Anuncio ML ${params.mlItemId} importado (Full)`
      : `Anuncio ML ${params.mlItemId} importado (estoque proprio)`,
  })

  if (params.quantity > 0) {
    await ctx.db.insert("stockMovements", {
      userId: params.userId,
      organizationId: params.organizationId,
      createdByUserId: params.userId,
      productId,
      type: "in",
      quantity: params.quantity,
      date: params.today,
      note: params.isFull
        ? "Importado do Mercado Livre (fulfillment)"
        : "Importado do Mercado Livre (anuncio proprio)",
      createdAt: params.now,
    })
  }

  return productId
}

function buildMlAliasOwnerMap<T extends { mlItemAliases?: string[] }>(products: T[]) {
  const aliasOwner = new Map<string, T>()
  for (const product of products) {
    for (const alias of product.mlItemAliases ?? []) {
      const normalized = normalizeMlItemIdForStock(alias)
      if (normalized) aliasOwner.set(normalized, product)
    }
  }
  return aliasOwner
}

function normalizeStockTokenText(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2)
}

function titleSimilarity(a: string, b: string): number {
  const left = normalizeStockTokenText(a)
  const right = normalizeStockTokenText(b)
  if (left.length === 0 || right.length === 0) return 0
  const rightSet = new Set(right)
  const matches = left.filter((token) => rightSet.has(token)).length
  return matches / Math.min(left.length, right.length)
}

function findProductForSaleItem(
  products: Doc<"stockProducts">[],
  item: { mlItemId: string; sku?: string; title: string },
): { product: Doc<"stockProducts"> | null; matchMethod: string; score: number } {
  const normalizedItemId = normalizeMlItemIdForStock(item.mlItemId)
  const normalizedSku = normalizeMlItemIdForStock(item.sku ?? "")

  const byMlId = new Map<string, Doc<"stockProducts">>()
  const bySku = new Map<string, Doc<"stockProducts">>()
  const aliasOwner = buildMlAliasOwnerMap(products)

  for (const product of products) {
    if (product.mlItemId) byMlId.set(normalizeMlItemIdForStock(product.mlItemId), product)
    if (product.sku) bySku.set(normalizeMlItemIdForStock(product.sku), product)
  }

  if (normalizedItemId && byMlId.has(normalizedItemId)) {
    return { product: byMlId.get(normalizedItemId) ?? null, matchMethod: "mlItemId", score: 1 }
  }
  if (normalizedItemId && aliasOwner.has(normalizedItemId)) {
    return { product: aliasOwner.get(normalizedItemId) ?? null, matchMethod: "alias", score: 1 }
  }
  if (normalizedSku && bySku.has(normalizedSku)) {
    return { product: bySku.get(normalizedSku) ?? null, matchMethod: "sku", score: 1 }
  }

  let bestProduct: Doc<"stockProducts"> | null = null
  let bestScore = 0
  for (const product of products) {
    const score = titleSimilarity(product.name, item.title)
    if (score > bestScore) {
      bestScore = score
      bestProduct = product
    }
  }

  if (bestProduct && bestScore >= 0.5) {
    return { product: bestProduct, matchMethod: "title", score: bestScore }
  }

  return { product: null, matchMethod: "none", score: bestScore }
}

function findManualProductForMlListing(
  products: Doc<"stockProducts">[],
  listing: { title: string; sku?: string },
): { product: Doc<"stockProducts"> | null; matchMethod: string; score: number } {
  const normalizedSku = normalizeMlItemIdForStock(listing.sku ?? "")
  const candidates = products.filter(
    (product) => !normalizeMlItemIdForStock(product.mlItemId ?? ""),
  )

  if (normalizedSku) {
    const bySku = candidates.find(
      (product) => normalizeMlItemIdForStock(product.sku) === normalizedSku,
    )
    if (bySku) return { product: bySku, matchMethod: "sku", score: 1 }
  }

  let bestProduct: Doc<"stockProducts"> | null = null
  let bestScore = 0
  for (const product of candidates) {
    const score = titleSimilarity(product.name, listing.title)
    if (score > bestScore) {
      bestScore = score
      bestProduct = product
    }
  }

  if (bestProduct && bestScore >= 0.55) {
    return { product: bestProduct, matchMethod: "title", score: bestScore }
  }

  return { product: null, matchMethod: "none", score: bestScore }
}

function findProductForMlListing(
  products: Doc<"stockProducts">[],
  listing: { mlItemId: string; sku?: string },
) {
  const normalizedItemId = normalizeMlItemIdForStock(listing.mlItemId)
  const normalizedSku = normalizeMlItemIdForStock(listing.sku ?? "")
  const aliasOwner = buildMlAliasOwnerMap(products)

  for (const product of products) {
    if (
      normalizedItemId &&
      normalizeMlItemIdForStock(product.mlItemId ?? "") === normalizedItemId
    ) {
      return product
    }
  }

  if (normalizedItemId && aliasOwner.has(normalizedItemId)) {
    return aliasOwner.get(normalizedItemId) ?? null
  }

  if (normalizedSku) {
    return (
      products.find((product) => normalizeMlItemIdForStock(product.sku) === normalizedSku) ?? null
    )
  }

  return null
}

function auditStockAgainstMlListings(
  products: Doc<"stockProducts">[],
  items: Array<{
    mlItemId: string
    title: string
    sku?: string
    availableQuantity: number
    logisticType?: string
    status?: string
    skipAutoCreate?: boolean
  }>,
) {
  const activeItems = items.filter((item) => isMlListingActiveForStock(item.status))
  const unmatchedListings = []
  const fullDivergences = []
  const listingsWithoutSku = []

  for (const item of activeItems) {
    const product = findProductForMlListing(products, item)
    const isFull = item.logisticType === "fulfillment"

    if (!item.sku?.trim()) {
      listingsWithoutSku.push({
        mlItemId: normalizeMlItemIdForStock(item.mlItemId),
        title: item.title,
      })
    }

    if (!product && item.skipAutoCreate !== true) {
      unmatchedListings.push({
        mlItemId: normalizeMlItemIdForStock(item.mlItemId),
        title: item.title,
        sku: item.sku,
      })
      continue
    }

    if (product && isFull && product.quantity !== Math.max(0, Math.floor(item.availableQuantity))) {
      fullDivergences.push({
        mlItemId: normalizeMlItemIdForStock(item.mlItemId),
        title: item.title,
        productId: product._id,
        localQuantity: product.quantity,
        mlQuantity: Math.max(0, Math.floor(item.availableQuantity)),
      })
    }
  }

  const skuGroups = new Map<string, string[]>()
  for (const product of products) {
    const normalizedSku = normalizedMergeSku(product.sku)
    if (!normalizedSku) continue
    const group = skuGroups.get(normalizedSku) ?? []
    group.push(product._id)
    skuGroups.set(normalizedSku, group)
  }

  const duplicateSkuGroups = [...skuGroups.entries()]
    .filter(([, productIds]) => productIds.length > 1)
    .map(([sku, productIds]) => ({ sku, productIds }))

  return {
    activeMlListings: activeItems.length,
    unmatchedListings: unmatchedListings.length,
    fullDivergences: fullDivergences.length,
    listingsWithoutSku: listingsWithoutSku.length,
    duplicateSkuGroups: duplicateSkuGroups.length,
    samples: {
      unmatchedListings: unmatchedListings.slice(0, 10),
      fullDivergences: fullDivergences.slice(0, 10),
      listingsWithoutSku: listingsWithoutSku.slice(0, 10),
      duplicateSkuGroups: duplicateSkuGroups.slice(0, 10),
    },
  }
}

/**
 * Move no Kanban com persistência correta: ir para "Em falta" zera quantidade,
 * registra movimento de saída e mantém status coerente com o estoque.
 */
export const applyKanbanMove = mutation({
  args: {
    userId: v.string(),
    productId: v.id("stockProducts"),
    kanbanCardId: v.optional(v.id("stockKanbanCards")),
    target: kanbanMoveTargetValidator,
    kanbanNote: v.optional(v.string()),
    estimatedArrival: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockManageScope(ctx)
    const product = await ctx.db.get(args.productId)
    if (!product || !belongsToStockScope(product, scope)) {
      throw new Error("Produto nao encontrado.")
    }

    const prevKanban = product.kanbanStatus ?? "purchased"
    const now = Date.now()
    const today = new Date().toISOString().slice(0, 10)

    const notePatch = args.kanbanNote !== undefined ? { kanbanNote: args.kanbanNote } : {}
    const arrivalPatch =
      args.estimatedArrival !== undefined ? { estimatedArrival: args.estimatedArrival } : {}

    if (args.kanbanCardId !== undefined) {
      const card = await ctx.db.get(args.kanbanCardId)
      if (!card || !belongsToStockScope(card, scope) || card.productId !== args.productId) {
        throw new Error("Card do Kanban nao encontrado.")
      }

      const nextStatus = args.target === "em_falta" ? "in_stock" : args.target
      if (args.target === "in_stock" && card.quantity <= 0) {
        throw new Error(
          "Sem unidades neste card. Ajuste a quantidade antes de colocar em No estoque.",
        )
      }
      if (card.kanbanStatus !== nextStatus || args.target === "em_falta") {
        await logKanbanTransition(ctx, {
          userId: scope.userId,
          organizationId: scope.organizationId,
          productId: args.productId,
          fromStatus: card.kanbanStatus,
          toStatus: args.target,
          note: args.kanbanNote,
        })
      }

      await ctx.db.patch(args.kanbanCardId, {
        kanbanStatus: nextStatus,
        ...(args.target === "em_falta" && { quantity: 0 }),
        ...(args.kanbanNote !== undefined && { note: args.kanbanNote }),
        ...arrivalPatch,
        updatedAt: now,
      })
      return
    }

    if (args.target === "em_falta") {
      const prevQty = product.quantity
      if (prevQty === 0 && product.kanbanStatus === "in_stock") {
        await assertNotMigrated(ctx, args.productId)
        await ctx.db.patch(args.productId, {
          ...notePatch,
          ...arrivalPatch,
          updatedAt: now,
        })
        return
      }

      await assertNotMigrated(ctx, args.productId)
      await ctx.db.patch(args.productId, {
        quantity: 0,
        kanbanStatus: "in_stock",
        ...notePatch,
        ...arrivalPatch,
        updatedAt: now,
      })

      await logKanbanTransition(ctx, {
        userId: scope.userId,
        organizationId: scope.organizationId,
        productId: args.productId,
        fromStatus: prevKanban,
        toStatus: "em_falta",
        note: args.kanbanNote,
      })

      if (prevQty > 0) {
        await ctx.db.insert("stockMovements", {
          userId: scope.userId,
          organizationId: scope.organizationId,
          createdByUserId: scope.userId,
          productId: args.productId,
          type: "out",
          quantity: prevQty,
          date: today,
          note: "Saida via Kanban (movido para Em falta)",
          createdAt: now,
        })
      }
      return
    }

    if (args.target === "in_stock") {
      if (product.quantity <= 0) {
        throw new Error(
          "Sem unidades em estoque. Ajuste a quantidade no produto antes de colocar em No estoque.",
        )
      }
      if (prevKanban !== "in_stock") {
        await logKanbanTransition(ctx, {
          userId: scope.userId,
          organizationId: scope.organizationId,
          productId: args.productId,
          fromStatus: prevKanban,
          toStatus: "in_stock",
          note: args.kanbanNote,
        })
      }
      await assertNotMigrated(ctx, args.productId)
      await ctx.db.patch(args.productId, {
        kanbanStatus: "in_stock",
        ...notePatch,
        ...arrivalPatch,
        updatedAt: now,
      })
      return
    }

    if (prevKanban !== args.target) {
      await logKanbanTransition(ctx, {
        userId: scope.userId,
        organizationId: scope.organizationId,
        productId: args.productId,
        fromStatus: prevKanban,
        toStatus: args.target,
        note: args.kanbanNote,
      })
    }

    await assertNotMigrated(ctx, args.productId)
    await ctx.db.patch(args.productId, {
      kanbanStatus: args.target,
      ...notePatch,
      ...arrivalPatch,
      updatedAt: now,
    })
  },
})

const manualLocationValidator = v.union(
  v.literal("in_stock_physical"),
  v.literal("in_transit"),
  v.literal("awaiting_delivery"),
  v.literal("returned_supplier"),
)

export const setProductKanbanHidden = mutation({
  args: {
    userId: v.string(),
    productId: v.id("stockProducts"),
    kanbanHidden: v.boolean(),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockManageScope(ctx)
    const product = await ctx.db.get(args.productId)
    if (!product || !belongsToStockScope(product, scope)) {
      throw new Error("Produto nao encontrado.")
    }
    await assertNotMigrated(ctx, args.productId)
    await ctx.db.patch(args.productId, {
      kanbanHidden: args.kanbanHidden,
      updatedAt: Date.now(),
    })
  },
})

/**
 * Entrada manual com mapeamento para coluna Kanban; dedupe silencioso por nome+fornecedor+data.
 */
export const addManualStockEntry = mutation({
  args: {
    userId: v.string(),
    name: v.string(),
    sku: v.optional(v.string()),
    mlItemId: v.string(),
    quantity: v.number(),
    unitCost: v.number(),
    supplier: v.string(),
    manualEntryDate: v.string(),
    location: manualLocationValidator,
    estimatedArrival: v.optional(v.string()),
    observations: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockAdminScope(ctx)
    const normalizedName = args.name.trim()
    const supplier = args.supplier.trim()
    const normalizedMl = normalizeMlItemIdForStock(args.mlItemId)
    if (!normalizedName || !supplier) {
      throw new Error("Preencha nome e fornecedor.")
    }
    if (args.quantity < 0 || !validUnitCost(args.unitCost)) {
      throw new Error("Quantidade e custo devem ser zero ou positivos.")
    }

    if (normalizedMl) {
      const duplicateMl = await ctx.db
        .query("stockProducts")
        .withIndex("by_organization_ml_item", (q) =>
          q.eq("organizationId", scope.organizationId).eq("mlItemId", normalizedMl),
        )
        .first()
      if (duplicateMl) {
        throw new Error("MLB ID ja cadastrado em outro produto.")
      }
    }

    const dedupeKey = manualStockDedupeKey(
      scope.organizationId,
      normalizedName,
      supplier,
      args.manualEntryDate,
    )

    const duplicate = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization_manual_dedupe", (q) =>
        q.eq("organizationId", scope.organizationId).eq("manualDedupeKey", dedupeKey),
      )
      .first()
    if (duplicate) {
      return duplicate._id
    }

    let kanbanStatus:
      | "purchased"
      | "planned"
      | "buying"
      | "in_transit"
      | "awaiting_inspection"
      | "returned"
      | "completed"
      | "in_stock"
      | "fulfillment" = "purchased"
    if (args.location === "in_stock_physical") {
      kanbanStatus = "in_stock"
    } else if (args.location === "in_transit") {
      kanbanStatus = "in_transit"
    } else if (args.location === "awaiting_delivery") {
      kanbanStatus = "awaiting_inspection"
    } else if (args.location === "returned_supplier") {
      kanbanStatus = "returned"
    }

    const now = Date.now()
    const today = new Date().toISOString().slice(0, 10)

    const productId = await ctx.db.insert("stockProducts", {
      userId: scope.userId,
      organizationId: scope.organizationId,
      createdByUserId: scope.userId,
      name: normalizedName,
      sku: args.sku?.trim() || normalizedMl || `manual:${dedupeKey}`,
      ...(normalizedMl ? { mlItemId: normalizedMl } : {}),
      category: "Entrada manual",
      quantity: args.quantity,
      minStock: 0,
      unitCost: args.unitCost,
      unitCostSource: "manual",
      stockSource: "manual",
      kanbanStatus,
      estimatedArrival: args.estimatedArrival,
      kanbanNote: args.observations,
      supplier,
      manualEntryDate: args.manualEntryDate,
      manualDedupeKey: dedupeKey,
      ...(args.imageUrl?.trim() ? { imageUrl: args.imageUrl.trim() } : {}),
      createdAt: now,
      updatedAt: now,
    })

    await logKanbanTransition(ctx, {
      userId: scope.userId,
      organizationId: scope.organizationId,
      productId,
      fromStatus: "novo",
      toStatus: kanbanStatus,
      note: args.observations,
    })

    if (args.quantity > 0) {
      await ctx.db.insert("stockMovements", {
        userId: scope.userId,
        organizationId: scope.organizationId,
        createdByUserId: scope.userId,
        productId,
        type: "in",
        quantity: args.quantity,
        date: today,
        note: `Entrada manual — ${supplier}`,
        createdAt: now,
      })
    }

    return productId
  },
})

export const upsertCostFromBranchHunter = mutation({
  args: {
    mlItemId: v.string(),
    unitCost: v.number(),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockAdminScope(ctx)
    const normalizedItemId = args.mlItemId.trim()
    if (!normalizedItemId) {
      throw new Error("mlItemId invalido.")
    }
    if (!validUnitCost(args.unitCost)) {
      throw new Error("unitCost invalido.")
    }

    const products = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization_ml_item", (q) =>
        q.eq("organizationId", scope.organizationId).eq("mlItemId", normalizedItemId),
      )
      .collect()

    let updated = 0
    let skippedManual = 0
    const now = Date.now()

    for (const product of products) {
      if (product.unitCostSource === "manual") {
        skippedManual += 1
        continue
      }

      await assertNotMigrated(ctx, product._id)
      await ctx.db.patch(product._id, {
        unitCost: args.unitCost,
        unitCostSource: "extension",
        updatedAt: now,
      })
      updated += 1
    }

    return {
      totalMatched: products.length,
      updated,
      skippedManual,
    }
  },
})

export const syncFromMercadoLivre = mutation({
  args: {
    userId: v.string(),
    listings: v.array(
      v.object({
        id: v.string(),
        title: v.string(),
        price: v.number(),
        availableQuantity: v.number(),
        thumbnail: v.optional(v.string()),
        sku: v.optional(v.string()),
        logisticType: v.optional(v.string()),
        status: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockAdminScope(ctx)
    const now = Date.now()
    const today = new Date().toISOString().slice(0, 10)
    let created = 0
    let updated = 0
    let linkedManual = 0
    const allProducts = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()
    const aliasOwner = buildMlAliasOwnerMap(allProducts)
    const linkedManualProductIds = new Set<string>()

    for (const listing of args.listings) {
      const nextQuantity = Math.max(0, Math.floor(listing.availableQuantity))
      const normalizedListingId = normalizeMlItemIdForStock(listing.id)

      const byMlItems = await ctx.db
        .query("stockProducts")
        .withIndex("by_organization_ml_item", (queryBuilder) =>
          queryBuilder
            .eq("organizationId", scope.organizationId)
            .eq("mlItemId", normalizedListingId),
        )
        .collect()

      const isFull = listing.logisticType === "fulfillment"
      const existing = isFull
        ? (byMlItems.find(isMlFullStockProduct) ??
          byMlItems[0] ??
          (normalizedListingId ? aliasOwner.get(normalizedListingId) : null) ??
          null)
        : (byMlItems[0] ??
          (normalizedListingId ? aliasOwner.get(normalizedListingId) : null) ??
          null)

      if (existing) {
        const existingMlItemId = normalizeMlItemIdForStock(existing.mlItemId ?? "")
        const matchedByAlias =
          Boolean(normalizedListingId) && existingMlItemId !== normalizedListingId
        const patchData: Record<string, unknown> = {
          ...(matchedByAlias
            ? {}
            : {
                mlItemId: normalizedListingId,
                sku: nextSkuPreservingManual(existing.sku, normalizedListingId, listing.sku),
              }),
          imageUrl: listing.thumbnail,
          sellingPrice: listing.price,
          updatedAt: now,
        }
        if (isFull && existing.kanbanStatus === "fulfillment") {
          patchData.quantity = nextQuantity
          patchData.stockSource = "ml_full"
        }
        await assertNotMigrated(ctx, existing._id)
        await ctx.db.patch(existing._id, patchData)

        if (isFull && existing.kanbanStatus !== "fulfillment") {
          await upsertKanbanCardForStatus(ctx, {
            userId: scope.userId,
            organizationId: scope.organizationId,
            productId: existing._id,
            kanbanStatus: "fulfillment",
            quantity: nextQuantity,
            note: matchedByAlias
              ? `Quantidade no Full sincronizada pelo Mercado Livre (${normalizedListingId})`
              : "Quantidade no Full sincronizada pelo Mercado Livre",
          })
        }

        if (
          isFull &&
          existing.kanbanStatus === "fulfillment" &&
          existing.quantity !== nextQuantity
        ) {
          await ctx.db.insert("stockMovements", {
            userId: scope.userId,
            organizationId: scope.organizationId,
            createdByUserId: scope.userId,
            productId: existing._id,
            type: "adjustment",
            quantity: nextQuantity,
            date: today,
            note: `Sincronizacao ML: ${existing.quantity} -> ${nextQuantity}`,
            createdAt: now,
          })
        }

        updated += 1
        continue
      }

      if (
        normalizedListingId &&
        (await getIgnoredMlItem(ctx, scope.organizationId, normalizedListingId))
      ) {
        continue
      }

      const manualMatch = findManualProductForMlListing(allProducts, {
        title: listing.title,
        sku: listing.sku,
      })
      const manualProduct =
        manualMatch.product && !linkedManualProductIds.has(manualMatch.product._id)
          ? manualMatch.product
          : null

      if (manualProduct) {
        const previousQuantity = manualProduct.quantity
        const nextKanbanStatus = isFull ? "fulfillment" : "completed"
        const nextStockSource = isFull ? "ml_full" : manualProduct.stockSource
        const patchData: Record<string, unknown> = {
          mlItemId: normalizedListingId,
          sku: nextSkuPreservingManual(manualProduct.sku, normalizedListingId, listing.sku),
          imageUrl: listing.thumbnail,
          sellingPrice: listing.price,
          kanbanStatus: nextKanbanStatus,
          stockSource: nextStockSource,
          updatedAt: now,
        }
        if (isFull) {
          patchData.quantity = nextQuantity
        }

        await assertNotMigrated(ctx, manualProduct._id)
        await ctx.db.patch(manualProduct._id, patchData)
        await upsertKanbanCardForStatus(ctx, {
          userId: scope.userId,
          organizationId: scope.organizationId,
          productId: manualProduct._id,
          kanbanStatus: nextKanbanStatus,
          quantity: isFull ? nextQuantity : manualProduct.quantity,
          note: `Anuncio ML ${normalizedListingId} vinculado por ${manualMatch.matchMethod}`,
        })

        if (isFull && previousQuantity !== nextQuantity) {
          await ctx.db.insert("stockMovements", {
            userId: scope.userId,
            organizationId: scope.organizationId,
            createdByUserId: scope.userId,
            productId: manualProduct._id,
            type: "adjustment",
            quantity: nextQuantity,
            date: today,
            note: `Sincronizacao ML: ${previousQuantity} -> ${nextQuantity}`,
            createdAt: now,
          })
        }

        linkedManualProductIds.add(manualProduct._id)
        linkedManual += 1
        updated += 1
        continue
      }

      if (!isMlListingActiveForStock(listing.status)) {
        continue
      }

      await createStockProductFromMlListing(ctx, {
        userId: scope.userId,
        organizationId: scope.organizationId,
        now,
        today,
        mlItemId: normalizedListingId,
        title: listing.title,
        sku: listing.sku,
        imageUrl: listing.thumbnail,
        price: listing.price,
        quantity: nextQuantity,
        isFull,
      })

      created += 1
    }

    return {
      created,
      updated,
      linkedManual,
      removedManual: 0,
      total: args.listings.length,
    }
  },
})

export const deleteProduct = mutation({
  args: {
    userId: v.string(),
    productId: v.id("stockProducts"),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockAdminScope(ctx)
    const product = await ctx.db.get(args.productId)
    if (!product || !belongsToStockScope(product, scope)) {
      throw new Error("Produto nao encontrado.")
    }

    const now = Date.now()
    for (const mlItemId of getProductMlItemIds(product)) {
      await markMlItemIgnored(ctx, {
        organizationId: scope.organizationId,
        mlItemId,
        ignoredByUserId: scope.userId,
        title: product.name,
        reason: "deleted_from_stock",
        now,
      })
    }

    const movements = await ctx.db
      .query("stockMovements")
      .withIndex("by_organization_product", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId).eq("productId", args.productId),
      )
      .collect()

    for (const movement of movements) {
      await ctx.db.delete(movement._id)
    }

    const events = await ctx.db
      .query("productKanbanEvents")
      .withIndex("by_organization_product", (q) =>
        q.eq("organizationId", scope.organizationId).eq("productId", args.productId),
      )
      .collect()
    for (const ev of events) {
      await ctx.db.delete(ev._id)
    }

    const kanbanCards = await ctx.db
      .query("stockKanbanCards")
      .withIndex("by_organization_product", (q) =>
        q.eq("organizationId", scope.organizationId).eq("productId", args.productId),
      )
      .collect()
    for (const card of kanbanCards) {
      await ctx.db.delete(card._id)
    }

    await assertNotMigrated(ctx, args.productId)
    await ctx.db.delete(args.productId)
  },
})

export const ignoreMlItems = mutation({
  args: {
    userId: v.string(),
    mlItemIds: v.array(v.string()),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockManageScope(ctx)
    const now = Date.now()
    let ignored = 0

    for (const mlItemId of [...new Set(args.mlItemIds)]) {
      const normalizedMlItemId = normalizeMlItemIdForStock(mlItemId)
      if (!normalizedMlItemId) continue
      await markMlItemIgnored(ctx, {
        organizationId: scope.organizationId,
        mlItemId: normalizedMlItemId,
        ignoredByUserId: scope.userId,
        reason: args.reason ?? "removed_from_stock",
        now,
      })
      ignored += 1
    }

    return { ignored }
  },
})

/** Migração única: planejado + comprando → comprado (unificação de colunas). */
export const migratePlannedBuyingToPurchased = mutation({
  args: { userId: v.string() },
  handler: async (ctx) => {
    const scope = await requireStockManageScope(ctx)
    const products = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()
    let updated = 0
    const now = Date.now()
    for (const p of products) {
      if (p.kanbanStatus === "planned" || p.kanbanStatus === "buying") {
        await assertNotMigrated(ctx, p._id)
        await ctx.db.patch(p._id, { kanbanStatus: "purchased", updatedAt: now })
        updated += 1
      }
    }
    return { updated }
  },
})

/**
 * Reconcilia dados de produtos do estoque com dados do Mercado Livre.
 * Atualiza nome, SKU, foto e quantidade para cada produto que tenha mlItemId.
 */
export const reconcileWithMlData = mutation({
  args: {
    userId: v.string(),
    items: v.array(
      v.object({
        mlItemId: v.string(),
        title: v.string(),
        sku: v.optional(v.string()),
        imageUrl: v.optional(v.string()),
        availableQuantity: v.number(),
        price: v.number(),
        logisticType: v.optional(v.string()),
        status: v.optional(v.string()),
        skipAutoCreate: v.optional(v.boolean()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockAdminScope(ctx)
    const now = Date.now()
    const today = new Date().toISOString().slice(0, 10)
    let updated = 0
    let created = 0
    let linkedManual = 0

    const allProducts = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()
    const aliasOwner = buildMlAliasOwnerMap(allProducts)
    const linkedManualProductIds = new Set<string>()

    for (const item of args.items) {
      const normalizedItemId = normalizeMlItemIdForStock(item.mlItemId)
      const byMlItems = await ctx.db
        .query("stockProducts")
        .withIndex("by_organization_ml_item", (q) =>
          q.eq("organizationId", scope.organizationId).eq("mlItemId", normalizedItemId),
        )
        .collect()

      const isFull = item.logisticType === "fulfillment"
      const product = isFull
        ? (byMlItems.find(isMlFullStockProduct) ??
          byMlItems[0] ??
          (normalizedItemId ? aliasOwner.get(normalizedItemId) : null) ??
          null)
        : (byMlItems[0] ?? (normalizedItemId ? aliasOwner.get(normalizedItemId) : null) ?? null)

      if (!product) {
        if (
          normalizedItemId &&
          (await getIgnoredMlItem(ctx, scope.organizationId, normalizedItemId))
        ) {
          continue
        }

        const manualMatch = findManualProductForMlListing(allProducts, {
          title: item.title,
          sku: item.sku,
        })
        const manualProduct =
          manualMatch.product && !linkedManualProductIds.has(manualMatch.product._id)
            ? manualMatch.product
            : null

        if (manualProduct) {
          const nextQty = Math.max(0, Math.floor(item.availableQuantity))
          const nextKanbanStatus = isFull ? "fulfillment" : "completed"
          const patch: Record<string, unknown> = {
            mlItemId: normalizedItemId,
            sku: nextSkuPreservingManual(manualProduct.sku, normalizedItemId, item.sku),
            imageUrl: item.imageUrl,
            sellingPrice: item.price,
            kanbanStatus: nextKanbanStatus,
            stockSource: isFull ? "ml_full" : manualProduct.stockSource,
            updatedAt: now,
          }
          if (item.title && item.title !== manualProduct.name) {
            patch.name = item.title
          }
          if (isFull) {
            patch.quantity = nextQty
          }

          await assertNotMigrated(ctx, manualProduct._id)
          await ctx.db.patch(manualProduct._id, patch)
          await upsertKanbanCardForStatus(ctx, {
            userId: scope.userId,
            organizationId: scope.organizationId,
            productId: manualProduct._id,
            kanbanStatus: nextKanbanStatus,
            quantity: isFull ? nextQty : manualProduct.quantity,
            note: `Anuncio ML ${normalizedItemId} vinculado por ${manualMatch.matchMethod}`,
          })

          if (isFull && nextQty !== manualProduct.quantity) {
            await ctx.db.insert("stockMovements", {
              userId: scope.userId,
              organizationId: scope.organizationId,
              createdByUserId: scope.userId,
              productId: manualProduct._id,
              type: "adjustment",
              quantity: nextQty,
              date: today,
              note: `Reconciliação ML: ${manualProduct.quantity} → ${nextQty}`,
              createdAt: now,
            })
          }

          linkedManualProductIds.add(manualProduct._id)
          linkedManual += 1
          updated += 1
          continue
        }

        const nextQty = Math.max(0, Math.floor(item.availableQuantity))
        const canAutoCreate = isMlListingActiveForStock(item.status) && item.skipAutoCreate !== true
        if (!canAutoCreate) {
          continue
        }

        await createStockProductFromMlListing(ctx, {
          userId: scope.userId,
          organizationId: scope.organizationId,
          now,
          today,
          mlItemId: normalizedItemId,
          title: item.title,
          sku: item.sku,
          imageUrl: item.imageUrl,
          price: item.price,
          quantity: nextQty,
          isFull,
        })

        created += 1
        continue
      }

      const productMlItemId = normalizeMlItemIdForStock(product.mlItemId ?? "")
      const isAlias = Boolean(normalizedItemId) && productMlItemId !== normalizedItemId
      const patch: Record<string, unknown> = {
        updatedAt: now,
        ...(isAlias
          ? {}
          : {
              mlItemId: normalizedItemId,
              sku: nextSkuPreservingManual(product.sku, normalizedItemId, item.sku),
            }),
      }

      if (!isAlias && item.title && item.title !== product.name) {
        patch.name = item.title
      }
      if (item.imageUrl && item.imageUrl !== product.imageUrl && (!isAlias || !product.imageUrl)) {
        patch.imageUrl = item.imageUrl
      }
      if (!isAlias && item.price > 0 && item.price !== product.sellingPrice) {
        patch.sellingPrice = item.price
      }

      const nextQty = isFull ? Math.max(0, Math.floor(item.availableQuantity)) : product.quantity
      if (isFull && product.kanbanStatus !== "fulfillment") {
        await upsertKanbanCardForStatus(ctx, {
          userId: scope.userId,
          organizationId: scope.organizationId,
          productId: product._id,
          kanbanStatus: "fulfillment",
          quantity: nextQty,
          note: isAlias
            ? `Quantidade no Full sincronizada pelo Mercado Livre (${normalizedItemId})`
            : "Quantidade no Full sincronizada pelo Mercado Livre",
        })
      }
      if (isFull && product.kanbanStatus === "fulfillment") {
        patch.stockSource = "ml_full"
      }

      if (isFull && product.kanbanStatus === "fulfillment" && nextQty !== product.quantity) {
        patch.quantity = nextQty
        await ctx.db.insert("stockMovements", {
          userId: scope.userId,
          organizationId: scope.organizationId,
          createdByUserId: scope.userId,
          productId: product._id,
          type: "adjustment",
          quantity: nextQty,
          date: today,
          note: `Reconciliação ML: ${product.quantity} → ${nextQty}`,
          createdAt: now,
        })
      }

      await assertNotMigrated(ctx, product._id)
      await ctx.db.patch(product._id, patch)
      updated += 1
    }

    const refreshedProducts = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()

    return {
      updated,
      created,
      linkedManual,
      total: args.items.length,
      audit: auditStockAgainstMlListings(refreshedProducts, args.items),
    }
  },
})

export const enrichPhotosFromMl = mutation({
  args: {
    userId: v.string(),
    mlItems: v.array(
      v.object({
        mlItemId: v.string(),
        title: v.string(),
        imageUrl: v.optional(v.string()),
        sku: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockAdminScope(ctx)
    const products = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()

    function tokenize(text: string) {
      return text
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .split(/\s+/)
        .filter((t) => t.length > 2)
    }

    const usedMlIds = new Set<string>()
    for (const p of products) {
      if (p.mlItemId) usedMlIds.add(p.mlItemId)
      for (const a of p.mlItemAliases ?? []) usedMlIds.add(a)
    }

    let enriched = 0
    let linked = 0
    let aliasesAdded = 0

    // Phase 1: products without photo or without mlItemId (original behaviour)
    const candidates = products.filter((p) => !p.imageUrl || !p.mlItemId)
    for (const product of candidates) {
      const productTokens = tokenize(product.name)
      if (productTokens.length === 0) continue

      let bestMatch: (typeof args.mlItems)[number] | null = null
      let bestScore = 0

      for (const ml of args.mlItems) {
        if (hasConflictingRealSku(product.sku, ml.sku)) continue
        if (!product.imageUrl && !ml.imageUrl) continue
        if (product.mlItemId && product.mlItemId === ml.mlItemId) continue
        if (!product.mlItemId && usedMlIds.has(ml.mlItemId)) continue

        const mlTokens = tokenize(ml.title)
        const matches = productTokens.filter((t) => mlTokens.includes(t))
        const score = matches.length / productTokens.length
        if (score > bestScore) {
          bestScore = score
          bestMatch = ml
        }
      }

      if (bestMatch && bestScore >= 0.4) {
        const patch: Record<string, unknown> = { updatedAt: Date.now() }
        if (!product.imageUrl && bestMatch.imageUrl) {
          patch.imageUrl = bestMatch.imageUrl
          enriched += 1
        }
        if (!product.mlItemId) {
          patch.mlItemId = bestMatch.mlItemId
          patch.sku = bestMatch.mlItemId
          usedMlIds.add(bestMatch.mlItemId)
          linked += 1
        }
        if (Object.keys(patch).length > 1) {
          await assertNotMigrated(ctx, product._id)
          await ctx.db.patch(product._id, patch)
        }
      }
    }

    // Phase 2: accumulate aliases for products that already have mlItemId.
    // For each ML listing not yet claimed, find the best-matching product and
    // append the listing's mlItemId to that product's mlItemAliases.
    const ALIAS_THRESHOLD = 0.55
    for (const ml of args.mlItems) {
      if (usedMlIds.has(ml.mlItemId)) continue
      const mlTokens = tokenize(ml.title)
      if (mlTokens.length === 0) continue

      let bestProduct: (typeof products)[number] | null = null
      let bestScore = 0
      for (const p of products) {
        if (!p.mlItemId) continue
        if (hasConflictingRealSku(p.sku, ml.sku)) continue
        const pTokens = tokenize(p.name)
        if (pTokens.length === 0) continue
        const matches = pTokens.filter((t) => mlTokens.includes(t))
        const score = matches.length / Math.min(pTokens.length, mlTokens.length)
        if (score > bestScore) {
          bestScore = score
          bestProduct = p
        }
      }

      if (bestProduct && bestScore >= ALIAS_THRESHOLD) {
        const existing = bestProduct.mlItemAliases ?? []
        if (!existing.includes(ml.mlItemId)) {
          const updated = [...existing, ml.mlItemId]
          await assertNotMigrated(ctx, bestProduct._id)
          await ctx.db.patch(bestProduct._id, {
            mlItemAliases: updated,
            updatedAt: Date.now(),
          })
          bestProduct.mlItemAliases = updated
          usedMlIds.add(ml.mlItemId)
          aliasesAdded += 1
        }
      }
    }

    return { enriched, linked, aliasesAdded }
  },
})

export const repairConflictingMlAliases = mutation({
  args: {
    userId: v.string(),
    mlItems: v.array(
      v.object({
        mlItemId: v.string(),
        sku: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockAdminScope(ctx)
    const skuByMlItemId = new Map(
      args.mlItems.map((item) => [normalizeMlItemIdForStock(item.mlItemId), item.sku]),
    )
    const products = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()

    let productsPatched = 0
    let aliasesRemoved = 0
    let primariesPromoted = 0

    for (const product of products) {
      const aliases = product.mlItemAliases ?? []
      if (aliases.length === 0) continue

      const primaryMlItemId = normalizeMlItemIdForStock(product.mlItemId ?? "")
      const promotedAlias =
        primaryMlItemId && skuByMlItemId.has(primaryMlItemId)
          ? null
          : aliases.find((alias) => skuByMlItemId.has(normalizeMlItemIdForStock(alias)))
      const promotedAliasId = promotedAlias ? normalizeMlItemIdForStock(promotedAlias) : ""
      const promotedAliasSku = promotedAliasId ? skuByMlItemId.get(promotedAliasId) : undefined

      const keptAliases = aliases.filter((alias) => {
        if (promotedAliasId && normalizeMlItemIdForStock(alias) === promotedAliasId) {
          return false
        }
        const aliasSku = skuByMlItemId.get(normalizeMlItemIdForStock(alias))
        return !hasConflictingRealSku(product.sku, aliasSku)
      })

      if (keptAliases.length !== aliases.length || promotedAliasId) {
        aliasesRemoved += aliases.length - keptAliases.length
        productsPatched += 1
        await assertNotMigrated(ctx, product._id)
        await ctx.db.patch(product._id, {
          ...(promotedAliasId
            ? {
                mlItemId: promotedAliasId,
                sku: nextSkuPreservingManual(product.sku, promotedAliasId, promotedAliasSku),
              }
            : {}),
          mlItemAliases: keptAliases,
          updatedAt: Date.now(),
        })
        if (promotedAliasId) primariesPromoted += 1
      }
    }

    return { productsPatched, aliasesRemoved, primariesPromoted }
  },
})

/**
 * Detecta produtos duplicados por similaridade de titulo (tokens) e merge:
 * - mantém o produto com maior unitCost como survivor
 * - move os mlItemId dos duplicados para mlItemAliases do survivor
 * - deleta os duplicados e suas movimentações/eventos
 */
export const mergeProductDuplicates = mutation({
  args: { userId: v.string() },
  handler: async (ctx) => {
    const scope = await requireStockAdminScope(ctx)
    const products = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()

    function tokenize(text: string) {
      return text
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .split(/\s+/)
        .filter((t) => t.length > 2)
    }

    function sim(a: string[], b: string[]): number {
      if (a.length === 0 || b.length === 0) return 0
      const matches = a.filter((t) => b.includes(t)).length
      return matches / Math.min(a.length, b.length)
    }

    const MERGE_THRESHOLD = 0.6
    const tokenized = products.map((p) => ({ product: p, tokens: tokenize(p.name) }))
    const assigned = new Set<string>()
    const groups: (typeof products)[] = []

    for (let i = 0; i < tokenized.length; i++) {
      const pid = tokenized[i].product._id
      if (assigned.has(pid)) continue
      assigned.add(pid)
      const group = [tokenized[i].product]

      for (let j = i + 1; j < tokenized.length; j++) {
        const cid = tokenized[j].product._id
        if (assigned.has(cid)) continue
        if (hasConflictingRealSku(tokenized[i].product.sku, tokenized[j].product.sku)) continue
        if (sim(tokenized[i].tokens, tokenized[j].tokens) >= MERGE_THRESHOLD) {
          group.push(tokenized[j].product)
          assigned.add(cid)
        }
      }
      groups.push(group)
    }

    let merged = 0
    let removed = 0
    for (const group of groups) {
      if (group.length < 2) continue

      group.sort((a, b) => {
        if (a.unitCost !== b.unitCost) return b.unitCost - a.unitCost
        if (a.quantity !== b.quantity) return b.quantity - a.quantity
        if (a.mlItemId && !b.mlItemId) return -1
        if (!a.mlItemId && b.mlItemId) return 1
        return a.createdAt - b.createdAt
      })

      const survivor = group[0]
      const existingAliases = new Set(survivor.mlItemAliases ?? [])
      if (survivor.mlItemId) existingAliases.delete(survivor.mlItemId)

      for (let i = 1; i < group.length; i++) {
        const dup = group[i]
        if (dup.mlItemId && dup.mlItemId !== survivor.mlItemId) {
          existingAliases.add(dup.mlItemId)
        }
        for (const a of dup.mlItemAliases ?? []) {
          if (a !== survivor.mlItemId) existingAliases.add(a)
        }

        const movements = await ctx.db
          .query("stockMovements")
          .withIndex("by_organization_product", (q) =>
            q.eq("organizationId", scope.organizationId).eq("productId", dup._id),
          )
          .collect()
        for (const m of movements) {
          await ctx.db.delete(m._id)
        }
        const events = await ctx.db
          .query("productKanbanEvents")
          .withIndex("by_organization_product", (q) =>
            q.eq("organizationId", scope.organizationId).eq("productId", dup._id),
          )
          .collect()
        for (const e of events) {
          await ctx.db.delete(e._id)
        }

        const kanbanCards = await ctx.db
          .query("stockKanbanCards")
          .withIndex("by_organization_product", (q) =>
            q.eq("organizationId", scope.organizationId).eq("productId", dup._id),
          )
          .collect()
        for (const card of kanbanCards) {
          await ctx.db.delete(card._id)
        }

        await assertNotMigrated(ctx, dup._id)
        await ctx.db.delete(dup._id)
        removed += 1
      }

      await assertNotMigrated(ctx, survivor._id)
      await ctx.db.patch(survivor._id, {
        mlItemAliases: [...existingAliases],
        updatedAt: Date.now(),
      })
      merged += 1
    }

    return { merged, removed }
  },
})

export const bulkSetCosts = mutation({
  args: {
    userId: v.string(),
    costs: v.array(
      v.object({
        mlItemId: v.string(),
        unitCost: v.number(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockAdminScope(ctx)
    if (args.costs.some((entry) => !validUnitCost(entry.unitCost))) {
      throw new Error("unitCost invalido.")
    }
    const products = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()

    const byMlId = new Map(products.filter((p) => p.mlItemId).map((p) => [p.mlItemId!, p]))

    let updated = 0
    for (const entry of args.costs) {
      const product = byMlId.get(entry.mlItemId)

      if (!product) continue
      if (product.unitCost === entry.unitCost) continue

      await assertNotMigrated(ctx, product._id)
      await ctx.db.patch(product._id, {
        unitCost: entry.unitCost,
        unitCostSource: "manual",
        updatedAt: Date.now(),
      })
      updated += 1
    }

    return { updated, total: args.costs.length }
  },
})

/**
 * Reconciliação em massa: define status Kanban (fulfillment vs in_stock) com base
 * no local real do produto (ML Full ou estoque físico).
 */
export const bulkReconcileStock = mutation({
  args: {
    userId: v.string(),
    assignments: v.array(
      v.object({
        productId: v.id("stockProducts"),
        targetStatus: v.union(v.literal("fulfillment"), v.literal("in_stock")),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockManageScope(ctx)
    const now = Date.now()
    let updated = 0

    for (const assignment of args.assignments) {
      const product = await ctx.db.get(assignment.productId)
      if (!product || !belongsToStockScope(product, scope)) continue

      const prev = product.kanbanStatus ?? "purchased"
      if (prev === assignment.targetStatus) continue

      await logKanbanTransition(ctx, {
        userId: scope.userId,
        organizationId: scope.organizationId,
        productId: assignment.productId,
        fromStatus: prev,
        toStatus: assignment.targetStatus,
        note: "Reconciliação em massa",
      })

      await assertNotMigrated(ctx, assignment.productId)
      await ctx.db.patch(assignment.productId, {
        kanbanStatus: assignment.targetStatus,
        updatedAt: now,
      })
      updated += 1
    }

    return { updated, total: args.assignments.length }
  },
})

export const reconcileSalesFromMercadoLivre = mutation({
  args: {
    userId: v.string(),
    orders: v.array(
      v.object({
        orderId: v.string(),
        status: v.string(),
        paymentStatus: v.optional(v.string()),
        date: v.string(),
        items: v.array(
          v.object({
            itemKey: v.string(),
            mlItemId: v.string(),
            title: v.string(),
            sku: v.optional(v.string()),
            quantity: v.number(),
            unitPrice: v.number(),
          }),
        ),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const scope = await requireStockAdminScope(ctx)
    const now = Date.now()
    const products = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()

    const categories = await ctx.db
      .query("categories")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()

    let salesCategoryId = categories.find(
      (category) =>
        category.kind === "income" && category.name.toLowerCase() === "vendas de produtos",
    )?._id

    if (!salesCategoryId) {
      salesCategoryId = await ctx.db.insert("categories", {
        userId: scope.userId,
        organizationId: scope.organizationId,
        createdByUserId: scope.userId,
        name: "Vendas de produtos",
        kind: "income",
        createdAt: now,
        updatedAt: now,
      })
    }

    let processedItems = 0
    let skippedAlreadyProcessed = 0
    let skippedCancelled = 0
    let unmatchedItems = 0
    let movementsCreated = 0
    let transactionsCreated = 0
    let stockShortages = 0
    const unmatched: Array<{ orderId: string; mlItemId: string; title: string; quantity: number }> =
      []
    const adjusted: Array<{
      orderId: string
      productId: Id<"stockProducts">
      productName: string
      soldQuantity: number
      previousQuantity: number
      nextQuantity: number
      matchMethod: string
    }> = []

    for (const order of args.orders) {
      const status = order.status.toLowerCase()
      const paymentStatus = order.paymentStatus?.toLowerCase()
      if (
        status.includes("cancel") ||
        status === "invalid" ||
        paymentStatus === "cancelled" ||
        paymentStatus === "rejected"
      ) {
        skippedCancelled += order.items.length
        continue
      }

      const date = order.date ? order.date.slice(0, 10) : new Date().toISOString().slice(0, 10)

      for (const item of order.items) {
        const quantity = Math.max(0, Math.floor(item.quantity))
        if (quantity <= 0) continue

        const externalItemId =
          item.itemKey.trim() || `${normalizeMlItemIdForStock(item.mlItemId)}:${item.title}`
        const existingMovement = await ctx.db
          .query("stockMovements")
          .withIndex("by_organization_external_order_item", (q) =>
            q
              .eq("organizationId", scope.organizationId)
              .eq("externalOrderId", order.orderId)
              .eq("externalItemId", externalItemId),
          )
          .first()

        if (existingMovement) {
          skippedAlreadyProcessed += 1
          continue
        }

        const match = findProductForSaleItem(products, {
          mlItemId: item.mlItemId,
          sku: item.sku,
          title: item.title,
        })

        if (!match.product) {
          unmatchedItems += 1
          unmatched.push({
            orderId: order.orderId,
            mlItemId: normalizeMlItemIdForStock(item.mlItemId),
            title: item.title,
            quantity,
          })
          continue
        }

        const previousQuantity = match.product.quantity
        const nextQuantity = Math.max(0, previousQuantity - quantity)
        const previousKanban = match.product.kanbanStatus ?? "in_stock"
        const nextKanban = nextQuantity === 0 ? "in_stock" : match.product.kanbanStatus
        if (quantity > previousQuantity) stockShortages += 1

        await assertNotMigrated(ctx, match.product._id)
        await ctx.db.patch(match.product._id, {
          quantity: nextQuantity,
          kanbanStatus: nextKanban,
          updatedAt: now,
        })
        if (nextQuantity === 0 && previousKanban !== "in_stock") {
          await logKanbanTransition(ctx, {
            userId: scope.userId,
            organizationId: scope.organizationId,
            productId: match.product._id,
            fromStatus: previousKanban,
            toStatus: "em_falta",
            note: `Venda Mercado Livre #${order.orderId} zerou o estoque`,
          })
        }
        match.product.quantity = nextQuantity
        match.product.kanbanStatus = nextKanban

        await ctx.db.insert("stockMovements", {
          userId: scope.userId,
          organizationId: scope.organizationId,
          createdByUserId: scope.userId,
          productId: match.product._id,
          type: "sale",
          quantity,
          date,
          unitPrice: item.unitPrice,
          note: `Venda Mercado Livre #${order.orderId} (${match.matchMethod})`,
          externalSource: "mercado_livre",
          externalOrderId: order.orderId,
          externalItemId,
          createdAt: now,
        })
        movementsCreated += 1
        processedItems += 1

        const existingTransaction = await ctx.db
          .query("transactions")
          .withIndex("by_organization_external_order_item", (q) =>
            q
              .eq("organizationId", scope.organizationId)
              .eq("externalOrderId", order.orderId)
              .eq("externalItemId", externalItemId),
          )
          .first()

        const totalSale = item.unitPrice * quantity
        if (!existingTransaction && totalSale > 0) {
          await ctx.db.insert("transactions", {
            userId: scope.userId,
            organizationId: scope.organizationId,
            createdByUserId: scope.userId,
            kind: "income",
            amount: totalSale,
            date,
            description: `Venda ML #${order.orderId} - ${match.product.name} (${quantity} un.)`,
            categoryId: salesCategoryId,
            origin: "Venda online",
            externalSource: "mercado_livre",
            externalOrderId: order.orderId,
            externalItemId,
            createdAt: now,
          })
          transactionsCreated += 1
        }

        adjusted.push({
          orderId: order.orderId,
          productId: match.product._id,
          productName: match.product.name,
          soldQuantity: quantity,
          previousQuantity,
          nextQuantity,
          matchMethod: match.matchMethod,
        })
      }
    }

    return {
      processedItems,
      skippedAlreadyProcessed,
      skippedCancelled,
      unmatchedItems,
      movementsCreated,
      transactionsCreated,
      stockShortages,
      adjusted,
      unmatched,
      totalOrders: args.orders.length,
    }
  },
})

export const addMovement = mutation({
  args: {
    userId: v.string(),
    productId: v.id("stockProducts"),
    type: v.union(v.literal("in"), v.literal("out"), v.literal("adjustment"), v.literal("sale")),
    quantity: v.number(),
    date: v.string(),
    unitPrice: v.optional(v.number()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Sales create income transactions even when no unit price was submitted.
    const scope =
      args.type === "sale" || args.unitPrice !== undefined
        ? await requireStockAdminScope(ctx)
        : await requireStockManageScope(ctx)
    const product = await ctx.db.get(args.productId)
    if (!product || !belongsToStockScope(product, scope)) {
      throw new Error("Produto nao encontrado.")
    }
    if (
      !Number.isFinite(args.quantity) ||
      args.quantity < 0 ||
      (args.type !== "adjustment" && args.quantity === 0)
    ) {
      throw new Error("Quantidade de movimentacao invalida.")
    }
    if (args.unitPrice !== undefined && (!Number.isFinite(args.unitPrice) || args.unitPrice <= 0)) {
      throw new Error("Valor unitario invalido.")
    }

    const saleUnitPrice = args.type === "sale" ? (args.unitPrice ?? product.sellingPrice ?? 0) : 0
    if (args.type === "sale" && saleUnitPrice <= 0) {
      throw new Error("Informe o valor unitario para registrar a venda.")
    }

    let nextQuantity = product.quantity

    if (args.type === "in") {
      nextQuantity += args.quantity
    } else if (args.type === "out" || args.type === "sale") {
      nextQuantity -= args.quantity
    } else {
      nextQuantity = args.quantity
    }

    if (nextQuantity < 0) {
      throw new Error("Movimentacao invalida: estoque nao pode ficar negativo.")
    }

    const previousKanban = product.kanbanStatus ?? "in_stock"
    const nextKanban =
      nextQuantity === 0 && (args.type === "out" || args.type === "sale")
        ? "in_stock"
        : product.kanbanStatus
    const now = Date.now()

    await assertNotMigrated(ctx, args.productId)
    await ctx.db.patch(args.productId, {
      quantity: nextQuantity,
      kanbanStatus: nextKanban,
      updatedAt: now,
    })

    if (nextQuantity === 0 && previousKanban !== "in_stock") {
      await logKanbanTransition(ctx, {
        userId: scope.userId,
        organizationId: scope.organizationId,
        productId: args.productId,
        fromStatus: previousKanban,
        toStatus: "em_falta",
        note: "Movimentacao zerou o estoque",
      })
    }

    const movementId = await ctx.db.insert("stockMovements", {
      userId: scope.userId,
      organizationId: scope.organizationId,
      createdByUserId: scope.userId,
      productId: args.productId,
      type: args.type,
      quantity: args.quantity,
      date: args.date,
      unitPrice: args.unitPrice,
      note: args.note,
      createdAt: now,
    })

    if (args.type === "sale") {
      const categories = await ctx.db
        .query("categories")
        .withIndex("by_organization", (queryBuilder) =>
          queryBuilder.eq("organizationId", scope.organizationId),
        )
        .collect()

      let salesCategoryId = categories.find(
        (category) =>
          category.kind === "income" && category.name.toLowerCase() === "vendas de produtos",
      )?._id

      if (!salesCategoryId) {
        salesCategoryId = await ctx.db.insert("categories", {
          userId: scope.userId,
          organizationId: scope.organizationId,
          createdByUserId: scope.userId,
          name: "Vendas de produtos",
          kind: "income",
          createdAt: Date.now(),
          updatedAt: Date.now(),
        })
      }

      const totalSale = saleUnitPrice * args.quantity
      if (salesCategoryId && totalSale > 0) {
        await ctx.db.insert("transactions", {
          userId: scope.userId,
          organizationId: scope.organizationId,
          createdByUserId: scope.userId,
          kind: "income",
          amount: totalSale,
          date: args.date,
          description: `Venda de ${product.name} (${args.quantity} un.)`,
          categoryId: salesCategoryId,
          origin: "Venda online",
          createdAt: Date.now(),
        })
      }
    }

    return movementId
  },
})

/**
 * Migração única: limpa estoque existente e recria com dados reais confirmados.
 * Limpa todo o estoque e recria APENAS os itens de estoque físico (sem ML).
 * Os itens do Fulfillment/ML serão criados automaticamente pelo sync.
 * Rodar via API: POST /api/stock/reset
 */
export const resetStockToReality = mutation({
  args: { userId: v.string() },
  handler: async (ctx) => {
    const scope = await requireStockAdminScope(ctx)
    const existingProducts = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()

    for (const p of existingProducts) {
      const movements = await ctx.db
        .query("stockMovements")
        .withIndex("by_organization_product", (q) =>
          q.eq("organizationId", scope.organizationId).eq("productId", p._id),
        )
        .collect()
      for (const m of movements) await ctx.db.delete(m._id)

      const events = await ctx.db
        .query("productKanbanEvents")
        .withIndex("by_organization_product", (q) =>
          q.eq("organizationId", scope.organizationId).eq("productId", p._id),
        )
        .collect()
      for (const e of events) await ctx.db.delete(e._id)

      const kanbanCards = await ctx.db
        .query("stockKanbanCards")
        .withIndex("by_organization_product", (q) =>
          q.eq("organizationId", scope.organizationId).eq("productId", p._id),
        )
        .collect()
      for (const card of kanbanCards) await ctx.db.delete(card._id)

      await assertNotMigrated(ctx, p._id)
      await ctx.db.delete(p._id)
    }

    const now = Date.now()
    const today = new Date().toISOString().slice(0, 10)

    type StockEntry = {
      name: string
      sku: string
      quantity: number
      unitCost: number
      kanbanStatus: "in_stock"
      category: string
    }

    const physicalStock: StockEntry[] = [
      {
        name: "Cafeteira Britânia Jarra De aço 1.2 Litros Inox 127v",
        sku: "30CAFE12",
        quantity: 2,
        unitCost: 0,
        kanbanStatus: "in_stock",
        category: "Cafeteiras",
      },
      {
        name: "CHALEIRA ELÉTRICA BCH06P BRITANIA 127V",
        sku: "BCH06P",
        quantity: 3,
        unitCost: 0,
        kanbanStatus: "in_stock",
        category: "Chaleiras",
      },
      {
        name: "Philco Soprador Termico PST01 (Inapto para venda)",
        sku: "PST01",
        quantity: 1,
        unitCost: 0,
        kanbanStatus: "in_stock",
        category: "Inaptos",
      },
      {
        name: "VENTILADOR BRITÂNIA ROSA BVT304 127V",
        sku: "VENTILADOROSA",
        quantity: 9,
        unitCost: 101.56,
        kanbanStatus: "in_stock",
        category: "Ventiladores",
      },
      {
        name: "Liquidificador Philco Turbo 1200w Plq1350 Preto 127v (Inapto para venda)",
        sku: "PLQ1350",
        quantity: 1,
        unitCost: 220.09,
        kanbanStatus: "in_stock",
        category: "Inaptos",
      },
      {
        name: "FERRO PHILCO PFV3100AZ NANO CERAMIC 127V",
        sku: "3100AZ",
        quantity: 5,
        unitCost: 131.0,
        kanbanStatus: "in_stock",
        category: "Ferros",
      },
      {
        name: "Panela De Arroz Philco 10 Xicaras PH10P Visor Glass Inox",
        sku: "PH10P110V",
        quantity: 1,
        unitCost: 0,
        kanbanStatus: "in_stock",
        category: "Panelas",
      },
      {
        name: "Passadeira à Vapor Britânia Portátil Turquesa/branco - 110v",
        sku: "PASSAVAPORPHILCO124",
        quantity: 1,
        unitCost: 128.52,
        kanbanStatus: "in_stock",
        category: "Passadeiras",
      },
    ]

    let created = 0
    for (const entry of physicalStock) {
      const productId = await ctx.db.insert("stockProducts", {
        userId: scope.userId,
        organizationId: scope.organizationId,
        createdByUserId: scope.userId,
        name: entry.name,
        sku: entry.sku,
        category: entry.category,
        quantity: entry.quantity,
        minStock: 0,
        unitCost: entry.unitCost,
        kanbanStatus: entry.kanbanStatus,
        createdAt: now,
        updatedAt: now,
      })

      if (entry.quantity > 0) {
        await ctx.db.insert("stockMovements", {
          userId: scope.userId,
          organizationId: scope.organizationId,
          createdByUserId: scope.userId,
          productId,
          type: "in",
          quantity: entry.quantity,
          date: today,
          note: "Reset estoque — dados reais 12/05/2026",
          createdAt: now,
        })
      }

      created += 1
    }

    return { deleted: existingProducts.length, created }
  },
})

// Imported balances are frozen here, adjustments now belong to the operational ledger.
async function assertNotMigrated(ctx: MutationCtx, id: Id<"stockProducts">) {
  const migrated = await ctx.db
    .query("supplyInventory")
    .withIndex("by_legacyId", (q) => q.eq("legacyId", id))
    .first()
  if (migrated) throw new Error("SKU migrado. Faça a alteração em Operação > Estoque.")
}
