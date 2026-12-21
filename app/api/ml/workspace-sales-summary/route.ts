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
import type { z } from "zod"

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
    return jsonOk({
      ...summary,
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
