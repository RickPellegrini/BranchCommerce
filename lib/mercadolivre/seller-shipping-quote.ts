import { z } from "zod"

const responseSchema = z.object({
  coverage: z.object({
    all_country: z.object({
      list_cost: z.number().finite().nonnegative().nullish(),
      currency_id: z.literal("BRL"),
      billable_weight: z.number().finite().positive().nullish(),
    }),
  }),
})
export type ShippingAttempt = {
  source: "item" | "dimensions"
  status: number | null
  outcome: "quoted" | "unavailable" | "invalid_response" | "failed"
}
export type ShippingQuoteContext = {
  price: number
  listingType: string
  mode?: string | null
  logistics?: string | null
  condition?: string | null
  freeShipping: boolean
  itemId?: string | null
  dimensions?: string | null
}

export async function quoteSellerShipping(
  sellerId: string,
  input: ShippingQuoteContext,
  fetchProvider: (path: string, signal: AbortSignal) => Promise<unknown>,
) {
  const attempts: ShippingAttempt[] = []
  if (input.logistics === "self_service" || input.logistics === "turbo")
    return { cost: null, billableWeight: null, source: null, attempts }
  const contexts: { source: ShippingAttempt["source"]; params: Record<string, string> }[] = []
  if (input.itemId && /^MLB\d+$/.test(input.itemId))
    contexts.push({ source: "item", params: { item_id: input.itemId } })
  if (
    input.dimensions &&
    /^\d+x\d+x\d+,\d+$/.test(input.dimensions) &&
    input.dimensions.split(/[x,]/).every((n) => Number.isSafeInteger(Number(n)) && Number(n) > 0)
  )
    contexts.push({ source: "dimensions", params: { dimensions: input.dimensions } })
  let billableWeight: number | null = null
  for (const context of contexts) {
    const params = new URLSearchParams({
      ...context.params,
      verbose: "true",
      item_price: String(input.price),
      listing_type_id: input.listingType,
      free_shipping: String(input.freeShipping),
      ...(input.mode ? { mode: input.mode } : {}),
      ...(input.logistics ? { logistic_type: input.logistics } : {}),
      ...(input.condition ? { condition: input.condition } : {}),
    })
    try {
      const raw = await fetchProvider(
        `/users/${sellerId}/shipping_options/free?${params}`,
        AbortSignal.timeout(4500),
      )
      const parsed = responseSchema.safeParse(raw)
      if (!parsed.success) {
        attempts.push({ source: context.source, status: null, outcome: "invalid_response" })
        continue
      }
      const data = parsed.data.coverage.all_country
      billableWeight = data.billable_weight ?? billableWeight
      if (data.list_cost != null) {
        attempts.push({ source: context.source, status: null, outcome: "quoted" })
        return { cost: data.list_cost, billableWeight, source: context.source, attempts }
      }
      attempts.push({ source: context.source, status: null, outcome: "unavailable" })
    } catch (error) {
      const status =
        error && typeof error === "object" && "status" in error && typeof error.status === "number"
          ? error.status
          : null
      attempts.push({ source: context.source, status, outcome: "failed" })
    }
  }
  return { cost: null, billableWeight, source: null, attempts }
}
