import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import { normalizeItemId, resolveItemImages } from "@/lib/mercadolivre/item-images"

export const maxDuration = 60
export async function GET(request: Request) {
  try {
    const userId = await requireAuthenticatedAppUserId()
    const query = new URL(request.url).searchParams
    const rawIds = [...new Set((query.get("ids") ?? "").split(",").filter(Boolean))]
    if (!rawIds.length || rawIds.length > 40 || rawIds.some((id) => !normalizeItemId(id)))
      return jsonError("Itens inválidos.", 400)
    const ids = rawIds.map((id) => normalizeItemId(id)!)
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current?.access?.gestao || current.organization._id !== query.get("organizationId"))
      return jsonError("Empresa não selecionada.", 403)
    const connection = await getValidMlConnection(userId, current.organization._id)
    const images = await resolveItemImages(ids, connection.mlUserId, (path) =>
      fetchMlApi(path, connection.accessToken),
    )
    if (Object.keys(images).length < ids.length)
      console.warn("[ml-workspace-item-images] incomplete", {
        requested: ids.length,
        resolved: Object.keys(images).length,
      })
    return jsonOk({ organizationId: current.organization._id, images })
  } catch {
    console.warn("[ml-workspace-item-images] unavailable")
    return jsonError("Fotos temporariamente indisponíveis.", 502)
  }
}
