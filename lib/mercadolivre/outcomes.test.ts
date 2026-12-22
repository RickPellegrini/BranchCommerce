import { expect, it } from "vitest"
import { createRequire } from "node:module"
import { summarizeSales } from "./workspace-sales-summary"
import { summarizeCompleted } from "./completed-sales"
import { summarizeProductCosts } from "./product-costs"
import { getOutcomes } from "./outcomes"
const { calculateProfit } = createRequire(import.meta.url)(
  "../../extensions/branch-hunter/src/domain/profit-core.js",
)
const sale = {
  id: 1,
  status: "paid",
  shipping: { id: 17 },
  date_created: "2026-12-08T12:00:00-03:00",
  total_amount: 338.53,
  currency_id: "BRL",
  order_items: [
    { item: { id: "MLB100", title: "Grill" }, quantity: 1, unit_price: 338.53, sale_fee: 27.09 },
  ],
}
const versions = [{ itemId: "MLB100", validFrom: "2026-12-01", unitCost: 193.8 }]
const defaults = [
  { validFrom: "2026-12-01", packaging: 0, packagingFull: 2, taxRate: 4, flexCost: 12.9 },
]
const summary = summarizeSales("2026-12", [sale], true)
it("confirma apenas após entrega, em paridade com a calculadora", () => {
  for (const status of ["delivered", "shipped", "cancelled"]) {
    const financial = summarizeCompleted(
      summary,
      new Map([["17", { status, cost: 32.45, logisticType: "xd_drop_off" }]]),
    )
    const costs = summarizeProductCosts(summary, financial, versions, defaults)
    const outcomes = getOutcomes(summary, financial, costs)
    expect(outcomes.rows["1"].profit).toBe(status === "cancelled" ? null : 71.65)
    expect(outcomes.pending).toBe(status === "shipped" ? 71.65 : 0)
    expect(financial.completed).toBe(status === "delivered" ? 1 : 0)
  }
  const result = calculateProfit({
    price: 338.53,
    marketplaceFee: 27.09,
    shipping: 32.45,
    productCost: 193.8,
    tax: 338.53 * 0.04,
    otherCosts: 0,
  })
  expect(result.netProfit).toBe(71.65)
  expect(result.margin).toBeCloseTo(21.17, 2)
})
it("desconta crédito Flex uma única vez e mantém crédito desconhecido pendente", () => {
  const paid = summarizeSales("2026-12", [sale, { ...sale, id: 2 }], true)
  const financial = summarizeCompleted(
    paid,
    new Map([["17", { status: "delivered", cost: 0, logisticType: "self_service" }]]),
  )
  const costs = summarizeProductCosts(paid, financial, versions, defaults, [
    { shipmentId: "17", credit: 1 },
  ])
  expect(costs.flex).toBe(11.9)
  expect(costs.details["1"].flex).toBe(11.9)
  expect(getOutcomes(paid, financial, costs).rows["1"].profit).toBeNull()
  expect(summarizeProductCosts(paid, financial, versions, defaults).flex).toBeNull()
  expect(
    summarizeProductCosts(paid, financial, versions, defaults, [
      { shipmentId: "17", credit: 0, contract: 8 },
    ]).flex,
  ).toBe(8)
  expect(
    calculateProfit({
      price: 100,
      productCost: 0,
      marketplaceFee: 0,
      shipping: 12.9,
      credit: 1,
      packaging: 2,
      tax: 4,
      otherCosts: 0,
    }),
  ).toMatchObject({ netProfit: 82.1, roi: null })
})
it("sinaliza perda real e suprime o alerta em mês ou custo incompleto", () => {
  const f = summarizeCompleted(
    summary,
    new Map([["17", { status: "delivered", cost: 20, logisticType: "fulfillment" }]]),
  )
  const costs = summarizeProductCosts(summary, f, [{ ...versions[0], unitCost: 320 }], defaults)
  expect(getOutcomes(summary, f, costs).losses[0].profit).toBe(-44.1)
  expect(getOutcomes(summary, { ...f, complete: false }, costs).losses).toEqual([])
  expect(getOutcomes(summary, f, summarizeProductCosts(summary, f, null, defaults)).losses).toEqual(
    [],
  )
})
it("não publica estimativas por pedido quando a paginação pode ocultar frete compartilhado", () => {
  const partial = summarizeSales("2026-12", [sale], false)
  const financial = summarizeCompleted(
    partial,
    new Map([["17", { status: "shipped", cost: 20, logisticType: "fulfillment" }]]),
  )
  const out = getOutcomes(
    partial,
    financial,
    summarizeProductCosts(partial, financial, versions, defaults),
  )
  expect(out.rows["1"].profit).toBeNull()
  expect(out.pending).toBeNull()
})
it("deduz o frete uma vez no trânsito e não atribui prejuízo a um produto de pacote misto", () => {
  const mixed = summarizeSales(
    "2026-12",
    [sale, { ...sale, id: 2, order_items: [{ ...sale.order_items[0], item: { id: "MLB200" } }] }],
    true,
  )
  for (const status of ["shipped", "delivered"]) {
    const f = summarizeCompleted(
      mixed,
      new Map([["17", { status, cost: 20, logisticType: "fulfillment" }]]),
    )
    const c = summarizeProductCosts(
      mixed,
      f,
      ["MLB100", "MLB200"].map((itemId) => ({ ...versions[0], itemId, unitCost: 320 })),
      defaults,
    )
    const out = getOutcomes(mixed, f, c)
    expect(out.pending).toBe(status === "shipped" ? -68.2 : 0)
    expect(out.losses).toEqual([])
    expect(out.rows["2"].profit).toBeNull()
  }
})
