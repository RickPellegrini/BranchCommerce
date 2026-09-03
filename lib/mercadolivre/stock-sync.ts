import { normalizeMercadoLibreItemId } from "@/lib/mercadolivre/item-id"

export type MlStockSyncItem = {
  id: string
  title: string
  price: number
  available_quantity: number
  status?: string
  seller_id?: number
  seller_custom_field?: string | null
  catalog_product_id?: string | null
  catalog_listing?: boolean
  secure_thumbnail?: string | null
  thumbnail?: string | null
  shipping?: { logistic_type?: string | null } | null
  attributes?: Array<{
    id?: string | null
    value_name?: string | null
  }>
  variations?: Array<{
    id?: number | string
    price?: number
    available_quantity?: number
    seller_custom_field?: string | null
  }>
}

export type StockSyncListing = {
  mlItemId: string
  title: string
  sku?: string
  imageUrl?: string
  availableQuantity: number
  price: number
  logisticType?: string
  status: string
  skipAutoCreate: boolean
}

/** Anuncio classico espelhado de um catalogo - nao vira produto novo no estoque. */
export function isClassicCatalogMirror(
  item: Pick<MlStockSyncItem, "catalog_product_id" | "catalog_listing">,
) {
  return Boolean(item.catalog_product_id) && item.catalog_listing === false
}

function cleanSku(sku?: string | null) {
  const trimmed = sku?.trim()
  return trimmed || undefined
}

function firstVariationSku(item: Pick<MlStockSyncItem, "variations">) {
  const skus = [
    ...new Set((item.variations ?? []).map((variation) => cleanSku(variation.seller_custom_field))),
  ].filter(Boolean)

  return skus.length === 1 ? skus[0] : undefined
}

function attributeSku(item: Pick<MlStockSyncItem, "attributes">) {
  return cleanSku(item.attributes?.find((attribute) => attribute.id === "SELLER_SKU")?.value_name)
}

export function getMlStockSku(
  item: Pick<MlStockSyncItem, "seller_custom_field" | "attributes" | "variations">,
) {
  return cleanSku(item.seller_custom_field) ?? attributeSku(item) ?? firstVariationSku(item)
}

export function getMlAvailableQuantity(
  item: Pick<MlStockSyncItem, "available_quantity" | "variations">,
) {
  if (Number.isFinite(item.available_quantity)) {
    return Math.max(0, Math.floor(item.available_quantity))
  }

  return Math.max(
    0,
    Math.floor(
      (item.variations ?? []).reduce((total, variation) => {
        return (
          total +
          (Number.isFinite(variation.available_quantity) ? (variation.available_quantity ?? 0) : 0)
        )
      }, 0),
    ),
  )
}

export function mapMlItemToStockSyncListing(item: MlStockSyncItem): StockSyncListing {
  const logisticType = item.shipping?.logistic_type?.trim() || undefined

  return {
    mlItemId: normalizeMercadoLibreItemId(item.id),
    title: item.title,
    sku: getMlStockSku(item),
    imageUrl: item.secure_thumbnail ?? item.thumbnail ?? undefined,
    availableQuantity: getMlAvailableQuantity(item),
    price: item.price,
    logisticType,
    status: item.status ?? "active",
    skipAutoCreate: isClassicCatalogMirror(item),
  }
}
