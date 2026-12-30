import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { decryptToken, isEncrypted } from "@/lib/crypto/token-cipher"
import {
  reconcilePayments,
  reconciliationPage,
  sellerFreight,
  type ReconciliationOrder,
} from "@/lib/finance/payment-reconciliation"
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
import { monthRange } from "@/lib/mercadolivre/workspace-sales-summary"
import { MP_API } from "@/lib/mercadopago/http"
import { getMpConnectionByAppUser, getValidMpConnection } from "@/lib/mercadopago/storage"

export const maxDuration = 60
const maxDetails = 300

// Keep the existing seller grants. Only refresh expired sessions, via the
// scoped integration. This report never creates sales or ledger entries.
function activeToken(connection: { accessToken: string; expiresAt: number }) {
  if (
    !connection.accessToken ||
    !Number.isFinite(connection.expiresAt) ||
    connection.expiresAt <= Date.now()
  )
    return null
  return isEncrypted(connection.accessToken)
    ? decryptToken(connection.accessToken)
    : connection.accessToken
}

async function detailsById<T>(
  ids: string[],
  signal: AbortSignal,
  read: (id: string) => Promise<T>,
) {
  const data = new Map<string, T>()
  const unique = Array.from(new Set(ids)).slice(0, maxDetails)
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(5, unique.length) }, async () => {
      while (cursor < unique.length && !signal.aborted) {
        const id = unique[cursor++]
        try {
          data.set(id, await read(id))
        } catch {
          // An unavailable detail stays unknown. The report displays the affected order.
        }
      }
    }),
  )
  return data
}

export async function GET(request: Request) {
  let stage: IntegrationStage = "session"
  try {
    const userId = await requireAuthenticatedAppUserId()
    const params = new URL(request.url).searchParams
    const month = params.get("month") ?? ""
    const range = monthRange(month)
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
      new Date(),
    )
    if (
      !range ||
      month > today.slice(0, 7) ||
      params.getAll("month").length !== 1 ||
      params.getAll("organizationId").length !== 1
    )
      return jsonError("Informe uma empresa e um mês válido.", 400)
    const cutoff = new Date()
    if (Date.parse(range.from) < cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1))
      return jsonError("O Mercado Livre não cobre este mês inteiro no histórico de pedidos.", 422)
    stage = "tenant"
    const access = await marketplaceAccess(params.get("organizationId"))
    if (!access?.reports) return jsonError("Acesso restrito ao financeiro da empresa.", 403)
    const { organizationId } = access
    stage = "connection"
    const readAccounts = () =>
      Promise.all([
        getMlConnectionByAppUser(userId, organizationId),
        getMpConnectionByAppUser(userId, organizationId),
      ])
    const [ml, mp] = await readAccounts()
    if (!ml) return jsonError("Conecte a conta do Mercado Livre da empresa.", 409)
    const renewal = access.manageIntegrations ? { code: "MP_RECONNECT" } : undefined
    if (!mp)
      return jsonError(
        "O administrador precisa conectar o Mercado Pago do vendedor para consultar os repasses.",
        409,
        renewal,
      )
    if (
      ml.organizationId !== organizationId ||
      mp.organizationId !== organizationId ||
      !/^[1-9]\d+$/.test(ml.mlUserId) ||
      ml.mlUserId !== mp.mpUserId ||
      mp.liveMode === false
    )
      return jsonError(
        "Confira se as duas conexões são do mesmo vendedor e estão em produção.",
        409,
      )
    let mlToken = activeToken(ml)
    if (!mlToken && ml.refreshToken) {
      const renewed = await getValidMlConnection(userId, organizationId).catch(() => null)
      if (
        renewed?._id === ml._id &&
        renewed.organizationId === organizationId &&
        renewed.mlUserId === ml.mlUserId
      )
        mlToken = activeToken(renewed)
    }
    if (!mlToken) return jsonError("Renove a conexão do Mercado Livre em Configurações.", 409)
    let mpToken = activeToken(mp)
    if (!mpToken && mp.refreshToken) {
      const renewed = await getValidMpConnection(userId, organizationId).catch(() => null)
      if (
        renewed?._id === mp._id &&
        renewed.organizationId === organizationId &&
        renewed.mpUserId === mp.mpUserId &&
        renewed.liveMode !== false
      )
        mpToken = activeToken(renewed)
    }
    if (!mpToken)
      return jsonError(
        renewal
          ? "Renove a conexão do Mercado Pago com a conta do vendedor."
          : "Peça ao administrador para renovar a conexão do Mercado Pago.",
        409,
        renewal,
      )

    stage = "provider"
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(40000)])
    const seen = new Set<string>()
    const orders: ReconciliationOrder[] = []
    let expected: number | undefined
    for (let page = 0; page < 20; page++) {
      signal.throwIfAborted()
      const query = new URLSearchParams({
        seller: ml.mlUserId,
        "order.date_created.from": range.from,
        "order.date_created.to": range.to,
        sort: "date_desc",
        limit: "50",
        offset: String(seen.size),
      })
      const { paging, results } = reconciliationPage.parse(
        await fetchMlApi<unknown>(`/orders/search?${query}`, mlToken, signal),
      )
      expected ??= paging.total
      if (
        paging.offset !== seen.size ||
        expected !== paging.total ||
        results.length > paging.limit ||
        seen.size + results.length > expected
      )
        return jsonError("A lista de pedidos mudou. Consulte novamente.", 409)
      for (const order of results) {
        if (order.seller.id !== ml.mlUserId) return jsonError("Conta do vendedor divergente.", 403)
        if (seen.has(order.id))
          return jsonError("O Mercado Livre repetiu pedidos. Consulte novamente.", 409)
        seen.add(order.id)
        const date = Date.parse(order.date_created)
        if (date >= Date.parse(range.from) && date < Date.parse(range.to)) orders.push(order)
      }
      if (seen.size === expected || !results.length) break
    }
    if (seen.size !== expected)
      return jsonError("A consulta não cobriu todos os pedidos do mês.", 422)

    const payments = orders.flatMap((o) => o.payments?.map((p) => p.id) ?? [])
    const shipments = orders.flatMap((o) => (o.shipping?.id ? [o.shipping.id] : []))
    let blocked = false
    let needsRenewal = false
    const [details, freight] = await Promise.all([
      detailsById(payments, signal, async (id) => {
        if (blocked) return null
        // Do not log the response body or expose the payer's identity.
        const response = await fetch(`${MP_API}/v1/payments/${id}`, {
          method: "GET",
          cache: "no-store",
          redirect: "error",
          signal,
          headers: { Authorization: `Bearer ${mpToken}`, Accept: "application/json" },
        })
        if (response.status === 401) needsRenewal = true
        if (response.status === 401 || response.status === 429) blocked = true
        return response.ok ? ((await response.json()) as unknown) : null
      }),
      detailsById(shipments, signal, async (id) =>
        sellerFreight(
          await fetchMlApi<unknown>(`/shipments/${id}/costs`, mlToken, signal),
          ml.mlUserId,
        ),
      ),
    ])
    request.signal.throwIfAborted()
    stage = "tenant"
    const [latestMl, latestMp] = await readAccounts()
    if (!(await access.stillCurrent()))
      return jsonError("Acesso alterado. Recarregue a página.", 403)
    if (
      latestMl?._id !== ml._id ||
      latestMl.mlUserId !== ml.mlUserId ||
      latestMl.organizationId !== organizationId ||
      latestMp?._id !== mp._id ||
      latestMp.mpUserId !== mp.mpUserId ||
      latestMp.organizationId !== organizationId ||
      latestMp.liveMode === false
    )
      return jsonError("A conta vinculada mudou. Consulte novamente.", 409)
    if (needsRenewal)
      return jsonError(
        "O Mercado Pago solicitou nova autorização da conta do vendedor.",
        502,
        renewal,
      )
    if (payments.length && !Array.from(details.values()).some(Boolean))
      return jsonError(
        "O Mercado Pago não retornou os pagamentos. Confira o acesso da conta e tente novamente.",
        502,
      )
    return jsonOk(
      reconcilePayments({
        organizationId,
        month,
        orders,
        details,
        freight,
        now: new Date(),
        detailLimit:
          new Set(payments).size > maxDetails || new Set(shipments).size > maxDetails
            ? maxDetails
            : null,
      }),
    )
  } catch (error) {
    const diagnostic = classifyIntegrationError(stage, error)
    return jsonError(diagnostic.message, diagnostic.status)
  }
}
