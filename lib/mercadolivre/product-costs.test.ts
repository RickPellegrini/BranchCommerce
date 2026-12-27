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
