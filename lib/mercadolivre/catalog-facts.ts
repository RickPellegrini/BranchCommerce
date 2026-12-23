import { z } from "zod"
const shippingSchema = z
  .object({
    mode: z.literal("me1").nullish().catch(null),
    logistic_type: z
      .enum([
        "fulfillment",
        "cross_docking",
        "xd_drop_off",
        "drop_off",
        "self_service",
        "turbo",
        "custom",
      ])
      .nullish()
      .catch(null),
    tags: z.array(z.string()).nullish().catch(null),
  })
  .nullish()
  .catch(null)
export { shippingSchema }
type Shipping = z.infer<typeof shippingSchema>
function flex(shipping: Shipping) {
  const enabled =
    shipping?.logistic_type === "self_service" || shipping?.tags?.includes("self_service_in")
  if (shipping?.tags?.includes("self_service_out")) return enabled ? null : false
  if (enabled) return true
  return shipping?.tags?.includes("self_service_available") ? false : null
}

export function resolveShipping(shipping: Shipping[]) {
  const main =
    shipping.find((s) => s?.logistic_type)?.logistic_type ?? shipping.find((s) => s?.mode)?.mode
  const flags = shipping.map(flex)
  const flexActive = flags.includes(true)
    ? flags.includes(false)
      ? null
      : true
    : flags.includes(false)
      ? false
      : null

  return {
    logistics:
      main === "self_service" && !flexActive
        ? null
        : (main ?? (flexActive ? "self_service" : null)),
    flexActive,
  }
}
export function ownUnits(item: {
  variations?: unknown[] | null
  available_quantity?: number | null
  sold_quantity?: number | null
}) {
  if (item.variations === null || item.variations?.length) return { stock: null, sold: null }
  return {
    stock: item.available_quantity == null ? null : String(item.available_quantity),
    sold: item.sold_quantity ?? null,
  }
}
const check = z.object({
  id: z.string().regex(/^MLB\d{1,18}$/),
  seller_id: z.union([z.string(), z.number().int().positive().safe()]).transform(String),
  site_id: z.literal("MLB"),
  currency_id: z.literal("BRL"),
  price: z.number().finite().positive().multipleOf(0.01),
  catalog_product_id: z.string().regex(/^MLB\d{1,18}$/),
  listing_type_id: z.enum(["gold_special", "gold_pro", "free"]).nullish().catch(null),
  shipping: shippingSchema,
  available_quantity: z.number().int().safe().nonnegative().nullish().catch(null),
  sold_quantity: z.number().int().safe().nonnegative().nullish().catch(null),
  variations: z.array(z.unknown()).optional().nullable().catch(null),
})
// Verify the same authorized, unmodified Items response without another request.
// This sample may include paused listings. It is never returned as a competitor.
export function verifyOwnListing(raw: unknown, sellerId: string) {
  const item = check.safeParse(raw).data
  if (
    !item ||
    !sellerId ||
    item.seller_id !== sellerId ||
    item.id === item.catalog_product_id ||
    item.variations === null ||
    item.variations?.length
  )
    return null
  return {
    price: item.price,
    plan: item.listing_type_id ?? null,
    logistics: resolveShipping([item.shipping]).logistics,
    ...ownUnits(item),
  }
}
