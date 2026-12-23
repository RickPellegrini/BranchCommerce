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
function restrictedCatalog(bulk: unknown = []) {
  checkAccess.mockResolvedValueOnce(true)
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: meta.id, name: "Ferro" })
    .mockRejectedValueOnce({ status: 403 })
    .mockResolvedValueOnce(bulk)
}

it("reads only explicit per-item Flex statuses even when the catalog list is restricted", async () => {
  restrictedCatalog([{ status_code: 403, id: "MLB111" }])
  ml.fetchMlApi.mockResolvedValueOnce({ has_flex: false }).mockResolvedValueOnce({ has_flex: true })
  const log = vi.spyOn(console, "warn").mockImplementation(() => {})
  try {
    const { data } = await (
      await query(
        "product_id=MLB100&check_flex=1&item_id=MLB333&candidate_ids=MLB100,MLB111,MLB111,MLB222",
      )
    ).json()
    expect(flexCalls().map(([path]) => path)).toEqual([
      "/flex/sites/MLB/items/MLB111/v2",
      "/flex/sites/MLB/items/MLB222/v2",
    ])
    expect(data).toMatchObject({
      restricted: true,
      validationStopped: true,
      offers: [],
      winnerId: null,
      canCheckPurchaseLimits: true,
      flexByItem: [
        { itemId: "MLB111", active: false },
        { itemId: "MLB222", active: true },
      ],
    })
    const coverage = log.mock.calls.find(([key]) => key === "[catalog-offers] coverage")?.[1]
    expect(coverage).not.toMatch(/MLB|Ferro|token|user|session/)
    expect(JSON.parse(coverage)).toMatchObject({
      bulk: { candidates: 3, received: 1, denied403: 1, ok: 0 },
      flex: { eligible: 2, attempted: 2, confirmed: 2, active: 1 },
    })
  } finally {
    log.mockRestore()
  }
})
it("requires opt-in, first page, a confirmed catalog, a pilot session and explicit IDs", async () => {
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
    expect((await query(params)).status).toBe(200)
  }
  expect(flexCalls()).toHaveLength(0)
})
it("skips known, contradictory, mismatched and multi-variation rows", async () => {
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
    .mockResolvedValueOnce({ has_flex: true })
  const { data } = await (
    await query("product_id=MLB100&check_flex=1&candidate_ids=" + ids.join(","))
  ).json()
  expect(flexCalls().map(([url]) => url)).toEqual(["/flex/sites/MLB/items/MLB122/v2"])
  expect(data.flexByItem).toEqual([{ itemId: "MLB122", active: true }])
})
it.each([400, 404, 410, 422])(
  "continues after an individual HTTP %d without assigning its status to other items",
  async (status) => {
    restrictedCatalog()
    ml.fetchMlApi
      .mockRejectedValueOnce({ status })
      .mockResolvedValueOnce({
        has_flex: true,
        item_id: "MLB222",
        site_id: "MLB",
        extra: "metadata",
      })
      .mockResolvedValueOnce({ has_flex: false })
    const { data } = await (await query(flexQuery)).json()
    expect(data.flexByItem).toEqual([
      { itemId: "MLB222", active: true },
      { itemId: "MLB333", active: false },
    ])
    expect(flexCalls()).toHaveLength(3)
  },
)
it("stops after access denial even when an earlier item was not eligible", async () => {
  restrictedCatalog()
  ml.fetchMlApi.mockRejectedValueOnce({ status: 404 }).mockRejectedValueOnce({ status: 403 })
  const { data } = await (await query(flexQuery)).json()
  expect(data.flexByItem).toEqual([])
  expect(flexCalls()).toHaveLength(2)
})
it.each([401, 403, 429, 500])(
  "stops the optional source on first HTTP %d without revoking the stock pilot",
  async (status) => {
    restrictedCatalog()
    ml.fetchMlApi.mockRejectedValueOnce({ status, body: "private-token" })
    const { data } = await (await query(flexQuery)).json()
    expect(data).toMatchObject({ canCheckPurchaseLimits: true, flexByItem: [], offers: [] })
    expect(flexCalls()).toHaveLength(1)
    expect(JSON.stringify(data)).not.toContain("private-token")
  },
)
it.each([
  { has_flex: "true" },
  { has_flex: 1 },
  { has_flex: null },
  { has_flex: true, error: "denied" },
  { has_flex: true, status_code: 403 },
  { has_flex: true, item_id: "MLB222" },
  { has_flex: true, site_id: "MLA" },
  null,
])("never accepts an invalid Flex response %o", async (raw) => {
  restrictedCatalog()
  ml.fetchMlApi.mockResolvedValueOnce(raw)
  const { data } = await (await query(flexQuery)).json()
  expect(data.flexByItem).toEqual([])
  expect(flexCalls()).toHaveLength(1)
})
it.each([401, 429])("respects a global stop on HTTP %d before Flex", async (status) => {
  restrictedCatalog([{ status_code: status }])
  const { data } = await (await query(flexQuery)).json()
  expect(data).toMatchObject({ canCheckPurchaseLimits: false, flexByItem: [] })
  expect(flexCalls()).toHaveLength(0)
})
it("limits the pass to ten candidates and two workers after a successful first check", async () => {
  restrictedCatalog()
  let running = 0,
    max = 0,
    firstDone = false
  ml.fetchMlApi.mockImplementation(async () => {
    if (!firstDone && running > 0) throw new Error("first check must complete alone")
    running++
    max = Math.max(max, running)
    await Promise.resolve()
    running--
    firstDone = true
    return { has_flex: false }
  })
  const ids = Array.from({ length: 15 }, (_, i) => "MLB" + (111 + i))
  const { data } = await (
    await query("product_id=MLB100&check_flex=1&candidate_ids=" + ids.join(","))
  ).json()
  expect(max).toBe(2)
  expect(data.flexByItem).toEqual(ids.slice(0, 10).map((itemId) => ({ itemId, active: false })))
  expect(flexCalls()).toHaveLength(10)
  expect(new Set(flexCalls().map(([, , signal]) => signal)).size).toBe(1)
})
it("retains previous answers and cancels the other worker on a later refusal", async () => {
  restrictedCatalog()
  ml.fetchMlApi
    .mockResolvedValueOnce({ has_flex: true })
    .mockRejectedValueOnce({ status: 403 })
    .mockImplementationOnce(
      (_url, _token, signal) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
        ),
    )
  const { data } = await (await query(flexQuery + ",MLB444,MLB555")).json()
  expect(data.flexByItem).toEqual([{ itemId: row.item_id, active: true }])
  expect(flexCalls()).toHaveLength(3)
  expect(flexCalls()[2][2].aborted).toBe(true)
})
it("enforces one shared deadline even when the optional ML endpoint hangs", async () => {
  const deadline = new AbortController()
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  const timer = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation((ms) => (ms === 1950 ? deadline.signal : timeout(ms)))
  try {
    restrictedCatalog()
    ml.fetchMlApi.mockImplementationOnce(
      (_url, _token, signal) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true })
          deadline.abort()
        }),
    )
    const { data } = await (await query(flexQuery)).json()
    expect(data).toMatchObject({ canCheckPurchaseLimits: true, flexByItem: [] })
    expect(flexCalls()).toHaveLength(1)
    expect(timer.mock.calls.filter(([ms]) => ms === 1950)).toHaveLength(1)
  } finally {
    timer.mockRestore()
  }
})
it("drops late answers and stops on request cancellation", async () => {
  restrictedCatalog()
  const controller = new AbortController()
  ml.fetchMlApi.mockImplementationOnce(async () => {
    controller.abort()
    return { has_flex: true }
  })
  const { data } = await (
    await GET(
      new Request("https://example.org/api/ml/catalog-offers?organizationId=org&" + flexQuery, {
        signal: controller.signal,
      }),
    )
  ).json()
  expect(data.flexByItem).toEqual([])
  expect(flexCalls()).toHaveLength(1)
})
