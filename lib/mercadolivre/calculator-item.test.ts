import { beforeEach, describe, expect, it, vi } from "vitest"

const ml = vi.hoisted(() => ({ fetchMlApi: vi.fn(), getValidMlConnection: vi.fn() }))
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
vi.mock("@/lib/mercadolivre/storage", () => ml)

import { GET as lookup } from "@/app/api/ml/calculator-item/route"
import { GET as quote } from "@/app/api/ml/quote/route"

const title = "Ferro a Vapor Arno Ultragliss Plus com Base Durilium Airglide FMY"
const request = (params: Record<string, string>) =>
  new Request("https://test.invalid/?" + new URLSearchParams({ organizationId: "org", ...params }))
const offer = {
  id: "MLB777",
  category_id: "MLB123",
  currency_id: "BRL",
  price: 410,
  listing_type_id: "gold_special",
  shipping: { free_shipping: true, logistic_type: "drop_off", mode: "me2" },
}
const paths = () => ml.fetchMlApi.mock.calls.map(([path]) => path)
beforeEach(() => {
  vi.resetAllMocks()
  ml.getValidMlConnection.mockResolvedValue({ accessToken: "token", mlUserId: "seller" })
})

describe("Calculadora independente da análise de concorrentes", () => {
  it.each([true, false, undefined, "false", null])(
    "só reconhece o valor booleano de catalog_listing da oferta selecionada (%s)",
    async (value) => {
      ml.fetchMlApi
        .mockResolvedValueOnce({
          ...offer,
          catalog_listing: value,
          catalog_product_id: "MLB888",
        })
        .mockResolvedValueOnce(null)
      const { data } = await (await lookup(request({ item_id: offer.id, title }))).json()
      expect(data.productId).toBe("MLB888")
      expect(data.catalogListing).toBe(typeof value === "boolean" ? value : undefined)
    },
  )
  it("não herda o tipo do vencedor usado para cotar o frete", async () => {
    ml.fetchMlApi
      .mockResolvedValueOnce({
        id: "MLB888",
        category_id: offer.category_id,
        buy_box_winner: { item_id: offer.id },
      })
      .mockResolvedValueOnce({ ...offer, catalog_listing: true })
    const { data } = await (await lookup(request({ product_id: "MLB888", title }))).json()
    expect(data.quoteItemId).toBe(offer.id)
    expect(data).not.toHaveProperty("catalogListing")
  })
  it("lê somente a oferta selecionada, sem depender de vendedor, posição ou vendas", async () => {
    ml.fetchMlApi.mockResolvedValueOnce(offer)
    const response = await lookup(request({ item_id: offer.id, title }))
    const { data } = await response.json()
    expect(data).toMatchObject({
      itemId: offer.id,
      categorySource: "listing",
      price: 410,
      category: offer.category_id,
      freeShipping: true,
    })
    expect(paths()).toEqual(["/items/MLB777"])
    expect(data).not.toHaveProperty("sold")
    expect(data).not.toHaveProperty("ownItem")
  })
  it("obtém as duas tarifas pelo título e preço mesmo sem um ID de oferta", async () => {
    ml.fetchMlApi.mockResolvedValueOnce([
      { category_id: "MLB123", category_name: "Ferros de passar" },
    ])
    const { data } = await (await lookup(request({ title }))).json()
    expect(data).toMatchObject({
      category: "MLB123",
      categorySource: "suggestion",
      categoryName: "Ferros de passar",
      itemId: null,
    })
    expect(new URL(paths()[0], "https://test.invalid").searchParams.get("q")).toBe(title)
    for (const [listing_type_id, sale_fee_amount] of [
      ["gold_special", 45.1],
      ["gold_pro", 65.6],
    ] as const) {
      ml.fetchMlApi.mockResolvedValueOnce([
        { listing_type_id: "free", sale_fee_amount: null },
        { listing_type_id, sale_fee_amount, currency_id: "BRL" },
      ])
      const response = await quote(
        request({
          category_id: data.category,
          price: "410",
          listing_type_id,
          free_shipping: "true",
        }),
      )
      expect((await response.json()).data).toMatchObject({
        partial: true,
        saleFee: sale_fee_amount,
        shippingCost: null,
      })
    }
    expect(paths().map((p) => p.split("?")[0])).toEqual([
      "/sites/MLB/domain_discovery/search",
      "/sites/MLB/listing_prices",
      "/sites/MLB/listing_prices",
    ])
  })
  it("usa a categoria explícita sem enviar o título quando a oferta é restrita", async () => {
    ml.fetchMlApi.mockRejectedValueOnce(new Error("403"))
    const { data } = await (
      await lookup(request({ title, item_id: offer.id, category_id: "MLB135" }))
    ).json()
    expect(data).toMatchObject({ category: "MLB135", categorySource: "page", itemId: offer.id })
    expect(paths()).toEqual(["/items/MLB777"])
  })
  it("preserva a possibilidade de consultar o frete pelo ID da própria página", async () => {
    ml.fetchMlApi
      .mockRejectedValueOnce(new Error("403"))
      .mockResolvedValueOnce([{ category_id: "MLB123" }])
    const { data } = await (await lookup(request({ item_id: offer.id, title }))).json()
    expect(data).toMatchObject({ itemId: offer.id, categorySource: "suggestion" })
    expect(data).not.toHaveProperty("price")
  })
  it("não usa o preço ou frete de um item diferente", async () => {
    ml.fetchMlApi.mockResolvedValueOnce({ ...offer, id: "MLB999" })
    expect((await lookup(request({ item_id: offer.id, title }))).status).toBe(409)
    expect(paths()).toEqual(["/items/MLB777"])
  })
  it("não inventa uma categoria se o serviço não encontrar correspondência", async () => {
    ml.fetchMlApi.mockResolvedValueOnce([])
    expect((await lookup(request({ title }))).status).toBe(422)
    expect(ml.fetchMlApi).toHaveBeenCalledTimes(1)
  })
  it("impede consultar com outro identificador de empresa ou de site", async () => {
    expect((await lookup(request({ organizationId: "foreign", title }))).status).toBe(403)
    expect((await lookup(request({ item_id: "MLA111", title }))).status).toBe(400)
    expect(ml.getValidMlConnection).not.toHaveBeenCalled()
    expect(ml.fetchMlApi).not.toHaveBeenCalled()
  })
  it("aceita links diretos da versão anterior sem confundir produto com oferta", async () => {
    ml.fetchMlApi.mockResolvedValueOnce(offer)
    expect((await lookup(request({ id: offer.id, catalog: "false" }))).status).toBe(200)
    const old = await lookup(request({ id: "MLB68773047", catalog: "true" }))
    expect((await old.json()).error).toContain("Atualize a extensão")
    expect(paths()).toEqual(["/items/MLB777"])
  })
})

describe("Dimensões do produto para simulação", () => {
  it("usa somente medidas explícitas da embalagem do produto", async () => {
    ml.fetchMlApi.mockReset()
    ml.fetchMlApi.mockResolvedValueOnce({
      id: "MLB123",
      category_id: "MLB789",
      attributes: [
        { id: "PACKAGE_HEIGHT", value_name: "10 cm" },
        { id: "PACKAGE_WIDTH", value_name: "20 cm" },
        { id: "PACKAGE_LENGTH", value_name: "30 cm" },
        { id: "PACKAGE_WEIGHT", value_name: "1000 g" },
      ],
    })
    const response = await lookup(request({ product_id: "MLB123", category_id: "MLB789" }))
    expect((await response.json()).data).toMatchObject({
      dimensions: "10x20x30,1000",
      dimensionsSource: "product",
    })
  })
})

it("recupera o contexto da oferta vencedora sem confundir produto e anúncio", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({
      id: "MLB68773047",
      buy_box_winner: { item_id: "MLB777", category_id: "MLB123" },
    })
    .mockResolvedValueOnce({ ...offer, condition: "new" })
  const data = (await (await lookup(request({ product_id: "MLB68773047" }))).json()).data
  expect(data).toMatchObject({
    itemId: null,
    quoteItemId: "MLB777",
    referenceOffer: true,
    category: "MLB123",
    logistics: "drop_off",
    mode: "me2",
    condition: "new",
  })
  expect(paths()).toEqual(["/products/MLB68773047", "/items/MLB777"])
})

it("preserva o contexto do catálogo se a oferta vencedora não puder ser consultada", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({
      id: "MLB111",
      category_id: "MLB123",
      buy_box_winner: { item_id: "MLB777", category_id: null, condition: "new" },
      attributes: [
        { id: "HEIGHT", value_name: "20 cm" },
        { id: "WIDTH", value_name: "30 cm" },
        { id: "DEPTH", value_name: "40 cm" },
        { id: "WEIGHT", value_name: "2 kg" },
      ],
    })
    .mockRejectedValueOnce(new Error("Forbidden"))
  const { data } = await (await lookup(request({ product_id: "MLB111" }))).json()
  expect(data).toMatchObject({
    itemId: null,
    quoteItemId: "MLB777",
    category: "MLB123",
    dimensions: "20x30x40,2000",
    dimensionsSource: "specification",
    condition: "new",
  })
})

it("preserva medidas da ficha pública quando o catálogo não responde", async () => {
  ml.fetchMlApi
    .mockRejectedValueOnce(new Error("unavailable"))
    .mockResolvedValueOnce([{ category_id: "MLB123" }])
  const { data } = await (
    await lookup(
      request({
        product_id: "MLB68773047",
        title,
        page_dimensions: "30x15x12,1800",
        page_dimensions_source: "specification",
      }),
    )
  ).json()
  expect(data).toMatchObject({
    category: "MLB123",
    categorySource: "suggestion",
    catalogStatus: "unavailable",
    dimensions: "30x15x12,1800",
    dimensionsSource: "specification",
  })
})

it("resolve a categoria pelo domínio do catálogo antes de sugerir pelo título", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({ id: "MLB111", domain_id: "MLB-IRONING_IRONS", attributes: [] })
    .mockResolvedValueOnce([{ id: "MLB123", name: "Ferros" }])
  const { data } = await (await lookup(request({ product_id: "MLB111", title }))).json()
  expect(data).toMatchObject({
    category: "MLB123",
    categorySource: "domain",
    catalogStatus: "loaded",
  })
  expect(paths()).toEqual(["/products/MLB111", "/catalog_domains/MLB-IRONING_IRONS/categories"])
})

it("preserva a oferta vencedora quando a categoria do catálogo não está disponível", async () => {
  ml.fetchMlApi
    .mockResolvedValueOnce({
      id: "MLB111",
      buy_box_winner: { item_id: "MLB777", shipping: { mode: "me2" } },
    })
    .mockRejectedValueOnce(new Error("offer inaccessible"))
    .mockResolvedValueOnce([{ category_id: "MLB123" }])
  const { data } = await (await lookup(request({ product_id: "MLB111", title }))).json()
  expect(data).toMatchObject({
    category: "MLB123",
    quoteItemId: "MLB777",
    referenceOffer: true,
    mode: "me2",
  })
})
