import { z } from "zod"
import { parcelGrams } from "./shipping-reference"
import { packageDimensions, packageAttributes } from "./package-dimensions"

type Provider = (path: string, signal: AbortSignal) => Promise<unknown>
type Candidate = { dimensions: string; grams: number; logistics: string; productId?: string | null }
const allowedLogistics = ["drop_off", "cross_docking", "xd_drop_off", "fulfillment"]
const listing = z.object({
  id: z.string(),
  seller_id: z.union([z.string(), z.number()]),
  category_id: z.string(),
  condition: z.string(),
  title: z.string(),
  catalog_product_id: z.string().nullish(),
  attributes: packageAttributes,
  shipping: z
    .object({ dimensions: z.string().nullish(), logistic_type: z.string().nullish() })
    .nullish(),
})

export const billableGrams = parcelGrams

// Select an actual observed package at the median weight.
// Restrict to the same logistics and report dispersion rather than false precision.
export function representativePackage(rows: Candidate[], requested?: string | null) {
  const eligible = rows.filter(
    (r) => allowedLogistics.includes(r.logistics) && (!requested || r.logistics === requested),
  )
  if (eligible.length < 3) return null
  const groups = new Map<string, Candidate[]>()
  for (const row of eligible) groups.set(row.logistics, [...(groups.get(row.logistics) ?? []), row])
  const group = [...groups.values()].sort((a, b) => b.length - a.length)[0]
  if (group.length < 3) return null
  const sorted = [...group].sort((a, b) => a.grams - b.grams)
  const median = sorted[Math.floor((sorted.length - 1) / 2)]
  const low = sorted[Math.floor((sorted.length - 1) * 0.25)].grams
  const high = sorted[Math.ceil((sorted.length - 1) * 0.75)].grams
  if (high / low > 6) return null
  return {
    dimensions: median.dimensions,
    logistics: median.logistics,
    count: sorted.length,
    confidence: sorted.length >= 5 && high / low <= 2 ? ("medium" as const) : ("low" as const),
  }
}

// Share simultaneous requests across plans only. Never store a price or shipment
// by listing. Resolve the product match separately for each caller.
const inflight = new Map<
  string,
  Promise<{ source: "account" | "marketplace"; rows: Candidate[]; ownRows?: Candidate[] } | null>
>()
export async function categoryPackageEstimate(
  organization: string,
  seller: string,
  category: string,
  logistics: string | null | undefined,
  provider: Provider,
  productId?: string,
) {
  if (
    !/^\d+$/.test(seller) ||
    !/^MLB\d+$/.test(category) ||
    (logistics && !allowedLogistics.includes(logistics))
  )
    return null
  const key = JSON.stringify([organization, seller, category, logistics ?? ""])
  const result =
    inflight.get(key) ??
    (async () => {
      try {
        const signal = AbortSignal.timeout(3200)
        const rows: Candidate[] = []
        const seen = new Set<string>()
        const collect = async (ids: string[], own: boolean) => {
          const unique = [...new Set(ids)].filter((id) => /^MLB\d+$/.test(id))
          // Stable coverage of the page, shared by both plans. Never key a price by MLB.
          const size = Math.min(16, unique.length)
          const selected = Array.from(
            { length: size },
            (_, i) => unique[Math.floor((i * unique.length) / size)],
          )
          if (!selected.length) return
          const raw = await provider(
            `/items?${new URLSearchParams({ ids: selected.join(",") })}`,
            signal,
          )
          if (!Array.isArray(raw)) return
          for (const entry of raw) {
            if (entry?.code !== 200) continue
            const parsed = listing.safeParse(entry.body)
            if (!parsed.success) continue
            const item = parsed.data
            const logistic = item.shipping?.logistic_type
            if (
              !selected.includes(item.id) ||
              (own && String(item.seller_id) !== seller) ||
              item.category_id !== category ||
              item.condition !== "new" ||
              !logistic ||
              !allowedLogistics.includes(logistic)
            )
              continue
            const identity = item.catalog_product_id ?? item.title.trim().toLowerCase()
            if (seen.has(identity)) continue
            const dimensions =
              item.shipping?.dimensions && billableGrams(item.shipping.dimensions)
                ? item.shipping.dimensions
                : packageDimensions(item.attributes)
            const grams = dimensions ? billableGrams(dimensions) : null
            if (!dimensions || grams == null) continue
            seen.add(identity)
            rows.push({
              dimensions,
              grams,
              logistics: logistic,
              productId: item.catalog_product_id,
            })
          }
        }
        // Prefer the connected seller's own packages.
        try {
          const search = z
            .object({ results: z.array(z.string()) })
            .parse(
              await provider(
                `/users/${seller}/items/search?${new URLSearchParams({ category, status: "active", limit: "50" })}`,
                signal,
              ),
            )
          await collect(search.results, true)
        } catch {
          /* Public category search may still be available. */
        }
        const ownEstimate = representativePackage(rows, logistics)
        if (ownEstimate) return { rows, source: "account" as const }
        const ownRows = rows.slice()
        // Public marketplace listings are only used as a lower-confidence proxy.
        try {
          const search = z
            .object({ results: z.array(z.object({ id: z.string() })) })
            .parse(
              await provider(
                `/sites/MLB/search?${new URLSearchParams({ category, condition: "new", limit: "50" })}`,
                signal,
              ),
            )
          rows.length = 0
          seen.clear()
          await collect(
            search.results.map((r) => r.id),
            false,
          )
          return { rows, ownRows, source: "marketplace" as const }
        } catch {
          return { rows: ownRows, source: "account" as const }
        }
      } catch {
        return null
      }
    })()
  if (inflight.size < 200) inflight.set(key, result)
  try {
    const batch = await result
    if (!batch) return null
    if (productId) {
      const match = (r: Candidate) =>
        r.productId === productId && (!logistics || logistics === r.logistics)
      const local = batch.ownRows?.find(match)
      const found = local ?? batch.rows.find(match)
      if (found)
        return {
          dimensions: found.dimensions,
          logistics: found.logistics,
          count: 1,
          confidence: "medium" as const,
          source: local ? ("account" as const) : batch.source,
          sameProduct: true,
        }
    }
    const sample = representativePackage(batch.rows, logistics)
    if (!sample) return null
    return {
      ...sample,
      source: batch.source,
      confidence: batch.source === "account" ? sample.confidence : ("low" as const),
      sameProduct: false,
    }
  } finally {
    if (inflight.get(key) === result) inflight.delete(key)
  }
}
