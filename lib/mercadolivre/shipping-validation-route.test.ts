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
      access: { hunter: true, gestao: true, enforced: true },
      organization: { _id: "org" },
      membership: { role: "owner", hideFinancials: false },
    })
    mock.connection.mockResolvedValue({ mlUserId: "123", accessToken: "secret" })
  })
  it("bloqueia outra empresa antes de consultar o Mercado Livre", async () => {
    mock.current.mockResolvedValue({
      access: { hunter: true, gestao: true, enforced: true },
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
  it("usa o preço original e mede até 50 entregas distintas mesmo com o mesmo anúncio", async () => {
    const orders = Array.from({ length: 55 }, (_, index) => ({
      id: index + 100,
      status: "paid",
      currency_id: "BRL",
      seller: { id: 123 },
      shipping: { id: index < 2 ? 1 : index + 1 },
      order_items: [
        {
          quantity: index === 2 ? 2 : 1,
          unit_price: 210,
          listing_type_id: "gold_special",
          item: { id: index === 3 ? "MLB9" : index === 4 ? "MLB8" : "MLB7" },
        },
      ],
    }))
    mock.provider.mockImplementation(async (path: string) => {
      if (path.startsWith("/orders/search")) {
        const offset = Number(new URL(path, "https://test.invalid").searchParams.get("offset"))
        return {
          paging: { total: 55, offset, limit: 50 },
          results: orders.slice(offset, offset + 50),
        }
      }
      if (path.startsWith("/items/"))
        return {
          id: path.slice(7),
          seller_id: 123,
          price: 175,
          currency_id: "BRL",
          listing_type_id: "gold_special",
          condition: "new",
          shipping: {
            mode: "me2",
            logistic_type: "drop_off",
            free_shipping: true,
            dimensions: "20x20x15,2000",
          },
        }
      if (path.endsWith("/costs")) return { senders: [{ user_id: 123, cost: 26.55 }] }
      if (path.startsWith("/shipments/")) {
        const id = Number(path.slice(11))
        return {
          id,
          status: id === 4 ? "shipped" : "delivered",
          mode: "me2",
          logistic_type: id === 5 ? "self_service" : "drop_off",
        }
      }
      if (path === "/users/123") return { seller_reputation: { level_id: "5_green" } }
      if (path.includes("/shipping_options/free"))
        return {
          coverage: {
            all_country: { list_cost: 25.55, currency_id: "BRL", billable_weight: 2000 },
          },
        }
      throw new Error("unexpected")
    })
    const result = (await (await GET(request())).json()).data
    expect(result.samples).toHaveLength(50)
    expect(result.excludedBeforeSelection).toBe(3)
    expect(result.skipped).toBe(2)
    expect(result.summary).toMatchObject({
      uniqueListings: 1,
      overall: { exact: 0, count: 50, meanAbsoluteError: 1, meanRelativeError: 3.77 },
    })
    expect(result.samples[0]).toMatchObject({
      price: 210,
      priceChanged: true,
      actual: 26.55,
      automatic: 25.55,
    })
    const paths = mock.provider.mock.calls
      .map(([p]) => p as string)
      .filter((path) => path.includes("shipping_options/free"))
    expect(paths).toHaveLength(100)
    expect(paths.every((p) => p.includes("item_price=210"))).toBe(true)
  })
  it("revalida o acesso ao terminar a comparação", async () => {
    mock.current
      .mockResolvedValueOnce({
        access: { hunter: true, gestao: true, enforced: true },
        organization: { _id: "org" },
        membership: { role: "finance" },
      })
      .mockResolvedValueOnce({
        access: { hunter: true, gestao: true, enforced: true },
        organization: { _id: "org" },
        membership: { role: "viewer" },
      })
    mock.provider.mockResolvedValue({ paging: { total: 0, offset: 0, limit: 50 }, results: [] })
    expect((await GET(request())).status).toBe(403)
  })
})
