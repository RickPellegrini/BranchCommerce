import { z } from "zod"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import { marketplaceAccess } from "@/lib/mercadolivre/workspace-access"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import { findStockMatches, loadStockItem } from "@/lib/mercadolivre/stock-links"
import { getStoreServerKey } from "@/lib/store/server-key"

export const maxDuration = 60

const selection = z
  .object({
    itemId: z.string().regex(/^MLB\d{4,20}$/),
    variationId: z.string().regex(/^\d{0,24}$/),
  })
  .strict()
async function handle(request: Request, picked?: z.infer<typeof selection>) {
  try {
    const userId = await requireAuthenticatedAppUserId()
    const query = new URL(request.url).searchParams
    const productId = query.get("productId") as Id<"supplyInventory"> | null
    const access = await marketplaceAccess(query.get("organizationId"))
    if (!access?.manageIntegrations || !productId)
      return jsonError("Acesso restrito à administração.", 403)
    const { client, organizationId } = access
    const scope = { organizationId, productId }
    const { sku, sellerId } = await client.query(api.full.linkSource, scope)
    if (!sellerId || !sku || query.get("sku") !== sku || query.get("sellerId") !== sellerId)
      return jsonError("Confira o produto e a conta vinculada.", 409)
    const connection = await getValidMlConnection(userId, organizationId)
    if (connection.mlUserId !== sellerId) return jsonError("A conta vinculada mudou.", 409)
    const signal = AbortSignal.timeout(35000)
    const read = (path: string) => fetchMlApi<unknown>(path, connection.accessToken, signal)
    if (!picked) {
      const itemId = query.get("itemId")
      if (itemId !== null && !selection.shape.itemId.safeParse(itemId).success)
        return jsonError("Confira o código MLB.", 400)
      const result = itemId
        ? { matches: await loadStockItem(read, itemId, sellerId, sku), complete: true }
        : await findStockMatches(read, sellerId, sku)
      if (!(await access.stillCurrent()))
        return jsonError("O acesso mudou. Recarregue a página.", 403)
      return jsonOk(result)
    }
    // Recheck with the provider on commit. Never trust metadata from a search result.
    const match = (await loadStockItem(read, picked.itemId, sellerId, sku)).find(
      (m) => m.variationId === picked.variationId,
    )
    if (!match || !(await access.stillCurrent()))
      return jsonError("Confira o vendedor, o SKU e a variação.", 409)
    const { thumbnail, permalink } = match
    try {
      await client.mutation(api.full.link, {
        ...scope,
        ...picked,
        listing: { sellerId, sku, serverKey: getStoreServerKey(), thumbnail, permalink },
      })
    } catch {
      return jsonError(
        "Confira se o anúncio já está vinculado ou se houve uma alteração no cadastro.",
        409,
      )
    }
    return jsonOk({ linked: true })
  } catch {
    return jsonError("Não foi possível conferir os anúncios da conta. Tente novamente.", 502)
  }
}
export async function GET(request: Request) {
  return handle(request)
}
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return jsonError("Origem inválida.", 403)
  const params = selection.safeParse(await request.json().catch(() => null))
  if (!params.success) return jsonError("Confira o anúncio e a variação.", 400)
  return handle(request, params.data)
}
