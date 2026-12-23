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

const flexStatus = z.object({ has_flex: z.boolean() }).strict()

// This endpoint confirms only a listing's Flex status. It cannot confirm that
// the listing belongs to a catalog, its seller, stock, or the winning offer.
export async function checkCatalogFlex(candidates: string[], token: string, end: AbortSignal) {
  const ids = candidates.slice(0, 10)
  const coverage = {
    eligible: candidates.length,
    attempted: 0,
    confirmed: 0,
    active: 0,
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
        if (!status || signal.aborted) {
          coverage.failures++
          return false
        }
        answers.set(itemId, status.has_flex)
        coverage.confirmed++
        if (status.has_flex) coverage.active++
        return true
      } catch (error) {
        const code = error && typeof error === "object" && "status" in error ? error.status : null
        if (countFailure(coverage, code)) blocked.abort()
        return false
      }
    }
    // Confirm access with a single request before starting at most two workers.
    if (await check(ids[0])) {
      let next = 1
      const worker = async () => {
        while (next < ids.length && !signal.aborted) await check(ids[next++])
      }
      await Promise.all([worker(), worker()])
    }
  }
  const flexByItem = ids.flatMap((itemId) => {
    const active = answers.get(itemId)
    return active == null ? [] : [{ itemId, active }]
  })
  return { flexByItem, coverage }
}
