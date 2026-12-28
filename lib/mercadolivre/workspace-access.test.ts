import { getFunctionName } from "convex/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { GET as orders } from "@/app/api/ml/workspace-orders/route"
import { GET as listings } from "@/app/api/ml/workspace-listings/route"
import { GET as summary } from "@/app/api/ml/workspace-sales-summary/route"
import { GET as legacyOrders } from "@/app/api/ml/orders/route"
import { GET as legacyListings } from "@/app/api/ml/listings/route"
import { PATCH as editListing } from "@/app/api/ml/listings/[id]/route"
import { GET as metrics } from "@/app/api/ml/metrics/route"
import type { OrganizationRole } from "@/convex/tenant"

const mocks = vi.hoisted(() => ({
  authenticated: vi.fn(async () => "person"),
  current: vi.fn(),
  finance: vi.fn(),
  getValidMlConnection: vi.fn(async () => ({ mlUserId: "77", accessToken: "synthetic" })),
  fetchMlApi: vi.fn(),
  requestMlApi: vi.fn(),
}))

vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: mocks.authenticated }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({
    query: async (ref: Parameters<typeof getFunctionName>[0]) =>
      getFunctionName(ref) === "organizations:getCurrent"
        ? mocks.current()
        : mocks.finance(getFunctionName(ref)),
  }),
}))
vi.mock("@/lib/mercadolivre/storage", () => mocks)

const identity = (role: OrganizationRole, org = "A") => ({
  access: { hunter: true, gestao: true, enforced: true },
  organization: { _id: org },
  membership: { role, authUserId: "person" },
})

const month = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" })
  .format(new Date())
  .slice(0, 7)
const request = (org = "A") =>
  new Request(
    `https://example.test/?organizationId=${org}&month=${month}&catalog=true&verifyCatalog=true&detail=true&role=owner`,
  )
const paging = { total: 1, limit: 20, offset: 0 }
const order = {
  id: 1,
  status: "paid",
  date_created: "2026-01-01",
  order_items: [{ item: { id: "MLB11", title: "Produto" } }],
}
const pricedOrder = {
  ...order,
  total_amount: 129.9,
  currency_id: "BRL",
  buyer: { nickname: "restricted" },
  order_items: [
    { item: { ...order.order_items[0].item, unit_cost: 24 }, sale_fee: 18, unit_price: 129.9 },
  ],
}
const listing = {
  id: "MLB11",
  seller_id: 77,
  site_id: "MLB",
  title: "Produto",
  status: "active",
  catalog_listing: true,
  catalog_product_id: "MLB22",
  listing_type_id: "gold_special",
  price: 129.9,
  currency_id: "BRL",
  sold_quantity: 27,
  available_quantity: 8,
  attributes: [{ id: "SELLER_SKU", value_name: "SKU-1" }],
  seller_custom_field: "restricted",
  unit_cost: 24,
  margin: 98,
  shipping: { logistic_type: "fulfillment", cost: 34 },
}
const contest = {
  item_id: "MLB11",
  status: "competing",
  current_price: 129.9,
  currency_id: "BRL",
  price_to_win: 123.45,
}
const operational = ["operator", "viewer"] as const
const privileged = ["owner", "admin", "finance"] as const
beforeEach(() => {
  vi.resetAllMocks()
  mocks.finance.mockReturnValue([])
  mocks.fetchMlApi.mockImplementation(async (path: string) => {
    if (path.includes("order.status=paid")) return { paging: { ...paging, total: 0 }, results: [] }
    if (path.startsWith("/orders/search")) return { paging, results: [pricedOrder] }
    if (path.startsWith("/users/77/items/search")) return { paging, results: ["MLB11"] }
    if (path.startsWith("/items/bulk")) return [{ status_code: 200, body: listing }]
    if (path.startsWith("/items/MLB11/price_to_win")) return contest
    throw Error("Unexpected provider request")
  })
})

describe("Mercado Livre permissions", () => {
  it.each(["stock", "purchasing"] as const)("isolates commercial data from %s", async (role) => {
    mocks.current.mockReturnValue(identity(role))
    for (const get of [orders, listings, summary, legacyOrders, legacyListings, metrics]) {
      expect((await get(request())).status).toBe(403)
    }
    expect(mocks.getValidMlConnection).not.toHaveBeenCalled()
    expect(mocks.fetchMlApi).not.toHaveBeenCalled()
  })
  it.each(operational)(
    "keeps orders and catalog usable without private fields for %s",
    async (role) => {
      mocks.current.mockReturnValue(identity(role))
      const result = await orders(request())
      expect(result.status).toBe(200)
      expect(result.headers.get("cache-control")).toContain("no-store")
      expect((await result.json()).data.results).toEqual([order])
      const rows = (await (await listings(request())).json()).data.listings
      expect(rows).toEqual([
        {
          id: "MLB11",
          title: "Produto",
          sku: "SKU-1",
          status: "active",
          catalog_listing: true,
          catalog_product_id: "MLB22",
          listing_type_id: "gold_special",
          hasVariations: false,
          price: 129.9,
          currency_id: "BRL",
          shipping: { logistic_type: "fulfillment" },
          competition: {
            item_id: "MLB11",
            status: "competing",
            current_price: 129.9,
            currency_id: "BRL",
          },
        },
      ])
      expect(mocks.finance).not.toHaveBeenCalled()
      expect(mocks.getValidMlConnection).toHaveBeenCalledWith("person", "A")
    },
  )
  it.each(operational)(
    "denies sales reports and legacy routes before provider calls for %s",
    async (role) => {
      mocks.current.mockReturnValue(identity(role))
      for (const get of [summary, legacyOrders, legacyListings, metrics]) {
        const response = await get(request())
        expect(response.status).toBe(403)
        expect((await response.json()).data).toBeUndefined()
      }
      expect(mocks.finance).not.toHaveBeenCalled()
      expect(mocks.getValidMlConnection).not.toHaveBeenCalled()
      expect(mocks.fetchMlApi).not.toHaveBeenCalled()
    },
  )
  it.each(privileged)("preserves financial views for %s", async (role) => {
    mocks.current.mockReturnValue(identity(role))
    expect((await (await orders(request())).json()).data.results).toEqual([
      { ...order, total_amount: 129.9, currency_id: "BRL" },
    ])
    const rows = (await (await listings(request())).json()).data.listings
    expect(rows).toMatchObject([
      {
        sold_quantity: 27,
        verification: { sold: 27, stock: "8" },
        competition: { price_to_win: 123.45 },
      },
    ])
    expect((await summary(request())).status).toBe(200)
    expect(mocks.finance).toHaveBeenCalledWith("finance:getMarketplaceCostDefaults")
    mocks.fetchMlApi.mockResolvedValue({ paging: { ...paging, total: 0 }, results: [] })
    for (const get of [legacyOrders, legacyListings, metrics])
      expect((await get(request())).status).toBe(200)
  })
  it("rejects unselected companies before fetching orders or listings", async () => {
    mocks.current.mockReturnValue(identity("owner"))
    for (const get of [orders, listings, summary])
      expect((await get(request("B"))).status).toBe(403)
    expect(mocks.getValidMlConnection).not.toHaveBeenCalled()
    expect(mocks.fetchMlApi).not.toHaveBeenCalled()
  })
  it("discards in-flight responses after revocation, downgrade or a company switch", async () => {
    for (const get of [orders, listings, summary, metrics]) {
      for (const updated of [null, identity("stock"), identity("owner", "B")]) {
        mocks.current.mockReturnValueOnce(identity("owner")).mockReturnValue(updated)
        const response = await get(request())
        expect(response.status).toBe(403)
        expect((await response.json()).data).toBeUndefined()
      }
    }
  })
})

describe("Mercado Livre listing changes", () => {
  const patch = (id = "MLB11", org = "A") =>
    editListing(
      new Request("https://example.test/?organizationId=" + org, {
        method: "PATCH",
        body: JSON.stringify({
          title: "  Produto  ",
          price: 129.9,
          availableQuantity: 8,
          status: "active",
          role: "owner",
          unitCost: 18,
        }),
      }),
      { params: Promise.resolve({ id }) },
    )
  it.each([...operational, "finance"] as const)(
    "refuses %s before accessing the provider",
    async (role) => {
      mocks.current.mockReturnValue(identity(role))
      expect((await patch()).status).toBe(403)
      expect(mocks.getValidMlConnection).not.toHaveBeenCalled()
      expect(mocks.requestMlApi).not.toHaveBeenCalled()
    },
  )
  it.each(["admin", "owner"] as const)(
    "allows only supported fields and returns a safe summary for %s",
    async (role) => {
      mocks.current.mockReturnValue(identity(role))
      mocks.requestMlApi.mockResolvedValue(listing)
      const result = await patch("MLB-11")
      expect(result.status).toBe(200)
      const fields = { title: "Produto", price: 129.9, available_quantity: 8, status: "active" }
      expect(mocks.requestMlApi).toHaveBeenCalledExactlyOnceWith("/items/MLB11", "synthetic", {
        method: "PUT",
        body: fields,
      })
      expect((await result.json()).data).toEqual({ id: "MLB11", ...fields })
    },
  )
  it("cancels the edit when the session expires, company changes, or edit permission is lost", async () => {
    mocks.authenticated.mockRejectedValueOnce(new Error("Usuario nao autenticado."))
    expect((await patch()).status).toBe(401)
    mocks.current.mockReturnValue(identity("owner"))
    expect((await patch("MLB11", "B")).status).toBe(403)
    expect((await patch("not-an-item")).status).toBe(400)
    for (const updated of [identity("finance"), identity("admin", "B"), null]) {
      mocks.current.mockReturnValueOnce(identity("admin")).mockReturnValue(updated)
      expect((await patch()).status).toBe(403)
    }
    expect(mocks.requestMlApi).not.toHaveBeenCalled()
  })
  it("never forwards raw provider errors or a different listing", async () => {
    mocks.current.mockReturnValue(identity("admin"))
    mocks.requestMlApi
      .mockResolvedValueOnce({ ...listing, id: "MLB99" })
      .mockRejectedValueOnce(new Error("restricted"))
    for (const status of [502, 500]) {
      const result = await patch()
      expect(result.status).toBe(status)
      expect(await result.text()).not.toContain("restricted")
    }
  })
})
