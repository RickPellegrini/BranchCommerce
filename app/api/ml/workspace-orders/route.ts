import { z } from "zod"
import type { Id } from "@/convex/_generated/dataModel"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import {
  classifyIntegrationError,
  type IntegrationStage,
} from "@/lib/mercadolivre/integration-diagnostic"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"

const order = z.object({
  id: z.union([z.string(), z.number()]),
  status: z.string().nullish(),
  date_created: z.string().nullish(),
  total_amount: z.number().finite().nullish(),
  currency_id: z.string().nullish(),
  order_items: z
    .array(z.object({ item: z.object({ id: z.string().nullish(), title: z.string().nullish() }) }))
    .nullish(),
})
const response = z.object({
  paging: z.object({
    total: z.number().int().nonnegative(),
    offset: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
  }),
  results: z.array(order),
})

export async function GET(request: Request) {
  let stage: IntegrationStage = "session"
  try {
    const userId = await requireAuthenticatedAppUserId()
    const query = new URL(request.url).searchParams
    const organizationId = query.get("organizationId") as Id<"organizations"> | null
    const offset = Number(query.get("offset") ?? "0")
    if (!organizationId || !Number.isSafeInteger(offset) || offset < 0)
      return jsonError("Consulta invalida.", 400)
    stage = "connection"
    const connection = await getValidMlConnection(userId, organizationId)
    const params = new URLSearchParams({
      seller: connection.mlUserId,
      offset: String(offset),
      limit: "20",
      sort: "date_desc",
    })
    stage = "provider"
    const data = response.parse(
      await fetchMlApi<unknown>(`/orders/search?${params}`, connection.accessToken),
    )
    // Only request and expose the fields required for the seller's own order list.
    return jsonOk({ ...data, organizationId, fetchedAt: new Date().toISOString() })
  } catch (error) {
    const diagnostic = classifyIntegrationError(stage, error)
    console.warn("[ml-workspace-orders]", diagnostic.code)
    return jsonError(diagnostic.message, diagnostic.status, { code: diagnostic.code })
  }
}
