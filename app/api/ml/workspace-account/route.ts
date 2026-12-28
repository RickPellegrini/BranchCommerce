import { canUseHunter } from "@/lib/branch-hunter/access"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import {
  getMlConnectionByAppUser,
  getValidMlConnection,
  fetchMlApi,
} from "@/lib/mercadolivre/storage"
import {
  classifyIntegrationError,
  type IntegrationStage,
} from "@/lib/mercadolivre/integration-diagnostic"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"

export async function GET(request: Request) {
  let stage: IntegrationStage = "session"
  try {
    const appUserId = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    stage = "tenant"
    const current = await client.query(api.organizations.getCurrent, {})
    const organizationId = new URL(request.url).searchParams.get("organizationId")
    if (!current || current.organization._id !== organizationId)
      return jsonError("Empresa não selecionada.", 403)
    if (!canUseHunter(current, true))
      return jsonError("O plano ou o perfil atual não permite usar o Branch Hunter.", 403)
    const redirectUri = process.env.MERCADO_LIVRE_REDIRECT_URI
    const configured = Boolean(
      process.env.MERCADO_LIVRE_CLIENT_ID && process.env.MERCADO_LIVRE_CLIENT_SECRET && redirectUri,
    )
    stage = "connection"
    const raw = await getMlConnectionByAppUser(appUserId, current.organization._id, "hunter")
    if (!raw) return jsonOk({ organizationId, configured, connected: false })
    if (!configured) return jsonOk({ organizationId, configured, connected: true, verified: false })
    try {
      const connection = await getValidMlConnection(appUserId, current.organization._id, "hunter")
      const account = await fetchMlApi<{ id: number; nickname?: string }>(
        "/users/me",
        connection.accessToken,
      )
      if (String(account.id) !== connection.mlUserId)
        return jsonError("Conta vinculada divergente.", 502)
      return jsonOk({
        organizationId,
        configured,
        connected: true,
        verified: true,
        nickname: account.nickname ?? null,
        sellerId: String(account.id),
      })
    } catch {
      return jsonOk({ organizationId, configured, connected: true, verified: false })
    }
  } catch (error) {
    const diagnostic = classifyIntegrationError(stage, error)
    console.warn("[ml-workspace-account]", diagnostic.code)
    return jsonError(diagnostic.message, diagnostic.status, { code: diagnostic.code })
  }
}
