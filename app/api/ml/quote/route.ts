import { z } from "zod"
import type { Id } from "@/convex/_generated/dataModel"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { getValidMlConnection, fetchMlApi } from "@/lib/mercadolivre/storage"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"

const quoteInput = z.object({
  organizationId: z.string().min(1),
  price: z.coerce.number().positive().finite(),
  category_id: z.string().regex(/^MLB\d+$/),
  listing_type_id: z.enum(["gold_special", "gold_pro"]),
  logistic_type: z.string().regex(/^[a-z_]+$/),
  shipping_mode: z.string().regex(/^[a-z0-9_]+$/),
  billable_weight: z.coerce.number().positive().finite(),
})
const feeSchema = z.object({
  currency_id: z.literal("BRL"),
  listing_type_id: z.string(),
  sale_fee_amount: z.number().finite().nonnegative(),
})

export async function GET(request: Request) {
  const parsed = quoteInput.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!parsed.success)
    return jsonError(
      "Informe preço, categoria, tipo do anúncio, logística, modalidade e peso faturável.",
      400,
    )
  try {
    const userId = await requireAuthenticatedAppUserId()
    const { organizationId, ...siteParams } = parsed.data
    const connection = await getValidMlConnection(userId, organizationId as Id<"organizations">)
    const params = new URLSearchParams(
      Object.entries(siteParams).map(([key, value]) => [key, String(value)]),
    )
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
      currency: fee.currency_id,
      fetchedAt: new Date().toISOString(),
    })
  } catch {
    return jsonError("Tarifa indisponível. Confirme a conexão e os parâmetros na API oficial.", 502)
  }
}
