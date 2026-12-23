import { shippingFacts } from "@/lib/mercadolivre/shipping-facts"
import { getOutcomes } from "@/lib/mercadolivre/outcomes"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import {
  classifyIntegrationError,
  type IntegrationStage,
} from "@/lib/mercadolivre/integration-diagnostic"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import { monthRange, salesPage, summarizeSales } from "@/lib/mercadolivre/workspace-sales-summary"
import { z } from "zod"
import { summarizeProductCosts } from "@/lib/mercadolivre/product-costs"
import { summarizeCompleted, type ShipmentFacts } from "@/lib/mercadolivre/completed-sales"

export const maxDuration = 60

export async function GET(request: Request) {
  let stage: IntegrationStage = "session"
  try {
    const userId = await requireAuthenticatedAppUserId()
    const params = new URL(request.url).searchParams
    const month = params.get("month") ?? ""
    const range = monthRange(month)
    if (!range) return jsonError("Período inválido.", 400)
    const currentMonth = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" })
      .format(new Date())
      .slice(0, 7)
    if (month > currentMonth) return jsonError("Selecione um mês atual ou anterior.", 400)
    const client = await getConvexHttpClient({ requireAuth: true })
    stage = "tenant"
    const current = await client.query(api.organizations.getCurrent, {})
    if (
      !current ||
      current.organization._id !== params.get("organizationId") ||
      !["owner", "admin", "finance"].includes(current.membership.role)
    )
      return jsonError("Acesso restrito ao financeiro da empresa.", 403)
    // The provider retains up to 12 months, so do not report zero for an older month.
    const cutoff = new Date()
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1)
    if (Date.parse(range.from) < cutoff.getTime())
      return jsonError(
        "O Mercado Livre disponibiliza até 12 meses de pedidos. Este mês pode estar incompleto.",
        422,
      )
    stage = "connection"
    const connection = await getValidMlConnection(userId, current.organization._id)
    stage = "provider"
    const rows: z.infer<typeof salesPage>["results"] = []
    let offset = 0,
      total: number | undefined,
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
        await fetchMlApi<unknown>(`/orders/search?${query}`, connection.accessToken),
      )
      if (data.paging.offset !== offset || (total !== undefined && total !== data.paging.total))
        break
      total = data.paging.total
      rows.push(...data.results)
      offset += data.results.length
      if (offset === total) {
        complete = true
        break
      }
      if (!data.results.length || offset > total) break
    }
    const summary = summarizeSales(month, rows, complete)
    const ids = [...new Set(summary.recent.flatMap((r) => (r.shipmentId ? [r.shipmentId] : [])))]
    const facts = new Map<string, ShipmentFacts>()
    const signal = AbortSignal.timeout(35000)
    let cursor = 0
    const orderShipping = new Map(
      summary.recent.filter((r) => r.shipmentId).map((r) => [r.shipmentId!, r.orderShipping]),
    )
    const shipmentSchema = z
      .object({
        id: z.union([z.string(), z.number()]).nullish(),
        status: z.string().nullish(),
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
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        while (cursor < Math.min(ids.length, 300) && !signal.aborted) {
          const id = ids[cursor++]
          const [shipment, costs] = await Promise.all([
            fetchMlApi<unknown>(`/shipments/${id}`, connection.accessToken, signal)
              .then((x) => shipmentSchema.parse(x))
              .catch(() => null),
            fetchMlApi<unknown>(`/shipments/${id}/costs`, connection.accessToken, signal)
              .then((x) => costsSchema.parse(x))
              .catch(() => null),
          ])
          if (shipment?.id != null && String(shipment.id) !== id) continue
          const sender = costs?.senders.filter((x) => String(x.user_id) === connection.mlUserId)
          facts.set(id, {
            ...shippingFacts(shipment, orderShipping.get(id)),
            cost: sender?.length === 1 ? (sender[0].cost ?? null) : null,
          })
        }
      }),
    )
    const financial = summarizeCompleted(summary, facts)
    const versions = await client.query(api.finance.getProductCostHistory, {
      organizationId: current.organization._id,
    })
    const defaults = await client.query(api.finance.getMarketplaceCostDefaults, {
      organizationId: current.organization._id,
    })
    const flexIds = ids.filter((id) => facts.get(id)?.logisticType === "self_service")
    const credits = flexIds.length
      ? await client
          .query(api.finance.flexCredits, {
            organizationId: current.organization._id,
            shipmentIds: flexIds,
          })
          .catch(() => null)
      : []
    const productCosts = summarizeProductCosts(
      summary,
      financial,
      versions,
      defaults,
      credits ?? [],
    )
    return jsonOk({
      outcomes: getOutcomes(summary, financial, productCosts),
      productCosts,
      flexCreditsAvailable: credits !== null,
      ...summary,
      financial,
      recent: params.get("detail") === "true" ? summary.recent : summary.recent.slice(0, 5),
      organizationId: current.organization._id,
      month,
      fetchedAt: new Date().toISOString(),
    })
  } catch (error) {
    const diagnostic = classifyIntegrationError(stage, error)
    console.warn("[ml-workspace-sales-summary]", diagnostic.code)
    return jsonError(diagnostic.message, diagnostic.status, { code: diagnostic.code })
  }
}
