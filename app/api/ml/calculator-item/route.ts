import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"

const id = z.string().regex(/^MLB\d+$/)
const itemSchema = z.object({
  id: id.optional(),
  item_id: id.optional(),
  seller_id: z.union([z.string(), z.number()]),
  category_id: id,
  price: z.number().positive(),
  currency_id: z.literal("BRL"),
  listing_type_id: z.string(),
  condition: z.string().nullish(),
  status: z.string().nullish(),
  sold_quantity: z.number().nonnegative().nullish(),
  shipping: z
    .object({
      mode: z.string().nullish(),
      logistic_type: z.string().nullish(),
      dimensions: z.string().nullish(),
      free_shipping: z.boolean().nullish(),
      tags: z.array(z.string()).nullish(),
    })
    .nullish(),
})

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const listingId = id.safeParse(params.get("id"))
  if (!listingId.success) return jsonError("Identificador inválido.", 400)
  try {
    const userId = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current || current.organization._id !== params.get("organizationId"))
      return jsonError("Empresa não selecionada.", 403)
    const connection = await getValidMlConnection(userId, current.organization._id)
    const token = connection.accessToken
    let raw: unknown
    if (params.get("catalog") === "true") {
      const product = z
        .object({ buy_box_winner: z.object({ item_id: id }).passthrough().nullish() })
        .parse(await fetchMlApi<unknown>(`/products/${listingId.data}`, token))
      if (!product.buy_box_winner) return jsonError("Catálogo sem anúncio ganhador.", 404)
      const winner = product.buy_box_winner.item_id
      try {
        raw = await fetchMlApi<unknown>(`/items/${winner}`, token)
      } catch {
        raw = product.buy_box_winner
      }
    } else {
      raw = await fetchMlApi<unknown>(`/items/${listingId.data}`, token)
    }
    const item = itemSchema.parse(raw)
    return jsonOk({
      organizationId: current.organization._id,
      itemId: item.id ?? item.item_id,
      ownItem: String(item.seller_id) === connection.mlUserId && item.status === "active",
      category: item.category_id,
      price: item.price,
      listingType: item.listing_type_id,
      condition: item.condition ?? null,
      logistics: item.shipping?.logistic_type ?? null,
      mode: item.shipping?.mode ?? null,
      freeShipping: item.shipping?.free_shipping ?? null,
      mandatoryFreeShipping: item.shipping?.tags?.includes("mandatory_free_shipping") ?? false,
      dimensions: item.shipping?.dimensions ?? null,
      sold: item.sold_quantity ?? null,
    })
  } catch {
    return jsonError("Dados do anúncio indisponíveis no Mercado Livre.", 502)
  }
}
