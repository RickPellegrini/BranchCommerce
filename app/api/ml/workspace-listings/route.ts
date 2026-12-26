import { verifyOwnListing } from "@/lib/mercadolivre/catalog-facts"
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
  category_id: z.string().nullish().catch(null),
  condition: z.string().nullish().catch(null),
  shipping: z
    .object({
      logistic_type: z.string().nullish(),
      mode: z.string().nullish().catch(null),
      free_shipping: z.boolean().nullish().catch(null),
    })
    .nullish(),
  variations: z.array(z.unknown()).nullish(),
  seller_custom_field: z.string().nullish(),
  attributes: z
    .array(z.object({ id: z.string().nullish(), value_name: z.string().nullish() }))
    .nullish(),
})
const bulk = z.array(z.object({ status_code: z.number(), body: z.unknown().optional() }))
export async function GET(request: Request) {
  let stage: IntegrationStage = "session"
  try {
    const userId = await requireAuthenticatedAppUserId()
    const query = new URL(request.url).searchParams
    const offset = Number(query.get("offset") ?? "0")
    const status = query.get("status") ?? "active"
    const verifyCatalog = query.get("verifyCatalog") === "true"
    const catalog = query.get("catalog") === "true"
    const q = (query.get("q") ?? "").trim()
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !["active", "paused", "closed"].includes(status) ||
      q.length > 100
    )
      return jsonError("Filtro inválido.", 400)
    const client = await getConvexHttpClient({ requireAuth: true })
    stage = "tenant"
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current || current.organization._id !== query.get("organizationId"))
      return jsonError("Empresa não selecionada.", 403)
    stage = "connection"
    const connection = await getValidMlConnection(userId, current.organization._id)
    stage = "provider"
    const params = new URLSearchParams({ status, limit: "20", offset: String(offset) })
    if (catalog) params.set("catalog_listing", "true")
    if (q) params.set("q", q)
    const page = search.parse(
      await fetchMlApi<unknown>(
        `/users/${connection.mlUserId}/items/search?${params}`,
        connection.accessToken,
      ),
    )
    const records = page.results.length
      ? bulk.parse(
          await fetchMlApi<unknown>(
            `/items/bulk?ids=${encodeURIComponent(page.results.join(","))}`,
            connection.accessToken,
          ),
        )
      : []
    const listings = records.flatMap((row) => {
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
    const diagnostic = classifyIntegrationError(stage, e)
    console.warn("[ml-workspace-listings]", diagnostic.code)
    return jsonError(diagnostic.message, diagnostic.status, { code: diagnostic.code })
  }
}
