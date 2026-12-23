import { z } from "zod"
import { packageDimensions } from "./package-dimensions"

type Provider = (path: string, signal: AbortSignal) => Promise<unknown>
type Candidate = { dimensions: string; grams: number; logistics: string }
const allowedLogistics = ["drop_off", "cross_docking", "xd_drop_off", "fulfillment"]
const listing = z.object({
  id: z.string(),
  seller_id: z.union([z.string(), z.number()]),
  category_id: z.string(),
  condition: z.string(),
  title: z.string(),
  catalog_product_id: z.string().nullish(),
  attributes: z
    .array(
      z.object({
        id: z.string(),
        value_name: z.string().nullish(),
        value_struct: z.object({ number: z.number(), unit: z.string() }).nullish().catch(null),
      }),
    )
    .nullish(),
  shipping: z
    .object({ dimensions: z.string().nullish(), logistic_type: z.string().nullish() })
    .nullish(),
})

export function billableGrams(dimensions: string): number | null {
  if (!/^\d+x\d+x\d+,\d+$/.test(dimensions)) return null
  const [h, w, l, g] = dimensions.split(/[x,]/).map(Number)
  if (![h, w, l, g].every((n) => Number.isSafeInteger(n) && n > 0)) return null
  return Math.max(g, Math.ceil((h * w * l) / 6))
}

// Select an actual observed package near the median in log-weight space.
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
  return {
    dimensions: median.dimensions,
    logistics: median.logistics,
    count: sorted.length,
    confidence: sorted.length >= 5 && high / low <= 2 ? ("medium" as const) : ("low" as const),
  }
}

const cache = new Map<
  string,
  {
    expires: number
    result: Promise<
      | (NonNullable<ReturnType<typeof representativePackage>> & {
          source: "account" | "marketplace"
        })
      | null
    >
  }
>()
export async function categoryPackageEstimate(
  organization: string,
  seller: string,
  category: string,
  logistics: string | null | undefined,
  provider: Provider,
) {
  if (
    !/^\d+$/.test(seller) ||
    !/^MLB\d+$/.test(category) ||
    (logistics && !allowedLogistics.includes(logistics))
  )
    return null
  const key = JSON.stringify([organization, seller, category, logistics ?? ""])
  const cached = cache.get(key)
  if (cached && cached.expires > Date.now()) return cached.result
  const result = (async () => {
    try {
      const signal = AbortSignal.timeout(6000)
      const rows: Candidate[] = []
      const seen = new Set<string>()
      const collect = async (ids: string[], own: boolean) => {
        const unique = [...new Set(ids)].filter((id) => /^MLB\d+$/.test(id))
        // Sample across the available page rather than just the first results.
        for (let i = unique.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1))
          ;[unique[i], unique[j]] = [unique[j], unique[i]]
        }
        const selected = unique.slice(0, 16)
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
          rows.push({ dimensions, grams, logistics: logistic })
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
      if (ownEstimate) return { ...ownEstimate, source: "account" as const }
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
        const estimate = representativePackage(rows, logistics)
        return estimate
          ? { ...estimate, confidence: "low" as const, source: "marketplace" as const }
          : null
      } catch {
        return null
      }
    } catch {
      return null
    }
  })()
  if (cache.size >= 200) cache.delete(cache.keys().next().value!)
  cache.set(key, { expires: Date.now() + 300_000, result })
  return result
}
