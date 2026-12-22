import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
const results = z.array(z.object({ status_code: z.number(), body: z.unknown().optional() }))
const itemSchema = z.object({
  id: z.string(),
  seller_id: z.union([z.string(), z.number()]),
  secure_thumbnail: z.string().nullish(),
})
export async function GET(request: Request) {
  try {
    const userId = await requireAuthenticatedAppUserId()
    const query = new URL(request.url).searchParams
    const ids = [...new Set((query.get("ids") ?? "").split(",").filter(Boolean))]
    if (!ids.length || ids.length > 40 || ids.some((id) => !/^ML[A-Z]\d+$/.test(id)))
      return jsonError("Itens inválidos.", 400)
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current || current.organization._id !== query.get("organizationId"))
      return jsonError("Empresa não selecionada.", 403)
    const connection = await getValidMlConnection(userId, current.organization._id)
    const chunks = Array.from({ length: Math.ceil(ids.length / 20) }, (_, i) =>
      ids.slice(i * 20, i * 20 + 20),
    )
    const data = await Promise.all(
      chunks.map(async (chunk) =>
        results.parse(
          await fetchMlApi<unknown>(
            `/items/bulk?ids=${encodeURIComponent(chunk.join(","))}`,
            connection.accessToken,
          ),
        ),
      ),
    )
    const images: Record<string, string> = {}
    for (const row of data.flat()) {
      const parsed = itemSchema.safeParse(row.body)
      if (!parsed.success) continue
      const item = parsed.data
      if (
        row.status_code !== 200 ||
        !item ||
        String(item.seller_id) !== connection.mlUserId ||
        !ids.includes(item.id) ||
        !item.secure_thumbnail
      )
        continue
      try {
        const url = new URL(item.secure_thumbnail)
        if (
          url.protocol === "https:" &&
          (url.hostname === "mlstatic.com" || url.hostname.endsWith(".mlstatic.com"))
        )
          images[item.id] = url.href
      } catch {
        /* Invalid URL: ignore only this thumbnail. */
      }
    }
    return jsonOk({ organizationId: current.organization._id, images })
  } catch {
    return jsonError("Fotos temporariamente indisponíveis.", 502)
  }
}
