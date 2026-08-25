import type {
  FullAnalysis,
  MlItemFull,
  MlProduct,
  MlUserProductFamily,
  MlUserProduct,
  CatalogCompetitor,
  CompetitorEntry,
  AnalysisDataSource,
  AnalysisDataSourceKey,
  AnalysisDataSourceStatus,
  AnalysisStatus,
} from "@/features/product-analysis/domain/types"
import { createAnalysisLogger } from "@/features/product-analysis/infra/logger"
import {
  getItem,
  getProduct,
  getUserProduct,
  getUserProductFamily,
  getUserItemsByUserProduct,
  getAllProductItems,
  getSellersBatch,
  getItemsReferenceStockBatch,
  getCompetitorVisits,
  getPriceToWin,
  getVisitsBatch,
  MlUpstreamError,
} from "@/features/product-analysis/infra/ml-api"
import { dateRange } from "@/features/product-analysis/utils/dates"
import {
  classifyMercadoLivreAnalysisId,
  extractMercadoLivreAnalysisId,
  normalizeMercadoLivreAnalysisId,
} from "@/features/product-analysis/utils/analysis-id"
import { buildCatalogSection } from "@/features/product-analysis/application/build-catalog-section"
import { aggregateCompetitors } from "@/features/product-analysis/application/aggregate-competitors"

// ─── Types ──────────────────────────────────────────────────────────

type ResolveResult =
  | {
      type: "catalog_product"
      catalogProductId: string
      listings: CatalogCompetitor[]
      product: MlProduct
    }
  | {
      type: "item"
      item: MlItemFull
    }

type RecordSource = (
  key: AnalysisDataSourceKey,
  status: AnalysisDataSourceStatus,
  patch?: Partial<Omit<AnalysisDataSource, "key" | "label" | "kind" | "status">>,
) => void

const SOURCE_DEFS: Record<
  AnalysisDataSourceKey,
  Pick<AnalysisDataSource, "key" | "label" | "kind" | "status" | "used">
> = {
  catalog_product_items: {
    key: "catalog_product_items",
    label: "Concorrentes do catalogo",
    kind: "mercadolivre_api",
    status: "skipped",
    used: false,
  },
  catalog_product: {
    key: "catalog_product",
    label: "Produto de catalogo",
    kind: "mercadolivre_api",
    status: "skipped",
    used: false,
  },
  user_product: {
    key: "user_product",
    label: "User Product",
    kind: "mercadolivre_api",
    status: "skipped",
    used: false,
  },
  item: {
    key: "item",
    label: "Anuncio principal",
    kind: "mercadolivre_api",
    status: "skipped",
    used: false,
  },
  competitor_sellers: {
    key: "competitor_sellers",
    label: "Dados dos vendedores",
    kind: "mercadolivre_api",
    status: "skipped",
    used: false,
  },
  competitor_visits: {
    key: "competitor_visits",
    label: "Visitas dos concorrentes",
    kind: "mercadolivre_api",
    status: "skipped",
    used: false,
  },
  price_to_win: {
    key: "price_to_win",
    label: "Price to Win / Buy Box",
    kind: "mercadolivre_api",
    status: "skipped",
    used: false,
  },
  own_visits_7d: {
    key: "own_visits_7d",
    label: "Visitas do anuncio 7d",
    kind: "mercadolivre_api",
    status: "skipped",
    used: false,
  },
  own_visits_30d: {
    key: "own_visits_30d",
    label: "Visitas do anuncio 30d",
    kind: "mercadolivre_api",
    status: "skipped",
    used: false,
  },
  reference_stock: {
    key: "reference_stock",
    label: "Estoque referencial API",
    kind: "mercadolivre_api",
    status: "skipped",
    used: false,
  },
  computed_summary: {
    key: "computed_summary",
    label: "Resumo calculado",
    kind: "computed",
    status: "skipped",
    used: false,
  },
}

const SOURCE_ORDER = Object.keys(SOURCE_DEFS) as AnalysisDataSourceKey[]

function createDataSourceRecorder() {
  const sources = new Map<AnalysisDataSourceKey, AnalysisDataSource>()
  const record: RecordSource = (key, status, patch = {}) => {
    const previous = sources.get(key)
    sources.set(key, {
      ...SOURCE_DEFS[key],
      ...previous,
      ...patch,
      status,
    })
  }
  const list = () => SOURCE_ORDER.map((key) => sources.get(key) ?? SOURCE_DEFS[key])
  return { record, list }
}

function sourceError(err: unknown): string {
  if (err instanceof MlUpstreamError) {
    return `ML ${err.mlStatus}: ${err.bodyText.slice(0, 180)}`
  }
  return err instanceof Error ? err.message : String(err)
}

function itemPermalinkFromId(itemId: string): string {
  const normalizedId = itemId.replace(/^(MLB)(\d+)$/i, "$1-$2")
  return `https://produto.mercadolivre.com.br/${normalizedId}`
}

function catalogPermalinkFromId(productId: string): string {
  return `https://www.mercadolivre.com.br/p/${productId}`
}

function validMlPermalink(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    const host = url.hostname.replace(/^www\./, "")
    if (host === "mercadolivre.com.br" || host.endsWith(".mercadolivre.com.br")) {
      return url.toString()
    }
  } catch {
    return null
  }
  return null
}

function deriveAnalysisStatus(params: {
  catalogProductId: string | null
  competitorsCount: number
  sources: AnalysisDataSource[]
}): AnalysisStatus {
  if (!params.catalogProductId) return "not_catalog"
  if (params.competitorsCount === 0) return "no_competitors"

  const relevantKeys = new Set<AnalysisDataSourceKey>([
    "competitor_sellers",
    "competitor_visits",
    "price_to_win",
    "own_visits_7d",
    "own_visits_30d",
    "reference_stock",
  ])
  const hasPartialSource = params.sources.some(
    (source) =>
      relevantKeys.has(source.key) && source.status !== "success" && source.status !== "skipped",
  )
  return hasPartialSource ? "partial" : "success"
}

// ─── Synthesize MlItemFull from product + first listing ─────────────
// Used when /items/{id} is blocked (third-party items).
// Combines /products/{id} metadata with /products/{id}/items first listing.

function synthesizeItem(product: MlProduct, firstListing: CatalogCompetitor): MlItemFull {
  const firstPic = product.pictures?.[0]
  const thumbnailUrl = firstPic ? firstPic.url.replace("-F.jpg", "-I.jpg") : ""

  return {
    id: firstListing.item_id,
    title: product.name,
    site_id: firstListing.site_id ?? "MLB",
    category_id: firstListing.category_id ?? "",
    domain_id: product.domain_id,
    price: firstListing.price,
    original_price: firstListing.original_price ?? null,
    currency_id: firstListing.currency_id ?? "BRL",
    available_quantity: null,
    sold_quantity: null,
    listing_type_id: firstListing.listing_type_id ?? "gold_special",
    condition: firstListing.condition ?? "new",
    permalink: validMlPermalink(product.permalink) ?? catalogPermalinkFromId(product.id),
    thumbnail: thumbnailUrl,
    pictures: (product.pictures ?? []).map((p) => ({
      id: p.id,
      url: p.url,
      secure_url: p.url.replace("http://", "https://"),
    })),
    attributes: (product.attributes ?? []).map((a) => ({
      id: a.id,
      name: a.name,
      value_id: a.value_id ?? null,
      value_name: a.value_name ?? null,
      values: a.values,
    })),
    tags: firstListing.tags ?? [],
    catalog_product_id: product.id,
    seller_id: firstListing.seller_id,
    official_store_id: firstListing.official_store_id ?? null,
    status: "active",
    date_created: product.date_created ?? undefined,
    shipping: {
      logistic_type: firstListing.shipping?.logistic_type,
      free_shipping: firstListing.shipping?.free_shipping,
      mode: firstListing.shipping?.mode,
      tags: firstListing.shipping?.tags,
    },
    seller_address: {
      city: firstListing.seller_address?.city,
      state: firstListing.seller_address?.state,
    },
    catalog_listing: true,
  }
}

// ─── Step 1: Catalog-first resolution ───────────────────────────────

function uniqueStrings(values: Array<string | null | undefined>) {
  return [...new Set(values.filter((value): value is string => Boolean(value)))]
}

function collectStringValuesByKey(value: unknown, keyPattern: RegExp): string[] {
  const found: string[] = []

  function visit(node: unknown, parentKey = "") {
    if (typeof node === "string") {
      if (keyPattern.test(parentKey)) found.push(node)
      return
    }
    if (!node || typeof node !== "object") return

    if (Array.isArray(node)) {
      for (const item of node) visit(item, parentKey)
      return
    }

    for (const [key, child] of Object.entries(node)) {
      if (typeof child === "string") {
        if (keyPattern.test(key) || keyPattern.test(parentKey)) found.push(child)
        continue
      }
      visit(child, key)
    }
  }

  visit(value)
  return found
}

function collectAnalysisIds(value: unknown) {
  const found: string[] = []

  function visit(node: unknown) {
    if (typeof node === "string") {
      const normalized = extractMercadoLivreAnalysisId(node)
      if (normalized) found.push(normalized)
      return
    }
    if (!node || typeof node !== "object") return

    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }

    for (const child of Object.values(node)) {
      visit(child)
    }
  }

  visit(value)
  return uniqueStrings(found)
}

function isLikelyItemId(value: string) {
  return classifyMercadoLivreAnalysisId(value) === "item" && value.replace(/\D/g, "").length >= 8
}

function extractUserProductCatalogCandidates(userProduct: MlUserProduct | MlUserProductFamily) {
  const directCatalogId =
    "catalog_product_id" in userProduct && typeof userProduct.catalog_product_id === "string"
      ? userProduct.catalog_product_id
      : undefined

  return uniqueStrings([
    directCatalogId,
    ...collectStringValuesByKey(userProduct, /catalog.*product.*id|catalog_product_id/i),
    ...collectAnalysisIds(userProduct).filter(
      (value) => classifyMercadoLivreAnalysisId(value) === "catalog_product",
    ),
  ])
    .map((value) => normalizeMercadoLivreAnalysisId(value))
    .filter(
      (value): value is string => classifyMercadoLivreAnalysisId(value ?? "") === "catalog_product",
    )
}

function extractUserProductItemCandidates(userProduct: MlUserProduct | MlUserProductFamily) {
  const directItems =
    "items" in userProduct && Array.isArray(userProduct.items)
      ? userProduct.items.flatMap((item) => [item.id, item.item_id])
      : []

  return uniqueStrings([
    ...directItems,
    ...collectStringValuesByKey(userProduct, /^item_id$|^item_ids$|marketplace_items|^items$/i),
    ...collectAnalysisIds(userProduct).filter(isLikelyItemId),
  ])
    .map((value) => normalizeMercadoLivreAnalysisId(value))
    .filter((value): value is string => {
      if (!value) return false
      return isLikelyItemId(value)
    })
}

function extractNestedUserProductCandidates(
  value: MlUserProduct | MlUserProductFamily,
  currentId: string,
) {
  return collectAnalysisIds(value).filter(
    (candidate) =>
      classifyMercadoLivreAnalysisId(candidate) === "user_product" && candidate !== currentId,
  )
}

function extractUserProductSellerId(userProduct: MlUserProduct) {
  const sellerId = Number(userProduct.seller_id ?? userProduct.user_id)
  return Number.isFinite(sellerId) && sellerId > 0 ? sellerId : null
}

async function resolveId(
  rawId: string,
  token: string,
  logger: ReturnType<typeof createAnalysisLogger>,
  recordSource: RecordSource,
): Promise<ResolveResult> {
  const normalizedId = normalizeMercadoLivreAnalysisId(rawId) ?? rawId
  const idKind = classifyMercadoLivreAnalysisId(normalizedId)

  async function tryResolveCatalogProduct(catalogProductId: string): Promise<ResolveResult | null> {
    logger.log("resolve:A", `GET /products/${catalogProductId}/items (with token)`)
    const catalogT0 = Date.now()
    try {
      const [itemsRes, product] = await Promise.all([
        getAllProductItems(catalogProductId, token),
        getProduct(catalogProductId, token),
      ])
      const listings = itemsRes ?? []
      recordSource("catalog_product_items", listings.length > 0 ? "success" : "unavailable", {
        endpoint: `/products/${catalogProductId}/items`,
        count: listings.length,
        used: listings.length > 0,
        durationMs: Date.now() - catalogT0,
        detail: listings.length > 0 ? "Catalogo resolvido com anuncios." : "Catalogo sem anuncios.",
      })
      recordSource("catalog_product", "success", {
        endpoint: `/products/${catalogProductId}`,
        used: listings.length > 0,
        durationMs: Date.now() - catalogT0,
        detail: product.name,
      })

      if (listings.length > 0) {
        logger.log(
          "resolve:A",
          `✓ CATALOG_RESOLVED — "${product.name}", ${listings.length} listings`,
        )
        return {
          type: "catalog_product",
          catalogProductId,
          listings,
          product,
        }
      }
      logger.log("resolve:A", `✗ 0 listings — not a valid catalog`)
    } catch (err: unknown) {
      recordSource("catalog_product_items", "failed", {
        endpoint: `/products/${catalogProductId}/items`,
        used: false,
        durationMs: Date.now() - catalogT0,
        error: sourceError(err),
      })
      recordSource("catalog_product", "failed", {
        endpoint: `/products/${catalogProductId}`,
        used: false,
        durationMs: Date.now() - catalogT0,
        error: sourceError(err),
      })
      if (err instanceof MlUpstreamError) {
        logger.log("resolve:A", `✗ ML ${err.mlStatus} — not a catalog_product_id`)
      } else {
        logger.log("resolve:A", `✗ ${String(err)}`)
      }
    }
    return null
  }

  async function tryResolveItem(itemId: string): Promise<ResolveResult | null> {
    logger.log("resolve:B", `GET /items/${itemId} (with token)`)
    const itemT0 = Date.now()
    try {
      const item = await getItem(itemId, token)
      recordSource("item", "success", {
        endpoint: `/items/${itemId}`,
        used: true,
        durationMs: Date.now() - itemT0,
        detail: item.title,
      })
      logger.log(
        "resolve:B",
        `✓ ITEM_RESOLVED — "${item.title}" (catalog=${item.catalog_product_id ?? "none"})`,
      )
      return { type: "item", item }
    } catch (err: unknown) {
      recordSource("item", "failed", {
        endpoint: `/items/${itemId}`,
        used: false,
        durationMs: Date.now() - itemT0,
        error: sourceError(err),
      })
      if (err instanceof MlUpstreamError) {
        logger.log("resolve:B", `✗ ML ${err.mlStatus}: ${err.bodyText.slice(0, 200)}`)
      } else {
        logger.log("resolve:B", `✗ ${String(err)}`)
      }
    }
    return null
  }

  if (idKind === "user_product") {
    logger.log("resolve:UP", `GET /user-products/${normalizedId} (with token)`)
    const userProductT0 = Date.now()
    try {
      const userProduct = await getUserProduct(normalizedId, token)
      recordSource("user_product", "success", {
        endpoint: `/user-products/${normalizedId}`,
        used: true,
        durationMs: Date.now() - userProductT0,
        detail: userProduct.family_id
          ? `family ${userProduct.family_id}`
          : "User Product resolvido.",
      })

      let family: MlUserProductFamily | null = null
      const familyId = typeof userProduct.family_id === "string" ? userProduct.family_id : null
      if (familyId) {
        const siteId = typeof userProduct.site_id === "string" ? userProduct.site_id : "MLB"
        logger.log("resolve:UP", `GET /sites/${siteId}/user-products-families/${familyId}`)
        family = await getUserProductFamily(siteId, familyId, token).catch((err: unknown) => {
          logger.log("resolve:UP", `family failed: ${sourceError(err)}`)
          return null
        })
      }

      const relatedUserProducts = uniqueStrings([
        ...extractNestedUserProductCandidates(userProduct, normalizedId),
        ...(family ? extractNestedUserProductCandidates(family, normalizedId) : []),
      ]).slice(0, 5)

      const relatedUserProductPayloads = (
        await Promise.allSettled(
          relatedUserProducts.map((candidateId) => getUserProduct(candidateId, token)),
        )
      )
        .filter(
          (result): result is PromiseFulfilledResult<MlUserProduct> =>
            result.status === "fulfilled",
        )
        .map((result) => result.value)

      const catalogCandidates = uniqueStrings([
        ...extractUserProductCatalogCandidates(userProduct),
        ...(family ? extractUserProductCatalogCandidates(family) : []),
        ...relatedUserProductPayloads.flatMap((payload) =>
          extractUserProductCatalogCandidates(payload),
        ),
      ])
      for (const catalogProductId of catalogCandidates) {
        const resolved = await tryResolveCatalogProduct(catalogProductId)
        if (resolved) return resolved
      }

      const sellerId = extractUserProductSellerId(userProduct)
      const itemCandidatesFromSearch =
        sellerId === null
          ? []
          : await getUserItemsByUserProduct(sellerId, normalizedId, token)
              .then((response) => response.results ?? [])
              .catch((err: unknown) => {
                logger.log("resolve:UP", `items/search failed: ${sourceError(err)}`)
                return []
              })

      const itemCandidates = uniqueStrings([
        ...extractUserProductItemCandidates(userProduct),
        ...(family ? extractUserProductItemCandidates(family) : []),
        ...relatedUserProductPayloads.flatMap((payload) =>
          extractUserProductItemCandidates(payload),
        ),
        ...itemCandidatesFromSearch,
      ])

      for (const itemId of itemCandidates) {
        const normalizedItemId = normalizeMercadoLivreAnalysisId(itemId)
        if (!normalizedItemId || classifyMercadoLivreAnalysisId(normalizedItemId) !== "item") {
          continue
        }
        const resolved = await tryResolveItem(normalizedItemId)
        if (resolved) return resolved
      }

      logger.log(
        "resolve:UP",
        `✗ MLBU resolved but no usable catalog/item candidate was found (${catalogCandidates.length} catalog, ${itemCandidates.length} item).`,
      )
    } catch (err: unknown) {
      recordSource("user_product", "failed", {
        endpoint: `/user-products/${normalizedId}`,
        used: false,
        durationMs: Date.now() - userProductT0,
        error: sourceError(err),
      })
      logger.log("resolve:UP", `✗ ${sourceError(err)}`)
    }
  }

  const catalogResolved = await tryResolveCatalogProduct(normalizedId)
  if (catalogResolved) return catalogResolved

  const itemResolved = await tryResolveItem(normalizedId)
  if (itemResolved) return itemResolved

  throw new Error("UNRESOLVABLE_ID: ID nao encontrado nem como user product, catalogo ou item.")
}

// ─── Competitor mapping ─────────────────────────────────────────────

function catalogListingToCompetitor(c: CatalogCompetitor): CompetitorEntry {
  const city = c.seller_address?.city?.name
  const state = c.seller_address?.state?.name
  return {
    itemId: c.item_id,
    sellerId: c.seller_id,
    price: c.price,
    originalPrice: c.original_price ?? null,
    condition: c.condition ?? null,
    listingType: c.listing_type_id ?? null,
    officialStore: c.official_store_id != null && c.official_store_id > 0,
    freeShipping: !!c.shipping?.free_shipping,
    shippingMode: c.shipping?.mode ?? null,
    logisticType: c.shipping?.logistic_type ?? null,
    tier: c.tier ?? null,
    warranty: c.warranty ?? null,
    location: [city, state].filter(Boolean).join(", ") || null,
    tags: c.tags ?? [],
    title: null,
    sellerNickname: null,
    sellerPowerStatus: null,
    sellerRepLevel: null,
    sellerTotalTransactions: null,
    sellerPermalink: null,
    thumbnail: null,
    permalink: itemPermalinkFromId(c.item_id),
    visits30d: null,
    visitsShare: null,
    referenceStock: null,
    referenceStockLabel: null,
    referenceStockSource: null,
  }
}

function referenceStockLabel(value: number | null): string | null {
  if (value == null) return null
  if (value === 1) return "1-50"
  if (value === 50) return "51-100"
  if (value === 100) return "101-150"
  if (value === 150) return "151-200"
  if (value === 200) return "201-250"
  if (value === 250) return "251-500"
  if (value === 500) return "501-5000"
  if (value === 5000) return "5001-50000"
  if (value === 50000) return "50001-99999"
  return String(value)
}

// ─── Main orchestration ─────────────────────────────────────────────

export async function getProductAnalysis(token: string, receivedId: string): Promise<FullAnalysis> {
  const logger = createAnalysisLogger()
  const dataSources = createDataSourceRecorder()
  logger.log("start", `receivedId=${receivedId}`)
  const t0 = Date.now()

  const resolved = await resolveId(receivedId, token, logger, dataSources.record)

  let item: MlItemFull
  let catalogProductId: string | null
  let allListings: CatalogCompetitor[] = []

  if (resolved.type === "catalog_product") {
    allListings = resolved.listings
    catalogProductId = resolved.catalogProductId
    item = synthesizeItem(resolved.product, resolved.listings[0])
    logger.log(
      "resolve",
      `resolvedType=catalog_product, catalogProductId=${catalogProductId}, ` +
        `representativeItem=${item.id}, totalListings=${allListings.length}`,
    )
  } else {
    item = resolved.item
    catalogProductId = item.catalog_product_id ?? null
    logger.log("resolve", `resolvedType=item, itemId=${item.id}`)

    // If the item belongs to a catalog, fetch competitors
    if (catalogProductId) {
      logger.log("discover", `Item has catalog_product_id=${catalogProductId}, fetching listings`)
      const discoverT0 = Date.now()
      try {
        const res = await getAllProductItems(catalogProductId, token)
        allListings = res ?? []
        dataSources.record(
          "catalog_product_items",
          allListings.length > 0 ? "success" : "unavailable",
          {
            endpoint: `/products/${catalogProductId}/items`,
            count: allListings.length,
            used: allListings.length > 0,
            durationMs: Date.now() - discoverT0,
            detail:
              allListings.length > 0
                ? "Anuncios do catalogo carregados."
                : "Catalogo sem anuncios retornados.",
          },
        )
        logger.log("discover", `✓ ${allListings.length} listings`)
      } catch (err: unknown) {
        const detail = err instanceof MlUpstreamError ? `ML ${err.mlStatus}` : String(err)
        dataSources.record("catalog_product_items", "failed", {
          endpoint: `/products/${catalogProductId}/items`,
          used: false,
          durationMs: Date.now() - discoverT0,
          error: sourceError(err),
        })
        logger.log("discover", `✗ ${detail} — continuing without competitors`)
      }
    } else {
      dataSources.record("catalog_product_items", "skipped", {
        used: false,
        detail: "Anuncio sem catalog_product_id.",
      })
    }
  }

  // Build competitors from catalog listings
  const competitors = allListings
    .filter((c) => c.item_id !== item.id)
    .map(catalogListingToCompetitor)

  logger.log("competitors", `total=${allListings.length}, afterExcludingSelf=${competitors.length}`)

  // Enrich everything in a single parallel wave using ML API only.
  const uniqueSellerIds = [...new Set(competitors.map((c) => c.sellerId))]
  const competitorItemIds = competitors.map((c) => c.itemId)
  const range7 = dateRange(7)
  const range30 = dateRange(30)
  logger.log(
    "enrich",
    `Fetching ${uniqueSellerIds.length} sellers + ${competitorItemIds.length} visits + reference stock + ptw + own visits`,
  )
  const enrichT0 = Date.now()

  const [sellersResult, visitsResult, stockResult, ptwResult, visits7Result, visits30Result] =
    await Promise.allSettled([
      getSellersBatch(token, uniqueSellerIds),
      getCompetitorVisits(token, competitorItemIds),
      getItemsReferenceStockBatch(token, competitorItemIds),
      getPriceToWin(token, item.id),
      getVisitsBatch(token, [item.id], range7.from, range7.to).then((m) => m.get(item.id) ?? null),
      getVisitsBatch(token, [item.id], range30.from, range30.to).then(
        (m) => m.get(item.id) ?? null,
      ),
    ])

  const sellersMap =
    sellersResult.status === "fulfilled"
      ? sellersResult.value
      : new Map<number, import("@/features/product-analysis/domain/types").MlSeller>()
  const visitsMap =
    visitsResult.status === "fulfilled" ? visitsResult.value : new Map<string, number>()
  const referenceStockMap =
    stockResult.status === "fulfilled"
      ? stockResult.value
      : new Map<
          string,
          {
            availableQuantity: number | null
            soldQuantity: number | null
            permalink: string | null
          }
        >()
  const ptw = ptwResult.status === "fulfilled" ? ptwResult.value : null
  const visits7 = visits7Result.status === "fulfilled" ? visits7Result.value : null
  const visits30 = visits30Result.status === "fulfilled" ? visits30Result.value : null

  if (uniqueSellerIds.length === 0) {
    dataSources.record("competitor_sellers", "skipped", {
      used: false,
      detail: "Sem concorrentes para enriquecer.",
    })
  } else if (sellersResult.status === "fulfilled") {
    dataSources.record(
      "competitor_sellers",
      sellersMap.size === uniqueSellerIds.length
        ? "success"
        : sellersMap.size > 0
          ? "partial"
          : "unavailable",
      {
        endpoint: `/users?ids=...`,
        count: sellersMap.size,
        used: sellersMap.size > 0,
        durationMs: Date.now() - enrichT0,
        detail: `${sellersMap.size}/${uniqueSellerIds.length} vendedores carregados.`,
      },
    )
  } else {
    dataSources.record("competitor_sellers", "failed", {
      endpoint: `/users?ids=...`,
      used: false,
      durationMs: Date.now() - enrichT0,
      error: sourceError(sellersResult.reason),
    })
  }

  if (competitorItemIds.length === 0) {
    dataSources.record("competitor_visits", "skipped", {
      used: false,
      detail: "Sem concorrentes para buscar visitas.",
    })
  } else if (visitsResult.status === "fulfilled") {
    dataSources.record(
      "competitor_visits",
      visitsMap.size === competitorItemIds.length
        ? "success"
        : visitsMap.size > 0
          ? "partial"
          : "unavailable",
      {
        endpoint: `/items/{id}/visits/time_window`,
        count: visitsMap.size,
        used: visitsMap.size > 0,
        durationMs: Date.now() - enrichT0,
        detail: `${visitsMap.size}/${competitorItemIds.length} visitas carregadas.`,
      },
    )
  } else {
    dataSources.record("competitor_visits", "failed", {
      endpoint: `/items/{id}/visits/time_window`,
      used: false,
      durationMs: Date.now() - enrichT0,
      error: sourceError(visitsResult.reason),
    })
  }

  if (ptwResult.status === "fulfilled") {
    dataSources.record(
      ptw ? (ptw.winner?.item_id ? "price_to_win" : "price_to_win") : "price_to_win",
      ptw ? "success" : "unavailable",
      {
        endpoint: `/items/${item.id}/price_to_win?version=v2`,
        used: !!ptw,
        durationMs: Date.now() - enrichT0,
        detail: ptw
          ? ptw.winner?.item_id
            ? "Buy Box confirmado pela API."
            : "Price to Win retornou sem vencedor confirmado."
          : "Price to Win indisponivel.",
      },
    )
  } else {
    dataSources.record("price_to_win", "failed", {
      endpoint: `/items/${item.id}/price_to_win?version=v2`,
      used: false,
      durationMs: Date.now() - enrichT0,
      error: sourceError(ptwResult.reason),
    })
  }

  dataSources.record(
    "own_visits_7d",
    visits7Result.status === "rejected" ? "failed" : visits7 != null ? "success" : "unavailable",
    {
      endpoint: `/items/visits`,
      count: visits7 != null ? 1 : 0,
      used: visits7 != null,
      durationMs: Date.now() - enrichT0,
      detail:
        visits7 != null ? `${visits7} visitas nos ultimos 7 dias.` : "Visitas 7d indisponiveis.",
      error: visits7Result.status === "rejected" ? sourceError(visits7Result.reason) : undefined,
    },
  )
  dataSources.record(
    "own_visits_30d",
    visits30Result.status === "rejected" ? "failed" : visits30 != null ? "success" : "unavailable",
    {
      endpoint: `/items/visits`,
      count: visits30 != null ? 1 : 0,
      used: visits30 != null,
      durationMs: Date.now() - enrichT0,
      detail:
        visits30 != null
          ? `${visits30} visitas nos ultimos 30 dias.`
          : "Visitas 30d indisponiveis.",
      error: visits30Result.status === "rejected" ? sourceError(visits30Result.reason) : undefined,
    },
  )

  const totalVisits = Array.from(visitsMap.values()).reduce((a, b) => a + b, 0)

  for (const comp of competitors) {
    const seller = sellersMap.get(comp.sellerId)
    if (seller) {
      comp.sellerNickname = seller.nickname
      comp.sellerPowerStatus = seller.seller_reputation?.power_seller_status ?? null
      comp.sellerRepLevel = seller.seller_reputation?.level_id ?? null
      comp.sellerTotalTransactions = seller.seller_reputation?.transactions?.total ?? null
      comp.sellerPermalink = seller.permalink ?? null
      if (!comp.location && seller.address) {
        const city = seller.address.city
        const state = seller.address.state?.replace("BR-", "")
        comp.location = [city, state].filter(Boolean).join(", ") || null
      }
    }
    const v = visitsMap.get(comp.itemId)
    if (v != null) {
      comp.visits30d = v
      comp.visitsShare = totalVisits > 0 ? (v / totalVisits) * 100 : 0
    }
    const referenceStock = referenceStockMap.get(comp.itemId)
    if (referenceStock) {
      comp.referenceStock = referenceStock.availableQuantity
      comp.referenceStockLabel = referenceStockLabel(referenceStock.availableQuantity)
      comp.referenceStockSource = referenceStock.availableQuantity != null ? "ml_api" : null
      const apiPermalink = validMlPermalink(referenceStock.permalink)
      if (apiPermalink) {
        comp.permalink = apiPermalink
      }
    }
  }

  const stockHits = Array.from(referenceStockMap.values()).filter(
    (r) => r.availableQuantity != null,
  ).length
  const catalogMs = Date.now() - enrichT0
  if (competitorItemIds.length === 0) {
    dataSources.record("reference_stock", "skipped", {
      used: false,
      detail: "Sem concorrentes para buscar estoque.",
    })
  } else if (stockResult.status === "rejected") {
    dataSources.record("reference_stock", "failed", {
      endpoint: `/items?ids=...&attributes=id,available_quantity,sold_quantity`,
      used: false,
      durationMs: catalogMs,
      error: sourceError(stockResult.reason),
    })
  } else {
    dataSources.record(
      "reference_stock",
      stockHits === competitorItemIds.length
        ? "success"
        : stockHits > 0
          ? "partial"
          : "unavailable",
      {
        endpoint: `/items?ids=...&attributes=id,available_quantity,sold_quantity`,
        count: stockHits,
        used: stockHits > 0,
        durationMs: catalogMs,
        detail: `Estoque referencial encontrado em ${stockHits}/${competitorItemIds.length} anuncios.`,
      },
    )
  }
  logger.log(
    "enrich",
    `✓ ${sellersMap.size} sellers, ${visitsMap.size} visits (total=${totalVisits}), referenceStock=${stockHits}/${competitorItemIds.length}, ptw=${ptw?.status ?? "N/A"}, visits7d=${visits7}, visits30d=${visits30} in ${catalogMs}ms`,
  )

  const summary = aggregateCompetitors(competitors, item.price)
  dataSources.record("computed_summary", "success", {
    used: true,
    count: competitors.length,
    detail: "Resumo de concorrencia calculado internamente.",
  })
  logger.log(
    "compute",
    `min=${summary.minPrice}, max=${summary.maxPrice}, avg=${summary.avgPrice}, ` +
      `median=${summary.medianPrice}, freeShipping=${summary.freeShippingCount}, ` +
      `fulfillment=${summary.fulfillmentCount}, officialStore=${summary.officialStoreCount}`,
  )

  const catalog = buildCatalogSection(item, visits7, visits30, ptw)
  const totalMs = Date.now() - t0
  const sources = dataSources.list()
  const analysisStatus = deriveAnalysisStatus({
    catalogProductId,
    competitorsCount: competitors.length,
    sources,
  })

  logger.log(
    "done",
    `resolvedType=${resolved.type}, strategy=catalog_product_items, ` +
      `competitors=${competitors.length}, totalTime=${totalMs}ms`,
  )

  return {
    receivedId,
    resolvedInputType: resolved.type,
    primaryItemSource: resolved.type === "catalog_product" ? "synthetic_catalog_item" : "real_item",
    analysisStatus,
    catalog,
    competitors: {
      strategy: "catalog_product_items",
      totalCandidatesRaw: allListings.length,
      totalAfterFilters: competitors.length,
      competitors,
      summary,
      buyBoxWinnerItemId: ptw?.winner?.item_id ?? null,
    },
    dataSources: sources,
    logs: logger.entries,
    fetchedAt: new Date().toISOString(),
    timings: {
      totalMs,
      catalogMs,
      competitorsMs: Date.now() - enrichT0,
    },
  }
}
