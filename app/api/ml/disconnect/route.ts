import type { Id } from "@/convex/_generated/dataModel"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { disconnectMlConnection } from "@/lib/mercadolivre/storage"

export async function POST(request: Request) {
  try {
    const appUserId = await requireAuthenticatedAppUserId()
    if (request.headers.get("origin") !== new URL(request.url).origin)
      return jsonError("Origem inválida.", 403)
    const organizationId = new URL(request.url).searchParams.get(
      "organizationId",
    ) as Id<"organizations"> | null
    if (!organizationId) return jsonError("Empresa obrigatória.", 400)
    const result = await disconnectMlConnection(appUserId, organizationId)
    return jsonOk({
      disconnected: Boolean((result as { removed?: boolean } | null)?.removed ?? true),
    })
  } catch (error) {
    if (error instanceof Error && error.message.includes("nao autenticado")) {
      return jsonError("Usuario nao autenticado.", 401)
    }
    return jsonError(
      "Nao foi possivel desconectar a conta do Mercado Livre.",
      500,
      error instanceof Error ? error.message : "Erro desconhecido",
    )
  }
}
