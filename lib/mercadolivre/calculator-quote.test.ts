import { beforeEach, describe, expect, it, vi } from "vitest"

const mocked = vi.hoisted(() => ({
  fetchMlApi: vi.fn(),
  getValidMlConnection: vi.fn(),
  getCurrent: vi.fn(),
  mark: vi.fn(),
}))
vi.mock("next/server", async (load) => ({
  ...(await load<typeof import("next/server")>()),
  after: (fn: () => void) => fn(),
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "user" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: mocked.getCurrent, mutation: mocked.mark }),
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
    mocked.mark.mockResolvedValue(null)
    mocked.getCurrent.mockResolvedValue({
      hunterSetup: true,
      access: { hunter: true, gestao: false, enforced: true },
      membership: { role: "owner" },
      organization: { _id: "company" },
    })
    mocked.getValidMlConnection.mockResolvedValue({ mlUserId: "123", accessToken: "token" })
  })
  it("does not record a simulation when the organization changed", async () => {
    expect((await GET(url({ organizationId: "other" }))).status).toBe(403)
    expect(mocked.mark).not.toHaveBeenCalled()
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
    expect(mocked.mark).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      organizationId: "company",
      step: "simulation",
      action: "done",
    })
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

describe("cotações da calculadora no anúncio", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocked.mark.mockResolvedValue(null)
    mocked.getCurrent.mockResolvedValue({
      hunterSetup: true,
      access: { hunter: true, gestao: false, enforced: true },
      membership: { role: "owner" },
      organization: { _id: "company" },
    })
    mocked.getValidMlConnection.mockResolvedValue({ mlUserId: "123", accessToken: "token" })
  })
  function byId(overrides: Record<string, string> = {}) {
    const address = new URL(url({ item_id: "MLB456", ...overrides }).url)
    address.searchParams.delete("dimensions")
    return new Request(address)
  }
  it.each([
    ["gold_special", 46.2, 11],
    ["gold_pro", 67.2, 16],
  ] as const)(
    "usa o MLB quando faltam dimensões e mantém a tarifa de %s",
    async (listing, amount, rate) => {
      mocked.fetchMlApi
        .mockResolvedValueOnce({
          coverage: { all_country: { list_cost: 0, currency_id: "BRL", billable_weight: 800 } },
        })
        .mockResolvedValueOnce([
          {
            currency_id: "BRL",
            listing_type_id: listing,
            sale_fee_amount: amount,
            sale_fee_details: { percentage_fee: rate, fixed_fee: 1 },
          },
        ])
      const data = (await (await GET(byId({ listing_type_id: listing }))).json()).data
      expect(data).toMatchObject({
        saleFee: amount,
        commissionPercent: rate,
        fixedFee: 1,
        partial: false,
        shippingCost: 0,
      })
      const [shipping, fees] = mocked.fetchMlApi.mock.calls.map(
        ([path]) => new URL(path, "https://test.invalid").searchParams,
      )
      expect(shipping.get("item_id")).toBe("MLB456")
      expect(shipping.has("dimensions")).toBe(false)
      expect(fees.has("item_id")).toBe(false)
      expect(fees.get("billable_weight")).toBe("800")
      expect(fees.get("listing_type_id")).toBe(listing)
    },
  )
  it("tenta o MLB se as dimensões retornarem peso sem custo de envio", async () => {
    mocked.fetchMlApi
      .mockResolvedValueOnce({
        coverage: { all_country: { list_cost: null, currency_id: "BRL", billable_weight: 500 } },
      })
      .mockResolvedValueOnce({
        coverage: { all_country: { list_cost: 27.05, currency_id: "BRL" } },
      })
      .mockResolvedValueOnce({
        currency_id: "BRL",
        listing_type_id: "gold_special",
        sale_fee_amount: 46.2,
      })
    const response = await GET(url({ item_id: "MLB456" }))
    expect((await response.json()).data).toMatchObject({
      saleFee: 46.2,
      partial: false,
      shippingCost: 27.05,
      billableWeight: 500,
    })
    expect(mocked.fetchMlApi.mock.calls[0][0]).toContain("dimensions=")
    expect(mocked.fetchMlApi.mock.calls[1][0]).toContain("item_id=MLB456")
    expect(mocked.fetchMlApi.mock.calls[2][0]).toContain("billable_weight=500")
  })
  it("mantém a tarifa de referência sem transformar frete ausente em gratuito", async () => {
    mocked.fetchMlApi.mockRejectedValueOnce(new Error("missing")).mockResolvedValueOnce({
      currency_id: "BRL",
      listing_type_id: "gold_special",
      sale_fee_amount: 45.01,
    })
    const result = await GET(byId())
    expect((await result.json()).data).toMatchObject({
      saleFee: 45.01,
      partial: true,
      shippingCost: null,
    })
    expect(mocked.fetchMlApi.mock.calls[1][0]).not.toContain("undefined")
  })
  it("rejeita ID inválido antes da consulta", async () => {
    expect((await GET(byId({ item_id: "MLB-abc" }))).status).toBe(400)
    expect(mocked.fetchMlApi).not.toHaveBeenCalled()
  })
})

describe("referência de frete grátis ao comprador", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocked.mark.mockResolvedValue(null)
    mocked.getCurrent.mockResolvedValue({
      hunterSetup: true,
      access: { hunter: true, gestao: false, enforced: true },
      membership: { role: "owner" },
      organization: { _id: "company" },
    })
    mocked.getValidMlConnection.mockResolvedValue({ mlUserId: "123", accessToken: "token" })
  })
  it.each([
    ["true", "new", "drop_off", "true", 21.65],
    ["false", "new", "drop_off", "true", null],
    ["true", "used", "drop_off", "true", null],
    ["true", "new", "self_service", "true", null],
    ["true", "new", "drop_off", "false", null],
  ])("respeita elegibilidade %s %s %s %s", async (green, condition, logistics, free, expected) => {
    mocked.fetchMlApi.mockImplementation(async (path: string) =>
      path.includes("shipping_options")
        ? {
            coverage: {
              all_country: { list_cost: null, currency_id: "BRL", billable_weight: 300 },
            },
          }
        : { currency_id: "BRL", listing_type_id: "gold_special", sale_fee_amount: 45 },
    )
    const request = url({
      reference_green: green,
      reference_grams: "300",
      condition,
      logistic_type: logistics,
      free_shipping: free,
    })
    const data = (await (await GET(request)).json()).data
    expect(data.referenceShipping).toBe(expected)
  })
})

describe("Frete automático de referência", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocked.mark.mockResolvedValue(null)
    mocked.getCurrent.mockResolvedValue({
      hunterSetup: true,
      access: { hunter: true, gestao: false, enforced: true },
      membership: { role: "owner" },
      organization: { _id: "company" },
    })
    mocked.getValidMlConnection.mockResolvedValue({ mlUserId: "123", accessToken: "token" })
  })
  it("usa a tabela verde com peso retornado quando a cotação não traz custo", async () => {
    mocked.fetchMlApi.mockImplementation(async (path: string) => {
      if (path.includes("/shipping_options/free"))
        return {
          coverage: { all_country: { list_cost: null, currency_id: "BRL", billable_weight: 800 } },
        }
      if (path === "/users/123") return { reputation: { level_id: "5_green" } }
      return { currency_id: "BRL", listing_type_id: "gold_special", sale_fee_amount: 45.1 }
    })
    const response = await GET(url({ auto_shipping: "true", item_id: "MLB456" }))
    expect((await response.json()).data).toMatchObject({
      shippingCost: null,
      automaticReference: 24.45,
      referenceWeightSource: "ml",
    })
  })
  it("não aplica a tabela verde a outra reputação", async () => {
    mocked.fetchMlApi.mockImplementation(async (path: string) => {
      if (path.includes("/shipping_options/free"))
        return {
          coverage: { all_country: { list_cost: null, currency_id: "BRL", billable_weight: 800 } },
        }
      if (path === "/users/123") return { reputation: { level_id: "3_yellow" } }
      return { currency_id: "BRL", listing_type_id: "gold_special", sale_fee_amount: 45.1 }
    })
    const response = await GET(url({ auto_shipping: "true", item_id: "MLB456" }))
    expect((await response.json()).data.automaticReference).toBeNull()
  })
})

it("usa a referência quando há dimensões mas a cotação não retorna peso nem custo", async () => {
  vi.resetAllMocks()
  mocked.getCurrent.mockResolvedValue({
    access: { hunter: true, gestao: false, enforced: true },
    membership: { role: "owner" },
    organization: { _id: "company" },
  })
  mocked.getValidMlConnection.mockResolvedValue({ mlUserId: "123", accessToken: "token" })
  mocked.fetchMlApi.mockImplementation(async (path: string) => {
    if (path.includes("/shipping_options/free")) throw new Error("No quote")
    if (path === "/users/123") return { reputation: { level_id: "5_green" } }
    return { currency_id: "BRL", listing_type_id: "gold_special", sale_fee_amount: 45 }
  })
  const response = await GET(url({ auto_shipping: "true" }))
  expect(response.status).toBe(200)
  expect((await response.json()).data).toMatchObject({
    automaticReference: 24.45,
    referenceWeightSource: "package",
  })
})
