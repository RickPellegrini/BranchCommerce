import { fetchMlApi } from "@/lib/mercadolivre/storage"

type FlexState =
  | "active"
  | "inactive"
  | "not_found"
  | "denied"
  | "auth"
  | "rate_limited"
  | "timeout"
  | "invalid"
  | "unavailable"
  | "skipped"

const mlbId = /^MLB[1-9]\d{0,17}$/
const maxCandidates = 6
const maxListLength = maxCandidates * ("MLB".length + 18) + (maxCandidates - 1)

export function parseFlexQuery(params: URLSearchParams) {
  const organizationId = params.get("organizationId")
  const productId = params.get("product_id")
  const ids = params.get("candidate_ids")
  if (
    params.size !== 3 ||
    !organizationId ||
    organizationId.length > 128 ||
    organizationId.trim() !== organizationId ||
    !productId ||
    !mlbId.test(productId) ||
    !ids ||
    ids.length > maxListLength
  )
    return null

  const candidates = ids.split(",")
  if (
    candidates.length > maxCandidates ||
    new Set(candidates).size !== candidates.length ||
    candidates.some((id) => !mlbId.test(id) || id === productId)
  )
    return null
  return { organizationId, productId, candidates }
}

// Only the v2 boolean is a verdict. A missing item or a permission error is
// not evidence against Flex. Reject error envelopes and mismatched identities.
function readResult(raw: unknown, itemId: string, productId: string): FlexState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Object.hasOwn(raw, "has_flex"))
    return "invalid"

  const { has_flex } = raw as Record<string, unknown>
  if (typeof has_flex !== "boolean") return "invalid"
  for (const [key, value] of Object.entries(raw)) {
    if (key === "has_flex") continue
    if (["item_id", "itemId", "id"].includes(key) && value === itemId) continue
    if (["site_id", "siteId", "site"].includes(key) && value === "MLB") continue
    if (["catalog_product_id", "product_id"].includes(key) && value === productId) continue
    if (["status", "status_code", "code"].includes(key) && value === 200) continue
    return "invalid"
  }
  return has_flex ? "active" : "inactive"
}

// Auth and connection helpers don't all accept AbortSignal. Bound the wait
// even for those calls and don't start the next step after cancellation.
export async function withinSignal<T>(signal: AbortSignal, operation: () => Promise<T>) {
  signal.throwIfAborted()
  let abort!: () => void
  const aborted = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener("abort", abort, { once: true })
  })
  try {
    return await Promise.race([operation(), aborted])
  } finally {
    signal.removeEventListener("abort", abort)
  }
}

async function checkItem(
  itemId: string,
  productId: string,
  token: string,
  end: AbortSignal,
): Promise<FlexState> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 3000)
  const signal = AbortSignal.any([end, controller.signal])
  try {
    const raw = await withinSignal(signal, () =>
      fetchMlApi<unknown>(`/flex/sites/MLB/items/${itemId}/v2`, token, signal),
    )
    return readResult(raw, itemId, productId)
  } catch (error) {
    if (signal.aborted) return "timeout"
    if (error && typeof error === "object" && "status" in error) {
      if (error.status === 401) return "auth"
      if (error.status === 403) return "denied"
      if (error.status === 429) return "rate_limited"
      if (error.status === 404) return "not_found"
    }
    return error instanceof SyntaxError ? "invalid" : "unavailable"
  } finally {
    clearTimeout(timer)
  }
}

export async function checkCatalogFlex(
  candidates: string[],
  productId: string,
  token: string,
  end: AbortSignal,
) {
  const flexChecks = candidates.map((itemId) => ({ itemId, state: "skipped" as FlexState }))
  let stopped = false
  let index = 0
  async function next() {
    const slot = flexChecks[index++]
    slot.state = await checkItem(slot.itemId, productId, token, end)
    if (["auth", "denied", "rate_limited"].includes(slot.state)) stopped = true
  }
  async function worker() {
    while (!stopped && !end.aborted && index < flexChecks.length) await next()
  }

  // Check access once before allowing two simultaneous requests.
  if (!end.aborted && flexChecks.length) await next()
  await Promise.all([worker(), worker()])
  return { flexChecks, stopped: stopped || end.aborted }
}
