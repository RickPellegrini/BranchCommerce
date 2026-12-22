import { beforeEach, describe, expect, it, vi } from "vitest"

const mocked = vi.hoisted(() => ({
  fetchMlApi: vi.fn(),
  getValidMlConnection: vi.fn(),
  getCurrent: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "user" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: mocked.getCurrent }),
}))
vi.mock("@/lib/mercadolivre/storage", () => mocked)
import { GET } from "@/app/api/ml/quote/route"

const url = (extra: Record<string, string> = {}) =>
  new Request(
    "https://branchcommercehub.com/api/ml/quote?" +
      new URLSearchParams({
        organizationId: "company",
        price: "420",
        category_id: "MLB123",
        listing_type_id: "gold_special",
        logistic_type: "drop_off",
        shipping_mode: "me2",
        dimensions: "9x17x22,462",
        free_shipping: "true",
        condition: "new",
        ...extra,
      }),
  )

describe("calculator official quote", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocked.getCurrent.mockResolvedValue({ organization: { _id: "company" } })
    mocked.getValidMlConnection.mockResolvedValue({ mlUserId: "123", accessToken: "token" })
  })
  it("uses the connected seller shipping quote and returned billable weight", async () => {
    mocked.fetchMlApi
      .mockResolvedValueOnce({
        coverage: { all_country: { list_cost: 27.05, currency_id: "BRL", billable_weight: 500 } },
      })
      .mockResolvedValueOnce([
        { listing_type_id: "gold_special", currency_id: "BRL", sale_fee_amount: 46.2 },
      ])
    const response = await GET(url())
    expect(response.status).toBe(200)
    expect((await response.json()).data).toMatchObject({
      saleFee: 46.2,
      shippingCost: 27.05,
      billableWeight: 500,
    })
    expect(mocked.fetchMlApi.mock.calls[0][0]).toContain("/users/123/shipping_options/free?")
    expect(mocked.fetchMlApi.mock.calls[1][0]).toContain("billable_weight=500")
  })
  it("does not turn missing freight into zero", async () => {
    mocked.fetchMlApi
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce([
        { listing_type_id: "gold_special", currency_id: "BRL", sale_fee_amount: 46.2 },
      ])
    const response = await GET(url({ billable_weight: "500" }))
    expect((await response.json()).data.shippingCost).toBeNull()
  })
  it("rejects a foreign organization before provider calls", async () => {
    const response = await GET(url({ organizationId: "foreign" }))
    expect(response.status).toBe(403)
    expect(mocked.fetchMlApi).not.toHaveBeenCalled()
  })
})
