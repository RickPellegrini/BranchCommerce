// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { SkuProfitability } from "@/components/workspace/sku-profitability"
import { summarizeSales, type WorkspaceSalesSummary } from "../mercadolivre/workspace-sales-summary"
import { summarizeCompleted } from "../mercadolivre/completed-sales"
import { summarizeProductCosts } from "../mercadolivre/product-costs"
import { skuProfitability } from "./sku-profitability"

afterEach(cleanup)
const month = "2026-12"
const validFrom = month + "-01"
const line = (sku: string, id: number, quantity: number, unit_price: number, sale_fee: number) => ({
  item: { id: "MLB" + id, seller_sku: sku, title: "Peça " + id },
  quantity,
  unit_price,
  sale_fee,
})
const sale = (
  id: number,
  total_amount: number,
  order_items: ReturnType<typeof line>[],
  shipmentId = 1,
) => ({
  id,
  status: "paid",
  date_created: validFrom + "T12:00:00-03:00",
  currency_id: "BRL",
  shipping: { id: shipmentId },
  total_amount,
  order_items,
})
const orders = [
  sale(1, 90, [line("A", 1, 2, 20, 1), line("B", 2, 1, 50, 5)]),
  sale(2, 10, [line(" b ", 3, 1, 10, 1)]),
  sale(3, 1000, [line("C", 4, 10, 100, 20)], 2),
]
function report(rows = orders, credit: number | null = 4.01): WorkspaceSalesSummary {
  const summary = summarizeSales(month, rows, true)
  const financial = summarizeCompleted(
    summary,
    new Map([
      ["1", { status: "delivered", cost: 7.01, logisticType: "self_service" }],
      ["2", { status: "shipped", cost: 10, logisticType: "fulfillment" }],
    ]),
  )
  const productCosts = summarizeProductCosts(
    summary,
    financial,
    [
      { itemId: "MLB1", validFrom, unitCost: 30, packaging: 1, taxRate: 5 },
      { itemId: "MLB2", validFrom, unitCost: 10, packaging: 2, taxRate: 2 },
      { itemId: "MLB3", validFrom, unitCost: 3, packaging: 1, taxRate: 10 },
      { itemId: "MLB1", validFrom: month + "-03", unitCost: 1000 },
    ],
    [{ validFrom, packaging: 1, taxRate: 10, flexCost: 10.01 }],
    credit == null ? [] : [{ shipmentId: "1", credit }],
  )
  return { ...summary, financial, productCosts, organizationId: "org", month, fetchedAt: validFrom }
}

it("preserva custos históricos de cada linha, agrupa SKU de anúncios distintos e conta o envio uma vez", () => {
  const result = skuProfitability(report())
  expect(result).toMatchObject({ partial: false, pending: 0, losses: 1 })
  expect(result.rows).toHaveLength(2)
  expect(result.rows[0]).toMatchObject({
    sku: "A",
    units: 2,
    gross: 4000,
    fee: 200,
    merchandise: 6000,
    packaging: 200,
    taxes: 200,
    freight: 280,
    contract: 400,
    credit: 160,
    profit: -3120,
    allocated: true,
  })
  expect(result.rows[1]).toMatchObject({
    sku: "B",
    units: 2,
    gross: 6000,
    fee: 600,
    merchandise: 1300,
    packaging: 300,
    taxes: 200,
    freight: 421,
    contract: 601,
    credit: 241,
    profit: 2819,
    orders: ["1", "2"],
  })
  expect(result.rows.reduce((n, r) => n + r.profit!, 0)).toBe(-301)
})
it("mantém centavos em descontos do pedido, não compensa crédito pendente nem usa zero como lacuna", () => {
  const discounted = [sale(1, 19.99, [line("A", 1, 1, 10, 0), line("B", 2, 1, 10, 0)])]
  const result = skuProfitability(report(discounted, null))
  expect(result.rows.reduce((n, r) => n + r.gross!, 0)).toBe(1999)
  expect(result.rows.reduce((n, r) => n + r.freight!, 0)).toBe(701)
  expect(
    result.rows.every(
      (r) => r.fee === 0 && r.profit == null && r.missing.includes("Repasse da entrega"),
    ),
  ).toBe(true)
  expect(skuProfitability(report(discounted, 0)).pending).toBe(0)
})
it("isola itens sem SKU e indica custo de compra em falta", () => {
  const result = skuProfitability(
    report([sale(1, 20, [line("", 1, 1, 10, 1), line("", 9, 1, 10, 1)])]),
  )
  expect(result.rows.map((r) => r.key)).toEqual(["item:MLB1", "item:MLB9"])
  expect(result.rows[1]).toMatchObject({ profit: null, missing: ["Mercadoria"] })
})
it("não cobra o envio inteiro de um pedido quando o outro pedido do pacote está incompleto", () => {
  const summary = report()
  summary.recent[1].itemsComplete = false
  const result = skuProfitability(summary)
  expect(result.unassigned).toEqual(["2"])
  expect(result.rows.every((r) => r.freight == null && r.profit == null)).toBe(true)
})
it("permite localizar pedido e prejuízo sem contabilizar vendas ainda em transporte", () => {
  render(createElement(SkuProfitability, { summary: report() }))
  expect(screen.queryByText("Peça 4")).toBeNull()
  fireEvent.change(screen.getByRole("combobox", { name: "Filtrar rentabilidade" }), {
    target: { value: "loss" },
  })
  expect(screen.queryByText("Peça 2")).toBeNull()
  expect(screen.getByText("Peça 1")).toBeTruthy()
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "peca 1" } })
  fireEvent.click(screen.getByText("Peça 1"))
  expect(screen.getByText(/Pedidos · #1/)).toBeTruthy()
  expect(screen.getByText(/exclui Ads/)).toBeTruthy()
})
