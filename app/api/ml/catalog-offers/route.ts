import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"

const id = z.string().regex(/^MLB\d{1,18}$/)
const numeric = z
  .union([z.number().int().positive().safe(), z.string().regex(/^[1-9]\d{0,17}$/)])
  .transform(String)
const query = z
  .object({
    organizationId: z.string().min(1).max(128),
    product_id: id.optional(),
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
  catalog_product_id: id.nullish(),
  variations: z.array(z.object({ id: numeric, catalog_product_id: id.nullish() })).nullish(),
})
const product = z.object({
  id,
  site_id: z.literal("MLB").optional(),
  buy_box_winner: z
    .object({
      item_id: id,
      seller_id: numeric.nullish(),
      price: z.number().nullish(),
      currency_id: z.string().nullish(),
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
const offer = z.object({
  item_id: id,
  seller_id: numeric,
  site_id: z.literal("MLB").optional(),
  catalog_product_id: id.nullish(),
  status: z.literal("active").optional(),
  price: z.number().finite().positive().multipleOf(0.01),
  currency_id: z.literal("BRL"),
  listing_type_id: z.enum(["gold_pro", "gold_special", "free"]).nullish().catch(null),
  shipping: z
    .object({
      logistic_type: z
        .enum([
          "fulfillment",
          "cross_docking",
          "xd_drop_off",
          "drop_off",
          "self_service",
          "turbo",
          "custom",
        ])
        .nullish(),
    })
    .nullish()
    .catch(null),
})
const user = z.object({ id: numeric, nickname: z.string().trim().min(1).max(128) })
const entry = z
  .object({
    status_code: z.literal(200).optional(),
    code: z.literal(200).optional(),
    id: numeric.optional(),
    body: user,
  })
  .refine((e) => e.status_code === 200 || e.code === 200)
const changed = "O catálogo mudou. Abra a consulta novamente."

export async function GET(request: Request) {
  const input = query.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!input.success) return jsonError("Consulta inválida.", 400)
  const { organizationId, product_id, item_id, variation_id, offset } = input.data
  if ((!product_id && !item_id) || (variation_id && !item_id) || item_id === product_id)
    return jsonError("Identifique o produto de catálogo.", 400)
  try {
    const me = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current || current.organization._id !== organizationId)
      return jsonError("Empresa não selecionada.", 403)
    const { accessToken } = await getValidMlConnection(me, current.organization._id)
    const end = AbortSignal.any([request.signal, AbortSignal.timeout(14000)])
    const get = (path: string, ms = 5500) =>
      fetchMlApi<unknown>(path, accessToken, AbortSignal.any([end, AbortSignal.timeout(ms)]))
    let catalog = product_id
    // /p/ identifies a catalog directly. An individual listing or variation
    // requires an explicit relation. Never use title search or a suggested category.
    if (item_id && (!catalog || variation_id)) {
      const item = listing.parse(
        await get("/items/" + item_id + (variation_id ? "?include_attributes=all" : "")),
      )
      if (item.id !== item_id) return jsonError(changed, 409)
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
    }
    if (!catalog || catalog === item_id) return jsonError("Catálogo não identificado.", 422)
    const path = "/products/" + catalog
    const [meta, data] = await Promise.all([
      get(path),
      get(path + "/items?offset=" + offset + "&limit=20"),
    ])
    const info = product.parse(meta)
    const page = pageSchema.parse(data)
    if (info.id !== catalog || (page.paging?.offset != null && page.paging.offset !== offset))
      return jsonError(changed, 409)
    const seen = new Set<string>()
    const rows = page.results.flatMap((raw) => {
      const row = offer.safeParse(raw).data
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
    const ids = [...new Set(rows.map((r) => r.seller_id))]
    const names = new Map<string, string>()
    // Profile access is optional. Only expose a nickname matched by seller ID.
    const batches = Array.from({ length: Math.ceil(ids.length / 20) }, (_, i) =>
      ids.slice(i * 20, i * 20 + 20),
    )
    await Promise.all(
      batches.map(async (batch) => {
        const users = await get("/users/bulk?ids=" + batch.join(","), 3000).catch(() => null)
        if (!Array.isArray(users)) return
        for (const raw of users) {
          const profile = entry.safeParse(raw).data
          if (
            profile &&
            (!profile.id || profile.id === profile.body.id) &&
            batch.includes(profile.body.id)
          )
            names.set(profile.body.id, profile.body.nickname)
        }
      }),
    )
    const winner = info.buy_box_winner
    const next = offset + page.results.length
    const total = page.paging?.total
    const offers = rows.map((r) => ({
      itemId: r.item_id,
      sellerId: r.seller_id,
      nickname: names.get(r.seller_id) ?? null,
      price: r.price,
      plan: r.listing_type_id ?? null,
      logistics: r.shipping?.logistic_type ?? null,
      winner:
        winner?.item_id === r.item_id &&
        (!winner.seller_id || winner.seller_id === r.seller_id) &&
        (winner.price == null || winner.price === r.price) &&
        (!winner.currency_id || winner.currency_id === r.currency_id),
    }))
    return jsonOk({
      organizationId,
      productId: catalog,
      winnerId: winner?.item_id ?? null,
      offers,
      partial:
        total == null ||
        rows.length !== page.results.length ||
        next > total ||
        (!page.results.length && offset < total),
      nextOffset: total != null && next < total && next > offset ? next : null,
    })
  } catch {
    return jsonError("Não foi possível conferir as ofertas do catálogo.", 502)
  }
}
