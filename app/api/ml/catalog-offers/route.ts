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
  catalog_product_id: id.nullish(),
  variations: z.array(z.object({ id: numeric, catalog_product_id: id.nullish() })).nullish(),
})
const product = z.object({
  id,
  site_id: z.literal("MLB").optional(),
  name: z.string().trim().min(1).max(500).nullish().catch(null),
  buy_box_winner: z
    .object({
      item_id: id,
      seller_id: numeric.nullish(),
      listing_type_id: z.unknown(),
      shipping: z.unknown(),
      catalog_product_id: z.unknown(),
      site_id: z.unknown(),
      status: z.unknown(),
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
const user = z.object({
  seller_reputation: z
    .object({ level_id: z.enum(["1_red", "2_orange", "3_yellow", "4_light_green", "5_green"]) })
    .nullish()
    .catch(null),
  id: numeric,
  nickname: z.string().trim().min(1).max(128),
})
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
  let stage = "session"
  try {
    const me = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current || current.organization._id !== organizationId)
      return jsonError("Empresa não selecionada.", 403)
    stage = "connection"
    const { accessToken } = await getValidMlConnection(me, current.organization._id)
    const end = AbortSignal.any([request.signal, AbortSignal.timeout(14000)])
    const get = (path: string, ms = 5500) =>
      fetchMlApi<unknown>(path, accessToken, AbortSignal.any([end, AbortSignal.timeout(ms)]))
    let catalog = product_id
    // /p/ identifies a catalog directly. An individual listing or variation
    // requires an explicit relation. Never use title search or a suggested category.
    if (item_id && (!catalog || variation_id)) {
      stage = "variation"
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
    stage = "catalog"
    let denied = false
    const read = async (url: string, source: string) => {
      try {
        return await get(url, 4100)
      } catch (error) {
        const code =
          error && typeof error === "object" && "status" in error ? Number(error.status) : 0
        if (source === "offers" && code === 403) denied = true
        console.warn("[catalog-offers]", source, code || "network")
        return null
      }
    }
    const [meta, data] = await Promise.all([
      read(path, "product"),
      read(path + "/items?offset=" + offset + "&limit=20", "offers"),
    ])
    const info = product.safeParse(meta).data
    if (info && info.id !== catalog) return jsonError(changed, 409)
    let result = pageSchema.safeParse(data).data
    if (!result && !denied && offset === 0 && !end.aborted) {
      result = pageSchema.safeParse(await read(path + "/items", "first-page")).data
    }
    if (result?.paging?.offset != null && result.paging.offset !== offset)
      return jsonError(changed, 409)
    const page = result ?? { results: [], paging: null }
    const candidate = info?.buy_box_winner
    const winner =
      candidate &&
      (!candidate.catalog_product_id || candidate.catalog_product_id === catalog) &&
      (!candidate.site_id || candidate.site_id === "MLB") &&
      (!candidate.status || candidate.status === "active")
        ? candidate
        : null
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
    // The page supplies only candidate identifiers. Never trust its price, seller,
    // item status or catalog relation. A bulk match must confirm all four.
    const candidates = [
      ...new Set([...(item_id ? [item_id] : []), ...(input.data.candidate_ids ?? [])]),
    ]
      .filter((x) => x !== catalog)
      .slice(0, 20)
    let recovered = false
    if (!rows.length && !offset && info && candidates.length && !end.aborted) {
      const bulk = await read("/items/bulk?ids=" + encodeURIComponent(candidates.join(",")), "bulk")
      const members = z.array(z.unknown()).safeParse(bulk).data ?? []
      const codes = new Set<number>()
      for (const raw of members) {
        const entry = z
          .object({ status_code: z.number().int(), id: id.optional(), body: z.unknown() })
          .safeParse(raw).data
        if (!entry) continue
        codes.add(entry.status_code)
        if (entry.status_code !== 200) continue
        const body = z
          .object({
            id,
            site_id: z.literal("MLB"),
            catalog_product_id: z.literal(catalog),
            catalog_listing: z.literal(true),
            status: z.literal("active"),
          })
          .passthrough()
          .safeParse(entry.body).data
        if (
          !body ||
          (entry.id && entry.id !== body.id) ||
          !candidates.includes(body.id) ||
          seen.has(body.id)
        )
          continue
        const row = offer.safeParse({ ...body, item_id: body.id }).data
        if (!row) continue
        seen.add(body.id)
        recovered = true
        rows.push(row)
      }
      console.info(
        "[catalog-offers] validation",
        JSON.stringify({
          candidates: candidates.length,
          entries: members.length,
          codes: [...codes],
          confirmed: rows.length,
        }),
      )
    }
    let winnerOnly = false
    if (!rows.length && offset === 0) {
      const first = offer.safeParse(winner).data
      if (
        first &&
        first.item_id !== catalog &&
        (!first.catalog_product_id || first.catalog_product_id === catalog)
      ) {
        rows.push(first)
        winnerOnly = true
      }
    }
    if (!result || !info || page.results.length !== seen.size) {
      console.warn(
        "[catalog-offers] coverage",
        JSON.stringify({
          product: !!info,
          restricted: denied,
          winner: !!winner,
          winnerOnly,
          page: !!result,
          received: page.results.length,
          valid: seen.size,
        }),
      )
    }
    if (!result && !rows.length && !info?.name)
      return jsonError("O Mercado Livre não confirmou as ofertas deste catálogo.", 502)
    stage = "profiles"
    const ids = [...new Set(rows.map((r) => r.seller_id))]
    const profiles = new Map<string, z.infer<typeof user>>()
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
            profiles.set(profile.body.id, profile.body)
        }
      }),
    )
    const next = offset + page.results.length
    const total = page.paging?.total
    const offers = rows.map((r) => ({
      itemId: r.item_id,
      sellerId: r.seller_id,
      nickname: profiles.get(r.seller_id)?.nickname ?? null,
      reputation: profiles.get(r.seller_id)?.seller_reputation?.level_id ?? null,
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
      productName: info?.name ?? null,
      restricted: denied && !result,
      winnerId: winner?.item_id ?? null,
      offers,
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
    return jsonError(
      stage === "variation"
        ? "Não foi possível confirmar a variação do anúncio."
        : "Não foi possível conferir as ofertas do catálogo.",
      502,
    )
  }
}
