import { z } from "zod"
import { fetchMlApi } from "@/lib/mercadolivre/storage"

export function failureCounts() {
  return { denied401: 0, denied403: 0, denied429: 0, failures: 0 }
}

export function countFailure(counts: ReturnType<typeof failureCounts>, status: unknown) {
  if (status === 401 || status === 403 || status === 429) {
    counts[`denied${status}`]++
    return true
  }
  counts.failures++
  return false
}

// The request identifies the item. Validate any identifiers repeated in the
// response as well, while tolerating additional non-status fields.
const flexStatus = z.object({
  has_flex: z.boolean(),
  item_id: z.string().optional(),
  id: z.string().optional(),
  site_id: z.literal("MLB").optional(),
  error: z.null().optional(),
  errors: z.array(z.never()).nullish(),
  status: z.union([z.literal(200), z.literal("ok")]).optional(),
  status_code: z.literal(200).optional(),
  code: z.literal(200).optional(),
})

// This endpoint confirms only a listing's Flex status. It cannot confirm that
// the listing belongs to a catalog, its seller, stock, or the winning offer.
export async function checkCatalogFlex(candidates: string[], token: string, end: AbortSignal) {
  const ids = candidates.slice(0, 10)
  const coverage = {
    eligible: candidates.length,
    attempted: 0,
    confirmed: 0,
    active: 0,
    invalid: 0,
    http: {} as Record<number, number>,
    ...failureCounts(),
  }
  const answers = new Map<string, boolean>()
  if (ids.length && !end.aborted) {
    // One budget for the entire optional pass, including the first call.
    const blocked = new AbortController()
    const signal = AbortSignal.any([end, blocked.signal, AbortSignal.timeout(1950)])
    const check = async (itemId: string) => {
      if (signal.aborted) return false
      coverage.attempted++
      try {
        const data = await fetchMlApi<unknown>(
          "/flex/sites/MLB/items/" + itemId + "/v2",
          token,
          signal,
        )
        const status = flexStatus.safeParse(data).data
        if (signal.aborted) return false
        if (
          !status ||
          (status.item_id != null && status.item_id !== itemId) ||
          (status.id != null && status.id !== itemId)
        ) {
          coverage.invalid++
          coverage.failures++
          return false
        }
        answers.set(itemId, status.has_flex)
        coverage.confirmed++
        if (status.has_flex) coverage.active++
        return true
      } catch (error) {
        const code = error && typeof error === "object" && "status" in error ? error.status : null
        if (typeof code === "number" && Number.isInteger(code) && code >= 400 && code <= 599)
          coverage.http[code] = (coverage.http[code] ?? 0) + 1
        if (countFailure(coverage, code)) blocked.abort()
        // A non-eligible or missing listing says nothing about a different
        // listing. Keep checks serial until a valid status is received.
        if (code === 400 || code === 404 || code === 410 || code === 422) return null
        return false
      }
    }
    let next = 0
    while (next < ids.length && !signal.aborted) {
      const first = await check(ids[next++])
      if (first === null) continue
      if (!first) break
      const worker = async () => {
        while (next < ids.length && !signal.aborted) await check(ids[next++])
      }
      await Promise.all([worker(), worker()])
      break
    }
  }
  const flexByItem = ids.flatMap((itemId) => {
    const active = answers.get(itemId)
    return active == null ? [] : [{ itemId, active }]
  })
  return { flexByItem, coverage }
}
