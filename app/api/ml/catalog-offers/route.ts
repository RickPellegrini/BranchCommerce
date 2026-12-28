import { canUseHunter } from "@/lib/branch-hunter/access"
import { checkProductServices } from "@/lib/mercadolivre/catalog-shippability"
import { canCheckPurchaseLimits } from "@/lib/branch-hunter/stock-access"
import { shippingSchema, resolveShipping, ownUnits } from "@/lib/mercadolivre/catalog-facts"
import { countFailure, failureCounts, itemAccessStatus } from "@/lib/mercadolivre/catalog-flex"
import { createHash } from "node:crypto"
import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import { parseCatalogCompetition } from "@/lib/mercadolivre/catalog-competition"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"

const id = z.string().regex(/^MLB\d{1,18}$/)
const numeric = z
  .union([z.number().int().positive().safe(), z.string().regex(/^[1-9]\d{0,17}$/)])
  .transform(String)
const query = z
  .object({
    organizationId: z.string().min(1).max(128),
    product_id: id.optional(),
    // Compatibility only. Older extensions send this flag and expect an array.
    check_flex: z.literal("1").optional(),
    candidate_ids: z
      .string()
      .max(440)
      .transform((v) => v.split(","))
      .pipe(z.array(id).min(1).max(20))
      .optional(),
    item_id: id.optional(),
    variation_id: z
      .string()
      .regex(/^\d{1,18}$/)
      .optional(),
    offset: z
      .string()
      .regex(/^\d{1,7}$/)
      .default("0")
      .transform(Number),
  })
  .strict()
const listing = z.object({
  id,
  user_product_id: z.unknown().optional(),
  catalog_product_id: id.nullish(),
  variations: z.array(z.object({ id: numeric, catalog_product_id: id.nullish() })).nullish(),
})
const money = z.number().finite().positive().multipleOf(0.01)
const product = z.object({
  id,
  site_id: z.literal("MLB").optional(),
  name: z.string().trim().min(1).max(500).nullish().catch(null),
  buy_box_winner: z
    .object({
      item_id: id,
      user_product_id: z.unknown().optional(),
      seller_id: numeric.nullish(),
      // The summary may only identify the winner. Validate each detail separately when present.
      listing_type_id: z.unknown().optional(),
      shipping: z.unknown().optional(),
      seller_address: z.unknown().optional(),
      catalog_product_id: id.nullish(),
      site_id: z.literal("MLB").nullish(),
      status: z.literal("active").nullish(),
      price: money.nullish(),
      currency_id: z.literal("BRL").nullish(),
      available_quantity: z.number().int().positive().lt(1_000_000).nullish().catch(null),
      variation_id: z.unknown().optional(),
      variations: z.unknown().optional(),
    })
    .nullish()
    .catch(null),
})
const pageSchema = z.object({
  paging: z
    .object({
      total: z.number().int().nonnegative(),
      offset: z.number().int().nonnegative().optional(),
    })
    .nullish(),
  results: z.array(z.unknown()),
})
const locality = z.string().trim().min(1).max(96)
const city = z.union([locality, z.object({ name: locality }).transform(({ name }) => name)])
const state = z
  .string()
  .regex(
    /^(?:BR-)?(?:AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/,
  )
  .transform((code) => code.slice(-2))
const address = z
  .object({
    city: city.nullish().catch(null),
    state: z
      .union([state, z.object({ id: state }).transform(({ id }) => id)])
      .nullish()
      .catch(null),
  })
  .nullish()
  .catch(null)
const offer = z.object({
  item_id: id,
  user_product_id: z.unknown().optional(),
  seller_id: numeric,
  site_id: z.literal("MLB").optional(),
  catalog_product_id: id.nullish(),
  status: z.literal("active").optional(),
  price: money,
  seller_address: address,
  currency_id: z.literal("BRL"),
  listing_type_id: z.enum(["gold_pro", "gold_special", "free"]).nullish().catch(null),
  shipping: shippingSchema,
})
const user = z.object({
  seller_reputation: z
    .object({
      level_id: z
        .enum(["1_red", "2_orange", "3_yellow", "4_light_green", "5_green"])
        .nullish()
        .catch(null),
      power_seller_status: z.enum(["platinum", "gold", "silver"]).nullish().catch(null),
    })
    .nullish()
    .catch(null),
  id: numeric,
  nickname: z.string().trim().min(1).max(128).nullish().catch(null),
  address,
  site_id: z.literal("MLB").optional(),
})
// The two bulk endpoints can use either envelope. If both codes are present
// neither can override a denial or a failed entry.
const bulkStatus = z.object({
  status_code: z.literal(200).optional(),
  code: z.literal(200).optional(),
})
const succeeded = (e: z.infer<typeof bulkStatus>) => e.status_code === 200 || e.code === 200
const entry = bulkStatus.extend({ id: numeric.optional(), body: user }).refine(succeeded)
// The public Items resource reports reference buckets, not physical quantities.
// https://developers.mercadolivre.com.br/itens-e-buscas
const stockRanges = new Map<number, string>([
  [1, "1–50"],
  [50, "51–100"],
  [100, "101–150"],
  [150, "151–200"],
  [200, "201–250"],
  [250, "251–500"],
  [500, "501–5.000"],
  [5000, "5.001–50.000"],
  [50000, "50.001–99.999"],
])
const itemDetails = z
  .object({
    id,
    site_id: z.literal("MLB"),
    catalog_product_id: id,
    catalog_listing: z.literal(true),
    status: z.literal("active"),
    available_quantity: z.number().int().nonnegative().nullish().catch(null),
    sold_quantity: z.number().int().nonnegative().safe().nullish().catch(null),
    variations: z.array(z.unknown()).optional().nullable().catch(null),
  })
  .passthrough()
const itemEntry = bulkStatus.extend({ id: id.optional(), body: itemDetails }).refine(succeeded)
type Offer = z.infer<typeof offer>
type Winner = NonNullable<z.infer<typeof product>["buy_box_winner"]>

// A product winner can report availability separately from the public Items
// buckets. Never assign a parent total to a single variation.
const singleItem = z.object({
  variation_id: z.null().optional(),
  variations: z.tuple([]).optional(),
})
// Only parse a quantity from a product offer. Items may invalidate that
// evidence, but their available_quantity is never a source of this field.
const catalogAvailability = singleItem.extend({
  available_quantity: z
    .number()
    .int()
    .positive()
    .lt(1_000_000)
    .refine((q) => !stockRanges.has(q)),
})
const winnerIdentity = z.object({ buy_box_winner: z.object({ item_id: id }) })
const noProductWinner = z.object({ buy_box_winner: z.null().optional() })
const boostFacts = singleItem.extend({ boosts: z.unknown().optional() })
const competitionFacts = boostFacts.extend({ winner: boostFacts.nullish() })
const boostList = z.array(z.object({ id: z.string(), status: z.string() })).max(100)

// Mercado Livre's competition resource also reports conditions that are
// present without improving rank (not_boosted). Same-day is not a Flex tag.
// https://developers.mercadolivre.com.br/pt_br/concorrencia-em-catalogo
function boostLogistics(groups: unknown[]) {
  const active = new Set<string>()
  const inactive = new Set<string>()
  for (const group of groups) {
    const boosts = boostList.safeParse(group).data
    if (!boosts) return null
    for (const { id, status } of boosts) {
      if (id !== "fulfillment" && id !== "shipping_collect") continue
      if (status === "boosted" || status === "not_boosted") active.add(id)
      else inactive.add(id)
    }
  }
  if (active.size !== 1) return null
  const [service] = active
  if (inactive.has(service)) return null
  return service === "shipping_collect" ? "cross_docking" : "fulfillment"
}

const competitionScope = z.object({
  seller_id: numeric.optional(),
  site_id: z.literal("MLB").optional(),
  visit_share: z.string().nullish(),
  winner: z
    .object({
      item_id: id,
      seller_id: numeric.optional(),
      site_id: z.literal("MLB").optional(),
      catalog_product_id: id.optional(),
      price: money.nullish(),
      currency_id: z.literal("BRL").nullish(),
    })
    .nullish(),
})

function agreesWithItem(quantity: number, reference: number | null | undefined) {
  if (reference == null) return true
  if (!stockRanges.has(reference)) return quantity === reference
  // Each code is the exclusive lower bound, apart from the first (1–50).
  let expected = 1
  for (const boundary of stockRanges.keys()) {
    if (quantity <= boundary) break
    expected = boundary
  }
  return quantity <= 99_999 && expected === reference
}

function matchesWinner(winner: Winner, row: Offer) {
  return (
    winner.item_id === row.item_id &&
    (!winner.seller_id || winner.seller_id === row.seller_id) &&
    (winner.price == null || winner.price === row.price) &&
    (!winner.currency_id || winner.currency_id === row.currency_id)
  )
}

function hasFlexSignal(shipping: z.infer<typeof shippingSchema>) {
  return (
    shipping?.logistic_type === "self_service" ||
    shipping?.tags?.some((tag) =>
      ["self_service_in", "self_service_out", "self_service_available"].includes(tag),
    )
  )
}

function offerShipping(
  listed: Offer["shipping"],
  detail: Offer["shipping"],
  summary: Offer["shipping"],
  boosts: unknown[] | undefined,
) {
  const resolved = resolveShipping([listed, detail], summary)
  // A confirmed Flex option can coexist with a verified base service
  // reported separately by price_to_win. Never use same_day_shipping here.
  if (
    boosts &&
    !resolved.logisticsConflict &&
    (!resolved.logistics || resolved.logistics === "self_service")
  ) {
    const service = boostLogistics(boosts)
    if (service) return { ...resolved, logistics: service }
  }
  return resolved
}

const changed = "O catálogo mudou. Abra a consulta novamente."

export async function GET(request: Request) {
  const input = query.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!input.success) return jsonError("Consulta inválida.", 400)
  const { organizationId, product_id, item_id, variation_id, offset } = input.data
  if ((!product_id && !item_id) || (variation_id && !item_id) || item_id === product_id)
    return jsonError("Identifique o produto de catálogo.", 400)
  let stage = "session"
  try {
    const me = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current) return jsonError("Empresa não selecionada.", 403)
    if (current.organization._id !== organizationId)
      return jsonError("Empresa alterada. Recarregue o anúncio.", 403)
    if (!canUseHunter(current))
      return jsonError("O plano ou o perfil atual não permite usar o Branch Hunter.", 403)
    stage = "connection"
    const { accessToken, mlUserId } = await getValidMlConnection(
      me,
      current.organization._id,
      "hunter",
    )
    const allowChecks =
      !offset && product_id && !variation_id
        ? canCheckPurchaseLimits(me, current.membership)
        : false
    const end = AbortSignal.any([request.signal, AbortSignal.timeout(14000)])
    const get = (path: string, ms = 5500) =>
      fetchMlApi<unknown>(path, accessToken, AbortSignal.any([end, AbortSignal.timeout(ms)]))
    let catalog = product_id
    let parentListing = false
    let selected: Offer | undefined
    // /p/ identifies a catalog directly. An individual listing or variation
    // requires an explicit relation. Never use title search or a suggested category.
    if (item_id && (!catalog || variation_id)) {
      stage = "variation"
      const raw = await get("/items/" + item_id + (variation_id ? "?include_attributes=all" : ""))
      const item = listing.parse(raw)
      if (item.id !== item_id) return jsonError(changed, 409)
      parentListing = !singleItem.safeParse(item).success
      const linked = variation_id
        ? item.variations?.find((v) => v.id === variation_id)?.catalog_product_id
        : item.catalog_product_id
      if (
        !linked ||
        (!variation_id && item.variations?.some((v) => v.catalog_product_id !== linked))
      )
        return jsonError("Sem catálogo confirmado para esta opção.", 422)
      if (catalog && catalog !== linked) return jsonError(changed, 409)
      catalog = linked
      const source = itemDetails.safeParse(raw).data
      if (
        source &&
        !variation_id &&
        singleItem.safeParse(raw).success &&
        (source.item_id == null || source.item_id === item_id) &&
        item.user_product_id != null
      )
        selected = offer.safeParse({ ...source, item_id }).data
    }
    if (!catalog || catalog === item_id) return jsonError("Catálogo não identificado.", 422)
    const path = "/products/" + catalog
    stage = "catalog"
    let denied = false,
      invalidPagination = false,
      stop = false
    let validationStopped = false
    let itemAccess: ReturnType<typeof itemAccessStatus>
    const bulkCoverage = {
      requested: false,
      received: 0,
      withLogistics: 0,
      withFlexSignal: 0,
      ...failureCounts(),
    }
    // Return only stage and status, never the provider's error body or URL.
    const refusals = new Map<string, { source: string; status: number }>()
    const checkAccess = (status: unknown, source: string) => {
      if (status !== 401 && status !== 403 && status !== 429) return
      refusals.set(source + "/" + status, { source, status })
      if (status === 401 || status === 429) stop = true
      if (stop || status === 403) validationStopped = true
    }
    const read = async (url: string, source: string, timeout = 4100) => {
      try {
        const data = await get(url, timeout)
        if (Array.isArray(data)) {
          for (const raw of data) {
            checkAccess(raw?.status_code, source)
            checkAccess(raw?.code, source)
          }
        }
        return data
      } catch (error) {
        const code =
          error && typeof error === "object" && "status" in error ? Number(error.status) : 0
        checkAccess(code, source)
        if (source === "bulk") {
          countFailure(bulkCoverage, code)
          if (code === 403) itemAccess = "denied"
        }
        if (source === "offers" || source === "first-page") {
          denied = code === 403
          invalidPagination = code === 400
        }
        console.warn("[catalog-offers]", source, code || "network")
        return null
      }
    }
    const [meta, data] = await Promise.all([
      read(path, "product"),
      read(path + "/items?offset=" + offset + "&limit=20", "offers"),
    ])
    const info = product.safeParse(meta).data
    if (meta != null && (!info || info.id !== catalog)) return jsonError(changed, 409)
    let result = pageSchema.safeParse(data).data
    if (!result && invalidPagination && !stop && offset === 0 && !end.aborted) {
      result = pageSchema.safeParse(await read(path + "/items", "first-page")).data
    }
    if (result?.paging?.offset != null && result.paging.offset !== offset)
      return jsonError(changed, 409)
    const page = result ?? { results: [], paging: null }
    const candidate = info?.buy_box_winner
    let winner =
      candidate &&
      candidate.item_id !== catalog &&
      (!candidate.catalog_product_id || candidate.catalog_product_id === catalog)
        ? candidate
        : null
    const confirmedCatalog = !!info && !!mlUserId && !variation_id
    const otherListing = (itemId: string, sellerId: string) =>
      confirmedCatalog && sellerId !== String(mlUserId) && !(parentListing && item_id === itemId)
    const winnerItemId = winnerIdentity.safeParse(meta).data?.buy_box_winner.item_id
    const reportedQuantity =
      winner?.seller_id &&
      winner.price &&
      winner.currency_id === "BRL" &&
      otherListing(winner.item_id, winner.seller_id)
        ? catalogAvailability.safeParse(winner).data?.available_quantity
        : undefined
    const quantities = new Map<string, number>()
    const ambiguous = new Set<string>()
    const seen = new Set<string>()
    const rows = page.results.flatMap((raw) => {
      const row = offer.safeParse(raw).data
      if (raw && typeof raw === "object" && "item_id" in raw && typeof raw.item_id === "string") {
        const key = raw.item_id
        if (
          !row ||
          seen.has(key) ||
          (row.catalog_product_id && row.catalog_product_id !== catalog) ||
          !singleItem.safeParse(raw).success ||
          (key === winnerItemId &&
            (!winner || !matchesWinner(winner, row) || !singleItem.safeParse(winner).success))
        ) {
          ambiguous.add(key)
        } else if (otherListing(key, row.seller_id)) {
          const quantity = catalogAvailability.safeParse(raw).data?.available_quantity
          if (quantity != null) {
            if (key === winnerItemId && reportedQuantity != null && quantity !== reportedQuantity)
              ambiguous.add(key)
            else quantities.set(key, quantity)
          }
        }
      }
      if (
        !row ||
        row.item_id === catalog ||
        seen.has(row.item_id) ||
        (row.catalog_product_id && row.catalog_product_id !== catalog)
      )
        return []
      seen.add(row.item_id)
      return [row]
    })
    // The page supplies identifiers only. Resolve unknown IDs and enrich
    // incomplete rows in one bounded Items request, including on partial pages.
    const listedCount = rows.length
    const candidates = [
      ...new Set([
        ...(!offset ? [...(input.data.candidate_ids ?? []), ...(item_id ? [item_id] : [])] : []),
        ...rows.map((r) => r.item_id),
      ]),
    ]
      .filter((x) => x !== catalog)
      .slice(0, 20)
    const details = new Map<string, Offer>()
    const disputed = new Set<string>()
    const invalidDetails = new Set<string>()
    const stock = new Map<string, string>()
    const sold = new Map<string, number>()
    let recovered = false
    if (info && candidates.length && !stop && !end.aborted) {
      bulkCoverage.requested = true
      const bulk = await read("/items/bulk?ids=" + encodeURIComponent(candidates.join(",")), "bulk")
      if (Array.isArray(bulk)) itemAccess = itemAccessStatus(bulk, candidates)
      if (!Array.isArray(bulk) && bulk != null) bulkCoverage.failures++
      for (const raw of Array.isArray(bulk) ? bulk : []) {
        bulkCoverage.received++
        const response = itemEntry.safeParse(raw).data
        const keys = new Set([raw?.id, raw?.body?.id, raw?.body?.item_id])
        if (!response) {
          const status = [raw?.status_code, raw?.code].find((code) => code !== 200 && code != null)
          countFailure(bulkCoverage, status)
          // A denied detail carries no item evidence. Keep independently verified
          // summaries, unless a contradictory success code or invalid record exists.
          if (status !== 403 || raw?.status_code === 200 || raw?.code === 200)
            for (const key of keys) if (typeof key === "string") invalidDetails.add(key)
        }
        if (raw?.status_code === 200 || raw?.code === 200) {
          for (const key of new Set([raw.id, raw.body?.id])) {
            const quantity =
              quantities.get(key) ?? (key === winnerItemId ? reportedQuantity : undefined)
            if (
              quantity != null &&
              (!response ||
                response.body.id !== key ||
                (response.body.item_id != null && response.body.item_id !== key) ||
                (response.id && response.id !== key) ||
                response.body.catalog_product_id !== catalog ||
                !singleItem.safeParse(response.body).success ||
                !agreesWithItem(quantity, response.body.available_quantity) ||
                details.has(key))
            )
              ambiguous.add(key)
          }
        }
        if (!response) continue
        const body = response.body
        if (
          (response.id && response.id !== body.id) ||
          (body.item_id != null && body.item_id !== body.id) ||
          body.catalog_product_id !== catalog ||
          !candidates.includes(body.id) ||
          details.has(body.id)
        ) {
          bulkCoverage.failures++
          for (const key of keys) if (typeof key === "string") invalidDetails.add(key)
          continue
        }
        if (!singleItem.safeParse(body).success) invalidDetails.add(body.id)
        const detail = offer.safeParse({ ...body, item_id: body.id }).data
        if (!detail || (winner?.item_id === body.id && !matchesWinner(winner, detail)))
          ambiguous.add(body.id)
        if (!detail) {
          bulkCoverage.failures++
          continue
        }
        const listed = rows.find((r) => r.item_id === detail.item_id)
        if (listed && (listed.seller_id !== detail.seller_id || listed.price !== detail.price)) {
          bulkCoverage.failures++
          ambiguous.add(detail.item_id)
          disputed.add(detail.item_id)
          if (winner?.item_id === detail.item_id) winner = null
          continue
        }
        if (!listed) {
          recovered = true
          rows.push(detail)
        }
        details.set(detail.item_id, detail)
        if (detail.shipping?.logistic_type || detail.shipping?.mode) bulkCoverage.withLogistics++
        if (hasFlexSignal(detail.shipping)) bulkCoverage.withFlexSignal++
        // Only the connected account can confirm exact units sold. A parent
        // quantity cannot be attributed to one option of a multi-variant item.
        if (!mlUserId || body.variations === null || body.variations?.length) continue
        if (detail.seller_id === String(mlUserId)) {
          const units = ownUnits(body)
          if (units.stock != null) stock.set(body.id, units.stock)
          if (units.sold != null) sold.set(body.id, units.sold)
        } else if (body.available_quantity != null) {
          const range = stockRanges.get(body.available_quantity)
          if (range) stock.set(body.id, range)
        }
      }
    }
    const listedWinner = rows.find((r) => r.item_id === winner?.item_id)
    if (winner && listedWinner && !matchesWinner(winner, listedWinner)) winner = null
    const safeSummary =
      winner?.seller_id &&
      !ambiguous.has(winner.item_id) &&
      !disputed.has(winner.item_id) &&
      !invalidDetails.has(winner.item_id) &&
      singleItem.safeParse(winner).success &&
      !variation_id &&
      !(parentListing && winner.item_id === item_id)
        ? winner
        : null
    let winnerOnly = false
    // A visible, explicitly requested winner can be absent from a partial page.
    // Keep the raw page size for pagination and never manufacture a missing price.
    const requestedWinner = safeSummary && input.data.candidate_ids?.includes(safeSummary.item_id)
    if ((!rows.length || !result || requestedWinner) && offset === 0 && !listedWinner) {
      const first = offer.safeParse(winner).data
      if (first) {
        winnerOnly = !rows.length
        rows.push({ ...first, user_product_id: safeSummary?.user_product_id, shipping: undefined })
        recovered = true
      }
    }
    stage = "profiles"
    const ids = stop || end.aborted ? [] : [...new Set(rows.map((r) => r.seller_id))]
    const profiles = new Map<string, z.infer<typeof user>>()
    // Optional, sanitized public fields for verified sellers only.
    const batches = Array.from({ length: Math.ceil(ids.length / 20) }, (_, i) =>
      ids.slice(i * 20, i * 20 + 20),
    )
    const competition = new Map<string, string>()
    const boostGroups = new Map<string, unknown[]>()
    function saveBoosts(itemId: string, boosts: unknown) {
      if (
        boosts == null ||
        ambiguous.has(itemId) ||
        disputed.has(itemId) ||
        invalidDetails.has(itemId)
      )
        return
      boostGroups.set(itemId, [...(boostGroups.get(itemId) ?? []), boosts])
    }
    const leaders = new Set<string>()
    if (winnerItemId) leaders.add(winnerItemId)
    let conflictingLead = false
    const ownRows =
      !stop && !end.aborted && mlUserId
        ? rows.filter((r) => r.seller_id === String(mlUserId)).slice(0, 2)
        : []
    await Promise.all([
      ...ownRows.map(async (r) => {
        const raw = await read(
          "/items/" + r.item_id + "/price_to_win?version=v2",
          "competition",
          3000,
        )
        const status = parseCatalogCompetition(raw, r.item_id)
        if (!status || disputed.has(r.item_id)) return
        if (status.catalog_product_id !== catalog) {
          if (winner?.item_id === r.item_id) conflictingLead = true
          return
        }
        const scope = competitionScope.safeParse(raw).data
        if (
          !scope ||
          (scope.seller_id && scope.seller_id !== r.seller_id) ||
          status.currency_id !== "BRL" ||
          status.current_price !== r.price
        ) {
          if (winner?.item_id === r.item_id) conflictingLead = true
          return
        }
        // A lead in one segment is insufficient. The nested winner must identify
        // the same owned offer. Never promote another seller from this endpoint.
        const lead = scope.winner
        if (lead) {
          const listed = rows.find((row) => row.item_id === lead.item_id)
          if (
            (lead.catalog_product_id && lead.catalog_product_id !== catalog) ||
            (listed &&
              ((lead.seller_id && lead.seller_id !== listed.seller_id) ||
                (lead.price != null && lead.price !== listed.price)))
          ) {
            conflictingLead = true
            return
          }
          leaders.add(lead.item_id)
        }
        if (
          status.status === "winning" &&
          (status.consistent !== true ||
            scope.visit_share !== "maximum" ||
            (status.competitors_sharing_first_place ?? 0) !== 0 ||
            !lead ||
            lead.item_id !== r.item_id ||
            lead.price !== r.price ||
            lead.currency_id !== "BRL" ||
            (!winner && !noProductWinner.safeParse(meta).success))
        ) {
          conflictingLead = true
          return
        }
        if (
          status.status === "sharing_first_place" &&
          ((scope.visit_share != null && scope.visit_share !== "medium") ||
            status.competitors_sharing_first_place === 0)
        ) {
          conflictingLead = true
          return
        }
        competition.set(r.item_id, status.status)
        if (
          !confirmedCatalog ||
          status.consistent !== true ||
          ambiguous.has(r.item_id) ||
          invalidDetails.has(r.item_id)
        )
          return
        const facts = competitionFacts.safeParse(raw).data
        if (!facts) return
        saveBoosts(r.item_id, facts.boosts)
        // Never add a new offer from a winner summary. The same item and
        // seller must already match the catalog and the exact BRL price.
        if (lead && lead.currency_id === "BRL" && lead.price != null) {
          const target = rows.find((row) => row.item_id === lead.item_id)
          if (
            target &&
            target.price === lead.price &&
            (lead.seller_id === target.seller_id ||
              target.item_id === r.item_id ||
              (winner?.item_id === lead.item_id && winner.seller_id === target.seller_id))
          )
            saveBoosts(target.item_id, facts.winner?.boosts)
        }
      }),
      ...batches.map(async (batch) => {
        const users = await read("/users/bulk?ids=" + batch.join(","), "profiles", 3000)
        if (!Array.isArray(users)) return
        for (const raw of users) {
          const profile = entry.safeParse(raw).data
          if (
            profile &&
            (!profile.id || profile.id === profile.body.id) &&
            batch.includes(profile.body.id)
          )
            profiles.set(profile.body.id, profile.body)
        }
      }),
    ])
    const statuses = new Set(competition.values())
    if (
      conflictingLead ||
      leaders.size > 1 ||
      [...leaders].some((key) => ["listed", "competing"].includes(competition.get(key) ?? "")) ||
      (statuses.has("winning") && statuses.has("sharing_first_place"))
    ) {
      winner = null
      competition.clear()
      boostGroups.clear()
    }
    const next = offset + page.results.length
    const total = page.paging?.total
    const offers = rows.map((r) => {
      const profile = profiles.get(r.seller_id)
      const detail = details.get(r.item_id)
      const sharedWinner = competition.get(r.item_id) === "sharing_first_place"
      const won = !!winner && matchesWinner(winner, r)
      const first = won ? offer.safeParse(winner).data : undefined
      const catalogQuantity = ambiguous.has(r.item_id) ? undefined : quantities.get(r.item_id)
      const location = [
        r.seller_address,
        detail?.seller_address,
        first?.seller_address,
        profile?.address,
      ].find((a) => a?.city || a?.state)
      // The listing already supplies the price. A seller-matched summary can
      // independently supply shipping even when it omits price or currency.
      const summary =
        won && safeSummary ? shippingSchema.safeParse(safeSummary.shipping).data : null
      const resolved = offerShipping(
        r.shipping,
        detail === r ? undefined : detail?.shipping,
        summary,
        boostGroups.get(r.item_id),
      )
      return {
        itemId: r.item_id,
        sellerId: r.seller_id,
        nickname: profile?.nickname ?? null,
        reputation: profile?.seller_reputation?.level_id ?? null,
        medal: profile?.seller_reputation?.power_seller_status ?? null,
        city: location?.city ?? null,
        state: location?.state ?? null,
        stock: stock.get(r.item_id) ?? null,
        ...(won && reportedQuantity != null && !ambiguous.has(r.item_id)
          ? { reportedQuantity }
          : {}),
        ...(catalogQuantity != null ? { catalogQuantity } : {}),
        sold: sold.get(r.item_id) ?? null,
        price: r.price,
        plan: r.listing_type_id ?? detail?.listing_type_id ?? first?.listing_type_id ?? null,
        ...resolved,
        winner: won || sharedWinner || competition.get(r.item_id) === "winning",
        sharedWinner,
      }
    })
    const checksAllowed = !stop && (await allowChecks)
    // Resolve a UP only after the server matched the listing, seller, price and
    // catalog. Never send an ID from a page, request parameter or denied body.
    const serviceCandidates = []
    const mayCheckServices =
      confirmedCatalog &&
      !stop &&
      !offset &&
      !end.aborted &&
      (checksAllowed || (!!selected && (await canCheckPurchaseLimits(me, current.membership))))
    if (mayCheckServices) {
      for (const r of offers) {
        if (
          ambiguous.has(r.itemId) ||
          disputed.has(r.itemId) ||
          invalidDetails.has(r.itemId) ||
          r.flexActive != null ||
          r.flexConflict ||
          r.logisticsConflict ||
          r.logistics === "custom" ||
          r.logistics === "me1" ||
          r.logistics === "turbo" ||
          (r.itemId === item_id && parentListing)
        )
          continue
        const selectedHere = selected?.item_id === r.itemId ? selected : undefined
        if (
          selectedHere &&
          (selectedHere.price !== r.price || selectedHere.seller_id !== r.sellerId)
        )
          continue
        const listed = rows.find((o) => o.item_id === r.itemId)
        const summary =
          safeSummary &&
          winner === safeSummary &&
          safeSummary.item_id === r.itemId &&
          safeSummary.seller_id === r.sellerId
            ? safeSummary
            : null
        serviceCandidates.push({
          itemId: r.itemId,
          sellerId: r.sellerId,
          ids: [
            listed?.user_product_id,
            details.get(r.itemId)?.user_product_id,
            summary?.user_product_id,
            selectedHere?.user_product_id,
          ],
        })
      }
    }
    const productServices = await checkProductServices(serviceCandidates, accessToken, end)
    // Avoid initiating the next authenticated pass after a global denial.
    // A 403 here is specific to the service and does not invalidate other sources.
    const pauseFlex = [...productServices.values()].some(
      (state) => state === "auth" || state === "rate_limited",
    )
    if (!result || !info || page.results.length !== listedCount) {
      console.warn(
        "[catalog-offers] coverage",
        JSON.stringify({
          product: !!info,
          restricted: denied,
          winner: !!winner,
          winnerOnly,
          page: !!result,
          checks: stop ? "paused" : checksAllowed ? "enabled" : "unavailable",
          received: page.results.length,
          valid: seen.size,
          bulk: { candidates: candidates.length, ...bulkCoverage, ok: details.size },
        }),
      )
    }
    // A restricted list on a verified product must not disable the pilot's
    // public stock checks, even when the product header has no title.
    const canUsePublicList = denied && checksAllowed && confirmedCatalog && candidates.length > 0
    if (!result && !rows.length && !info?.name && !canUsePublicList)
      return jsonError("O Mercado Livre não confirmou as ofertas deste catálogo.", 502)
    return jsonOk({
      organizationId,
      company: current.organization.name,
      canCheckPurchaseLimits: checksAllowed,
      canCheckOfferShipping: checksAllowed,
      ...(refusals.size ? { validationIssues: Array.from(refusals.values()) } : {}),
      canCheckCatalogFlex: checksAllowed && confirmedCatalog && !pauseFlex,
      ...(input.data.check_flex ? { flexByItem: [] } : {}),
      historyScope: createHash("sha256")
        .update(JSON.stringify([me, organizationId]))
        .digest("hex"),
      productId: catalog,
      productName: info?.name ?? null,
      restricted: denied && !result,
      ...(itemAccess ? { itemAccess } : {}),
      validationStopped: validationStopped || pauseFlex,
      winnerId: winner?.item_id ?? null,
      winnerDetails: winner
        ? {
            itemId: winner.item_id,
            sellerId: winner.seller_id ?? null,
            price: winner.price ?? null,
            currency: winner.currency_id ?? null,
          }
        : null,
      offers: offers.map((row) =>
        productServices.has(row.itemId)
          ? { ...row, productFlex: productServices.get(row.itemId) }
          : row,
      ),
      partial:
        recovered ||
        winnerOnly ||
        !info ||
        total == null ||
        rows.length !== page.results.length ||
        next > total ||
        (!page.results.length && offset < total),
      nextOffset: total != null && next < total && next > offset ? next : null,
    })
  } catch (error) {
    console.warn(
      "[catalog-offers]",
      stage,
      error instanceof z.ZodError
        ? "schema"
        : error && typeof error === "object" && "status" in error
          ? Number(error.status)
          : "failed",
    )
    if (stage === "session") return jsonError("Entre na sua conta BranchCommerce.", 401)
    return jsonError(
      stage === "variation"
        ? "Não foi possível confirmar a variação do anúncio."
        : "Não foi possível conferir as ofertas do catálogo.",
      502,
    )
  }
}
