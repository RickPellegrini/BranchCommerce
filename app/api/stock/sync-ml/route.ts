import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { requireMlConnection } from "@/lib/mercadolivre/server"
import { fetchAllUserItemIds, fetchItemDetailsBatched } from "@/lib/mercadolivre/batch-fetch"
import { mapMlItemToStockSyncListing, type MlStockSyncItem } from "@/lib/mercadolivre/stock-sync"

export async function POST() {
  try {
    const userId = await requireAuthenticatedAppUserId()
    const { connection } = await requireMlConnection()

    const allIds = await fetchAllUserItemIds(connection.accessToken, connection.mlUserId)

    const rawDetails = await fetchItemDetailsBatched<MlStockSyncItem>(
      allIds,
      connection.accessToken,
    )
    const sellerId = Number(connection.mlUserId)
    const items = rawDetails
      .map((r) => r.body)
      .filter((b): b is MlStockSyncItem => Boolean(b))
      .filter(
        (item) =>
          !Number.isFinite(sellerId) || item.seller_id == null || item.seller_id === sellerId,
      )

    console.log(
      `[sync-ml] mlUserId=${connection.mlUserId} items=${items.length} ids=${allIds.length}`,
    )

    const client = await getConvexHttpClient({ requireAuth: true })

    const mappedItems = items.map(mapMlItemToStockSyncListing)

    const reconcileResult = await client.mutation(api.stock.reconcileWithMlData, {
      userId,
      items: mappedItems,
    })

    const enrichResult = await client.mutation(api.stock.enrichPhotosFromMl, {
      userId,
      mlItems: mappedItems.map((i) => ({
        mlItemId: i.mlItemId,
        title: i.title,
        imageUrl: i.imageUrl,
        sku: i.sku,
      })),
    })

    const mergeResult = await client.mutation(api.stock.mergeProductDuplicates, {
      userId,
    })

    return Response.json({
      ok: true,
      data: {
        mlUserId: connection.mlUserId,
        totalMlItems: items.length,
        totalMlIdsSearched: allIds.length,
        ...reconcileResult,
        photosEnriched: enrichResult.enriched,
        mlIdsLinked: enrichResult.linked,
        mlAliasesAdded: enrichResult.aliasesAdded,
        duplicatesMerged: mergeResult.merged,
        duplicatesRemoved: mergeResult.removed,
      },
    })
  } catch (error) {
    return Response.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Erro desconhecido",
      },
      { status: 500 },
    )
  }
}
