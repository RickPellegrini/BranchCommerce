import { z } from "zod"
import { withinSignal } from "./catalog-flex-check"
import { fetchMlApi } from "./storage"

// Only server-side IDs from ML responses enter this module, never URLs, page
// events or request parameters. A product can serve several offers by one seller.
type Candidate = { itemId: string; sellerId: string; ids: unknown[] }
type Check =
  | "available"
  | "not_listed"
  | "invalid"
  | "denied"
  | "auth"
  | "rate_limited"
  | "unavailable"
  | "timeout"
  | "skipped"
  | "missing_up"
  | "invalid_up"
  | "conflict_up"
const up = /^MLBU[1-9]\d{0,17}$/
const flag = z.literal(true).optional()
const service = z.object({
  direction: z.literal("forward"),
  type: z.literal("technology"),
  legacy_attributes: z
    .object({ mode: z.literal("me2"), logistic_type: z.literal("self_service") })
    .optional(),
  distribution_attributes: z
    .array(
      z.object({
        stock_origin: z.literal("sender"),
        transport_by: z.literal("sender"),
        network_provider: z.literal("meli"),
      }),
    )
    .nonempty()
    .optional(),
  status: z.literal("active").optional(),
  enabled: flag,
  available: flag,
  active: flag,
  is_active: flag,
  error: z.null().optional(),
})
const response = z.object({
  site_id: z.literal("MLB").optional(),
  user_product_id: z.string().optional(),
  seller_id: z.union([z.number().int().positive().safe(), z.string()]).optional(),
  status: z.literal(200).optional(),
  code: z.literal(200).optional(),
  status_code: z.literal(200).optional(),
  error: z.null().optional(),
  services: z.array(z.unknown()).max(100),
})

// ML documents services *available for the UP*. This is not has_flex on
// the listing and the absence of a service is not proof of deactivation.
// https://developers.mercadolivre.com.br/pt_br/mercado-envios
function readServices(raw: unknown, id: string, sellerId: string): Check {
  const data = response.safeParse(raw).data
  if (
    !data ||
    (data.user_product_id != null && data.user_product_id !== id) ||
    (data.seller_id != null && String(data.seller_id) !== sellerId)
  )
    return "invalid"
  for (const item of data.services) {
    const value = service.safeParse(item).data
    if (value && (value.legacy_attributes || value.distribution_attributes)) return "available"
  }
  return "not_listed"
}

async function inspect(
  id: string,
  sellerId: string,
  token: string,
  end: AbortSignal,
): Promise<Check> {
  const signal = AbortSignal.any([end, AbortSignal.timeout(1100)])
  try {
    const path =
      "/customers/marketplace/sites/MLB/user-products/" +
      id +
      "/contracts/shippability/services?legacy_attributes=true"
    const raw = await withinSignal(signal, () => fetchMlApi<unknown>(path, token, signal))
    return readServices(raw, id, sellerId)
  } catch (error) {
    if (signal.aborted) return "timeout"
    const code = error && typeof error === "object" && "status" in error ? error.status : null
    if (code === 401) return "auth"
    if (code === 403) return "denied"
    if (code === 429) return "rate_limited"
    return "unavailable"
  }
}

export async function checkProductServices(
  candidates: Candidate[],
  token: string,
  signal: AbortSignal,
) {
  const checks = new Map<string, Check>()
  const groups = new Map<string, Candidate[]>()
  for (const candidate of candidates) {
    const ids = new Set(candidate.ids.filter((id) => id != null))
    const [id] = ids
    if (!ids.size) checks.set(candidate.itemId, "missing_up")
    else if (ids.size > 1) checks.set(candidate.itemId, "conflict_up")
    else if (typeof id !== "string" || !up.test(id)) checks.set(candidate.itemId, "invalid_up")
    else groups.set(id, [...(groups.get(id) ?? []), candidate])
  }

  const queue: { id: string; sellerId: string; listings: Candidate[] }[] = []
  for (const [id, listings] of groups) {
    const sellerId = listings[0].sellerId
    const mismatch = listings.some((r) => r.sellerId !== sellerId)
    for (const r of listings) checks.set(r.itemId, mismatch ? "conflict_up" : "skipped")
    if (!mismatch && queue.length < 12) queue.push({ id, sellerId, listings })
  }
  // A single initial check avoids a burst of denials. Optional lookups
  // have one short shared deadline and never retry a refused request.
  const end = AbortSignal.any([signal, AbortSignal.timeout(1800)])
  let stopped = false
  async function next() {
    const job = queue.shift()
    if (!job || end.aborted || stopped) return
    const state = await inspect(job.id, job.sellerId, token, end)
    for (const r of job.listings) checks.set(r.itemId, state)
    if (["denied", "rate_limited", "auth"].includes(state)) stopped = true
  }
  async function worker() {
    while (!stopped && !end.aborted && queue.length) await next()
  }
  await next()
  await Promise.all([worker(), worker()])
  return checks
}
