import { canUseHunter } from "@/lib/branch-hunter/access"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { canCheckPurchaseLimits } from "@/lib/branch-hunter/stock-access"
import {
  checkCatalogFlex,
  parseFlexQuery,
  withinSignal,
} from "@/lib/mercadolivre/catalog-flex-check"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import { getValidMlConnection } from "@/lib/mercadolivre/storage"

export async function GET(request: Request) {
  const input = parseFlexQuery(new URL(request.url).searchParams)
  if (!input) return jsonError("Consulta inválida.", 400)
  const { organizationId, productId, candidates } = input
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 11000)
  const end = AbortSignal.any([request.signal, controller.signal])
  let session = false
  try {
    const me = await withinSignal(end, requireAuthenticatedAppUserId)
    const client = await withinSignal(end, () => getConvexHttpClient({ requireAuth: true }))
    const current = await withinSignal(end, () => client.query(api.organizations.getCurrent, {}))
    session = true
    if (!current) return jsonError("Empresa não selecionada.", 403)
    if (current.organization._id !== organizationId)
      return jsonError("Empresa alterada. Recarregue o anúncio.", 403)
    if (!canUseHunter(current))
      return jsonError("O plano ou o perfil atual não permite usar o Branch Hunter.", 403)
    if (!(await withinSignal(end, () => canCheckPurchaseLimits(me, current.membership))))
      return jsonError("Consulta de Flex indisponível para esta conta.", 403)
    const { accessToken } = await withinSignal(end, () =>
      getValidMlConnection(me, current.organization._id, "hunter"),
    )
    const result = await checkCatalogFlex(candidates, productId, accessToken, end)
    return jsonOk({ organizationId, productId, ...result })
  } catch {
    if (end.aborted) return jsonError("Consulta de Flex interrompida.", 504)
    if (!session) return jsonError("Entre na sua conta BranchCommerce.", 401)
    return jsonError("Não foi possível consultar o Flex.", 502)
  } finally {
    clearTimeout(timer)
  }
}
