import { beforeEach, expect, it, vi } from "vitest"
const checkAccess = vi.hoisted(() => vi.fn(async () => false))
vi.mock("@/lib/branch-hunter/stock-access", () => ({ canCheckPurchaseLimits: checkAccess }))
const ml = vi.hoisted(() => ({ fetchMlApi: vi.fn(), getValidMlConnection: vi.fn() }))
const authenticate = vi.hoisted(() => vi.fn(async () => "user"))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: authenticate }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({
    query: async () => ({
      organization: { _id: "org", name: "Loja" },
      membership: { authUserId: "session" },
    }),
  }),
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
  ml.fetchMlApi.mockResolvedValue(null)
  ml.getValidMlConnection.mockResolvedValue({ accessToken: "private-token", mlUserId: "9999" })
})
it("checks the active organization and rejects any inferred search", async () => {
  const denied = await query("product_id=MLB100", "other")
  expect(denied.status).toBe(403)
  expect(await denied.json()).toEqual({
    ok: false,
    error: "Empresa alterada. Recarregue o anúncio.",
  })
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
it("does not contact Mercado Livre for an expired direct catalog session", async () => {
  authenticate.mockRejectedValueOnce(new Error("expired"))
  const response = await query()
  expect(response.status).toBe(401)
  expect(ml.getValidMlConnection).not.toHaveBeenCalled()
  expect(ml.fetchMlApi).not.toHaveBeenCalled()
  expect(checkAccess).not.toHaveBeenCalled()
})
it("keeps offers of the same seller, confirms winner by ID and excludes reference numbers", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce(meta)
    .mockResolvedValueOnce(
      page([row, { ...row, item_id: "MLB112", price: 120, listing_type_id: "gold_pro" }]),
    )
    .mockResolvedValueOnce([])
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
  expect(data).toMatchObject({ organizationId: "org", company: "Loja" })
  expect(data.offers).toEqual([
    {
      itemId: "MLB111",
      price: 259.99,
      nickname: "Loja",
      city: null,
      state: null,
      medal: null,
      sharedWinner: false,
      flexActive: null,
      stock: null,
      sold: null,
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
      city: null,
      state: null,
      medal: null,
      sharedWinner: false,
      flexActive: null,
      stock: null,
      sold: null,
      reputation: "5_green",
      sellerId: "42",
      logistics: "fulfillment",
      plan: "gold_pro",
      winner: false,
    },
  ])
  expect(data.partial).toBe(false)
  expect(ml.fetchMlApi.mock.calls[3][0]).toBe("/users/bulk?ids=42")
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
    .mockResolvedValueOnce([])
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
    .mockResolvedValueOnce([])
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

const itemEntry = (itemId: string, overrides: Record<string, unknown> = {}) => ({
  status_code: 200,
  id: itemId,
  body: {
    ...row,
    id: itemId,
    item_id: itemId,
    site_id: "MLB",
    catalog_product_id: meta.id,
    status: "active",
    catalog_listing: true,
    ...overrides,
  },
})

const reportedWinner = { ...row, available_quantity: 18 }
it("recovers an offer including agency and Flex from a code-only bulk response", async () => {
  const { body } = itemEntry(row.item_id, {
    shipping: { logistic_type: "xd_drop_off", tags: ["self_service_in"] },
  })
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id, name: "Ferro" })
    .mockRejectedValueOnce({ status: 403 })
    .mockResolvedValueOnce([{ code: 200, body }])
    .mockResolvedValueOnce([])
  const { data } = await (await query("product_id=MLB100&candidate_ids=MLB111")).json()
  expect(data).toMatchObject({
    restricted: true,
    partial: true,
    offers: [{ itemId: row.item_id, logistics: "xd_drop_off", flexActive: true, winner: false }],
  })
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(4)
})
it.each(["xd_drop_off", "cross_docking", "drop_off"])(
  "retains %s when Flex was reported first",
  async (logistic_type) => {
    const { body } = itemEntry(row.item_id, { shipping: { logistic_type } })
    ml.fetchMlApi
      .mockResolvedValueOnce({ id: meta.id })
      .mockResolvedValueOnce(page([{ ...row, shipping: { logistic_type: "self_service" } }]))
      .mockResolvedValueOnce([{ code: 200, body }])
    const { data } = await (await query()).json()
    expect(data.offers).toMatchObject([{ logistics: logistic_type, flexActive: true }])
  },
)
it.each([
  {},
  { code: 206 },
  { code: 200, status_code: 403 },
  { code: 429, status_code: 200 },
  { code: 200, id: "MLB222" },
  { code: 200, body: itemEntry(row.item_id, { item_id: "MLB222" }).body },
  { code: 200, body: itemEntry(row.item_id, { catalog_product_id: "MLB222" }).body },
])("declines conflicting or unsuccessful bulk responses %o", async (override) => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id, name: "Ferro" })
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce([{ body: itemEntry(row.item_id).body, ...override }])
  const { data } = await (await query("product_id=MLB100&candidate_ids=MLB111")).json()
  expect(data.offers).toEqual([])
  if (override.code === 429 || override.status_code === 403)
    expect(data.validationStopped).toBe(true)
})
it("does not let another positive signal mask contradictory Flex tags", async () => {
  const { body } = itemEntry(row.item_id, {
    shipping: { logistic_type: "self_service", tags: ["self_service_out"] },
  })
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id })
    .mockResolvedValueOnce(
      page([{ ...row, shipping: { logistic_type: "cross_docking", tags: ["self_service_in"] } }]),
    )
    .mockResolvedValueOnce([{ code: 200, body }])
  const { data } = await (await query()).json()
  expect(data.offers).toMatchObject([{ logistics: "cross_docking", flexActive: null }])
})
it("checks quantity contradictions for code-only responses too", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, buy_box_winner: reportedWinner })
    .mockResolvedValueOnce(page([reportedWinner]))
    .mockResolvedValueOnce([
      { code: 200, body: itemEntry(row.item_id, { available_quantity: 100 }).body },
    ])
  const { data } = await (await query()).json()
  expect(data.offers[0]).not.toHaveProperty("reportedQuantity")
  expect(data.offers[0]).not.toHaveProperty("catalogQuantity")
})
it("keeps the winner's reported quantity separate from Items buckets and sibling listings", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, buy_box_winner: reportedWinner })
    .mockResolvedValueOnce(page([row, { ...row, item_id: "MLB222", available_quantity: 18 }]))
    .mockResolvedValueOnce([
      itemEntry(row.item_id, { available_quantity: 1, variations: [] }),
      itemEntry("MLB222", { available_quantity: 18 }),
    ])
    .mockResolvedValueOnce([])
  const { data } = await (await query()).json()
  expect(data.offers[0]).toMatchObject({ winner: true, reportedQuantity: 18, stock: "1–50" })
  expect(data.offers[1]).not.toHaveProperty("reportedQuantity")
  expect(data.offers[1].catalogQuantity).toBe(18)
  expect(data.winnerDetails).not.toHaveProperty("reportedQuantity")
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(4)
})
const catalogSibling = { ...row, item_id: "MLB222", available_quantity: 4 }
it("matches per-offer catalog counts by listing rather than shop or price, even if Items is restricted", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, buy_box_winner: reportedWinner })
    .mockResolvedValueOnce(
      page([
        reportedWinner,
        catalogSibling,
        { ...catalogSibling, item_id: "MLB333", available_quantity: 14 },
      ]),
    )
    .mockResolvedValueOnce([
      itemEntry(row.item_id, { available_quantity: 1 }),
      { id: "MLB222", status_code: 403 },
      itemEntry("MLB333", { available_quantity: 1 }),
    ])
    .mockResolvedValueOnce([])
  const { data } = await (await query()).json()
  expect(data.offers).toMatchObject([
    { itemId: "MLB111", reportedQuantity: 18, catalogQuantity: 18, stock: "1–50" },
    { itemId: "MLB222", winner: false, catalogQuantity: 4, stock: null },
    { itemId: "MLB333", winner: false, catalogQuantity: 14, stock: "1–50" },
  ])
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(4)
})
it("does not copy values from recovered Items into product offer quantities", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce(meta)
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce([itemEntry("MLB222", { available_quantity: 4 })])
  const { data } = await (await query("product_id=MLB100&candidate_ids=MLB222")).json()
  expect(data.offers[0].itemId).toBe("MLB222")
  expect(data.offers[0]).not.toHaveProperty("catalogQuantity")
})
it("requires a verified catalog before reporting per-offer quantities", async () => {
  ml.fetchMlApi.mockResolvedValueOnce(null).mockResolvedValueOnce(page([catalogSibling]))
  const { data } = await (await query()).json()
  expect(data.offers[0]).not.toHaveProperty("catalogQuantity")
})
it("keeps other offer facts while suppressing contradictions in the catalog and the winner", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, buy_box_winner: reportedWinner })
    .mockResolvedValueOnce(
      page([
        { ...reportedWinner, available_quantity: 19 },
        catalogSibling,
        { ...catalogSibling, available_quantity: 6 },
      ]),
    )
  const { data } = await (await query()).json()
  expect(data.offers).toMatchObject([
    { winner: true, price: row.price },
    { winner: false, price: catalogSibling.price },
  ])
  for (const offer of data.offers) {
    expect(offer).not.toHaveProperty("reportedQuantity")
    expect(offer).not.toHaveProperty("catalogQuantity")
  }
})
it.each([
  { variation_id: 8 },
  { variations: [{ id: 7 }] },
  { variations: null },
  { price: 300 },
  { seller_id: 72 },
  { currency_id: "USD" },
  { status: "paused" },
  { catalog_product_id: "MLB900" },
  { id: "MLB900" },
  { item_id: "MLB900" },
  { available_quantity: 0 },
  { available_quantity: 50 },
  { available_quantity: 8 },
])("drops per-offer quantities on conflicting Items responses %o", async (override) => {
  ml.fetchMlApi
    .mockResolvedValueOnce(meta)
    .mockResolvedValueOnce(page([catalogSibling]))
    .mockResolvedValueOnce([itemEntry("MLB222", { available_quantity: 1, ...override })])
  const { data } = await (await query()).json()
  expect(data.offers[0]).toMatchObject({ itemId: "MLB222", price: catalogSibling.price })
  expect(data.offers[0]).not.toHaveProperty("catalogQuantity")
})
it.each([
  { variation_id: 8 },
  { variations: [{ id: 7 }] },
  { variations: null },
  { seller_id: 9999 },
  ...[undefined, null, "4", 0, -4, 2.5, 1_000_000, 1, 50, 100, 150, 200, 250, 500, 5000, 50000].map(
    (available_quantity) => ({ available_quantity }),
  ),
])("ignores non-specific, owned or invalid list quantities %o", async (override) => {
  ml.fetchMlApi
    .mockResolvedValueOnce(meta)
    .mockResolvedValueOnce(page([{ ...catalogSibling, ...override }]))
  const { data } = await (await query()).json()
  expect(data.offers[0]).not.toHaveProperty("catalogQuantity")
})
it("preserves the verified product winner quantity when the list is unavailable", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, buy_box_winner: { ...row, available_quantity: 110 } })
    .mockRejectedValueOnce({ status: 403 })
    .mockResolvedValueOnce([])
  const { data } = await (await query()).json()
  expect(data.offers).toMatchObject([{ winner: true, reportedQuantity: 110, stock: null }])
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(3)
})
it.each([
  undefined,
  null,
  -1,
  0,
  1,
  50,
  100,
  150,
  200,
  250,
  500,
  5000,
  50000,
  1_000_000,
  "18",
  4.5,
])(
  "omits invalid and reference quantities %s without suppressing the winner",
  async (available_quantity) => {
    ml.fetchMlApi
      .mockResolvedValueOnce({ ...meta, buy_box_winner: { ...row, available_quantity } })
      .mockResolvedValueOnce(page([reportedWinner]))
    const { data } = await (await query()).json()
    expect(data.offers[0].winner).toBe(true)
    expect(data.offers[0]).not.toHaveProperty("reportedQuantity")
  },
)
it.each([
  { variation_id: 7 },
  { variations: [{ id: 7 }] },
  { seller_id: undefined },
  { price: undefined },
  { currency_id: null },
  { price: 290 },
  { seller_id: 11 },
  { currency_id: "USD" },
  { status: "paused" },
  { catalog_product_id: "MLB222" },
])(
  "requires an unambiguous winner with matching identifiers, seller and price %o",
  async (override) => {
    ml.fetchMlApi
      .mockResolvedValueOnce({ ...meta, buy_box_winner: { ...reportedWinner, ...override } })
      .mockResolvedValueOnce(page([row]))
    const { data } = await (await query()).json()
    expect(data.offers[0]).not.toHaveProperty("reportedQuantity")
  },
)
it.each([
  { available_quantity: 50 },
  { available_quantity: 0 },
  { available_quantity: 17 },
  { variations: [{ id: 7 }] },
  { variations: null },
  { variation_id: 7 },
  { catalog_product_id: "MLB222" },
  { currency_id: "USD" },
  { status: "paused" },
  { seller_id: 33 },
  { price: 1 },
  { site_id: "MLA" },
  { id: "MLB222" },
])(
  "discards the winner quantity on conflicting or multi-variant bulk details %o",
  async (override) => {
    ml.fetchMlApi
      .mockResolvedValueOnce({ ...meta, buy_box_winner: reportedWinner })
      .mockResolvedValueOnce(page([row]))
      .mockResolvedValueOnce([itemEntry(row.item_id, { available_quantity: 1, ...override })])
    const { data } = await (await query()).json()
    expect(data.offers[0]).not.toHaveProperty("reportedQuantity")
  },
)
it("does not substitute winner availability for the connected account's own stock", async () => {
  ml.getValidMlConnection.mockResolvedValue({ mlUserId: "42", accessToken: "token" })
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, buy_box_winner: reportedWinner })
    .mockResolvedValueOnce(page([row]))
    .mockResolvedValueOnce([itemEntry(row.item_id, { available_quantity: 1 })])
  const { data } = await (await query()).json()
  expect(data.offers[0]).toMatchObject({ stock: "1", winner: true })
  expect(data.offers[0]).not.toHaveProperty("reportedQuantity")
})
it("never attributes a parent quantity to a selected variation", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({
      id: row.item_id,
      variations: [{ id: 7, catalog_product_id: meta.id }],
    })
    .mockResolvedValueOnce({ ...meta, buy_box_winner: reportedWinner })
    .mockResolvedValueOnce(page([reportedWinner]))
  const { data } = await (await query("item_id=MLB111&variation_id=7")).json()
  expect(data.offers[0]).not.toHaveProperty("reportedQuantity")
  expect(data.offers[0]).not.toHaveProperty("catalogQuantity")
})

it("enriches a partial catalog with validated item IDs, keeping stock buckets separate from seller metrics", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, buy_box_winner: row })
    .mockResolvedValueOnce(
      page([{ ...row, shipping: { logistic_type: "xd_drop_off", tags: ["self_service_in"] } }]),
    )
    .mockResolvedValueOnce([
      itemEntry(row.item_id, {
        shipping: { logistic_type: "xd_drop_off" },
        seller_address: {
          state: { id: "BR-SP" },
          city: { name: "São Paulo" },
          address_line: "private",
        },
      }),
      itemEntry("MLB222", {
        available_quantity: 1,
        shipping: { logistic_type: "drop_off", tags: ["self_service_available"] },
      }),
      itemEntry("MLB333", { available_quantity: 5000 }),
      itemEntry("MLB444", { available_quantity: 5 }),
      itemEntry("MLB555", { available_quantity: 1, variations: [{ id: 1 }] }),
      itemEntry("MLB666", { catalog_product_id: "MLB777" }),
      itemEntry("MLB777"),
    ])
    .mockResolvedValueOnce([
      {
        status_code: 200,
        body: {
          id: 42,
          nickname: "Loja",
          seller_reputation: { power_seller_status: "gold", level_id: "5_green" },
          address: { city: "Curitiba", state: "BR-PR", address: "private" },
        },
      },
    ])
  const { data } = await (
    await query("product_id=MLB100&candidate_ids=MLB111,MLB222,MLB333,MLB444,MLB555,MLB666")
  ).json()
  expect(data).toMatchObject({
    partial: true,
    validationStopped: false,
    winnerDetails: { itemId: "MLB111", sellerId: "42", price: 259.99, currency: "BRL" },
    offers: [
      {
        stock: "51–100",
        sold: null,
        city: "São Paulo",
        state: "SP",
        logistics: "xd_drop_off",
        flexActive: true,
        medal: "gold",
        winner: true,
      },
      {
        stock: "1–50",
        sold: null,
        city: "Curitiba",
        state: "PR",
        logistics: "drop_off",
        flexActive: false,
        winner: false,
      },
      { stock: "5.001–50.000", sold: null },
      { stock: null },
      { stock: null },
    ],
  })
  expect(data.historyScope).toMatch(/^[a-f0-9]{64}$/)
  expect(JSON.stringify(data)).not.toContain("private")
  expect(ml.fetchMlApi.mock.calls.map(([url]) => url)).toEqual([
    "/products/MLB100",
    "/products/MLB100/items?offset=0&limit=20",
    "/items/bulk?ids=MLB111%2CMLB222%2CMLB333%2CMLB444%2CMLB555%2CMLB666",
    "/users/bulk?ids=42",
  ])
})
const ownedLead = {
  item_id: row.item_id,
  catalog_product_id: meta.id,
  current_price: row.price,
  currency_id: "BRL",
  status: "winning",
  consistent: true,
  visit_share: "maximum",
  competitors_sharing_first_place: 0,
  winner: { item_id: row.item_id, price: row.price, currency_id: "BRL" },
}
const collectBoost = { id: "shipping_collect", status: "not_boosted" }
const fullBoost = { id: "fulfillment", status: "boosted" }
const rival = { ...row, item_id: "MLB222", seller_id: 95, shipping: null }
const competing = {
  ...ownedLead,
  status: "competing",
  seller_id: row.seller_id,
  visit_share: "minimum",
  boosts: [collectBoost, { id: "same_day_shipping", status: "boosted" }],
  winner: { item_id: rival.item_id, price: rival.price, currency_id: "BRL", boosts: [fullBoost] },
}
async function competitionShipping(
  signal: unknown = competing,
  listings: unknown[] = [{ ...row, shipping: null }, rival, { ...rival, item_id: "MLB333" }],
  product: unknown = { id: meta.id, buy_box_winner: rival },
) {
  ml.getValidMlConnection.mockResolvedValue({ mlUserId: "42", accessToken: "token" })
  ml.fetchMlApi
    .mockResolvedValueOnce(product)
    .mockResolvedValueOnce(page(listings))
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce(signal)
    .mockResolvedValueOnce([])
  return (await (await query()).json()).data.offers
}
it("maps existing competition conditions to the owned offer and exact confirmed winner only", async () => {
  const offers = await competitionShipping()
  expect(offers).toMatchObject([
    { itemId: row.item_id, logistics: "cross_docking", flexActive: null, winner: false },
    { itemId: rival.item_id, logistics: "fulfillment", flexActive: null, winner: true },
    { itemId: "MLB333", logistics: null, flexActive: null, winner: false },
  ])
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(5)
  expect(
    ml.fetchMlApi.mock.calls.filter(([url]) => url.includes("price_to_win")).map(([url]) => url),
  ).toEqual(["/items/MLB111/price_to_win?version=v2"])
})
it("never replaces an explicit mode or derives Flex from same day shipping", async () => {
  const offers = await competitionShipping(competing, [
    { ...row, shipping: { logistic_type: "xd_drop_off" } },
    { ...rival, shipping: { mode: "me1" } },
  ])
  expect(offers).toMatchObject([
    { logistics: "xd_drop_off", flexActive: null },
    { logistics: "me1", flexActive: null },
  ])
})
it("retains the verified dispatch service alongside Flex on the same listing", async () => {
  const offers = await competitionShipping(competing, [
    { ...row, shipping: { logistic_type: "self_service" } },
    { ...rival, shipping: { mode: "me2", tags: ["self_service_in"] } },
    { ...rival, item_id: "MLB333" },
  ])
  expect(offers).toMatchObject([
    { itemId: row.item_id, logistics: "cross_docking", flexActive: true },
    { itemId: rival.item_id, logistics: "fulfillment", flexActive: true },
    { itemId: "MLB333", logistics: null, flexActive: null },
  ])
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(5)
})
it("distinguishes contradictory Flex information from a missing signal", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id })
    .mockResolvedValueOnce(
      page([
        { ...row, shipping: { logistic_type: "xd_drop_off", tags: ["self_service_in"] } },
        { ...rival, shipping: { mode: "me1", tags: ["self_service_in"] } },
        { ...rival, item_id: "MLB333" },
        { ...rival, item_id: "MLB444", shipping: { mode: "me2", logistic_type: "custom" } },
        {
          ...rival,
          item_id: "MLB555",
          shipping: { logistic_type: "turbo", tags: ["self_service_out"] },
        },
      ]),
    )
    .mockResolvedValueOnce([itemEntry(row.item_id, { shipping: { tags: ["self_service_out"] } })])
  const { data } = await (await query()).json()
  expect(data.offers).toMatchObject([
    { logistics: "xd_drop_off", flexActive: null, flexConflict: true },
    { logistics: "me1", flexActive: null, flexConflict: true },
    { logistics: null, flexActive: null },
    { logistics: null, logisticsConflict: true },
    { logistics: null, flexActive: null, flexConflict: true },
  ])
  expect(data.offers[2]).not.toHaveProperty("flexConflict")
})
it.each([
  { boosts: [{ ...fullBoost, status: "opportunity" }] },
  { boosts: [{ ...collectBoost, status: "not_apply" }] },
  { boosts: [{ id: "same_day_shipping", status: "boosted" }] },
  { boosts: [fullBoost, collectBoost] },
  { boosts: [fullBoost, { ...fullBoost, status: "opportunity" }] },
  { boosts: [fullBoost, { id: "fulfillment" }] },
  { consistent: undefined },
  { consistent: false },
  { catalog_product_id: "MLB999" },
  { current_price: 1 },
  { currency_id: "USD" },
  { seller_id: "33" },
  { variation_id: 32 },
])("skips ambiguous or incomplete competition evidence %o", async (change) => {
  const offers = await competitionShipping({ ...competing, ...change })
  expect(offers[0]).toMatchObject({ logistics: null, flexActive: null })
})
it.each([
  { item_id: "MLB333" },
  { price: 100 },
  { currency_id: null },
  { seller_id: 99 },
  { catalog_product_id: "MLB333" },
  { variations: [{ id: 12 }] },
])("ignores a winner boost with conflicting or incomplete identifiers %o", async (change) => {
  const offers = await competitionShipping({
    ...competing,
    winner: { ...competing.winner, ...change },
  })
  expect(offers.slice(1)).toMatchObject([{ logistics: null }, { logistics: null }])
})
it("rejects contradicting signals from owned and winning conditions for the same item", async () => {
  const offers = await competitionShipping(
    { ...ownedLead, boosts: [fullBoost], winner: { ...ownedLead.winner, boosts: [collectBoost] } },
    [{ ...row, shipping: null }],
    { id: meta.id },
  )
  expect(offers[0]).toMatchObject({ logistics: null, winner: true })
})
it("never attributes a winner's service on price alone when the seller cannot be confirmed", async () => {
  const offers = await competitionShipping(competing, [{ ...row, shipping: null }, rival], {
    id: meta.id,
  })
  expect(offers[1]).toMatchObject({ logistics: null, winner: false })
})
it.each(["catalog", "items"])(
  "uses a seller-less competition summary only on the exact item bound to this catalog by %s",
  async (source) => {
    const verified = { ...rival, catalog_product_id: meta.id }
    const samePrice = { ...verified, item_id: "MLB333" }
    ml.getValidMlConnection.mockResolvedValue({ mlUserId: "42", accessToken: "token" })
    ml.fetchMlApi
      .mockResolvedValueOnce({ id: meta.id })
      .mockResolvedValueOnce(page([row, source === "catalog" ? verified : rival, samePrice]))
      .mockResolvedValueOnce(source === "items" ? [itemEntry(rival.item_id, rival)] : [])
      .mockResolvedValueOnce({
        ...competing,
        status: "listed",
        price_to_win: null,
        winner: {
          ...competing.winner,
          boosts: [
            { id: "fulfillment", status: "opportunity" },
            { id: "shipping_collect", status: "boosted" },
            { id: "same_day_shipping", status: "opportunity" },
          ],
        },
      })
      .mockResolvedValueOnce([])
    const { data } = await (await query()).json()
    expect(data.winnerId).toBeNull()
    expect(data.offers.slice(1)).toMatchObject([
      { itemId: rival.item_id, logistics: "cross_docking", flexActive: null, winner: false },
      { itemId: samePrice.item_id, logistics: null, winner: false },
    ])
    expect(ml.fetchMlApi).toHaveBeenCalledTimes(5)
  },
)
it.each([
  { item_id: "MLB999" },
  { price: 1 },
  { currency_id: "USD" },
  { seller_id: 1234 },
  { catalog_product_id: "MLB999" },
  { variations: [{ id: 1 }] },
  { boosts: [{ id: "same_day_shipping", status: "boosted" }] },
  { boosts: [{ ...collectBoost, status: "opportunity" }] },
])("rejects conflicting or insufficient shipping on a catalog-bound target %o", async (patch) => {
  const offers = await competitionShipping(
    { ...competing, winner: { ...competing.winner, ...patch } },
    [row, { ...rival, catalog_product_id: meta.id }],
    { id: meta.id },
  )
  expect(offers[1]).toMatchObject({ winner: false, logistics: null, flexActive: null })
})
it("keeps an independently confirmed boost when only the stock count changed", async () => {
  const offers = await competitionShipping(
    competing,
    [row, { ...rival, available_quantity: 109 }],
    { id: meta.id, buy_box_winner: { ...rival, available_quantity: 110 } },
  )
  expect(offers[1]).toMatchObject({ winner: true, logistics: "fulfillment", flexActive: null })
  expect(offers[1]).not.toHaveProperty("catalogQuantity")
  expect(offers[1]).not.toHaveProperty("reportedQuantity")
})
it("matches an ID-only product winner to an explicitly catalog-bound offer", async () => {
  const offers = await competitionShipping(
    competing,
    [row, { ...rival, catalog_product_id: meta.id }],
    { id: meta.id, buy_box_winner: { item_id: rival.item_id } },
  )
  expect(offers[1]).toMatchObject({ logistics: "fulfillment", flexActive: null })
})
it.each([
  { seller_id: 77 },
  { status: "paused" },
  { site_id: "MLM" },
  { variation_id: 7 },
  { price: 1 },
])("does not let a catalog-bound row hide a product winner conflict %o", async (patch) => {
  const offers = await competitionShipping(
    competing,
    [row, { ...rival, catalog_product_id: meta.id }],
    { id: meta.id, buy_box_winner: { item_id: rival.item_id, ...patch } },
  )
  expect(offers[1]).toMatchObject({ logistics: null, flexActive: null })
})
async function ownedCompetition(
  override: Record<string, unknown>,
  product: unknown = { id: meta.id },
  detail = itemEntry(row.item_id),
) {
  ml.getValidMlConnection.mockResolvedValue({ mlUserId: "42", accessToken: "token" })
  ml.fetchMlApi
    .mockResolvedValueOnce(product)
    .mockResolvedValueOnce(page([row]))
    .mockResolvedValueOnce([detail])
    .mockResolvedValueOnce({ ...ownedLead, ...override })
    .mockResolvedValueOnce([])
  return (await (await query()).json()).data
}
it("accepts the verified account's full winning status without inventing product metadata", async () => {
  const data = await ownedCompetition({})
  expect(data).toMatchObject({
    winnerId: null,
    winnerDetails: null,
    offers: [{ winner: true, sharedWinner: false }],
  })
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(5)
})
it.each([
  { item_id: "MLB999" },
  { seller_id: 777 },
  { site_id: "MLA" },
  { currency_id: "USD" },
  { current_price: 10 },
  { catalog_product_id: "MLB222" },
  { catalog_product_id: null },
  { consistent: false },
  { consistent: undefined },
  { visit_share: "minimum" },
  { visit_share: undefined },
  { competitors_sharing_first_place: 2 },
  { winner: null },
  { winner: { ...ownedLead.winner, seller_id: 777 } },
  { winner: { ...ownedLead.winner, item_id: "MLB222" } },
  { winner: { ...ownedLead.winner, price: 1 } },
  { winner: { ...ownedLead.winner, currency_id: "USD" } },
  { winner: { ...ownedLead.winner, catalog_product_id: "MLB222" } },
])("rejects incomplete or inconsistent owned leads %o", async (change) => {
  expect((await ownedCompetition(change)).offers[0].winner).toBe(false)
})
it("does not promote an owned item against conflicting product, bulk, or segment evidence", async () => {
  for (const data of [
    await ownedCompetition({}, { id: meta.id, buy_box_winner: { ...row, item_id: "MLB999" } }),
    await ownedCompetition({}, { id: meta.id, buy_box_winner: { ...row, seller_id: 777 } }),
    await ownedCompetition({}, meta, itemEntry(row.item_id, { price: 45 })),
    await ownedCompetition({ visit_share: "minimum" }, meta),
    await ownedCompetition({ status: "competing", visit_share: "minimum" }, meta),
  ])
    expect(data).toMatchObject({ winnerId: null, winnerDetails: null, offers: [{ winner: false }] })
})
it("does not crown conflicting owned listings when both claim an exclusive lead", async () => {
  ml.getValidMlConnection.mockResolvedValue({ mlUserId: "42", accessToken: "token" })
  const item_id = "MLB222"
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id })
    .mockResolvedValueOnce(page([row, { ...row, item_id }]))
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce(ownedLead)
    .mockResolvedValueOnce({ ...ownedLead, item_id, winner: { ...ownedLead.winner, item_id } })
    .mockResolvedValueOnce([])
  const { data } = await (await query()).json()
  expect(data.offers).toMatchObject([{ winner: false }, { winner: false }])
})
it("accepts exact units only for the token owner and verifies their shared first place", async () => {
  ml.getValidMlConnection.mockResolvedValue({ mlUserId: "42", accessToken: "private-token" })
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id })
    .mockResolvedValueOnce(page([row, { ...row, item_id: "MLB222", seller_id: 111 }]))
    .mockResolvedValueOnce([
      itemEntry(row.item_id, { available_quantity: 1, sold_quantity: 27 }),
      itemEntry("MLB222", { seller_id: 111, available_quantity: 1, sold_quantity: 27 }),
    ])
    .mockResolvedValueOnce({
      item_id: row.item_id,
      status: "sharing_first_place",
      catalog_product_id: meta.id,
      current_price: row.price,
      currency_id: "BRL",
    })
    .mockResolvedValueOnce([])
  const { data } = await (await query()).json()
  expect(data.offers).toMatchObject([
    { stock: "1", sold: 27, winner: true, sharedWinner: true },
    { stock: "1–50", sold: null, winner: false, sharedWinner: false },
  ])
  expect(ml.fetchMlApi.mock.calls.filter(([url]) => url.includes("price_to_win"))).toHaveLength(1)
  expect(ml.fetchMlApi.mock.calls[3][0]).toBe("/items/MLB111/price_to_win?version=v2")
})
it.each([
  { catalog_product_id: "MLB222" },
  { current_price: 5 },
  { currency_id: "USD" },
  { consistent: false },
  { item_id: "MLB444" },
])("rejects an inconsistent shared lead %o", async (override) => {
  ml.getValidMlConnection.mockResolvedValue({ mlUserId: "42", accessToken: "token" })
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id })
    .mockResolvedValueOnce(page([row]))
    .mockResolvedValueOnce([itemEntry(row.item_id, { variations: [{ id: 12 }] })])
    .mockResolvedValueOnce({
      item_id: row.item_id,
      status: "sharing_first_place",
      catalog_product_id: meta.id,
      current_price: row.price,
      currency_id: "BRL",
      ...override,
    })
  const { data } = await (await query()).json()
  expect(data.offers).toMatchObject([
    { winner: false, sharedWinner: false, stock: null, sold: null },
  ])
})
it.each([
  { seller_id: 99 },
  { price: 1 },
  { currency_id: "USD" },
  { status: "paused" },
  { catalog_product_id: "MLB444" },
  { site_id: "MLA" },
])("does not expose inconsistent winner metadata %o", async (override) => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, buy_box_winner: { ...row, ...override } })
    .mockResolvedValueOnce(page([row]))
  const { data } = await (await query()).json()
  expect(data).toMatchObject({ winnerId: null, winnerDetails: null, offers: [{ winner: false }] })
})
it("isolates optional fields and declines out-of-scope batch metadata", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce(meta)
    .mockResolvedValueOnce(
      page([
        { ...row, shipping: { logistic_type: "unrecognized", tags: ["self_service_in"] } },
        { ...row, item_id: "MLB222", shipping: { tags: ["self_service_available"] } },
        { ...row, item_id: "MLB333", shipping: { tags: ["self_service_out"] } },
        { ...row, item_id: "MLB444", shipping: { tags: ["self_service_out", "self_service_in"] } },
      ]),
    )
    .mockResolvedValueOnce([
      itemEntry(row.item_id, { seller_id: 92 }),
      { ...itemEntry("MLB222"), id: "MLB333" },
      { status_code: 403 },
    ])
    .mockResolvedValueOnce([
      {
        status_code: 200,
        body: {
          id: 42,
          address: { state: "AR-SP" },
          seller_reputation: { level_id: "unknown", power_seller_status: "silver" },
        },
      },
    ])
  const { data } = await (await query()).json()
  expect(data).toMatchObject({
    validationStopped: true,
    winnerId: null,
    offers: [
      {
        stock: null,
        flexActive: true,
        logistics: "self_service",
        medal: "silver",
        reputation: null,
        state: null,
      },
      { stock: null, flexActive: false, logistics: null },
      { flexActive: false, logistics: null },
      { flexActive: null, logistics: null },
    ],
  })
})
it("does not retry a throttled catalog or make optional requests after throttling", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id, name: "Ferro" })
    .mockRejectedValueOnce({ status: 429 })
  const { data } = await (await query("product_id=MLB100&candidate_ids=MLB111")).json()
  expect(data).toMatchObject({ validationStopped: true, partial: true, offers: [] })
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(2)
})
it("uses ME1 only when explicitly returned and leaves contradictory Flex status unresolved", async () => {
  ml.fetchMlApi.mockResolvedValueOnce({ id: meta.id }).mockResolvedValueOnce(
    page([
      { ...row, shipping: { mode: "me1", logistic_type: "default" } },
      { ...row, item_id: "MLB222", shipping: { mode: "me2" } },
      {
        ...row,
        item_id: "MLB333",
        shipping: { logistic_type: "self_service", tags: ["self_service_out"] },
      },
      { ...row, item_id: "MLB444", shipping: { logistic_type: "self_service" } },
    ]),
  )
  const { data } = await (await query()).json()
  expect(data.offers).toMatchObject([
    { logistics: "me1", flexActive: null },
    { logistics: null, flexActive: null },
    { logistics: null, flexActive: null },
    { logistics: "self_service", flexActive: true },
  ])
})

it.each([true, false])(
  "returns the verified stock pilot permission %s without exposing the account",
  async (allowed) => {
    checkAccess.mockResolvedValueOnce(allowed)
    ml.fetchMlApi.mockResolvedValueOnce(meta).mockResolvedValueOnce(page([]))
    const result = await query()
    expect(result.status).toBe(200)
    const { data } = await result.json()
    expect(data.canCheckPurchaseLimits).toBe(allowed)
    expect(checkAccess).toHaveBeenCalledWith("user", { authUserId: "session" })
    expect(JSON.stringify(data)).not.toContain("@branchcommercehub.com")
  },
)
it("forbids enabling the stock pilot via URL or from another organization", async () => {
  expect((await query("product_id=MLB100&canCheckPurchaseLimits=true")).status).toBe(400)
  expect((await query("product_id=MLB100", "other")).status).toBe(403)
  expect(checkAccess).not.toHaveBeenCalled()
})

const flexQuery = "product_id=MLB100&check_flex=1&candidate_ids=MLB111,MLB222,MLB333"
const flexCalls = () => ml.fetchMlApi.mock.calls.filter(([url]) => url.startsWith("/flex/"))
const winnerQuery = "product_id=MLB100&check_flex=1&candidate_ids=MLB111"
const winnerShipping = { logistic_type: "xd_drop_off", tags: ["self_service_in"] }
const summary = { ...meta.buy_box_winner, shipping: winnerShipping }
it.each(["list", "bulk"])(
  "keeps verified winner shipping independent from a %s quantity conflict",
  async (source) => {
    ml.fetchMlApi
      .mockResolvedValueOnce({
        ...meta,
        buy_box_winner: { ...row, shipping: winnerShipping, available_quantity: 110 },
      })
      .mockResolvedValueOnce(
        page([{ ...row, shipping: null, available_quantity: source === "list" ? 109 : 110 }]),
      )
      .mockResolvedValueOnce(
        source === "bulk"
          ? [itemEntry(row.item_id, { shipping: null, available_quantity: 50 })]
          : [],
      )
      .mockResolvedValueOnce([])
    const { data } = await (await query(winnerQuery)).json()
    expect(data.offers[0]).toMatchObject({
      winner: true,
      logistics: "xd_drop_off",
      flexActive: true,
    })
    expect(data.offers[0]).not.toHaveProperty("catalogQuantity")
    expect(data.offers[0]).not.toHaveProperty("reportedQuantity")
  },
)
it.each([{ status: null }, { site_id: null }, { status: null, site_id: null }])(
  "preserves a priced winner when the product omits optional metadata via null %o",
  async (patch) => {
    ml.fetchMlApi
      .mockResolvedValueOnce({ ...meta, buy_box_winner: { ...row, ...patch } })
      .mockRejectedValueOnce({ status: 403 })
      .mockResolvedValueOnce([{ id: row.item_id, code: 403 }])
      .mockResolvedValueOnce([])
    const { data } = await (await query(winnerQuery)).json()
    expect(data.offers).toMatchObject([
      { winner: true, logistics: "fulfillment", price: row.price },
    ])
    expect(data.winnerDetails).not.toHaveProperty("shipping")
  },
)
it.each([{}, { currency_id: "BRL", price: null }])(
  "returns only normalized winner shipping without inventing a price or offer %o",
  async (patch) => {
    ml.fetchMlApi
      .mockResolvedValueOnce({
        ...meta,
        name: "Ferro",
        buy_box_winner: {
          ...summary,
          ...patch,
          shipping: { ...winnerShipping, notes: "private" },
          available_quantity: 110,
        },
      })
      .mockRejectedValueOnce({ status: 403 })
      .mockResolvedValueOnce([{ id: row.item_id, code: 403 }])
    const { data } = await (await query(winnerQuery)).json()
    expect(data.offers).toEqual([])
    expect(data.winnerDetails).toMatchObject({ itemId: row.item_id, sellerId: "42", price: null })
    expect(data.winnerDetails.shipping).toEqual({ logistics: "xd_drop_off", flexActive: true })
    expect(data.winnerDetails).not.toHaveProperty("reportedQuantity")
    expect(ml.fetchMlApi).toHaveBeenCalledTimes(3)
  },
)
it.each([
  { seller_id: undefined },
  { currency_id: "USD" },
  { status: "paused" },
  { site_id: "MLA" },
  { variations: [{ id: 7 }] },
  { catalog_product_id: "MLB999" },
  { shipping: { mode: "me2" } },
  { shipping: { mode: "me1", logistic_type: "cross_docking" } },
  { shipping: { ...winnerShipping, tags: ["self_service_out", "self_service_in"] } },
])("never passes incomplete or conflicting unpriced shipping %o", async (patch) => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, name: "Ferro", buy_box_winner: { ...summary, ...patch } })
    .mockRejectedValueOnce({ status: 403 })
    .mockResolvedValueOnce([{ id: row.item_id, code: 403 }])
  const { data } = await (await query(winnerQuery)).json()
  expect(data.winnerDetails?.shipping).toBeUndefined()
  expect(data.offers).toEqual([])
})
it("rejects unpriced winner shipping when Items identifies a different seller", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, name: "Ferro", buy_box_winner: summary })
    .mockRejectedValueOnce({ status: 403 })
    .mockResolvedValueOnce([itemEntry(row.item_id, { seller_id: 88, shipping: null })])
    .mockResolvedValueOnce([])
  const { data } = await (await query(winnerQuery)).json()
  expect(data.winnerDetails).toBeNull()
  expect(data.offers).toMatchObject([{ winner: false, logistics: null, flexActive: null }])
})
it.each([{ currency_id: "BRL" }, { price: row.price }, {}])(
  "accepts independent winner shipping with matching seller and partial summary %o",
  async (extra) => {
    checkAccess.mockResolvedValueOnce(true)
    ml.fetchMlApi
      .mockResolvedValueOnce({ ...meta, buy_box_winner: { ...summary, ...extra } })
      .mockResolvedValueOnce(
        page([
          { ...row, shipping: null },
          { ...catalogSibling, shipping: null },
        ]),
      )
      .mockResolvedValueOnce([{ id: row.item_id, status_code: 403 }])
      .mockResolvedValueOnce([])
    const { data } = await (await query(winnerQuery)).json()
    expect(data.offers).toMatchObject([
      {
        itemId: row.item_id,
        price: row.price,
        winner: true,
        logistics: "xd_drop_off",
        flexActive: true,
      },
      { itemId: catalogSibling.item_id, winner: false, logistics: null, flexActive: null },
    ])
    expect(data.offers[0]).not.toHaveProperty("reportedQuantity")
    expect(flexCalls()).toHaveLength(0)
  },
)
it.each([
  { seller_id: 13 },
  { seller_id: undefined },
  { currency_id: "USD" },
  { price: 290 },
  { variation_id: 42 },
  { variations: [{ id: 7 }] },
  { catalog_product_id: "MLB999" },
])(
  "never uses a winner service with insufficient identity or conflicting data %o",
  async (patch) => {
    ml.fetchMlApi
      .mockResolvedValueOnce({ ...meta, buy_box_winner: { ...summary, ...patch } })
      .mockResolvedValueOnce(page([{ ...row, shipping: null }]))
    const { data } = await (await query()).json()
    expect(data.offers).toMatchObject([{ logistics: null, flexActive: null }])
  },
)
it("returns a complete requested winner from a partial page without advancing its offset", async () => {
  checkAccess.mockResolvedValueOnce(true)
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, buy_box_winner: { ...row, shipping: winnerShipping } })
    .mockResolvedValueOnce({ ...page([rival]), paging: { total: 5, offset: 0 } })
    .mockResolvedValueOnce([{ code: 403, id: row.item_id }])
    .mockResolvedValueOnce([])
  const { data } = await (await query(winnerQuery)).json()
  expect(data).toMatchObject({
    partial: true,
    nextOffset: 1,
    offers: [
      { itemId: rival.item_id, winner: false, logistics: null },
      { itemId: row.item_id, winner: true, logistics: "xd_drop_off", flexActive: true },
    ],
  })
  expect(flexCalls()).toHaveLength(0)
})
it("never attaches a winner signal to another row or starts a direct Flex request", async () => {
  checkAccess.mockResolvedValueOnce(true)
  ml.fetchMlApi
    .mockResolvedValueOnce({ ...meta, buy_box_winner: summary })
    .mockResolvedValueOnce(page([rival]))
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
  const { data } = await (await query(winnerQuery)).json()
  expect(data.offers).toMatchObject([{ itemId: rival.item_id, logistics: null, flexActive: null }])
  expect(data.flexByItem).toEqual([])
  expect(flexCalls()).toHaveLength(0)
})
it.each(["catalog", "bulk", "recovered"])(
  "withholds conflicting base logistics while keeping independent Flex signals (%s)",
  async (source) => {
    const other = { logistic_type: "cross_docking" }
    const winner = source === "bulk" ? meta.buy_box_winner : summary
    const listing = { ...row, shipping: source === "bulk" ? winnerShipping : other }
    ml.fetchMlApi
      .mockResolvedValueOnce({ ...meta, buy_box_winner: winner })
      .mockResolvedValueOnce(page(source === "recovered" ? [] : [listing]))
      .mockResolvedValueOnce(
        source === "catalog" ? [] : [itemEntry(row.item_id, { shipping: other })],
      )
    const { data } = await (await query(winnerQuery)).json()
    expect(data.offers).toMatchObject([
      {
        itemId: row.item_id,
        winner: true,
        logistics: null,
        logisticsConflict: true,
        flexActive: true,
      },
    ])
  },
)

function restrictedCatalog(bulk: unknown = []) {
  checkAccess.mockResolvedValueOnce(true)
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id, name: "Ferro" })
    .mockRejectedValueOnce({ status: 403 })
    .mockResolvedValueOnce(bulk)
}

it.each([12, 20])("distinguishes a restricted list and %i denied item lookups", async (size) => {
  const ids = Array.from({ length: size }, (_, i) => "MLB" + (111 + i))
  restrictedCatalog(
    ids.map((id, index) =>
      index % 2 ? { id, status_code: 403 } : { code: 403, body: { error: "private-error" } },
    ),
  )
  const { data } = await (await query("product_id=MLB100&candidate_ids=" + ids.join(","))).json()
  expect(data).toMatchObject({
    restricted: true,
    itemAccess: "denied",
    offers: [],
    canCheckPurchaseLimits: true,
  })
  expect(JSON.stringify(data)).not.toContain("private-error")
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(3)
})
it("reports a denied batch separately from a successful product listing", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce(meta)
    .mockResolvedValueOnce(page([row]))
    .mockRejectedValueOnce({ status: 403 })
    .mockResolvedValueOnce([])
  const { data } = await (await query()).json()
  expect(data).toMatchObject({
    restricted: false,
    itemAccess: "denied",
    offers: [{ logistics: "fulfillment" }],
  })
})
it.each([
  [{ code: 403 }, itemEntry("MLB222")],
  [
    { code: 403, id: "MLB111" },
    { code: 403, id: "MLB111" },
  ],
  [
    { code: 403, id: "MLB111" },
    { code: 403, id: "MLB555" },
  ],
  [{ code: 403 }, { status_code: 403, code: 200 }],
  [{ code: 403 }],
])(
  "does not claim a full denial for incomplete, mixed or ambiguous responses (%#)",
  async (...responses) => {
    restrictedCatalog(responses)
    const { data } = await (await query("product_id=MLB100&candidate_ids=MLB111,MLB222")).json()
    expect(data.itemAccess).toBe("partial")
  },
)
it("does not conflate a list denial, a timeout or missing shipping with an item denial", async () => {
  restrictedCatalog([{ code: 504 }, itemEntry("MLB222", { shipping: null })])
  const { data } = await (await query("product_id=MLB100&candidate_ids=MLB111,MLB222")).json()
  expect(data.restricted).toBe(true)
  expect(data).not.toHaveProperty("itemAccess")
  expect(data.offers).toMatchObject([{ itemId: "MLB222", logistics: null, flexActive: null }])
})

it("keeps legacy clients and stock permission working with a restricted catalog", async () => {
  restrictedCatalog([{ status_code: 403, id: "MLB111" }])
  const log = vi.spyOn(console, "warn").mockImplementation(() => {})
  try {
    const { data } = await (
      await query(
        "product_id=MLB100&check_flex=1&item_id=MLB333&candidate_ids=MLB100,MLB111,MLB111,MLB222",
      )
    ).json()
    expect(ml.fetchMlApi.mock.calls.map(([path]) => path)).toEqual([
      "/products/MLB100",
      "/products/MLB100/items?offset=0&limit=20",
      "/items/bulk?ids=MLB111%2CMLB222%2CMLB333",
    ])
    expect(data).toMatchObject({
      restricted: true,
      validationStopped: true,
      offers: [],
      winnerId: null,
      canCheckPurchaseLimits: true,
      flexByItem: [],
    })
    const coverage = log.mock.calls.find(([key]) => key === "[catalog-offers] coverage")?.[1]
    expect(coverage).not.toMatch(/MLB|Ferro|token|user|session/)
    expect(JSON.parse(coverage)).toMatchObject({
      bulk: { candidates: 3, received: 1, denied403: 1, ok: 0 },
    })
    expect(JSON.parse(coverage)).not.toHaveProperty("flex")
  } finally {
    log.mockRestore()
  }
})
it("validates the legacy flag without expanding access or launching item lookups", async () => {
  expect((await query(flexQuery.replace("check_flex=1", "check_flex=true"))).status).toBe(400)
  expect((await query(flexQuery.replace("MLB222", "MLA222"))).status).toBe(400)
  expect((await query(flexQuery, "other")).status).toBe(403)
  expect(ml.fetchMlApi).not.toHaveBeenCalled()
  for (const [params, pilot, confirmed] of [
    [flexQuery, false, true],
    [flexQuery.replace("&check_flex=1", ""), true, true],
    [flexQuery, true, false],
    [flexQuery + "&offset=20", true, true],
    ["product_id=MLB100&check_flex=1&item_id=MLB111", true, true],
    [flexQuery + "&item_id=MLB123&variation_id=7", true, true],
  ] as const) {
    checkAccess.mockResolvedValue(pilot)
    ml.fetchMlApi.mockImplementation(async (url: string) => {
      if (url.startsWith("/items/MLB123"))
        return { id: "MLB123", variations: [{ id: 7, catalog_product_id: meta.id }] }
      if (url === "/products/MLB100") return confirmed ? { id: meta.id } : null
      if (url.startsWith("/products/MLB100/items")) return { results: [] }
      return []
    })
    const response = await query(params)
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data.canCheckPurchaseLimits).toBe(
      pilot && !params.includes("offset=") && !params.includes("variation_id="),
    )
    if (params.includes("check_flex=")) expect(data.flexByItem).toEqual([])
    else expect(data).not.toHaveProperty("flexByItem")
  }
  expect(flexCalls()).toHaveLength(0)
})
it("uses confirmed shipping fields only, even with a legacy flag and 12 candidates", async () => {
  const ids = Array.from({ length: 12 }, (_, i) => "MLB" + (111 + i))
  checkAccess.mockResolvedValueOnce(true)
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id })
    .mockResolvedValueOnce(
      page([
        { ...row, shipping: { logistic_type: "self_service" } },
        { ...row, item_id: ids[1], shipping: { tags: ["self_service_out"] } },
        { ...row, item_id: ids[2], shipping: { tags: ["self_service_available"] } },
        { ...row, item_id: ids[3], shipping: { tags: ["self_service_in"] } },
        { ...row, item_id: ids[4] },
        {
          ...row,
          item_id: ids[5],
          shipping: { logistic_type: "self_service", tags: ["self_service_out"] },
        },
        { ...row, item_id: ids[6], catalog_product_id: "MLB999" },
      ]),
    )
    .mockResolvedValueOnce([
      itemEntry(ids[3], { shipping: { tags: ["self_service_out"] } }),
      itemEntry(ids[4], { price: 44 }),
      itemEntry(ids[7], { catalog_product_id: "MLB222" }),
      itemEntry(ids[8], { variations: [{ id: 1 }] }),
      { ...itemEntry(ids[9]), id: ids[10] },
    ])
    .mockResolvedValueOnce([])
  const { data } = await (
    await query("product_id=MLB100&check_flex=1&candidate_ids=" + ids.join(","))
  ).json()
  expect(flexCalls()).toHaveLength(0)
  expect(data.flexByItem).toEqual([])
  expect(
    data.offers.map((offer: { itemId: string; flexActive: boolean | null }) => [
      offer.itemId,
      offer.flexActive,
    ]),
  ).toEqual([
    [ids[0], true],
    [ids[1], false],
    [ids[2], false],
    [ids[3], null],
    [ids[4], null],
    [ids[5], null],
    [ids[8], null],
  ])
})
it.each([401, 403, 404, 429, 500])(
  "does not use a bulk HTTP %d to infer a Flex status or launch more lookups",
  async (status) => {
    restrictedCatalog([
      { status_code: status, id: row.item_id, error: "private-token", has_flex: true },
    ])
    const { data } = await (await query(flexQuery)).json()
    expect(data).toMatchObject({
      canCheckPurchaseLimits: ![401, 429].includes(status),
      validationStopped: true,
      flexByItem: [],
      offers: [],
    })
    expect(ml.fetchMlApi).toHaveBeenCalledTimes(3)
    expect(flexCalls()).toHaveLength(0)
    expect(JSON.stringify(data)).not.toContain("private-token")
  },
)
it.each(["", "&check_flex=1"])(
  "keeps a restricted pilot stock check without a catalog title %s",
  async (flag) => {
    checkAccess.mockResolvedValueOnce(true)
    ml.fetchMlApi
      .mockResolvedValueOnce({ id: meta.id })
      .mockRejectedValueOnce({ status: 403 })
      .mockResolvedValueOnce([{ id: row.item_id, code: 403 }])
    const response = await query("product_id=MLB100&candidate_ids=MLB111" + flag)
    expect(response.status).toBe(200)
    const { data } = await response.json()
    expect(data).toMatchObject({
      partial: true,
      restricted: true,
      canCheckPurchaseLimits: true,
      offers: [],
    })
    expect(ml.fetchMlApi).toHaveBeenCalledTimes(3)
    expect(flexCalls()).toHaveLength(0)
  },
)
it.each([
  [false, 403],
  [true, 401],
  [true, 429],
  [true, 500],
] as const)("preserves failures when no facts exist (pilot %s, HTTP %d)", async (pilot, status) => {
  checkAccess.mockResolvedValueOnce(pilot)
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id })
    .mockRejectedValueOnce({ status, body: "private-token" })
  const response = await query(flexQuery)
  expect(response.status).toBe(502)
  expect(await response.text()).not.toContain("private-token")
  expect(flexCalls()).toHaveLength(0)
})
it.each([false, true])(
  "returns the same confirmed Flex and stock data with either client (legacy %s)",
  async (legacy) => {
    const suffix =
      "product_id=MLB100&candidate_ids=MLB111,MLB222,MLB333" + (legacy ? "&check_flex=1" : "")
    checkAccess.mockResolvedValueOnce(true)
    ml.fetchMlApi
      .mockResolvedValueOnce({ id: meta.id })
      .mockResolvedValueOnce(
        page([
          {
            ...row,
            available_quantity: 18,
            shipping: { logistic_type: "fulfillment", tags: ["self_service_in"] },
          },
          { ...row, item_id: "MLB222", shipping: null },
          { ...row, item_id: "MLB333", shipping: null },
        ]),
      )
      .mockResolvedValueOnce([
        itemEntry(row.item_id, { available_quantity: 1, shipping: null }),
        itemEntry("MLB222", {
          shipping: { logistic_type: "cross_docking", tags: ["self_service_in"] },
        }),
        itemEntry("MLB333", { has_flex: true, shipping: null }),
      ])
      .mockResolvedValueOnce([])
    const { data } = await (await query(suffix)).json()
    expect(data.offers).toMatchObject([
      {
        itemId: row.item_id,
        logistics: "fulfillment",
        flexActive: true,
        catalogQuantity: 18,
        stock: "1–50",
      },
      { itemId: "MLB222", logistics: "cross_docking", flexActive: true },
      { itemId: "MLB333", logistics: null, flexActive: null },
    ])
    expect(data.canCheckPurchaseLimits).toBe(true)
    expect(ml.fetchMlApi).toHaveBeenCalledTimes(4)
    expect(flexCalls()).toHaveLength(0)
  },
)
it("uses a single bulk request for 20 candidates and rejects 21 before any request", async () => {
  const ids = Array.from({ length: 20 }, (_, i) => "MLB" + (111 + i))
  const params = "product_id=MLB100&check_flex=1&candidate_ids=" + ids.join(",")
  expect((await query(params + ",MLB888")).status).toBe(400)
  expect(ml.fetchMlApi).not.toHaveBeenCalled()
  restrictedCatalog()
  const { data } = await (await query(params)).json()
  expect(data.flexByItem).toEqual([])
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(3)
  expect(ml.fetchMlApi.mock.calls[2][0]).toBe(
    "/items/bulk?ids=" + encodeURIComponent(ids.join(",")),
  )
  expect(flexCalls()).toHaveLength(0)
})
it("does not start optional item requests after cancellation", async () => {
  const controller = new AbortController()
  checkAccess.mockResolvedValueOnce(true)
  ml.fetchMlApi.mockResolvedValueOnce({ id: meta.id }).mockImplementationOnce(async () => {
    controller.abort()
    return page([row])
  })
  const { data } = await (
    await GET(
      new Request("https://example.org/api/ml/catalog-offers?organizationId=org&" + flexQuery, {
        signal: controller.signal,
      }),
    )
  ).json()
  expect(data.flexByItem).toEqual([])
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(2)
  expect(flexCalls()).toHaveLength(0)
})

it("uses a seller-matched own header without a price to recover the item and check competition", async () => {
  ml.getValidMlConnection.mockResolvedValue({ mlUserId: "42", accessToken: "private-token" })
  ml.fetchMlApi
    .mockResolvedValueOnce(meta)
    .mockRejectedValueOnce({ status: 403 })
    .mockResolvedValueOnce([itemEntry(row.item_id, { shipping: null })])
    .mockResolvedValueOnce({
      ...competing,
      status: "winning",
      visit_share: "maximum",
      winner: { item_id: row.item_id, price: row.price, currency_id: "BRL" },
    })
    .mockResolvedValueOnce([])
  const { data } = await (await query()).json()
  expect(ml.fetchMlApi.mock.calls[2][0]).toBe("/items/bulk?ids=MLB111")
  expect(ml.fetchMlApi.mock.calls[3][0]).toBe("/items/MLB111/price_to_win?version=v2")
  expect(data.offers).toMatchObject([
    { itemId: row.item_id, logistics: "cross_docking", flexActive: null },
  ])
})
it.each([
  {},
  { seller_id: 321 },
  { seller_id: 42, variations: [{}] },
  { seller_id: 42, status: "paused" },
])("does not use an unverified header to trigger a competition lookup %o", async (override) => {
  ml.getValidMlConnection.mockResolvedValue({ mlUserId: "42", accessToken: "private-token" })
  ml.fetchMlApi
    .mockResolvedValueOnce({
      id: meta.id,
      name: "Teste",
      buy_box_winner: { item_id: row.item_id, ...override },
    })
    .mockRejectedValueOnce({ status: 403 })
  const { data } = await (await query()).json()
  expect(data.offers).toEqual([])
  expect(ml.fetchMlApi).toHaveBeenCalledTimes(2)
})
it("distinguishes a policy denial from a rate limit and never echoes error details", async () => {
  const log = vi.spyOn(console, "warn").mockImplementation(() => {})
  try {
    ml.fetchMlApi
      .mockResolvedValueOnce({ id: meta.id, name: "Ferro" })
      .mockRejectedValueOnce({
        status: 403,
        body: JSON.stringify({
          code: "PA_UNAUTHORIZED_RESULT_FROM_POLICIES",
          message: "private-token",
        }),
      })
      .mockResolvedValueOnce([
        { code: 403, id: "MLB111", body: { message: "private-token" } },
        { code: 403, id: "MLB222", body: { blocked_by: "PolicyAgent" } },
        { code: 429, id: "MLB333", body: "private-token" },
      ])
    const { data } = await (await query(flexQuery)).json()
    expect(data.validationIssues).toEqual([
      { source: "offers", status: 403, policy: true },
      { source: "bulk", status: 403, policy: true },
      { source: "bulk", status: 429 },
    ])
    expect(data.canCheckOfferShipping).toBe(false)
    expect(JSON.stringify([data, log.mock.calls])).not.toContain("private-token")
  } finally {
    log.mockRestore()
  }
})
it.each([401, 403, 429])(
  "preserves HTTP %d without treating arbitrary text as an access policy",
  async (status) => {
    checkAccess.mockResolvedValueOnce(true)
    ml.fetchMlApi
      .mockResolvedValueOnce({ id: meta.id, name: "Produto" })
      .mockRejectedValueOnce({ status, body: "PolicyAgent private-token" })
    const { data } = await (await query()).json()
    expect(data.canCheckOfferShipping).toBe(status === 403)
    expect(data.validationIssues).toEqual([{ source: "offers", status }])
    expect(JSON.stringify(data)).not.toContain("private-token")
  },
)
