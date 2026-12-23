import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { getValidMlConnection, fetchMlApi } from "@/lib/mercadolivre/storage"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"

const quoteInput = z.object({
  organizationId: z.string().min(1),
  item_id: z
    .string()
    .regex(/^MLB\d+$/)
    .optional(),
  price: z.coerce.number().positive().finite(),
  category_id: z.string().regex(/^MLB\d+$/),
  listing_type_id: z.enum(["gold_special", "gold_pro"]),
  logistic_type: z
    .string()
    .regex(/^[a-z_]+$/)
    .optional(),
  shipping_mode: z
    .string()
    .regex(/^[a-z0-9_]+$/)
    .optional(),
  billable_weight: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.coerce.number().positive().finite().optional(),
  ),
  dimensions: z
    .string()
    .regex(/^\d+x\d+x\d+,\d+$/)
    .optional(),
  free_shipping: z.enum(["true", "false"]).optional(),
  condition: z.enum(["new", "used", "not_specified"]).optional(),
})
const feeSchema = z.object({
  currency_id: z.literal("BRL"),
  listing_type_id: z.string(),
  sale_fee_amount: z.number().finite().nonnegative(),
  sale_fee_details: z
    .object({
      percentage_fee: z.number().finite().nonnegative().nullish(),
      fixed_fee: z.number().finite().nonnegative().nullish(),
    })
    .nullish()
    .catch(null),
})

export async function GET(request: Request) {
  const parsed = quoteInput.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (
    !parsed.success ||
    (!parsed.data.item_id && !(parsed.data.shipping_mode && parsed.data.logistic_type))
  )
    return jsonError(
      "Informe preço, categoria, tipo do anúncio, logística, modalidade e peso faturável.",
      400,
    )
  try {
    const userId = await requireAuthenticatedAppUserId()
    const { organizationId, dimensions, free_shipping, condition, item_id, ...siteParams } =
      parsed.data
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current || current.organization._id !== organizationId)
      return jsonError("Empresa não selecionada.", 403)
    const connection = await getValidMlConnection(userId, current.organization._id)
    let shippingCost: number | null = null
    let billableWeight = siteParams.billable_weight
    // Keep the item ID separate from listing_prices. It can be used instead
    // of dimensions for shipping, including listings with no package attributes.
    const contexts: Record<string, string>[] = []
    if (dimensions && condition) {
      const measures = dimensions.split(/[x,]/).map(Number)
      if (!measures.every((v) => Number.isSafeInteger(v) && v > 0)) {
        if (!item_id) return jsonError("Dimensões e peso precisam ser positivos.", 400)
      } else contexts.push({ dimensions })
    }
    if (item_id) contexts.push({ item_id })
    const shippingSchema = z.object({
      coverage: z.object({
        all_country: z.object({
          list_cost: z.number().finite().nonnegative().nullish(),
          currency_id: z.literal("BRL"),
          billable_weight: z.number().finite().positive().nullish(),
        }),
      }),
    })
    if (free_shipping != null)
      for (const source of contexts) {
        const shippingParams = new URLSearchParams({
          ...source,
          verbose: "true",
          item_price: String(siteParams.price),
          listing_type_id: siteParams.listing_type_id,
          ...(siteParams.shipping_mode ? { mode: siteParams.shipping_mode } : {}),
          ...(siteParams.logistic_type ? { logistic_type: siteParams.logistic_type } : {}),
          ...(condition ? { condition } : {}),
          free_shipping,
        })
        try {
          const response = shippingSchema.parse(
            await fetchMlApi<unknown>(
              `/users/${connection.mlUserId}/shipping_options/free?${shippingParams}`,
              connection.accessToken,
            ),
          )
          const shipping = response.coverage.all_country
          shippingCost = shipping.list_cost ?? null
          billableWeight = shipping.billable_weight ?? billableWeight
          if (shippingCost !== null) break
        } catch {
          // An unavailable shipping quote is unknown, not zero.
        }
      }
    if (!billableWeight && !item_id)
      return jsonError("Informe o peso faturável real ou dimensões válidas para cotar.", 400)
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries({
      ...siteParams,
      billable_weight: billableWeight,
      currency_id: "BRL",
    })) {
      if (value != null) params.set(key, String(value))
    }
    const raw = await fetchMlApi<unknown>(
      `/sites/MLB/listing_prices?${params}`,
      connection.accessToken,
    )
    const candidates = z.array(feeSchema).parse(Array.isArray(raw) ? raw : [raw])
    const fee = candidates.find((x) => x.listing_type_id === siteParams.listing_type_id)
    if (!fee) return jsonError("O Mercado Livre não retornou a tarifa solicitada.", 502)
    return jsonOk({
      organizationId,
      saleFee: fee.sale_fee_amount,
      partial: !billableWeight || !siteParams.logistic_type || !siteParams.shipping_mode,
      commissionPercent: fee.sale_fee_details?.percentage_fee ?? null,
      fixedFee: fee.sale_fee_details?.fixed_fee ?? null,
      shippingCost,
      billableWeight,
      currency: fee.currency_id,
      fetchedAt: new Date().toISOString(),
    })
  } catch {
    return jsonError("Tarifa indisponível. Confirme a conexão e as informações do anúncio.", 502)
  }
}
