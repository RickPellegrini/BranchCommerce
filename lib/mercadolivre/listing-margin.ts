import type { CostDefaults } from "./product-costs"

export type ListingTerms = {
  id: string
  sku?: string | null
  price?: number | null
  currency_id?: string | null
  listing_type_id?: string | null
  category_id?: string | null
  condition?: string | null
  shipping?: {
    mode?: string | null
    logistic_type?: string | null
    free_shipping?: boolean | null
  } | null
  hasVariations?: boolean
}
export type ListingCost = {
  sku?: string | null
  unitCost: number
  validFrom: string
  packaging?: number | null
  taxRate?: number | null
  flexCost?: number | null
}
export type ListingQuote = {
  saleFee: number | null
  shippingCost: number | null
  partial: boolean
}
const amount = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1e10 ? n : null

const cents = (n: unknown) => {
  const value = amount(n)
  return value === null ? null : Math.round(value * 100)
}
const toBRL = (n: number | null) => (n === null ? null : n / 100)

export function quotePath(organizationId: string, row: ListingTerms) {
  if (
    row.hasVariations ||
    row.currency_id !== "BRL" ||
    !amount(row.price) ||
    !/^MLB\d+$/.test(row.id) ||
    !row.category_id ||
    !/^MLB\d+$/.test(row.category_id) ||
    !row.listing_type_id ||
    !["gold_pro", "gold_special"].includes(row.listing_type_id)
  )
    return null
  const params = new URLSearchParams({
    organizationId,
    item_id: row.id,
    price: String(row.price),
    category_id: row.category_id,
    listing_type_id: row.listing_type_id,
  })
  const shipping = row.shipping
  if (shipping?.mode) params.set("shipping_mode", shipping.mode)
  if (shipping?.logistic_type) params.set("logistic_type", shipping.logistic_type)
  if (shipping?.free_shipping != null) params.set("free_shipping", String(shipping.free_shipping))
  if (row.condition && ["new", "used", "not_specified"].includes(row.condition))
    params.set("condition", row.condition)
  // Only the quote for this exact listing is used. No category or weight fallback.
  return "/api/ml/quote?" + params
}

export function readQuote(raw: unknown, organizationId: string): ListingQuote | null {
  if (!raw || typeof raw !== "object" || !("ok" in raw) || raw.ok !== true || !("data" in raw))
    return null
  const data = raw.data as Record<string, unknown> | null
  if (data?.organizationId !== organizationId || data.currency !== "BRL") return null
  return {
    saleFee: amount(data.saleFee),
    shippingCost: data.shippingSource === "item" ? amount(data.shippingCost) : null,
    partial: data.partial !== false,
  }
}

export function currentForListing(row: ListingTerms, cost?: ListingCost | null) {
  if (!cost || row.hasVariations || (cost.sku && cost.sku !== row.sku)) return null
  return cost
}

// Only group offers whose current costs and overrides can be edited together safely.
export function canGroupCosts(
  rows: ListingTerms[],
  byItem: ReadonlyMap<
    string,
    {
      current: ListingCost | null
      legacy: number | null
      reference: number | null
      conflict: boolean
    }
  >,
) {
  const sku = rows[0]?.sku
  if (!sku || rows.length > 100) return false
  const base = byItem.get(rows[0].id)
  return rows.every((row) => {
    if (row.sku !== sku || row.hasVariations) return false
    const item = byItem.get(row.id)
    if (!base || !item || item.conflict) return false
    const next = currentForListing(row, item.current)
    if (item.current && !next) return false
    if (!next || !base.current)
      return (
        !next && !base.current && item.legacy === base.legacy && item.reference === base.reference
      )
    return (
      next.unitCost === base.current.unitCost &&
      (next.packaging ?? null) === (base.current.packaging ?? null) &&
      (next.taxRate ?? null) === (base.current.taxRate ?? null) &&
      (next.flexCost ?? null) === (base.current.flexCost ?? null)
    )
  })
}

// One unit at the listing price. No allocation of company overhead or shipment-specific credits.
export function listingMargin(
  row: ListingTerms,
  cost: ListingCost | null | undefined,
  defaults: CostDefaults | null | undefined,
  quote: ListingQuote | null | undefined,
  target: number,
) {
  const current = currentForListing(row, cost)
  const price = row.currency_id === "BRL" && !row.hasVariations ? cents(row.price) : null
  const logistics = row.shipping?.logistic_type
  const flex = logistics === "self_service" || logistics === "turbo"
  const purchase = cents(current?.unitCost)
  const packaging = cents(
    current?.packaging ??
      (logistics === "fulfillment"
        ? defaults?.packagingFull
        : logistics
          ? defaults?.packaging
          : null),
  )
  const rate = amount(current?.taxRate ?? defaults?.taxRate)
  const tax =
    price != null && rate != null && rate <= 100
      ? Math.round((price * Math.round(rate * 100)) / 10000)
      : null
  // The marketplace tariff already includes any fixed fee.
  const fee = cents(quote?.saleFee)
  const shipping = flex
    ? cents(current?.flexCost ?? defaults?.flexCost)
    : row.shipping?.free_shipping != null && logistics && row.shipping.mode
      ? cents(quote?.shippingCost)
      : null
  const amounts = [purchase, packaging, tax, fee, shipping]
  const known = amounts.filter((n) => n !== null)
  const subtotal = known.length ? known.reduce((sum, n) => sum + n, 0) : null
  const total = amounts.length === known.length ? subtotal : null
  const net = price && total != null ? price - total : null
  const margin = net != null && price ? Math.round((net * 10000) / price) / 100 : null
  // The threshold compares cents and basis points before any display rounding.
  const belowTarget = net != null && price != null && net * 10000 < price * Math.round(target * 100)
  const roundedUpToLimit =
    margin !== null && net !== null && (net < 0 ? margin === 0 : belowTarget && margin === target)
  return {
    roundedUpToLimit,
    purchase: toBRL(purchase),
    customPackaging: current?.packaging != null,
    packaging: toBRL(packaging),
    tax: toBRL(tax),
    rate,
    fee: toBRL(fee),
    shipping: toBRL(shipping),
    flex,
    subtotal: toBRL(subtotal),
    total: toBRL(total),
    net: toBRL(net),
    margin,
    status:
      margin === null ? "pending" : net !== null && net < 0 ? "loss" : belowTarget ? "low" : "ok",
  } as const
}

// The queue belongs to one mounted listings view. No credentials or quotations are cached.
export function createQuoteQueue() {
  const waiting: (() => void)[] = []
  let running = 0
  function next() {
    while (running < 3 && waiting.length) waiting.shift()?.()
  }
  return (signal: AbortSignal, job: () => Promise<void>) => {
    waiting.push(() => {
      if (signal.aborted) return
      running++
      void job().finally(() => {
        running--
        next()
      })
    })
    next()
  }
}
