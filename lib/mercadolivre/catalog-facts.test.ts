import { expect, it, vi } from "vitest"
import { verifyOwnListing, resolveShipping, shippingSchema } from "./catalog-facts"
const provider = vi.hoisted(() => ({
  getValidMlConnection: vi.fn(async () => ({ mlUserId: "72", accessToken: "local" })),
  fetchMlApi: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "usr" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({
    query: async () => ({
      access: { hunter: true, gestao: true, enforced: true },
      organization: { _id: "org" },
      membership: { authUserId: "usr", role: "owner" },
    }),
  }),
}))
vi.mock("@/lib/mercadolivre/storage", () => provider)
import { GET } from "@/app/api/ml/workspace-listings/route"
const item = {
  id: "MLB11",
  seller_id: 72,
  catalog_product_id: "MLB22",
  site_id: "MLB",
  currency_id: "BRL",
  price: 299.99,
  listing_type_id: "gold_special",
  available_quantity: 50,
  sold_quantity: 0,
  shipping: { logistic_type: "xd_drop_off", tags: ["self_service_in"] },
}
it("mantém o estoque exato próprio e a modalidade principal no piloto", () => {
  expect(verifyOwnListing(item, "72")).toEqual({
    price: 299.99,
    stock: "50",
    sold: 0,
    logistics: "xd_drop_off",
    plan: "gold_special",
  })
})
it("não atribui a uma oferta de terceiros nem de outra variação os dados do titular", () => {
  expect(verifyOwnListing(item, "71")).toBeNull()
  for (const patch of [
    { currency_id: "USD" },
    { site_id: "MLA" },
    { variations: [{}] },
    { catalog_product_id: "MLB11" },
    { price: 0 },
  ]) {
    expect(verifyOwnListing({ ...item, ...patch }, "72")).toBeNull()
  }
})
it("confere cinquenta ofertas simuladas sem transformar ausência de vendas em zero", () => {
  for (let i = 0; i < 50; i++) {
    const offer = {
      ...item,
      id: "MLB" + (1000 + i),
      catalog_product_id: "MLB" + (2100 + i),
      price: (1999 + i * 200) / 100,
      available_quantity: i,
      sold_quantity: undefined,
      shipping: { tags: [i % 2 ? "self_service_in" : "self_service_available"] },
    }
    expect(verifyOwnListing(offer, "72")).toMatchObject({
      stock: String(i),
      price: offer.price,
      sold: null,
      logistics: i % 2 ? "self_service" : null,
    })
  }
})

it("valida só a empresa selecionada, sem consultar catálogos ou expor a conferência na tela normal", async () => {
  const read = (query: string) =>
    GET(new Request("https://example.org/api/ml/workspace-listings?organizationId=" + query))
  expect((await read("other&verifyCatalog=true")).status).toBe(403)
  expect(provider.getValidMlConnection).not.toHaveBeenCalled()
  for (const pilot of [false, true]) {
    const own = { ...item, title: "Teste", status: "active" }
    provider.fetchMlApi
      .mockResolvedValueOnce({
        results: ["MLB11", "MLB12"],
        paging: { total: 2, limit: 20, offset: 0 },
      })
      .mockResolvedValueOnce([
        { status_code: 200, body: own },
        { status_code: 200, body: { ...own, id: "MLB12", seller_id: 73 } },
      ])
    const result = await (await read(pilot ? "org&verifyCatalog=true" : "org")).json()
    expect(result.data.listings).toHaveLength(1)
    const found = result.data.listings[0]
    if (pilot)
      expect(found).toMatchObject({
        available_quantity: 50,
        verification: { stock: "50", sold: 0 },
      })
    else {
      expect(found).not.toHaveProperty("verification")
      expect(found).not.toHaveProperty("available_quantity")
    }
  }
  expect(provider.fetchMlApi).toHaveBeenCalledTimes(4)
  expect(
    provider.fetchMlApi.mock.calls.every(
      ([path]) => path.startsWith("/users/72/items/search?") || path.startsWith("/items/bulk?"),
    ),
  ).toBe(true)
})

it("mantém ME2 genérico até existir uma modalidade específica e reconhece envio próprio", () => {
  const general = shippingSchema.parse({ mode: "me2" })
  expect(resolveShipping([general])).toEqual({ logistics: null, flexActive: null, me2: true })
  expect(resolveShipping([general, { logistic_type: "xd_drop_off" }])).toEqual({
    logistics: "xd_drop_off",
    flexActive: null,
  })
  expect(resolveShipping([shippingSchema.parse({ mode: "custom" })])).toEqual({
    logistics: "custom",
    flexActive: null,
  })
})
