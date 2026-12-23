import { z } from "zod"
const shippingSchema = z
  .object({
    mode: z.enum(["me1", "me2", "custom"]).nullish().catch(null),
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
function flexEnabled(shipping: Shipping) {
  return shipping?.logistic_type === "self_service" || shipping?.tags?.includes("self_service_in")
}

export function resolveShipping(shipping: Shipping[]) {
  // Flex can coexist with the base delivery service on the very same listing.
  const main =
    shipping.find((s) => s?.logistic_type && s.logistic_type !== "self_service")?.logistic_type ??
    shipping.find((s) => s?.mode === "me1" || s?.mode === "custom")?.mode
  const enabled = shipping.some(flexEnabled)
  const disabled = shipping.some(
    (s) =>
      s?.tags?.includes("self_service_out") ||
      (!flexEnabled(s) && s?.tags?.includes("self_service_available")),
  )
  const flexActive = enabled === disabled ? null : enabled

  return {
    logistics: main ?? (flexActive ? "self_service" : null),
    flexActive,
    ...(!main && !flexActive && shipping.some((s) => s?.mode === "me2") ? { me2: true } : {}),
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
