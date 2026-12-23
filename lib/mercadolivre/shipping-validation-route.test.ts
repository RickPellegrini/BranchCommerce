import { beforeEach, describe, expect, it, vi } from "vitest"
const mock = vi.hoisted(() => ({ current: vi.fn(), connection: vi.fn(), provider: vi.fn() }))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "user" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: mock.current }),
}))
vi.mock("@/lib/mercadolivre/storage", () => ({
  getValidMlConnection: mock.connection,
  fetchMlApi: mock.provider,
}))
import { GET } from "@/app/api/ml/shipping-validation/route"
const request = () =>
  new Request(
    "https://branchcommercehub.com/api/ml/shipping-validation?organizationId=org&month=2026-01",
  )
describe("validação de fretes", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mock.current.mockResolvedValue({
      organization: { _id: "org" },
      membership: { role: "owner", hideFinancials: false },
    })
    mock.connection.mockResolvedValue({ mlUserId: "123", accessToken: "secret" })
  })
  it("bloqueia outra empresa antes de consultar o Mercado Livre", async () => {
    mock.current.mockResolvedValue({
      organization: { _id: "other" },
      membership: { role: "owner" },
    })
    expect((await GET(request())).status).toBe(403)
    expect(mock.provider).not.toHaveBeenCalled()
  })
  it("compara uma cobrança entregue com uma cotação atual", async () => {
    mock.provider.mockImplementation(async (path: string) => {
      if (path.startsWith("/orders/search"))
        return {
          paging: { total: 1, offset: 0, limit: 50 },
          results: [
            {
              id: 1,
              status: "paid",
              currency_id: "BRL",
              date_created: "2026-01-05T12:00:00-03:00",
              seller: { id: 123 },
              shipping: { id: 42 },
              order_items: [
                {
                  quantity: 1,
                  unit_price: 200,
                  listing_type_id: "gold_special",
                  item: { id: "MLB123" },
                },
              ],
            },
          ],
        }
      if (path === "/users/123") return { reputation: { level_id: "5_green" } }
      if (path === "/shipments/42")
        return { id: 42, status: "delivered", logistic_type: "drop_off", mode: "me2" }
      if (path === "/shipments/42/costs") return { senders: [{ user_id: 123, cost: 25.55 }] }
      if (path === "/items/MLB123")
        return {
          id: "MLB123",
          seller_id: 123,
          price: 200,
          currency_id: "BRL",
          listing_type_id: "gold_special",
          condition: "new",
          shipping: {
            mode: "me2",
            logistic_type: "drop_off",
            free_shipping: true,
            dimensions: "9x17x22,500",
          },
        }
      if (path.includes("/shipping_options/free"))
        return {
          coverage: { all_country: { list_cost: 25.55, currency_id: "BRL", billable_weight: 500 } },
        }
      throw new Error("unexpected")
    })
    const response = await GET(request())
    const data = (await response.json()).data
    expect(data.samples[0]).toMatchObject({
      actual: 25.55,
      itemQuote: 25.55,
      dimensionsQuote: 25.55,
    })
    expect(data.metrics.item).toMatchObject({ count: 1, exact: 1, meanAbsoluteError: 0 })
    expect(JSON.stringify(data)).not.toContain("secret")
  })
})
