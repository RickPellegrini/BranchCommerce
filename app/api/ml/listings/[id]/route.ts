import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { getValidMlConnection, requestMlApi } from "@/lib/mercadolivre/storage"
import { marketplaceAccess } from "@/lib/mercadolivre/workspace-access"
import { z } from "zod"

const savedListing = z.object({
  id: z.string(),
  title: z.string().nullish(),
  price: z.number().finite().nullish(),
  available_quantity: z.number().int().nullish(),
  status: z.string().nullish(),
})

type UpdateListingBody = {
  title?: string
  price?: number
  availableQuantity?: number
  status?: "active" | "paused" | "closed"
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const userId = await requireAuthenticatedAppUserId()
    const company = new URL(request.url).searchParams.get("organizationId")
    const access = await marketplaceAccess(company ?? undefined)
    if (!access?.manageIntegrations) return jsonError("Sem permissão para editar anúncios.", 403)
    const { id: rawId } = await context.params
    if (!/^ML[A-Z]-?\d{1,18}$/i.test(rawId)) return jsonError("Anúncio inválido.", 400)
    const id = rawId.toUpperCase().replace("-", "")
    const payload = (await request.json().catch(() => null)) as UpdateListingBody | null
    if (!payload || typeof payload !== "object") return jsonError("Dados inválidos.", 400)

    const updatePayload: Record<string, unknown> = {}
    if (typeof payload.title === "string" && payload.title.trim()) {
      updatePayload.title = payload.title.trim()
    }
    if (typeof payload.price === "number" && Number.isFinite(payload.price) && payload.price >= 0) {
      updatePayload.price = payload.price
    }
    if (
      typeof payload.availableQuantity === "number" &&
      Number.isSafeInteger(payload.availableQuantity) &&
      payload.availableQuantity >= 0
    ) {
      updatePayload.available_quantity = payload.availableQuantity
    }
    if (payload.status && ["active", "paused", "closed"].includes(payload.status)) {
      updatePayload.status = payload.status
    }

    if (Object.keys(updatePayload).length === 0) {
      return jsonError("Nenhum campo valido para atualizar anuncio.", 400)
    }

    const connection = await getValidMlConnection(userId, access.organizationId)
    if (!(await access.stillCurrent()))
      return jsonError("Acesso alterado. Recarregue a página.", 403)
    const updated = await requestMlApi<Record<string, unknown>>(
      `/items/${id}`,
      connection.accessToken,
      {
        method: "PUT",
        body: updatePayload,
      },
    )

    const summary = savedListing.safeParse(updated).data
    if (!summary || summary.id !== id)
      return jsonError("Não foi possível confirmar a alteração. Confira o anúncio.", 502)
    return jsonOk(summary)
  } catch (error) {
    if (error instanceof Error && error.message.includes("nao autenticado")) {
      return jsonError("Usuario nao autenticado.", 401)
    }
    if (error instanceof Error && error.message.includes("nao conectada")) {
      return jsonError("Conta do Mercado Livre nao conectada.", 404)
    }
    return jsonError("Erro ao atualizar anuncio do Mercado Livre.", 500)
  }
}
