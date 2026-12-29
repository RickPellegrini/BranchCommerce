import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import {
  classifyIntegrationError,
  type IntegrationStage,
} from "@/lib/mercadolivre/integration-diagnostic"
import { AdsError, adsPeriod, readProductAds } from "@/lib/mercadolivre/product-ads"
import { getMlConnectionByAppUser, getValidMlConnection } from "@/lib/mercadolivre/storage"
import { marketplaceAccess } from "@/lib/mercadolivre/workspace-access"

export const maxDuration = 60

export async function GET(request: Request) {
  let stage: IntegrationStage = "session"
  try {
    const userId = await requireAuthenticatedAppUserId()
    const params = new URL(request.url).searchParams
    if (params.getAll("month").length !== 1 || params.getAll("organizationId").length !== 1)
      return jsonError("Informe uma empresa e um mês.", 400)
    const month = params.get("month") ?? ""
    const period = adsPeriod(month)

    stage = "tenant"
    const access = await marketplaceAccess(params.get("organizationId"))
    if (!access?.reports) return jsonError("Acesso restrito ao financeiro da empresa.", 403)
    const { organizationId } = access

    stage = "connection"
    const connection = await getValidMlConnection(userId, organizationId)
    if (connection.organizationId !== organizationId)
      return jsonError("Conta vinculada divergente.", 409)

    stage = "provider"
    const metrics = await readProductAds(connection, period, AbortSignal.timeout(35000))

    // Both the user's workspace and its seller connection can change during pagination.
    stage = "tenant"
    if (!(await access.stillCurrent()))
      return jsonError("Acesso alterado. Recarregue a página.", 403)
    const current = await getMlConnectionByAppUser(userId, organizationId)
    if (current?._id !== connection._id || current?.mlUserId !== connection.mlUserId)
      return jsonError("A conta vinculada mudou. Consulte novamente.", 409)
    return jsonOk({ organizationId, month, ...period, ...metrics })
  } catch (error) {
    if (error instanceof AdsError) return jsonError(error.message, error.status)
    const diagnostic = classifyIntegrationError(stage, error)
    return jsonError(diagnostic.message, diagnostic.status)
  }
}
