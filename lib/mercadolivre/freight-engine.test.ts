import { beforeEach, describe, it, expect, vi } from "vitest"
import {
  estimateGreenShipping,
  greenEligibility,
  parcelGrams,
  SHIPPING_REFERENCE_ROWS,
  standardScenario,
} from "./shipping-reference"
import { packageDimensions, physicalWeight } from "./package-dimensions"
import { categoryPackageEstimate, representativePackage } from "./category-shipping-estimate"

const mock = vi.hoisted(() => ({ get: vi.fn(), query: vi.fn() }))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "user" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: mock.query }),
}))
vi.mock("@/lib/mercadolivre/storage", () => ({
  getValidMlConnection: async () => ({ mlUserId: "123", accessToken: "test-only" }),
  fetchMlApi: mock.get,
}))
import { GET as quote } from "@/app/api/ml/quote/route"
import { GET as lookup } from "@/app/api/ml/calculator-item/route"

const request = (args: Record<string, string>) =>
  new Request("https://test.invalid/?" + new URLSearchParams({ organizationId: "org", ...args }))
async function simulate(args: Record<string, string> = {}) {
  const res = await quote(
    request({
      category_id: "MLB42",
      listing_type_id: "gold_special",
      price: "410",
      auto_shipping: "true",
      free_shipping: "true",
      ...args,
    }),
  )
  expect(res.status).toBe(200)
  return (await res.json()).data
}
const fee = { listing_type_id: "gold_special", currency_id: "BRL", sale_fee_amount: 45.1 }
const coverage = (list_cost: number | null, billable_weight?: number, currency_id = "BRL") => ({
  coverage: { all_country: { currency_id, list_cost, billable_weight } },
})
beforeEach(() => {
  vi.resetAllMocks()
  mock.query.mockResolvedValue({
    access: { hunter: true, gestao: false, enforced: true },
    membership: { role: "owner" },
    organization: { _id: "org" },
  })
  mock.get.mockImplementation(async (path: string) => {
    if (path.includes("/listing_prices")) return fee
    if (path === "/users/123") return { seller_reputation: { level_id: "5_green" } }
    throw Object.assign(new Error("unavailable"), { status: 403 })
  })
})
describe("tabela única e cubagem", () => {
  it("confere todos os valores da página 40538 de 23/12/2026, incluindo as transições de coluna e linha", () => {
    const cells = SHIPPING_REFERENCE_ROWS.flatMap((r) => r.slice(1) as number[])
    expect(cells).toHaveLength(240)
    expect(cells.reduce((v, n, i) => v + (i + 1) * n, 0)).toBe(191185130)
    const prices = [18.99, 19, 49, 79, 100, 120, 150, 200]
    let previous = 0
    for (const [limit, ...rates] of SHIPPING_REFERENCE_ROWS) {
      for (const grams of [previous + 1, limit ?? 9999999]) {
        for (const [column, price] of prices.entries()) {
          expect(estimateGreenShipping(price, grams)).toBe(rates[column] / 100)
          if (column > 0)
            expect(estimateGreenShipping(price - 0.01, grams)).toBe(rates[column - 1] / 100)
        }
        expect(estimateGreenShipping(39, grams, true)).toBe(rates[3] / 100)
      }
      previous = limit ?? previous
    }
    expect(estimateGreenShipping(9.99, 400)).toBe(4.99)
  })
  it("mantém a maior entre massa e cubagem sem somar os dois pesos", () => {
    expect(parcelGrams("10x10x12,1900")).toBe(1900)
    expect(parcelGrams("30x20x21,1200")).toBe(2100)
    expect(parcelGrams("0x1x10,200")).toBeNull()
    expect(parcelGrams("9999x9999x9999,100")).toBeNull()
    expect(
      standardScenario({ price: 259.99, physicalGrams: 1700, volumeGrams: 1100 }),
    ).toMatchObject({ source: "physical", cost: 25.55 })
    expect(
      standardScenario({ price: 259.99, physicalGrams: 1700, volumeGrams: 2300 }),
    ).toMatchObject({ source: "volume", cost: 27.05 })
  })
  it("reproduz o cenário por peso de 1000 pacotes aleatórios e combinações de preços sem cotação", () => {
    let seed = 20261223
    const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
    for (let i = 0; i < 1000; i++) {
      const [h, w, l] = [1, 2, 3].map(() => Math.floor(rand() * 130) + 1)
      const grams = 1 + Math.floor(rand() * 150000),
        price = (Math.floor(rand() * 400000) + 1) / 100
      const scenario = standardScenario({ price, dimensions: [h, w, l].join("x") + "," + grams })
      const expected = Math.max(grams, Math.ceil((h * w * l) / 6))
      expect(scenario?.grams).toBe(expected)
      expect(scenario?.cost).toBe(estimateGreenShipping(price, expected))
      expect(Number.isFinite(scenario?.cost)).toBe(true)
    }
  })
  it("distingue perfil desconhecido, conta sem reputação, verde e outras reputações", () => {
    expect(greenEligibility(null)).toBeNull()
    expect(greenEligibility({ seller_reputation: {} })).toBeNull()
    expect(greenEligibility({ seller_reputation: { level_id: null } })).toBe(true)
    expect(greenEligibility({ seller_reputation: { level_id: "5_green" } })).toBe(true)
    expect(greenEligibility({ seller_reputation: { level_id: "4_light_green" } })).toBe(false)
    expect(greenEligibility({ seller_reputation: { power_seller_status: "gold" } })).toBe(true)
  })
})
describe("oferta, variação e pacote", () => {
  it("lê campos numéricos e as estruturas aninhadas sem atribuir unidade ao peso genérico", () => {
    const attrs = ["HEIGHT", "WIDTH", "LENGTH", "WEIGHT"].map((k, i) => ({
      id: "SELLER_PACKAGE_" + k,
      value_name: ["12", "22", "31", "1850"][i],
    }))
    expect(packageDimensions(attrs)).toBe("12x22x31,1850")
    expect(physicalWeight([{ id: "WEIGHT", value_name: "5" }])).toBeNull()
    expect(
      physicalWeight([{ id: "PACKAGE_WEIGHT", values: [{ struct: { unit: "kg", number: 1.8 } }] }])
        ?.grams,
    ).toBe(1800)
  })
  it("isola a variação selecionada e mantém a consulta sem medidas de catálogo", async () => {
    mock.get.mockResolvedValueOnce({
      id: "MLB77",
      category_id: "MLB42",
      currency_id: "BRL",
      variations: [
        { id: 1, attributes: [{ id: "WEIGHT", value_name: "45 kg" }] },
        { id: 2, attributes: [{ id: "PACKAGE_WEIGHT", value_name: "2,3 kg" }] },
      ],
    })
    const item = (await (await lookup(request({ item_id: "MLB77", variation_id: "2" }))).json())
      .data
    expect(mock.get.mock.calls[0][0]).toBe("/items/MLB77?include_attributes=all")
    expect(item).toMatchObject({ variationId: "2", physicalWeight: { grams: 2300 } })
    mock.get.mockResolvedValueOnce(coverage(27.05, 2300))
    const result = await simulate({
      item_id: item.itemId,
      variation_id: item.variationId,
      physical_weight: "2300",
    })
    const query = new URL(mock.get.mock.calls[1][0], "https://test.invalid").searchParams
    expect(query.get("variation_id")).toBe("2")
    expect(query.get("currency_id")).toBe("BRL")
    expect(query.get("category_id")).toBe("MLB42")
    expect(result.shippingEstimate).toMatchObject({ source: "item", cost: 27.05 })
  })
  it("prefere a cotação da oferta a medidas técnicas, mesmo se a tarifa falha", async () => {
    mock.get
      .mockReset()
      .mockRejectedValue(new Error("fee"))
      .mockResolvedValueOnce(coverage(27.05, 2350))
    const result = await simulate({
      item_id: "MLB22",
      dimensions: "5x5x5,300",
      dimensions_source: "specification",
    })
    expect(mock.get.mock.calls[0][0]).toContain("item_id=MLB22")
    expect(result).toMatchObject({
      saleFee: null,
      shippingCost: 27.05,
      shippingEstimate: { source: "item", cost: 27.05 },
    })
  })
  it("aceita cotação sem categoria e sem taxa, não mistura a moeda do comprador", async () => {
    mock.get.mockResolvedValueOnce(coverage(27.05))
    expect(await simulate({ category_id: "", item_id: "MLB22" })).toMatchObject({
      saleFee: null,
      shippingCost: 27.05,
    })
    mock.get.mockResolvedValueOnce(coverage(9010, 2300, "ARS"))
    expect(
      (await simulate({ item_id: "MLB22", physical_weight: "1700" })).shippingEstimate,
    ).toMatchObject({ cost: 25.55, source: "physical" })
  })
  it("trata zero ambíguo e zero confirmado separadamente", async () => {
    mock.get.mockResolvedValueOnce(coverage(0)).mockResolvedValueOnce(coverage(27.05, 2200))
    const result = await simulate({ item_id: "MLB22", dimensions: "20x23x30,2000" })
    expect(result.shippingEstimate).toMatchObject({ source: "dimensions", cost: 27.05 })
    mock.get.mockResolvedValueOnce(coverage(0, 2200))
    expect((await simulate({ item_id: "MLB22" })).shippingEstimate.cost).toBe(0)
  })
  it("retém só o peso da página quando o catálogo está incompleto", async () => {
    mock.get.mockResolvedValueOnce({ id: "MLB77", category_id: "MLB42", attributes: [] })
    const item = (
      await (
        await lookup(
          request({ product_id: "MLB77", page_weight: "1800", page_weight_source: "package" }),
        )
      ).json()
    ).data
    expect(item.physicalWeight).toEqual({ grams: 1800, source: "package" })
    const result = await simulate({ physical_weight: "1800" })
    expect(result.shippingEstimate).toMatchObject({ source: "physical", cost: 25.55 })
    expect(mock.get.mock.calls.some(([path]) => path.includes("/items/search"))).toBe(false)
  })
  it("não transforma a simulação padrão em cotação de usados ou modalidades especiais", async () => {
    for (const ctx of [
      { condition: "used" },
      { special_category: "true" },
      { shipping_mode: "me1" },
    ] as Record<string, string>[]) {
      const result = await simulate({ physical_weight: "1800", ...ctx })
      expect(result.shippingEstimate).toBeNull()
      expect(result.automaticReference).toBeNull()
    }
  })
  it("aplica só o custo contratado vigente da empresa no Flex", async () => {
    mock.query
      .mockResolvedValueOnce({
        access: { hunter: true, gestao: false, enforced: true },
        membership: { role: "owner" },
        organization: { _id: "org" },
      })
      .mockResolvedValueOnce(12.9)
    const result = await simulate({ logistic_type: "self_service", item_id: "MLB22" })
    expect(result.shippingEstimate).toMatchObject({ source: "flex", cost: 12.9 })
    expect(mock.get.mock.calls.every(([p]) => p.includes("listing_prices"))).toBe(true)
  })
})
describe("amostras independentes por empresa, sem cache por anúncio", () => {
  it("reconhece uma embalagem do mesmo produto, sem compartilhar o resultado com produtos diferentes", async () => {
    const provider = vi.fn(async (path: string) => {
      if (path.includes("/users/123/")) return { results: ["MLB777"] }
      if (path.includes("/items?"))
        return [
          {
            code: 200,
            body: {
              id: "MLB777",
              catalog_product_id: "MLB42",
              category_id: "MLB100",
              title: "ferro",
              seller_id: 123,
              condition: "new",
              shipping: { dimensions: "10x10x10,2100", logistic_type: "drop_off" },
            },
          },
        ]
      return null
    })
    const get = (org: string, product: string) =>
      categoryPackageEstimate(org, "123", "MLB100", null, provider, product)
    const [first, second] = await Promise.all([get("A", "MLB42"), get("A", "MLB43")])
    expect(first).toMatchObject({ sameProduct: true, count: 1 })
    expect(second).toBeNull()
    expect(provider.mock.calls.filter(([path]) => path.includes("users/"))).toHaveLength(1)
    await Promise.all([get("A", "MLB42"), get("B", "MLB42")])
    expect(provider.mock.calls.filter(([path]) => path.includes("users/"))).toHaveLength(3)
  })
  it("rejeita amostras muito dispersas", () => {
    expect(
      representativePackage(
        [100, 300, 60000].map((grams) => ({
          grams,
          dimensions: "10x10x10," + grams,
          logistics: "fulfillment",
        })),
      ),
    ).toBeNull()
  })
})
