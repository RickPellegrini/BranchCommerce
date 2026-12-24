import { canCheckPurchaseLimits } from "@/lib/branch-hunter/stock-access"
import { resolveShipping, verifyOwnListing, shippingSchema } from "@/lib/mercadolivre/catalog-facts"
import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import {
  classifyIntegrationError,
  type IntegrationStage,
} from "@/lib/mercadolivre/integration-diagnostic"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import {
  parseCatalogCompetition,
  type CatalogCompetition,
} from "@/lib/mercadolivre/catalog-competition"

export const maxDuration = 60

const search = z.object({
  results: z.array(z.string()),
  paging: z.object({
    total: z.number().int().nonnegative(),
    offset: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
  }),
})
const item = z.object({
  id: z.string(),
  seller_id: z.union([z.number(), z.string()]),
  title: z.string(),
  secure_thumbnail: z.string().nullish(),
  price: z.number().finite().nullish(),
  currency_id: z.string().nullish(),
  status: z.string().nullish(),
  sold_quantity: z.number().nullish(),
  available_quantity: z.number().int().safe().nonnegative().nullish().catch(null),
  catalog_listing: z.boolean().nullish(),
  catalog_product_id: z.string().nullish(),
  site_id: z.string().nullish(),
  listing_type_id: z.string().nullish(),
  permalink: z.string().nullish(),
  shipping: z.object({ logistic_type: z.string().nullish() }).nullish(),
  variations: z.array(z.unknown()).nullish(),
  seller_custom_field: z.string().nullish(),
  attributes: z
    .array(z.object({ id: z.string().nullish(), value_name: z.string().nullish() }))
    .nullish(),
})
const bulk = z.array(z.object({ status_code: z.number(), body: z.unknown().optional() }))
const mlbId = z.string().regex(/^MLB[1-9]\d{0,17}$/)
const seller = z
  .union([z.number().int().positive().safe(), z.string().regex(/^[1-9]\d{0,17}$/)])
  .transform(String)
const flexRows = z
  .array(
    z.object({
      id: mlbId.optional(),
      code: z.number().int().optional(),
      status_code: z.number().int().optional(),
      body: z.unknown().optional(),
    }),
  )
  .max(20)
const ownActiveItem = z.object({
  id: mlbId,
  item_id: mlbId.optional(),
  site_id: z.literal("MLB"),
  status: z.literal("active"),
  seller_id: seller,
  shipping: shippingSchema,
})
const flexResponse = z.object({
  has_flex: z.boolean(),
  id: mlbId.optional(),
  item_id: mlbId.optional(),
  seller_id: seller.optional(),
  site_id: z.literal("MLB").optional(),
  status: z.literal(200).optional(),
  status_code: z.literal(200).optional(),
  code: z.literal(200).optional(),
  error: z.never().optional(),
})
const providerError = z.object({ status: z.number().int().min(400).max(599) })

// This diagnostic only compares explicitly advertised capabilities. It accepts
// no external IDs and never promotes availability or a missing tag to a fact.
async function validateOwnFlex(
  records: unknown,
  ids: string[],
  connection: { mlUserId: string; accessToken: string },
  signal: AbortSignal,
) {
  const controls = new Map<boolean, string>()
  const seen = new Set<string>()
  const checks: { announced: boolean; hasFlex: boolean | null; status: number | null }[] = []
  for (const row of flexRows.parse(records)) {
    const codes = [row.code, row.status_code]
    const blocked = codes.find((code) => code === 401 || code === 403 || code === 429)
    if (blocked) return { checks, stopped: blocked }
    if (!codes.includes(200) || codes.some((code) => code != null && code !== 200)) continue
    const listing = ownActiveItem.safeParse(row.body).data
    if (!listing) continue
    if (seen.has(listing.id)) return { checks, stopped: 502 }
    seen.add(listing.id)
    if (
      !ids.includes(listing.id) ||
      (row.id && row.id !== listing.id) ||
      (listing.item_id && listing.item_id !== listing.id) ||
      listing.seller_id !== connection.mlUserId
    )
      continue
    const { flexActive, logisticsConflict } = resolveShipping([listing.shipping])
    if (
      logisticsConflict ||
      flexActive == null ||
      (!flexActive && !listing.shipping?.tags?.includes("self_service_out"))
    )
      continue
    if (!controls.has(flexActive)) controls.set(flexActive, listing.id)
  }

  // One of each, positive first. Never retry an inconclusive or refused read.
  // https://developers.mercadolivre.com.br/pt_br/envios-flex
  for (const announced of [true, false]) {
    const id = controls.get(announced)
    if (!id) continue
    signal.throwIfAborted()
    try {
      const result = flexResponse.safeParse(
        await fetchMlApi<unknown>(`/flex/sites/MLB/items/${id}/v2`, connection.accessToken, signal),
      ).data
      if (
        !result ||
        (result.id && result.id !== id) ||
        (result.item_id && result.item_id !== id) ||
        (result.seller_id && result.seller_id !== connection.mlUserId)
      ) {
        checks.push({ announced, hasFlex: null, status: 200 })
        return { checks, stopped: 502 }
      }
      checks.push({ announced, hasFlex: result.has_flex, status: 200 })
    } catch (error) {
      const status = providerError.safeParse(error).data?.status ?? null
      checks.push({ announced, hasFlex: null, status })
      if (status !== 404) return { checks, stopped: status ?? 502 }
    }
  }
  return { checks, stopped: null }
}

export async function GET(request: Request) {
  let stage: IntegrationStage = "session"
  let flexOrganization: string | undefined
  try {
    const userId = await requireAuthenticatedAppUserId()
    const query = new URL(request.url).searchParams
    const offset = Number(query.get("offset") ?? "0")
    const status = query.get("status") ?? "active"
    const verifyCatalog = query.get("verifyCatalog") === "true"
    const verifyFlex = query.get("verifyFlex") === "true"
    const catalog = query.get("catalog") === "true"
    const q = (query.get("q") ?? "").trim()
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !["active", "paused", "closed"].includes(status) ||
      q.length > 100
    )
      return jsonError("Filtro inválido.", 400)
    if (
      verifyFlex &&
      (!verifyCatalog ||
        status !== "active" ||
        offset !== 0 ||
        [...query.keys()].some(
          (key) =>
            !["organizationId", "verifyCatalog", "verifyFlex", "status", "offset"].includes(key) ||
            query.getAll(key).length !== 1,
        ))
    )
      return jsonError("Use apenas a primeira página de anúncios ativos da empresa.", 400)
    const client = await getConvexHttpClient({ requireAuth: true })
    stage = "tenant"
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current || current.organization._id !== query.get("organizationId"))
      return jsonError("Empresa não selecionada.", 403)
    if (verifyFlex && !(await canCheckPurchaseLimits(userId, current.membership)))
      return jsonError("Validação do Flex restrita ao titular.", 403)
    stage = "connection"
    const connection = await getValidMlConnection(userId, current.organization._id)
    if (
      verifyFlex &&
      (connection.organizationId !== current.organization._id ||
        !/^[1-9]\d{0,17}$/.test(connection.mlUserId))
    )
      return jsonError("Vínculo com a empresa não confirmado.", 403)
    if (verifyFlex) flexOrganization = current.organization._id
    stage = "provider"
    const diagnosticSignal = verifyFlex
      ? AbortSignal.any([request.signal, AbortSignal.timeout(16000)])
      : undefined
    diagnosticSignal?.throwIfAborted()
    const params = new URLSearchParams({ status, limit: "20", offset: String(offset) })
    if (catalog) params.set("catalog_listing", "true")
    if (q) params.set("q", q)
    const page = search.parse(
      await fetchMlApi<unknown>(
        `/users/${connection.mlUserId}/items/search?${params}`,
        connection.accessToken,
        diagnosticSignal,
      ),
    )
    if (
      verifyFlex &&
      (page.paging.offset !== 0 ||
        page.results.length > 20 ||
        new Set(page.results).size !== page.results.length ||
        !page.results.every((id) => mlbId.safeParse(id).success))
    )
      return jsonError("A listagem não permitiu selecionar anúncios próprios.", 502)
    diagnosticSignal?.throwIfAborted()
    const records = page.results.length
      ? await fetchMlApi<unknown>(
          `/items/bulk?ids=${encodeURIComponent(page.results.join(","))}`,
          connection.accessToken,
          diagnosticSignal,
        )
      : []
    if (diagnosticSignal)
      return jsonOk({
        organizationId: current.organization._id,
        flexValidation: await validateOwnFlex(records, page.results, connection, diagnosticSignal),
      })
    const listings = bulk.parse(records).flatMap((row) => {
      if (row.status_code !== 200) return []
      const parsed = item.safeParse(row.body)
      if (
        !parsed.success ||
        String(parsed.data.seller_id) !== connection.mlUserId ||
        !page.results.includes(parsed.data.id)
      )
        return []
      const { seller_id, attributes, variations, available_quantity, ...rest } = parsed.data
      void seller_id
      return [
        {
          ...rest,
          ...(verifyCatalog
            ? {
                available_quantity: available_quantity ?? null,
                verification: verifyOwnListing(row.body, connection.mlUserId),
              }
            : {}),
          hasVariations: Boolean(variations?.length),
          sku:
            attributes?.find((a) => a.id === "SELLER_SKU")?.value_name ??
            rest.seller_custom_field ??
            null,
        },
      ]
    })
    const competition = new Map<string, CatalogCompetition | null>()
    if (catalog) {
      const signal = AbortSignal.timeout(18000)
      let index = 0
      await Promise.all(
        Array.from({ length: 5 }, async () => {
          while (index < listings.length && !signal.aborted) {
            const row = listings[index++]
            if (!row.catalog_listing || !/^ML[A-Z]\d+$/.test(row.id)) continue
            try {
              const site =
                row.site_id && /^ML[A-Z]$/.test(row.site_id) ? row.site_id : row.id.slice(0, 3)
              const raw = await fetchMlApi<unknown>(
                `/items/${row.id}/price_to_win?siteId=${site}&version=v2`,
                connection.accessToken,
                signal,
              )
              competition.set(row.id, parseCatalogCompetition(raw, row.id))
            } catch {
              competition.set(row.id, null)
            }
          }
        }),
      )
    }
    return jsonOk({
      organizationId: current.organization._id,
      paging: page.paging,
      listings: listings.map((row) => ({ ...row, competition: competition.get(row.id) ?? null })),
      complete: new Set(listings.map((x) => x.id)).size === page.results.length,
      fetchedAt: new Date().toISOString(),
    })
  } catch (e) {
    // Keep upstream refusals distinct from an expired BranchCommerce session.
    if (flexOrganization && stage === "provider") {
      const status = z
        .object({ status: z.union([z.literal(401), z.literal(403), z.literal(429)]) })
        .safeParse(e).data?.status
      if (status)
        return jsonOk({
          organizationId: flexOrganization,
          flexValidation: { checks: [], stopped: status },
        })
    }
    const diagnostic = classifyIntegrationError(stage, e)
    console.warn("[ml-workspace-listings]", diagnostic.code)
    return jsonError(diagnostic.message, diagnostic.status, { code: diagnostic.code })
  }
}
