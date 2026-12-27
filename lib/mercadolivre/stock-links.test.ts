import { expect, it, vi } from "vitest"
import { exactMatches, findStockMatches } from "./stock-links"
const item = {
  id: "MLB456789",
  seller_id: 22,
  title: "Produto",
  status: "paused",
  seller_custom_field: "old",
  attributes: [{ id: "SELLER_SKU", value_name: "local" }],
  secure_thumbnail: "https://http2.mlstatic.com/abc.jpg",
  permalink: "https://produto.mercadolivre.com.br/MLB-456789-produto-_JM",
}
it("requires the exact SKU, seller and item for every listing including paused items", () => {
  const parse = (opts: Partial<typeof item> = {}) =>
    exactMatches({ ...item, ...opts }, item.id, "22", "LOCAL")
  expect(parse()).toEqual([
    expect.objectContaining({
      thumbnail: item.secure_thumbnail,
      permalink: item.permalink,
      variationId: "",
      status: "paused",
    }),
  ])
  expect(parse({ seller_id: 23 })).toEqual([])
  expect(parse({ id: "MLB2345" })).toEqual([])
  expect(parse({ status: "closed" })).toEqual([])
  expect(
    parse({
      attributes: [{ id: "SELLER_SKU", value_name: "other" }],
      seller_custom_field: "local",
    }),
  ).toEqual([])
  expect(parse({ attributes: [], seller_custom_field: " local " })).toHaveLength(1)
  expect(parse({ attributes: [], seller_custom_field: "local-2" })).toEqual([])
  expect(
    parse({
      secure_thumbnail: "https://mlstatic.com.example.org/abc.jpg",
      permalink: "https://example.org/MLB-456789",
    }),
  ).toEqual([expect.objectContaining({ thumbnail: undefined, permalink: undefined })])
})
it("uses only the SKU and picture IDs for the chosen variation", () => {
  const variation = { id: 456, picture_ids: ["green"], seller_custom_field: "Green" }
  const url = "https://http2.mlstatic.com/green.jpg"
  const details = {
    ...item,
    variations: [variation, { id: 457, seller_custom_field: "purple" }],
    pictures: [
      { id: "other", secure_url: item.secure_thumbnail },
      { id: "green", url },
    ],
  }
  const find = (sku: string) => exactMatches(details, item.id, "22", sku)
  expect(find("LOCAL")).toEqual([])
  expect(find("GREEN")).toEqual([expect.objectContaining({ variationId: "456", thumbnail: url })])
  expect(find("PURPLE")).toEqual([
    expect.objectContaining({ variationId: "457", thumbnail: undefined }),
  ])
})
it("combines SKU search forms without duplicate or unconfirmed links", async () => {
  const read = vi.fn(async (path: string) => {
    if (path.includes("seller_sku=local")) return { results: [item.id, "MLB9999"] }
    if (path.includes("sku=")) return { results: [item.id] }
    if (path.startsWith("/items/" + item.id)) return item
    throw Error("missing")
  })
  const result = await findStockMatches(read, "22", "LOCAL")
  expect(result.complete).toBe(false)
  expect(result.matches).toHaveLength(1)
  expect(read.mock.calls.filter(([path]) => path.startsWith("/items/" + item.id))).toHaveLength(1)
  expect(read.mock.calls.every(([path]) => !path.includes("status="))).toBe(true)
})
