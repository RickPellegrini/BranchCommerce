import { describe, expect, it } from "vitest"
import { salesPage, summarizeSales } from "./workspace-sales-summary"
import { summarizeCompleted } from "./completed-sales"

const row = (id: number, shipment: number, day = 5) => ({
  id,
  status: "paid",
  date_created: `2026-12-${String(day).padStart(2, "0")}T12:00:00-03:00`,
  total_amount: 100,
  currency_id: "BRL",
  shipping: { id: shipment },
  order_items: [
    { quantity: 2, unit_price: 50, sale_fee: 5, item: { id: "MLB123456", title: "Produto" } },
  ],
})
const summary = (rows: ReturnType<typeof row>[]) =>
  summarizeSales(
    "2026-12",
    salesPage.parse({ paging: { total: rows.length, offset: 0, limit: 50 }, results: rows })
      .results,
    true,
  )
describe("completed sales", () => {
  it("counts only delivered paid orders and counts shared freight once", () => {
    const result = summarizeCompleted(
      summary([row(1, 1), row(2, 1), row(3, 2)]),
      new Map([
        ["1", { status: "delivered", cost: 12 }],
        ["2", { status: "shipped", cost: 20 }],
      ]),
    )
    expect(result).toMatchObject({ completed: 2, gross: 200, fees: 20, freight: 12, unknown: 0 })
    expect(result.orders["1"].shared).toBe(true)
  })
  it("never treats missing shipment or freight as zero", () => {
    const s = summary([row(1, 1), row(2, 2)])
    expect(summarizeCompleted(s, new Map([["1", { status: "delivered", cost: 0 }]]))).toMatchObject(
      { completed: null, verified: 1, freight: null },
    )
    expect(
      summarizeCompleted(
        s,
        new Map([
          ["1", { status: "delivered", cost: null }],
          ["2", { status: "delivered", cost: 0 }],
        ]),
      ),
    ).toMatchObject({ completed: 2, freight: null })
  })
  it("does not allocate shared freight to arbitrary days", () => {
    const result = summarizeCompleted(
      summary([row(1, 1, 5), row(2, 1, 6)]),
      new Map([["1", { status: "delivered", cost: 12 }]]),
    )
    expect(result.freight).toBe(12)
    expect(result.days[4].freight).toBeNull()
    expect(result.days[5].freight).toBeNull()
  })
})
