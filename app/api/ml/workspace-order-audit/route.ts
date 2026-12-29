import { z } from "zod"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import {
  classifyIntegrationError,
  type IntegrationStage,
} from "@/lib/mercadolivre/integration-diagnostic"
import {
  fetchMlApi,
  getMlConnectionByAppUser,
  getValidMlConnection,
} from "@/lib/mercadolivre/storage"
import { marketplaceAccess } from "@/lib/mercadolivre/workspace-access"
import { monthRange, salesPage } from "@/lib/mercadolivre/workspace-sales-summary"

export const maxDuration = 60

const created = z.iso.datetime({ offset: true })
type Count = { orders: number; cents: number | null; units: number | null }
const empty = (): Count => ({ orders: 0, cents: 0, units: 0 })
const report = ({ orders, cents, units }: Count) => ({
  orders,
  amount: cents === null ? null : cents / 100,
  units,
})

function count(row: Count, order: z.infer<typeof salesPage>["results"][number]) {
  row.orders++
  const amount = order.total_amount
  const cents = amount == null ? null : Math.round(amount * 100)
  row.cents =
    row.cents !== null &&
    order.currency_id === "BRL" &&
    cents !== null &&
    cents / 100 === amount &&
    Number.isSafeInteger(row.cents + cents)
      ? row.cents + cents
      : null
  if (!order.order_items?.length) row.units = null
  for (const { quantity } of order.order_items ?? []) {
    if (row.units === null) break
    row.units = quantity && Number.isSafeInteger(row.units + quantity) ? row.units + quantity : null
  }
}

// Read-only comparison of all orders by creation month. Never feed these totals into the DRE.
export async function GET(request: Request) {
  let stage: IntegrationStage = "session"
  try {
    const userId = await requireAuthenticatedAppUserId()
    const params = new URL(request.url).searchParams
    if (params.getAll("month").length !== 1 || params.getAll("organizationId").length !== 1)
      return jsonError("Informe uma empresa e um mês.", 400)
    const month = params.get("month") ?? ""
    const range = monthRange(month)
    const now = new Date()
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(now)
    if (!range || month > today.slice(0, 7)) return jsonError("Período inválido.", 400)
    const from = Date.parse(range.from),
      to = Date.parse(range.to)
    if (from < now.setUTCFullYear(now.getUTCFullYear() - 1))
      return jsonError("O histórico de pedidos não cobre este mês inteiro.", 422)
    stage = "tenant"
    const access = await marketplaceAccess(params.get("organizationId"))
    if (!access?.reports) return jsonError("Acesso restrito ao financeiro da empresa.", 403)
    const { organizationId } = access
    stage = "connection"
    const connection = await getValidMlConnection(userId, organizationId)
    if (connection.organizationId !== organizationId || !/^[1-9]\d*$/.test(connection.mlUserId))
      return jsonError("Conta vinculada divergente.", 409)

    stage = "provider"
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(35000)])
    const seen = new Set<string>()
    const total = empty()
    const groups = new Map<string, Count>()
    let expected: number | undefined
    for (let page = 0; page < 20; page++) {
      signal.throwIfAborted()
      const query = new URLSearchParams({
        seller: connection.mlUserId,
        "order.date_created.from": range.from,
        "order.date_created.to": range.to,
        offset: String(seen.size),
        limit: "50",
        sort: "date_desc",
      })
      const { paging, results } = salesPage.parse(
        await fetchMlApi<unknown>(`/orders/search?${query}`, connection.accessToken, signal),
      )
      expected ??= paging.total
      if (
        paging.offset !== seen.size ||
        paging.total !== expected ||
        results.length > paging.limit ||
        seen.size + results.length > expected
      )
        return jsonError("A lista de pedidos mudou. Consulte novamente.", 409)
      for (const order of results) {
        if (!order.seller || String(order.seller.id) !== connection.mlUserId)
          return jsonError("Conta divergente.", 403)
        const id = String(order.id)
        if (
          !/^[1-9]\d*$/.test(id) ||
          (typeof order.id === "number" && !Number.isSafeInteger(order.id)) ||
          seen.has(id)
        )
          return jsonError(
            "Há pedidos sem identificação segura ou repetidos. Consulte novamente.",
            409,
          )
        seen.add(id)
        const instant = created.parse(order.date_created)
        const time = Date.parse(instant)
        // ML rounds date filters to the hour. Keep the local month half-open.
        if (time < from || time >= to) continue
        if (!order.status || !/^[a-z][a-z_]{0,63}$/.test(order.status))
          return jsonError("Não foi possível confirmar a situação de todos os pedidos.", 502)
        const group = groups.get(order.status) ?? empty()
        count(group, order)
        count(total, order)
        groups.set(order.status, group)
      }
      if (seen.size === expected || !results.length) break
    }
    if (seen.size !== expected)
      return jsonError("A consulta não cobriu todos os pedidos do mês.", 422)

    stage = "tenant"
    if (!(await access.stillCurrent()))
      return jsonError("Acesso alterado. Recarregue a página.", 403)
    const current = await getMlConnectionByAppUser(userId, organizationId)
    if (current?._id !== connection._id || current?.mlUserId !== connection.mlUserId)
      return jsonError("A conta vinculada mudou. Consulte novamente.", 409)
    return jsonOk({
      organizationId,
      month,
      fetchedAt: new Date().toISOString(),
      total: report(total),
      byStatus: Array.from(groups, ([status, group]) => ({ status, ...report(group) })),
    })
  } catch (error) {
    const diagnostic = classifyIntegrationError(stage, error)
    return jsonError(diagnostic.message, diagnostic.status)
  }
}
