import { it, expect } from "vitest"
import { monthAudit } from "./month-audit"
import { salesStatement } from "./dre-statement"
import { reconcileDreCash } from "./dre-reconciliation"
import { reconcilePayments, reconciliationPage } from "./payment-reconciliation"
import { summarizeSales } from "../mercadolivre/workspace-sales-summary"
import { summarizeCompleted } from "../mercadolivre/completed-sales"
import { summarizeProductCosts } from "../mercadolivre/product-costs"
import { paidRevenue } from "./order-report"

const month = "2024-03",
  organizationId = "one"
const now = new Date("2024-04-03T12:00:00Z")
const ref = { id: 42, status: "approved", transaction_amount: 100, transaction_amount_refunded: 0 }
const orders = reconciliationPage.parse({
  paging: { total: 2, limit: 50, offset: 0 },
  results: [
    {
      id: 1,
      seller: { id: 8 },
      status: "paid",
      date_created: "2024-03-04T11:00:00-03:00",
      currency_id: "BRL",
      total_amount: 100,
      shipping: { id: 7 },
      order_items: [
        { quantity: 2, unit_price: 50, sale_fee: 5, item: { id: "MLB123", seller_sku: "A" } },
      ],
      payments: [ref],
    },
    {
      id: 2,
      seller: { id: 8 },
      status: "cancelled",
      date_created: "2024-03-06T11:00:00-03:00",
      currency_id: "BRL",
      total_amount: 100,
      paid_amount: 0,
      payments: [],
    },
  ],
}).results
const sales = summarizeSales(month, orders.slice(0, 1), true)
const financial = summarizeCompleted(
  sales,
  new Map([["7", { status: "delivered", cost: 10, logisticType: "fulfillment" }]]),
)
const validFrom = month + "-01"
const productCosts = summarizeProductCosts(
  sales,
  financial,
  [{ itemId: "MLB123", sku: "A", validFrom, unitCost: 10 }],
  [{ validFrom, packaging: 0.5, taxRate: 4, flexCost: 0 }],
)
const summary = {
  ...sales,
  financial,
  month,
  organizationId,
  productCosts,
  fetchedAt: now.toISOString(),
  das: { rate: 4, revision: 1, guideCents: 413 },
}
const statement = salesStatement(summary, month, [{ period: month, other: 0, taxes: 4 }])
const cash = {
  income: 0,
  expense: 0,
  result: 0,
  reconciliation: { ...reconcileDreCash([], [], []), selected: [], stale: false, revision: 0 },
}
const mp = reconcilePayments({
  month,
  organizationId,
  orders,
  now,
  freight: new Map([["7", 1000]]),
  details: new Map([
    [
      "42",
      {
        ...ref,
        currency_id: "BRL",
        live_mode: true,
        collector_id: 8,
        order: { id: 1, type: "mercadolibre" },
        transaction_details: { net_received_amount: 80 },
        fee_details: [{ fee_payer: "collector", amount: 10 }],
        money_release_date: "2024-04-02T02:10:00Z",
        money_release_status: "released",
        status_detail: "accredited",
      },
    ],
  ]),
})
it("aplica a guia uma vez, sem somar imposto manual, estimativa e cancelamento sem pagamento", () => {
  expect(productCosts.taxes).toBe(4)
  expect(statement.profit).toBe(54.87)
  expect(mp.rows.map((r) => r.reason)).toEqual(["matched", "noCharge"])
  expect(monthAudit(summary, statement, cash, mp, 413)).toMatchObject({
    ready: true,
    operating: 54.87,
  })
})
it("exige a guia, caixa revisado, despesas completas e os repasses dessa empresa", () => {
  for (const report of [
    null,
    { ...mp, organizationId: "two" },
    { ...mp, complete: false },
    { ...mp, rows: [...mp.rows, mp.rows[0]] },
    { ...mp, rows: mp.rows.map((r) => ({ ...r, amountCents: 9800 })) },
  ])
    expect(monthAudit(summary, statement, cash, report, 413).ready).toBe(false)
  for (const guide of [null, 400, 0])
    expect(monthAudit(summary, statement, cash, mp, guide).ready).toBe(false)
  expect(
    monthAudit(
      summary,
      statement,
      { ...cash, reconciliation: { ...cash.reconciliation, stale: true } },
      mp,
      413,
    ).ready,
  ).toBe(false)
  expect(monthAudit(summary, salesStatement(summary, month, []), cash, mp, 413).ready).toBe(false)
})
it("usa só meses completos, com totais consistentes e da empresa ativa, para a alíquota", () => {
  const r = {
    organizationId,
    month,
    fetchedAt: now.toISOString(),
    total: { orders: 2, amount: 120, units: 2 },
    byStatus: [
      { status: "paid", orders: 1, amount: 95, units: 1 },
      { status: "cancelled", orders: 1, amount: 25, units: 1 },
    ],
  }
  expect(paidRevenue(r, organizationId, month)).toBe(9500)
  expect(paidRevenue(r, "two", month)).toBeNull()
  expect(paidRevenue({ ...r, byStatus: r.byStatus.slice(0, 1) }, organizationId, month)).toBeNull()
})
