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
const baseMode = (s: Shipping) => (s?.mode === "me1" || s?.mode === "custom" ? s.mode : null)
const baseType = (s: Shipping) =>
  s?.logistic_type && s.logistic_type !== "self_service" ? s.logistic_type : null

// Keep the base dispatch channel separate from Flex. An API contradiction
// must survive serialization so a weaker source cannot silently fill it in.
// https://developers.mercadolivre.com.br/pt-br/publicacao-de-produtos
export function resolveShipping(shipping: Shipping[], summary?: Shipping) {
  const all = [...shipping, summary]
  // Two direct base declarations outrank a possibly stale product summary.
  const direct = shipping.filter((s) => baseType(s) || baseMode(s))
  const base = direct.length >= 2 ? shipping : all
  const services = new Set(
    base.flatMap((s) => [baseMode(s), baseType(s)]).filter((value) => value !== null),
  )
  const main = services.values().next().value
  const me2 = base.some((s) => s?.mode === "me2")
  const exclusive = services.has("me1") || services.has("custom")
  const logisticsConflict = services.size > 1 || (me2 && exclusive)

  const enabled = all.some(
    (s) => s?.logistic_type === "self_service" || s?.tags?.includes("self_service_in"),
  )
  const disabled = all.some(
    (s) => s?.tags?.includes("self_service_out") || s?.tags?.includes("self_service_available"),
  )
  const flexConflict = (enabled && (disabled || exclusive)) || (disabled && services.has("turbo"))
  const flexActive = flexConflict || (!enabled && !disabled) ? null : enabled
  const logistics =
    logisticsConflict || (main === "turbo" && flexConflict)
      ? null
      : (main ?? (flexActive ? "self_service" : null))
  return {
    logistics,
    flexActive,
    ...(logisticsConflict ? { logisticsConflict: true } : {}),
    ...(flexConflict ? { flexConflict: true } : {}),
    ...(!logisticsConflict && !logistics && me2 ? { me2: true } : {}),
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
