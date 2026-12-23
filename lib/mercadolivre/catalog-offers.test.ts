import { beforeEach, expect, it, vi } from "vitest"
const ml = vi.hoisted(() => ({ fetchMlApi: vi.fn(), getValidMlConnection: vi.fn() }))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "user" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: async () => ({ organization: { _id: "org" } }) }),
}))
vi.mock("@/lib/mercadolivre/storage", () => ml)
import { GET } from "@/app/api/ml/catalog-offers/route"
const query = (suffix = "product_id=MLB100", org = "org") =>
  GET(new Request("https://example.org/api/ml/catalog-offers?organizationId=" + org + "&" + suffix))
const row = {
  item_id: "MLB111",
  seller_id: 42,
  price: 259.99,
  currency_id: "BRL",
  listing_type_id: "gold_special",
  shipping: { logistic_type: "fulfillment" },
  sold_quantity: 999,
  available_quantity: 50,
}
const meta = { id: "MLB100", buy_box_winner: { item_id: "MLB111", seller_id: 42 } }
const page = (results: unknown[]) => ({ paging: { total: results.length, offset: 0 }, results })
beforeEach(() => {
  vi.resetAllMocks()
  ml.getValidMlConnection.mockResolvedValue({ accessToken: "private-token" })
})
it("checks the active organization and rejects any inferred search", async () => {
  expect((await query("product_id=MLB100", "other")).status).toBe(403)
  for (const q of [
    "title=Ferro",
    "product_id=MLA22",
    "item_id=MLB1&product_id=MLB1",
    "product_id=MLB1&offset=-1",
    "product_id=MLB1&variation_id=9",
  ])
    expect((await query(q)).status).toBe(400)
  expect(ml.getValidMlConnection).not.toHaveBeenCalled()
  expect(ml.fetchMlApi).not.toHaveBeenCalled()
})
it("keeps offers of the same seller, confirms winner by ID and excludes reference numbers", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce(meta)
    .mockResolvedValueOnce(
      page([row, { ...row, item_id: "MLB112", price: 120, listing_type_id: "gold_pro" }]),
    )
    .mockResolvedValueOnce([
      {
        status_code: 200,
        id: "42",
        body: {
          id: 42,
          nickname: "Loja",
          seller_reputation: { level_id: "5_green" },
          email: "private",
        },
      },
    ])
  const res = await query()
  expect(res.headers.get("cache-control")).toContain("no-store")
  const { data } = await res.json()
  expect(data.offers).toEqual([
    {
      itemId: "MLB111",
      price: 259.99,
      nickname: "Loja",
      reputation: "5_green",
      sellerId: "42",
      logistics: "fulfillment",
      plan: "gold_special",
      winner: true,
    },
    {
      itemId: "MLB112",
      price: 120,
      nickname: "Loja",
      reputation: "5_green",
      sellerId: "42",
      logistics: "fulfillment",
      plan: "gold_pro",
      winner: false,
    },
  ])
  expect(data.partial).toBe(false)
  expect(ml.fetchMlApi.mock.calls[2][0]).toBe("/users/bulk?ids=42")
})
it("never attaches a different seller or an inferred winner and skips malformed and repeated offers", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, buy_box_winner: { item_id: "MLB111", seller_id: 99 } })
    .mockResolvedValueOnce(
      page([
        row,
        row,
        { ...row, item_id: "MLB112", price: 0 },
        { ...row, item_id: "MLB113", currency_id: "USD" },
        { ...row, item_id: "MLB114", catalog_product_id: "MLB101" },
        { ...row, item_id: "MLB115", seller_id: null },
        { ...row, item_id: "MLB116", status: "paused" },
      ]),
    )
    .mockResolvedValueOnce([{ status_code: 200, id: 99, body: { id: 42, nickname: "Wrong" } }])
  const { data } = await (await query()).json()
  expect(data.offers).toHaveLength(1)
  expect(data).toMatchObject({
    partial: true,
    offers: [{ winner: false, nickname: null, sellerId: "42" }],
  })
})
it("uses the exact variation and raw offset, keeps seller ID on profile failure", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({
      id: "MLB123",
      catalog_product_id: "MLB987",
      variations: [{ id: 7, catalog_product_id: "MLB100" }],
    })
    .mockResolvedValueOnce({ id: "MLB100" })
    .mockResolvedValueOnce({
      paging: { offset: 20, total: 22 },
      results: [{ ...row, shipping: null, listing_type_id: null }],
    })
    .mockRejectedValueOnce(new Error("unavailable"))
  const { data } = await (await query("item_id=MLB123&variation_id=7&offset=20")).json()
  expect(ml.fetchMlApi.mock.calls[2][0]).toBe("/products/MLB100/items?offset=20&limit=20")
  expect(data).toMatchObject({
    nextOffset: 21,
    offers: [{ sellerId: "42", winner: false, nickname: null, logistics: null, plan: null }],
  })
})
it("does not use a parent product for a missing variation", async () => {
  ml.fetchMlApi.mockResolvedValueOnce({
    id: "MLB123",
    catalog_product_id: "MLB100",
    variations: [{ id: 7 }],
  })
  expect((await query("item_id=MLB123&variation_id=7")).status).toBe(422)
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(1)
})
it("rejects another product or page and distinguishes empty results from failures", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: "MLB500" })
    .mockResolvedValueOnce(page([row]))
    .mockResolvedValueOnce(meta)
    .mockResolvedValueOnce(page([row]))
    .mockResolvedValueOnce(meta)
    .mockResolvedValueOnce(page([]))
    .mockRejectedValueOnce(new Error("private-token"))
  expect((await query()).status).toBe(409)
  expect((await query("product_id=MLB100&offset=20")).status).toBe(409)
  expect((await (await query()).json()).data).toMatchObject({
    offers: [],
    partial: false,
    nextOffset: null,
  })
  const fail = await query()
  expect(fail.status).toBe(502)
  expect(await fail.text()).not.toContain("private-token")
})
it("preserves a verified winner if both offer requests fail", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id, buy_box_winner: row })
    .mockRejectedValueOnce({ status: 403 })
    .mockResolvedValueOnce([])
  const { data } = await (await query()).json()
  expect(data).toMatchObject({
    partial: true,
    nextOffset: null,
    offers: [{ sellerId: "42", price: 259.99, winner: true, logistics: "fulfillment" }],
  })
})
it("keeps product offers without inventing a winner if the product header fails", async () => {
  ml.fetchMlApi
    .mockRejectedValueOnce({ status: 500 })
    .mockResolvedValueOnce(page([row]))
    .mockResolvedValueOnce([])
  const { data } = await (await query()).json()
  expect(data).toMatchObject({ partial: true, offers: [{ sellerId: "42", winner: false }] })
})
it("accepts the original first page without optional pagination", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce(meta)
    .mockRejectedValueOnce({ status: 400 })
    .mockResolvedValueOnce(page([row]))
    .mockResolvedValueOnce([])
  const { data } = await (await query()).json()
  expect(ml.fetchMlApi.mock.calls[2][0]).toBe("/products/MLB100/items")
  expect(data).toMatchObject({ partial: false, offers: [{ winner: true }] })
})
it("validates only explicitly linked active listings if the catalog is restricted", async () => {
  const body = {
    ...row,
    id: row.item_id,
    catalog_product_id: meta.id,
    catalog_listing: true,
    status: "active",
    site_id: "MLB",
  }
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id, name: "Ferro" })
    .mockRejectedValueOnce({ status: 403 })
    .mockResolvedValueOnce(
      [
        body,
        { ...body, id: "MLB222", catalog_product_id: "MLB456" },
        { ...body, id: "MLB333", catalog_listing: false },
        { ...body, id: "MLB444", status: "paused" },
        { ...body, id: "MLB555" },
      ].map((b) => ({ status_code: 200, body: b })),
    )
    .mockResolvedValueOnce([])
  const { data } = await (
    await query("product_id=MLB100&candidate_ids=MLB111,MLB222,MLB333,MLB444")
  ).json()
  expect(data).toMatchObject({
    productName: "Ferro",
    partial: true,
    restricted: true,
    offers: [{ itemId: "MLB111", winner: false, price: 259.99 }],
  })
  expect(ml.fetchMlApi.mock.calls[2][0]).toBe("/items/bulk?ids=MLB111%2CMLB222%2CMLB333%2CMLB444")
})
it("returns only verified product metadata when seller access is restricted", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id, name: "Ferro" })
    .mockRejectedValueOnce({ status: 403 })
  const { data } = await (await query()).json()
  expect(data).toMatchObject({ productName: "Ferro", partial: true, restricted: true, offers: [] })
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(2)
})
