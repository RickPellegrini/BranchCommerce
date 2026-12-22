import { z } from "zod"

const amount = z.number().finite().nonnegative().nullish()
const schema = z.object({
  item_id: z.string(),
  status: z.enum(["winning", "sharing_first_place", "competing", "listed"]),
  currency_id: z.string().nullish(),
  current_price: amount,
  price_to_win: amount,
  consistent: z.boolean().nullish(),
  catalog_product_id: z.string().nullish(),
  competitors_sharing_first_place: z.number().int().nonnegative().nullish(),
  winner: z
    .object({
      item_id: z.string().nullish(),
      price: amount,
      currency_id: z.string().nullish(),
    })
    .nullish(),
})

export type CatalogCompetition = z.infer<typeof schema>
export function parseCatalogCompetition(value: unknown, itemId: string): CatalogCompetition | null {
  const result = schema.safeParse(value)
  return result.success && result.data.item_id === itemId && result.data.consistent !== false
    ? result.data
    : null
}
export function winnerDifference(competition?: CatalogCompetition | null): number | null {
  if (
    competition?.currency_id !== "BRL" ||
    competition.winner?.currency_id !== "BRL" ||
    competition.current_price == null ||
    competition.winner.price == null
  )
    return null
  return Math.round(competition.current_price * 100 - competition.winner.price * 100) / 100
}
export function safeListingUrl(value?: string | null): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    const host = url.hostname.toLowerCase()
    return url.protocol === "https:" &&
      (host === "mercadolivre.com.br" || host.endsWith(".mercadolivre.com.br")) &&
      !url.username &&
      !url.password
      ? url.href
      : null
  } catch {
    return null
  }
}
