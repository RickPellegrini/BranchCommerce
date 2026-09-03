import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"

export async function GET() {
  try {
    const appUserId = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    const statuses = await client.query(api.mercadopago.getSyncStatuses, { appUserId })
    return jsonOk(statuses)
  } catch (error) {
    if (error instanceof Error && error.message.includes("nao autenticado")) {
      return jsonError("Usuario nao autenticado.", 401)
    }
    return jsonError(
      "Erro ao consultar status de sincronizacao.",
      500,
      error instanceof Error ? error.message : "Erro desconhecido",
    )
  }
}
