import { describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  category: vi.fn(),
  quote: vi.fn(),
  fetch: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "user" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({
    query: async () => ({
      access: { hunter: true, gestao: false, enforced: true },
      membership: { role: "owner" },
      organization: { _id: "org" },
    }),
  }),
}))
vi.mock("@/lib/mercadolivre/storage", () => ({
  getValidMlConnection: async () => ({ mlUserId: "123", accessToken: "token" }),
  fetchMlApi: mocks.fetch,
}))
vi.mock("./category-shipping-estimate", async (original) => ({
  ...(await original<typeof import("./category-shipping-estimate")>()),
  categoryPackageEstimate: mocks.category,
}))
vi.mock("./seller-shipping-quote", () => ({ quoteSellerShipping: mocks.quote }))
import { GET } from "@/app/api/ml/quote/route"

describe("catálogo sem peso ou condição", () => {
  it("executa a estimativa automática mesmo sem condição fornecida", async () => {
    mocks.category.mockResolvedValue({
      dimensions: "20x20x30,1500",
      logistics: "drop_off",
      count: 5,
      confidence: "medium",
      source: "account",
    })
    mocks.quote.mockResolvedValue({ cost: 27.05 })
    mocks.fetch.mockResolvedValue({
      currency_id: "BRL",
      listing_type_id: "gold_special",
      sale_fee_amount: 45.1,
    })
    const params = new URLSearchParams({
      organizationId: "org",
      price: "410",
      category_id: "MLB123",
      listing_type_id: "gold_special",
      free_shipping: "true",
      auto_shipping: "true",
    })
    const response = await GET(new Request("https://test.invalid/?" + params))
    expect(response.status).toBe(200)
    expect((await response.json()).data.categoryEstimate).toMatchObject({
      cost: 27.05,
      source: "account",
    })
    expect(mocks.quote.mock.calls[0][1].condition).toBe("new")
  })
})
