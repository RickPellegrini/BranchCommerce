import { describe, expect, it } from "vitest"
import { salesPage, summarizeSales } from "./workspace-sales-summary"
import { summarizeCompleted } from "./completed-sales"
import { summarizeProductCosts } from "./product-costs"

const make = (variation?: number) =>
  summarizeSales(
    "2026-12",
    salesPage.parse({
      paging: { total: 2, offset: 0, limit: 50 },
      results: [5, 15].map((d, i) => ({
        id: i + 1,
        status: "paid",
        date_created: `2026-12-${String(d).padStart(2, "0")}T12:00:00-03:00`,
        currency_id: "BRL",
        total_amount: 100,
        shipping: { id: i + 1 },
        order_items: [
          {
            quantity: 2,
            unit_price: 50,
            sale_fee: 5,
            item: { id: "MLB123", seller_sku: "A", variation_id: variation },
          },
        ],
      })),
    }).results,
    true,
  )
const shipments = new Map([
  ["1", { status: "delivered", cost: 10 }],
  ["2", { status: "delivered", cost: 5 }],
])
const versions = [
  { itemId: "MLB123", sku: "A", validFrom: "2026-12-01", unitCost: 10 },
  { itemId: "MLB123", sku: "A", validFrom: "2026-12-10", unitCost: 12 },
]
describe("product costs", () => {
  it("applies the same packaging per unit to Full and Flex while keeping shipping separate", () => {
    const s = make()
    const facts = new Map([
      ["1", { status: "delivered", cost: 10, logisticType: "fulfillment" }],
      ["2", { status: "delivered", cost: 5, logisticType: "self_service" }],
    ])
    const unified = { validFrom: "2026-12-01", packaging: 0.5, taxRate: 4, flexCost: 12.9 }
    const completed = summarizeCompleted(s, facts)
    expect(summarizeProductCosts(s, completed, versions, [unified])).toMatchObject({
      packaging: 2,
      taxes: 8,
      details: { "1": { packaging: 1, contract: 0 }, "2": { packaging: 1, contract: 12.9 } },
    })
    expect(
      summarizeProductCosts(s, completed, versions, [
        { ...unified, packagingFull: 0.3 },
        { ...unified, validFrom: "2026-12-10" },
      ]),
    ).toMatchObject({ packaging: 1.6, details: { "1": { packaging: 0.6 }, "2": { packaging: 1 } } })
    expect(
      summarizeProductCosts(s, summarizeCompleted(s, shipments), versions, [unified]).packaging,
    ).toBe(2)
  })
  it("uses the cost effective on each sale date and quantity", () => {
    const s = make()
    expect(summarizeProductCosts(s, summarizeCompleted(s, shipments), versions)).toMatchObject({
      total: 44,
      covered: 2,
      orders: { "1": 20, "2": 24 },
    })
  })
  it("does not invent amounts before cost was registered", () => {
    const s = make()
    expect(
      summarizeProductCosts(s, summarizeCompleted(s, shipments), versions.slice(1)),
    ).toMatchObject({ total: null, covered: 1, orders: { "1": null, "2": 24 } })
  })
  it("does not use parent cost for variations", () => {
    const s = make(123)
    expect(summarizeProductCosts(s, summarizeCompleted(s, shipments), versions)).toMatchObject({
      total: null,
      covered: 0,
    })
  })
})
it("applies the default rules and SKU overrides without multiplying Flex by item quantity", () => {
  const s = make()
  const facts = new Map([
    ["1", { status: "delivered", cost: 10, logisticType: "self_service" }],
    ["2", { status: "delivered", cost: 5, logisticType: "fulfillment" }],
  ])
  const result = summarizeProductCosts(
    s,
    summarizeCompleted(s, facts),
    [{ ...versions[0], packaging: 3 }, versions[1]],
    [{ validFrom: "2026-12-01", packaging: 1, packagingFull: 0.5, taxRate: 4, flexCost: 8 }],
    [{ shipmentId: "1", credit: 0 }],
  )
  expect(result).toMatchObject({
    total: 44,
    packaging: 7,
    taxes: 8,
    flex: 8,
    details: { "1": { packaging: 6, flex: 8, taxes: 4 }, "2": { packaging: 1, flex: 0, taxes: 4 } },
  })
})

describe("Vigência do custo de estoque", () => {
  const receipt = {
    itemId: "MLB123",
    sku: "A",
    validFrom: "2026-12-10",
    unitCost: 20,
    effectiveAt: Date.parse("2026-12-10T09:00:00-03:00"),
  }
  it("edição retroativa preserva a média posterior e as exceções de embalagem", () => {
    const s = make()
    const result = summarizeProductCosts(s, summarizeCompleted(s, shipments), [
      { ...versions[0], updatedAt: Date.parse("2026-12-23T17:00:00Z"), packaging: 0.75 },
      receipt,
    ])
    expect(result.orders).toEqual({ "1": 20, "2": 40 })
    expect(result.packaging).toBe(3)
  })
  it("usa o ajuste manual com vigência posterior à média e desconsidera desvinculação anterior", () => {
    const s = make()
    const manual = { ...versions[1], validFrom: "2026-12-11", unitCost: 19 }
    expect(
      summarizeProductCosts(s, summarizeCompleted(s, shipments), [receipt, manual]).orders["2"],
    ).toBe(38)
    expect(
      summarizeProductCosts(s, summarizeCompleted(s, shipments), [
        receipt,
        { ...receipt, detached: true, effectiveAt: receipt.effectiveAt + 1000 },
      ]).orders["2"],
    ).toBeNull()
  })
  it("separa variações do mesmo anúncio e exige correspondência de SKU", () => {
    const s = make(123)
    const financial = summarizeCompleted(s, shipments)
    const variation = { ...receipt, variationId: "123" }
    const result = summarizeProductCosts(s, financial, [
      ...versions,
      variation,
      { ...receipt, unitCost: 500, variationId: "456" },
    ])
    expect(result.orders).toEqual({ "1": null, "2": 40 })
    expect(summarizeProductCosts(s, financial, [{ ...variation, sku: "OUTRO" }]).covered).toBe(0)
    expect(summarizeProductCosts(make(), financial, [variation]).covered).toBe(0)
  })
  it("mantém o custo anterior apenas nas vendas anteriores a uma entrada sem preço", () => {
    const s = make()
    const result = summarizeProductCosts(s, summarizeCompleted(s, shipments), [
      versions[0],
      { ...receipt, pending: true, unitCost: 0 },
    ])
    expect(result.orders).toEqual({ "1": 20, "2": null })
    expect(result.pendingDays).toEqual(["2026-12-15"])
    expect(result.total).toBeNull()
  })
})

it("agrupa apenas linhas pendentes de entregues pelo anúncio, variação e SKU e conta pedidos únicos", () => {
  const line = (id: string, sku: string, variation_id?: number) => ({
    quantity: 1,
    unit_price: 40,
    sale_fee: 3,
    item: { id, title: "Produto " + id, seller_sku: sku, variation_id },
  })
  const sales = summarizeSales(
    "2026-12",
    [
      [line("MLB123", "A"), line("MLB456", "B", 10), line("MLB456", "B", 10)],
      [line("MLB456", "B", 10), line("MLB456", "B", 20), line("MLB456", "C", 20)],
      [line("MLB999", "D")],
    ].map((items, i) => ({
      id: i + 1,
      status: "paid",
      shipping: { id: i + 1 },
      date_created: "2026-12-0" + (i + 2) + "T02:00:00Z",
      currency_id: "BRL",
      total_amount: items.length * 40,
      order_items: items,
    })),
    true,
  )
  const f = summarizeCompleted(
    sales,
    new Map([...shipments, ["3", { status: "shipped", cost: 6 }]]),
  )
  const uncovered = summarizeProductCosts(sales, f, versions)
  expect(uncovered.missingByListing).toMatchObject([
    {
      itemId: "MLB456",
      sku: "B",
      variationId: "10",
      orderCount: 2,
      firstDate: "2026-12-01",
      lastDate: "2026-12-02",
      checkLink: true,
    },
    { itemId: "MLB456", sku: "B", variationId: "20", orderCount: 1, firstDate: "2026-12-02" },
    { itemId: "MLB456", sku: "C", variationId: "20", orderCount: 1, firstDate: "2026-12-02" },
  ])
  expect(uncovered.missingByListing[0]).not.toHaveProperty("orders")
  expect(summarizeProductCosts(sales, f, null).missingByListing).toEqual([])
})

it("não inclui a versão manual de outro SKU no piso de custo ou imposto da venda", () => {
  const sales = make()
  const result = summarizeProductCosts(sales, summarizeCompleted(sales, shipments), [
    { ...versions[0], sku: "B", taxRate: 4 },
  ])
  expect(result.dailyTotals["2026-12-05"]).toMatchObject({
    merchandise: null,
    taxes: null,
    merchandiseFloor: 0,
    taxesFloor: 0,
  })
  expect(result.missingByListing).toMatchObject([{ sku: "A", orderCount: 2, checkLink: true }])
})
