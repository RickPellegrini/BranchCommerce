import { z } from "zod"

export function normalizeItemId(value: string | null | undefined) {
  const match = value?.trim().match(/^(ML[A-Z])-?(\d+)$/i)
  return match ? match[1].toUpperCase() + match[2] : null
}

/** Only URLs actually supplied by the Mercado Livre API; upgrade its legacy HTTP CDN URL. */
export function mlImageUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      !(url.hostname === "mlstatic.com" || url.hostname.endsWith(".mlstatic.com"))
    )
      return null
    url.protocol = "https:"
    return url.href
  } catch {
    return null
  }
}

const picture = z.object({ secure_url: z.string().nullish(), url: z.string().nullish() })
const item = z.object({
  id: z.string(),
  seller_id: z.union([z.string(), z.number()]),
  secure_thumbnail: z.string().nullish(),
  thumbnail: z.string().nullish(),
  pictures: z.array(picture).nullish(),
})
const bulk = z.array(
  z.object({
    status_code: z.number().optional(),
    code: z.number().optional(),
    body: z.unknown().optional(),
  }),
)

export function imageFromItem(raw: unknown, id: string, sellerId: string): string | null {
  const parsed = item.safeParse(raw)
  if (
    !parsed.success ||
    normalizeItemId(parsed.data.id) !== id ||
    String(parsed.data.seller_id) !== sellerId
  )
    return null
  const detail = parsed.data
  for (const candidate of [
    detail.secure_thumbnail,
    detail.thumbnail,
    ...(detail.pictures ?? []).flatMap((p) => [p.secure_url, p.url]),
  ]) {
    const url = mlImageUrl(candidate)
    if (url && !url.includes("/processing-image/")) return url
  }
  return null
}

/** A failed batch, absent thumbnail or legacy payload must not suppress other products. */
export async function resolveItemImages(
  ids: string[],
  sellerId: string,
  fetchItem: (path: string) => Promise<unknown>,
) {
  const images: Record<string, string> = {}
  const unique = [...new Set(ids.map(normalizeItemId).filter((id): id is string => id !== null))]
  const chunks = Array.from({ length: Math.ceil(unique.length / 20) }, (_, i) =>
    unique.slice(i * 20, i * 20 + 20),
  )
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const rows = bulk.parse(
          await fetchItem(`/items/bulk?ids=${encodeURIComponent(chunk.join(","))}`),
        )
        for (const row of rows) {
          if (![200, 206].includes(row.status_code ?? row.code ?? 0)) continue
          const parsed = item.safeParse(row.body)
          if (!parsed.success) continue
          const id = normalizeItemId(parsed.data.id)
          if (!id || !chunk.includes(id)) continue
          const url = imageFromItem(row.body, id, sellerId)
          if (url) images[id] = url
        }
      } catch {
        /* Fallback to documented individual item endpoint. */
      }
    }),
  )
  const missing = unique.filter((id) => !images[id])
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(missing.length, 4) }, async () => {
      for (;;) {
        const id = missing[next++]
        if (!id) break
        try {
          const url = imageFromItem(await fetchItem(`/items/${id}`), id, sellerId)
          if (url) images[id] = url
        } catch {
          /* Individual unavailable items have no image. */
        }
      }
    }),
  )
  return images
}
