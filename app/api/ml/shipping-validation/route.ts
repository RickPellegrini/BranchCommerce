import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import { monthRange, salesPage } from "@/lib/mercadolivre/workspace-sales-summary"
import { estimateGreenShipping } from "@/lib/mercadolivre/shipping-reference"
import { shippingFacts } from "@/lib/mercadolivre/shipping-facts"
import { packageDimensions } from "@/lib/mercadolivre/package-dimensions"
import { quoteSellerShipping } from "@/lib/mercadolivre/seller-shipping-quote"
import {
  shippingValidationMetrics,
  type ValidationSample,
} from "@/lib/mercadolivre/shipping-validation"

export const maxDuration = 60
const itemSchema = z.object({
  id: z.string().regex(/^MLB\d+$/),
  seller_id: z.union([z.number(), z.string()]),
  price: z.number().positive(),
  currency_id: z.literal("BRL"),
  listing_type_id: z.enum(["gold_special", "gold_pro"]),
  condition: z.enum(["new", "used", "not_specified"]).nullish(),
  attributes: z
    .array(
      z.object({
        id: z.string(),
        value_name: z.string().nullish(),
        value_struct: z.object({ number: z.number(), unit: z.string() }).nullish().catch(null),
      }),
    )
    .nullish(),
  shipping: z.object({
    mode: z.string().nullish(),
    logistic_type: z.string().nullish(),
    free_shipping: z.boolean().nullish(),
    dimensions: z.string().nullish(),
  }),
})
const shipmentSchema = z
  .object({ id: z.union([z.string(), z.number()]), status: z.string() })
  .passthrough()
const costsSchema = z.object({
  senders: z.array(
    z.object({
      user_id: z.union([z.string(), z.number()]),
      cost: z.number().finite().nonnegative().nullish(),
    }),
  ),
})

// Read-only, on demand. Current quotes are indicative comparisons with past charges.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const month = params.get("month") ?? ""
  const range = monthRange(month)
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
    new Date(),
  )
  if (!range || month > today.slice(0, 7)) return jsonError("Período inválido.", 400)
  try {
    const user = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (
      !current ||
      current.organization._id !== params.get("organizationId") ||
      !["owner", "admin", "finance"].includes(current.membership.role)
    )
      return jsonError("Acesso restrito ao financeiro da empresa.", 403)
    const connection = await getValidMlConnection(user, current.organization._id)
    const signal = AbortSignal.timeout(45000)
    const orders: z.infer<typeof salesPage>["results"] = []
    let offset = 0,
      total: number | null = null,
      complete = false
    for (let page = 0; page < 20; page++) {
      const query = new URLSearchParams({
        seller: connection.mlUserId,
        "order.status": "paid",
        "order.date_created.from": range.from,
        "order.date_created.to": range.to,
        offset: String(offset),
        limit: "50",
        sort: "date_desc",
      })
      const data = salesPage.parse(
        await fetchMlApi(`/orders/search?${query}`, connection.accessToken, signal),
      )
      if (data.results.some((r) => r.seller && String(r.seller.id) !== connection.mlUserId))
        return jsonError("Conta divergente.", 403)
      if (data.paging.offset !== offset || (total !== null && total !== data.paging.total)) break
      total = data.paging.total
      orders.push(...data.results)
      offset += data.results.length
      if (offset === total) {
        complete = true
        break
      }
      if (!data.results.length || offset > total) break
    }
    if (!complete)
      return jsonError(
        "O período não foi integralmente consultado. Selecione um mês com menos pedidos.",
        422,
      )
    const seller = z
      .object({ reputation: z.object({ level_id: z.string().nullish() }).nullish() })
      .safeParse(
        await fetchMlApi<unknown>(
          `/users/${connection.mlUserId}`,
          connection.accessToken,
          signal,
        ).catch(() => null),
      )
    const green = seller.success && seller.data.reputation?.level_id === "5_green"
    // Shared shipments and multi-unit orders cannot be compared to a unit quote.
    const shipmentCounts = new Map<string, number>()
    for (const o of orders)
      if (o.shipping?.id != null) {
        const id = String(o.shipping.id)
        shipmentCounts.set(id, (shipmentCounts.get(id) ?? 0) + 1)
      }
    const selected: {
      shipmentId: string
      itemId: string
      price: number
      listingType: string | null
    }[] = []
    const seen = new Set<string>()
    // Randomize eligible orders before choosing unique listings.
    for (let i = orders.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      ;[orders[i], orders[j]] = [orders[j], orders[i]]
    }
    for (const o of orders) {
      const line = o.order_items?.[0],
        itemId = line?.item?.id,
        shipmentId = String(o.shipping?.id ?? "")
      if (
        o.status !== "paid" ||
        o.currency_id !== "BRL" ||
        o.order_items?.length !== 1 ||
        line?.quantity !== 1 ||
        !line.unit_price ||
        !itemId ||
        !/^MLB\d+$/.test(itemId) ||
        !/^\d+$/.test(shipmentId) ||
        shipmentCounts.get(shipmentId) !== 1 ||
        seen.has(itemId)
      )
        continue
      seen.add(itemId)
      selected.push({
        shipmentId,
        itemId,
        price: line.unit_price,
        listingType: line.listing_type_id ?? null,
      })
      if (selected.length === 50) break
    }
    const samples: ValidationSample[] = []
    const reasons: Record<string, number> = {}
    const skip = (reason: string) => {
      reasons[reason] = (reasons[reason] ?? 0) + 1
    }
    let cursor = 0,
      skipped = 0
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        while (cursor < selected.length && !signal.aborted) {
          const row = selected[cursor++]
          try {
            const [shipmentRaw, costsRaw, itemRaw] = await Promise.all([
              fetchMlApi(`/shipments/${row.shipmentId}`, connection.accessToken, signal),
              fetchMlApi(`/shipments/${row.shipmentId}/costs`, connection.accessToken, signal),
              fetchMlApi(`/items/${row.itemId}`, connection.accessToken, signal),
            ])
            const shipment = shipmentSchema.parse(shipmentRaw),
              costs = costsSchema.parse(costsRaw),
              item = itemSchema.parse(itemRaw)
            const senders = costs.senders.filter((s) => String(s.user_id) === connection.mlUserId)
            const actual = senders.length === 1 ? senders[0].cost : null
            const logistics = shippingFacts(shipmentRaw).logisticType
            const reason =
              String(shipment.id) !== row.shipmentId
                ? "Envio divergente"
                : shipment.status !== "delivered"
                  ? "Ainda não entregue"
                  : actual == null
                    ? "Frete histórico indisponível"
                    : item.id !== row.itemId || String(item.seller_id) !== connection.mlUserId
                      ? "Anúncio divergente"
                      : item.price !== row.price
                        ? "Preço atual diferente da venda"
                        : !row.listingType || row.listingType !== item.listing_type_id
                          ? "Tipo de anúncio divergente ou ausente"
                          : !logistics || logistics !== item.shipping.logistic_type
                            ? "Logística divergente ou ausente"
                            : item.shipping.free_shipping == null ||
                                !item.condition ||
                                !item.shipping.mode
                              ? "Dados atuais incompletos"
                              : null
            if (
              reason ||
              actual == null ||
              !logistics ||
              item.shipping.free_shipping == null ||
              !item.condition ||
              !item.shipping.mode
            ) {
              skip(reason ?? "Dados incompletos")
              skipped++
              continue
            }
            const dimensions = /^\d+x\d+x\d+,\d+$/.test(item.shipping.dimensions ?? "")
              ? item.shipping.dimensions
              : packageDimensions(item.attributes)
            const base = {
              price: row.price,
              listingType: item.listing_type_id,
              mode: item.shipping.mode,
              logistics,
              condition: item.condition,
              freeShipping: item.shipping.free_shipping,
            }
            const provider = (path: string, timeout: AbortSignal) =>
              fetchMlApi(path, connection.accessToken, AbortSignal.any([signal, timeout]))
            const byItem = await quoteSellerShipping(
              connection.mlUserId,
              { ...base, itemId: row.itemId },
              provider,
            )
            const byDimensions = dimensions
              ? await quoteSellerShipping(connection.mlUserId, { ...base, dimensions }, provider)
              : null
            const reference =
              green &&
              item.condition === "new" &&
              item.shipping.free_shipping &&
              row.price >= 79 &&
              ["drop_off", "cross_docking", "xd_drop_off"].includes(logistics)
                ? estimateGreenShipping(
                    row.price,
                    byItem.billableWeight ?? byDimensions?.billableWeight ?? 0,
                  )
                : null
            samples.push({
              itemId: row.itemId,
              logisticType: logistics,
              actual,
              itemQuote: byItem.cost,
              dimensionsQuote: byDimensions?.cost ?? null,
              reference,
            })
          } catch {
            skip("Consulta ou resposta indisponível")
            skipped++
          }
        }
      }),
    )
    const latest = await client.query(api.organizations.getCurrent, {})
    if (
      latest?.organization._id !== current.organization._id ||
      !["owner", "admin", "finance"].includes(latest.membership.role)
    )
      return jsonError("Acesso alterado. Atualize a página.", 403)
    return jsonOk({
      organizationId: current.organization._id,
      month,
      completeOrders: complete,
      reasons,
      selected: selected.length,
      skipped: skipped + (selected.length - cursor),
      metrics: shippingValidationMetrics(samples),
      samples: samples.sort((a, b) => a.itemId.localeCompare(b.itemId)),
      note: "Comparação indicativa com cotações atuais. Reputação, regras e embalagem podem ter mudado.",
    })
  } catch {
    return jsonError(
      "Não foi possível validar os fretes. Confira a conexão e tente novamente.",
      502,
    )
  }
}
