import { z } from "zod"
import { safeListingUrl } from "./catalog-competition"
import { imageFromItem, mlImageUrl } from "./item-images"

const id = z.union([z.string(), z.number().int().safe()]).transform(String)
const fields = {
  seller_custom_field: z.string().nullish(),
  attributes: z
    .array(z.object({ id: z.string().nullish(), value_name: z.string().nullish() }))
    .nullish(),
}
const listing = z.object({
  ...fields,
  id: z.string().regex(/^MLB\d{4,20}$/),
  seller_id: id,
  title: z.string(),
  status: z.string().nullish(),
  permalink: z.string().nullish(),
  pictures: z
    .array(
      z.object({
        id: z.string().nullish(),
        secure_url: z.string().nullish(),
        url: z.string().nullish(),
      }),
    )
    .nullish(),
  variations: z
    .array(
      z.object({
        ...fields,
        id: id.pipe(z.string().regex(/^\d{1,24}$/)),
        picture_ids: z.array(z.string()).nullish(),
        attribute_combinations: z.array(z.object({ value_name: z.string().nullish() })).nullish(),
      }),
    )
    .nullish(),
})
const page = z.object({
  results: z.array(z.string().regex(/^MLB\d{4,20}$/)),
  paging: z.object({ total: z.number().int().nonnegative() }).optional(),
})
type Read = (path: string) => Promise<unknown>
export type StockMatch = {
  itemId: string
  variationId: string
  title: string
  status: string
  thumbnail?: string
  permalink?: string
}
function ownSku(value: Pick<z.infer<typeof listing>, "attributes" | "seller_custom_field">) {
  const attributes = value.attributes?.filter((field) => field.id === "SELLER_SKU") ?? []
  if (attributes.length > 1) return ""
  return (
    attributes[0]?.value_name?.trim() ||
    value.seller_custom_field?.trim() ||
    ""
  ).toUpperCase()
}
function listingUrl(value: string | null | undefined, itemId: string) {
  const href = safeListingUrl(value)
  if (!href || href.length > 2048) return
  const url = new URL(href)
  if (
    url.port ||
    !new RegExp("MLB-?" + itemId.slice(3) + "(?![0-9])", "i").test(url.pathname + url.search)
  )
    return
  url.hash = ""
  return url.href
}
export function exactMatches(
  raw: unknown,
  itemId: string,
  sellerId: string,
  sku: string,
): StockMatch[] {
  const item = listing.parse(raw)
  if (!sku || item.id !== itemId || item.seller_id !== sellerId || item.status === "closed")
    return []
  const base = {
    itemId,
    title: item.title,
    status: item.status ?? "",
    permalink: listingUrl(item.permalink, itemId),
  }
  if (!item.variations?.length) {
    if (ownSku(item) !== sku) return []
    const thumbnail = imageFromItem(raw, itemId, sellerId)
    return [
      {
        ...base,
        variationId: "",
        thumbnail: thumbnail && thumbnail.length <= 1024 ? thumbnail : undefined,
      },
    ]
  }
  // No parent SKU or generic thumbnail can establish a variant's color.
  return item.variations.flatMap((variation) => {
    if (ownSku(variation) !== sku) return []
    const thumbnail = variation.picture_ids
      ?.map((id) => item.pictures?.find((p) => p.id === id))
      .flatMap((p) => [mlImageUrl(p?.secure_url), mlImageUrl(p?.url)])
      .find(
        (url): url is string => !!url && url.length <= 1024 && !url.includes("/processing-image/"),
      )
    const title = [item.title, ...(variation.attribute_combinations ?? []).map((a) => a.value_name)]
      .filter(Boolean)
      .join(" · ")
    return [{ ...base, variationId: variation.id, title, thumbnail }]
  })
}
export async function loadStockItem(read: Read, itemId: string, sellerId: string, sku: string) {
  const item = await read("/items/" + itemId + "?include_attributes=all")
  return exactMatches(item, itemId, sellerId, sku)
}
export async function findStockMatches(read: Read, sellerId: string, sku: string) {
  // Stock stores upper case. ML also accepts legacy, case-sensitive custom codes.
  const searches = [...new Set([sku, sku.toLowerCase()])].flatMap((value) =>
    ["seller_sku", "sku"].map((key) => new URLSearchParams({ [key]: value, limit: "20" })),
  )
  const pages = await Promise.allSettled(
    searches.map(async (params) =>
      page.parse(await read("/users/" + sellerId + "/items/search?" + params)),
    ),
  )
  const results = pages.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []))
  if (!results.length) throw Error("Busca indisponível.")
  const ids = [...new Set(results.flatMap((p) => p.results))]
  let complete =
    results.length === pages.length &&
    results.every((p) => !p.paging || p.paging.total <= p.results.length) &&
    ids.length <= 20
  const matches: StockMatch[] = []
  for (let offset = 0; offset < Math.min(ids.length, 20); offset += 4) {
    const batch = await Promise.allSettled(
      ids.slice(offset, offset + 4).map((id) => loadStockItem(read, id, sellerId, sku)),
    )
    for (const row of batch) {
      if (row.status === "fulfilled") matches.push(...row.value)
      else complete = false
    }
  }
  return { matches, complete }
}
