import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import { monthRange, salesPage } from "@/lib/mercadolivre/workspace-sales-summary"
import {
  estimateGreenShipping,
  greenEligibility,
  parcelGrams,
  standardDelivery,
  standardScenario,
} from "@/lib/mercadolivre/shipping-reference"
import { shippingFacts } from "@/lib/mercadolivre/shipping-facts"
import { calculateShipping } from "@/lib/mercadolivre/calculator-shipping"
import {
  packageAttributes,
  packageDimensions,
  physicalWeight,
  volumeWeight,
  specificationDimensions,
} from "@/lib/mercadolivre/package-dimensions"
import { quoteSellerShipping } from "@/lib/mercadolivre/seller-shipping-quote"
import {
  shippingValidationMetrics,
  type FreightComparison,
  type TimedFreight,
  testEarlierCharges,
  summarizeComparisons,
} from "@/lib/mercadolivre/shipping-validation"

export const maxDuration = 60
const itemSchema = z.object({
  id: z.string().regex(/^MLB\d+$/),
  seller_id: z.union([z.number(), z.string()]),
  price: z.number().positive(),
  currency_id: z.literal("BRL"),
  listing_type_id: z.enum(["gold_special", "gold_pro"]),
  condition: z.enum(["new", "used", "not_specified"]).nullish(),
  attributes: packageAttributes,
  category_id: z
    .string()
    .regex(/^MLB\d+$/)
    .nullish()
    .catch(null),
  catalog_product_id: z
    .string()
    .regex(/^MLB\d+$/)
    .nullish()
    .catch(null),
  variations: z
    .array(z.object({ id: z.union([z.string(), z.number()]), attributes: packageAttributes }))
    .nullish(),
  shipping: z.object({
    mode: z.string().nullish(),
    logistic_type: z.string().nullish(),
    free_shipping: z.boolean().nullish(),
    dimensions: z.string().nullish(),
  }),
})
const shipmentSchema = z
  .object({
    id: z.union([z.string(), z.number()]),
    status: z.string(),
    shipping_items: z.array(z.object({ quantity: z.number().nullish() })).nullish(),
    status_history: z.object({ date_delivered: z.string().nullish() }).nullish(),
    date_delivered: z.string().nullish(),
  })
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
      !current?.access?.gestao ||
      current.organization._id !== params.get("organizationId") ||
      !["owner", "admin", "finance"].includes(current.membership.role)
    )
      return jsonError("Acesso restrito ao financeiro da empresa.", 403)
    const connection = await getValidMlConnection(user, current.organization._id)
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(45000)])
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
    const sellerProfile = await fetchMlApi<unknown>(
      "/users/" + connection.mlUserId,
      connection.accessToken,
      signal,
    ).catch(() => null)
    const green = greenEligibility(sellerProfile) === true
    // Shared shipments and multi-unit orders cannot be compared to a unit quote.
    const shipmentCounts = new Map<string, number>()
    for (const o of orders)
      if (o.shipping?.id != null) {
        const id = String(o.shipping.id)
        shipmentCounts.set(id, (shipmentCounts.get(id) ?? 0) + 1)
      }
    const selected: {
      soldAt: number
      shipmentId: string
      itemId: string
      price: number
      listingType: string
      title: string
      variationId?: string
    }[] = []
    const repeats: typeof selected = []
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
        !line.listing_type_id ||
        !["gold_special", "gold_pro"].includes(line.listing_type_id) ||
        (line.item?.variation_id != null && !/^\d+$/.test(String(line.item.variation_id)))
      )
        continue
      const target = seen.has(itemId) ? repeats : selected
      seen.add(itemId)
      target.push({
        soldAt: Date.parse(o.date_created ?? ""),
        shipmentId,
        itemId,
        price: line.unit_price,
        listingType: line.listing_type_id,
        title: line.item?.title ?? "",
        variationId: line.item?.variation_id == null ? undefined : String(line.item.variation_id),
      })
    }
    // One order per listing first, then independent shipments from repeat sales.
    selected.push(...repeats)
    const samples: FreightComparison[] = []
    const history: TimedFreight[] = []
    const reasons: Record<string, number> = {}
    const skip = (reason: string) => {
      reasons[reason] = (reasons[reason] ?? 0) + 1
    }
    let cursor = 0
    async function compare(row: (typeof selected)[number]) {
      const [shipmentRaw, costsRaw, itemRaw] = await Promise.all([
        fetchMlApi("/shipments/" + row.shipmentId, connection.accessToken, signal),
        fetchMlApi("/shipments/" + row.shipmentId + "/costs", connection.accessToken, signal),
        fetchMlApi(
          "/items/" + row.itemId + (row.variationId ? "?include_attributes=all" : ""),
          connection.accessToken,
          signal,
        ),
      ])
      const shipment = shipmentSchema.parse(shipmentRaw)
      if (String(shipment.id) !== row.shipmentId) return skip("Envio divergente")
      if (shipment.status !== "delivered") return skip("Ainda não entregue")
      if (
        shipment.shipping_items?.length &&
        (shipment.shipping_items.length !== 1 || shipment.shipping_items[0].quantity !== 1)
      )
        return skip("Pacote com vários itens ou quantidade incerta")
      const { logisticType: logistics, mode: shipmentMode } = shippingFacts(shipmentRaw)
      if (logistics === "self_service" || logistics === "turbo")
        return skip("Flex ou Turbo exige o custo contratado")
      const senders = costsSchema
        .parse(costsRaw)
        .senders.filter((s) => String(s.user_id) === connection.mlUserId)
      const actual = senders.length === 1 ? senders[0].cost : null
      if (actual == null) return skip("Sem cobrança identificada do vendedor")
      const item = itemSchema.parse(itemRaw)
      if (item.id !== row.itemId || String(item.seller_id) !== connection.mlUserId)
        return skip("Anúncio divergente")
      const variation = item.variations?.find((v) => String(v.id) === row.variationId)
      if (row.variationId && !variation) return skip("Variação não encontrada")
      const mode = shipmentMode ?? item.shipping.mode
      if (
        !logistics ||
        !mode ||
        !standardDelivery(mode, logistics) ||
        logistics !== item.shipping.logistic_type ||
        mode !== item.shipping.mode
      )
        return skip("Logística divergente ou ausente")
      if (item.shipping.free_shipping == null || item.condition !== "new")
        return skip("Condição ou envio fora do padrão")
      const attrs = variation?.attributes ?? item.attributes
      const packed = variation
        ? packageDimensions(attrs)
        : parcelGrams(item.shipping.dimensions)
          ? item.shipping.dimensions
          : packageDimensions(attrs)
      const dimensions = packed ?? specificationDimensions(attrs)
      const physical = physicalWeight(attrs)?.grams,
        volume = volumeWeight(attrs)?.grams
      const base = {
        price: row.price,
        listingType: row.listingType,
        mode,
        logistics,
        condition: item.condition,
        freeShipping: row.price >= 79 || item.shipping.free_shipping,
        categoryId: item.category_id ?? undefined,
        requireContextForZero: true,
      }
      // Reuse identical requests only inside this comparison. No historical charge
      // or post-sale measurement enters the simulated pre-sale quote.
      const requests = new Map<string, Promise<unknown>>()
      const provider = (path: string, timeout: AbortSignal) => {
        if (path === "/users/" + connection.mlUserId) return Promise.resolve(sellerProfile)
        let pending = requests.get(path)
        if (!pending) {
          pending = fetchMlApi<unknown>(
            path,
            connection.accessToken,
            AbortSignal.any([signal, timeout]),
          )
          requests.set(path, pending)
        }
        return pending
      }
      const offer = { ...base, itemId: row.itemId, variationId: row.variationId }
      const [computed, byItem, byDimensions] = await Promise.all([
        calculateShipping(
          {
            ...offer,
            organizationId: params.get("organizationId")!,
            seller: connection.mlUserId,
            auto: true,
            simulate: true,
            fast: false,
            special: false,
            dimensions,
            specification: !packed && !!dimensions,
            physical,
            volume,
            productId: item.catalog_product_id ?? undefined,
          },
          provider,
        ),
        quoteSellerShipping(connection.mlUserId, offer, provider),
        dimensions
          ? quoteSellerShipping(connection.mlUserId, { ...base, dimensions }, provider)
          : null,
      ])
      if (signal.aborted) return skip("Consulta interrompida")
      const estimate =
        computed.shippingEstimate ??
        standardScenario({
          price: row.price,
          title: row.title,
          dimensions,
          physicalGrams: physical,
          volumeGrams: volume,
        })
      if (!estimate) return skip("Sem simulação válida")
      const grams = estimate.grams ?? parcelGrams(packed)
      const reference = green
        ? estimateGreenShipping(
            row.price,
            byItem.billableWeight ?? byDimensions?.billableWeight ?? parcelGrams(packed) ?? 0,
          )
        : null
      history.push({
        shipmentId: row.shipmentId,
        itemId: row.itemId,
        variationId: row.variationId,
        listingType: row.listingType,
        logisticType: logistics,
        price: row.price,
        soldAt: row.soldAt,
        deliveredAt: Date.parse(
          shipment.status_history?.date_delivered ?? shipment.date_delivered ?? "",
        ),
        actual,
      })
      samples.push({
        soldAt: Number.isFinite(row.soldAt) ? row.soldAt : null,
        itemId: row.itemId,
        title: row.title,
        price: row.price,
        priceChanged: row.price !== item.price,
        logisticType: logistics,
        actual,
        itemQuote: byItem.cost,
        dimensionsQuote: byDimensions?.cost ?? null,
        reference,
        automatic: estimate.cost,
        source: estimate.source,
        grams,
      })
    }
    // Bound the number of calls even if every shipment is ineligible.
    const limit = Math.min(120, selected.length)
    while (cursor < limit && samples.length < 50 && !signal.aborted) {
      const batch = selected.slice(
        cursor,
        cursor + Math.min(5, 50 - samples.length, limit - cursor),
      )
      cursor += batch.length
      await Promise.all(
        batch.map((row) => compare(row).catch(() => skip("Consulta ou resposta indisponível"))),
      )
    }
    const latest = await client.query(api.organizations.getCurrent, {})
    if (
      !latest?.access?.gestao ||
      latest.organization._id !== current.organization._id ||
      !["owner", "admin", "finance"].includes(latest.membership.role)
    )
      return jsonError("Acesso alterado. Atualize a página.", 403)
    return jsonOk({
      organizationId: current.organization._id,
      month,
      completeOrders: complete,
      reasons,
      selected: cursor,
      skipped: cursor - samples.length,
      excludedBeforeSelection: orders.length - selected.length,
      partial: samples.length < 50 && (cursor < selected.length || signal.aborted),
      summary: summarizeComparisons(samples),
      backtest: testEarlierCharges(history, samples),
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
