import { describe, expect, it } from "vitest"
import { monthRange, summarizeSales, salesPage } from "./workspace-sales-summary"
const sale = {
  id: 1,
  status: "paid",
  date_created: "2026-12-01T03:00:00Z",
  total_amount: 99.99,
  currency_id: "BRL",
  order_items: [{ quantity: 2, item: { title: "Produto" } }],
}
describe("workspace sales summary", () => {
  it("uses São Paulo month boundaries, integer cents and the real item quantity", () => {
    const summary = summarizeSales(
      "2026-12",
      [
        sale,
        { ...sale, id: 2, total_amount: 29.01 },
        { ...sale, id: 3, date_created: "2027-01-01T03:00:00Z" },
      ],
      true,
    )
    expect(summary.gross).toBe(129)
    expect(summary.paid).toBe(2)
    expect(summary.units).toBe(4)
    expect(summary.days[0].amount).toBe(129)
    expect(summary.average).toBe(64.5)
    expect(monthRange("2026-12")?.to).toBe("2027-01-01T00:00:00.000-03:00")
  })
  it("does not invent totals when pagination is incomplete or duplicate", () => {
    expect(summarizeSales("2026-12", [sale], false).gross).toBeNull()
    expect(summarizeSales("2026-12", [sale, sale], true).paid).toBeNull()
  })
  it("does not count other currencies or missing amounts as zero", () => {
    expect(summarizeSales("2026-12", [{ ...sale, currency_id: "USD" }], true).gross).toBeNull()
    expect(summarizeSales("2026-12", [{ ...sale, total_amount: null }], true).gross).toBeNull()
  })
  it("ranks products by official item ID and quantity, not title", () => {
    const line = { quantity: 2, item: { id: "MLB123", title: "Produto" } }
    const result = summarizeSales(
      "2026-12",
      [
        { ...sale, order_items: [line] },
        { ...sale, id: 2, order_items: [{ ...line, quantity: 3 }] },
      ],
      true,
    )
    expect(result.ranking).toEqual([{ id: "MLB123", title: "Produto", units: 5 }])
    expect(summarizeSales("2026-12", [sale], true).ranking).toEqual([])
  })
  it("uses actual per-unit commissions and product revenue, never missing values", () => {
    const rows = [
      {
        ...sale,
        order_items: [
          {
            quantity: 2,
            unit_price: 40,
            sale_fee: 3.25,
            item: { id: "MLB123", title: "Produto", seller_sku: "ABC" },
          },
        ],
      },
      {
        ...sale,
        id: 2,
        order_items: [
          { quantity: 1, unit_price: 20, sale_fee: 1, item: { id: "MLB456", title: "Outro" } },
        ],
      },
    ]
    const result = summarizeSales("2026-12", rows, true)
    expect(result.fees).toBe(7.5)
    expect(result.recent.find((r) => r.id === "1")?.fee).toBe(6.5)
    expect(result.abc.map((x) => [x.id, x.revenue, x.group])).toEqual([
      ["MLB123", 80, "A"],
      ["MLB456", 20, "B"],
    ])
    expect(summarizeSales("2026-12", [sale], true).fees).toBeNull()
    expect(summarizeSales("2026-12", [sale], true).abc).toEqual([])
  })
  it("returns zero only when the API returned a complete empty page", () => {
    expect(summarizeSales("2026-12", [], true).gross).toBe(0)
    expect(summarizeSales("2026-12", [], false).gross).toBeNull()
  })
})

it("conserva o pacote e o valor pago, sem substituir o bruto ou aceitar IDs imprecisos", () => {
  const page = salesPage.parse({
    paging: { offset: 0, limit: 50, total: 3 },
    results: [
      { ...sale, pack_id: "2000000000000012", paid_amount: 89.99 },
      { ...sale, id: 2, pack_id: Number.MAX_SAFE_INTEGER + 1, paid_amount: -1 },
      { ...sale, id: 3, pack_id: "=1+1", paid_amount: "20" },
    ],
  })
  const summary = summarizeSales("2026-12", page.results, true)
  expect(summary.recent.map((x) => [x.packId, x.paidAmount])).toEqual([
    ["2000000000000012", 89.99],
    [null, null],
    [null, null],
  ])
  expect(summary.gross).toBe(299.97)
})
