import { describe, it, expect } from "vitest"
import { summarizeSales } from "../mercadolivre/workspace-sales-summary"
import { summarizeCompleted } from "../mercadolivre/completed-sales"
import { summarizeProductCosts } from "../mercadolivre/product-costs"
import { reconcileDreCash } from "./dre-reconciliation"
import { previousMonth, reconcileStatement, salesStatement, statementCsv } from "./dre-statement"

const categories = [
  { _id: "in", kind: "income" as const, name: "Vendas" },
  { _id: "out", kind: "expense" as const, name: '=1;"Compras"' },
]
const expense = { kind: "expense", categoryId: "out", amount: 100 } as const
const income = { kind: "income", categoryId: "in", amount: 200 } as const
const credit = { ...expense, paymentMethod: "credit", payStatus: "paid" } as const
const invoice = { _id: "invoice", type: "card" }
const bills = [invoice, { _id: "tax", type: "tax" }]
const month = "2024-12"
function summary() {
  const sales = summarizeSales(
    month,
    [
      {
        id: "20",
        status: "paid",
        shipping: { id: "1" },
        date_created: "2024-12-04T16:00:00Z",
        currency_id: "BRL",
        total_amount: 200,
        order_items: [{ quantity: 1, unit_price: 200, sale_fee: 20, item: { id: "MLB4444" } }],
      },
    ],
    true,
  )
  const financial = summarizeCompleted(
    sales,
    new Map([["1", { status: "delivered", cost: 10, logisticType: "fulfillment" }]]),
  )
  const productCosts = summarizeProductCosts(
    sales,
    financial,
    [{ itemId: "MLB4444", unitCost: 50, validFrom: month + "-01" }],
    [{ validFrom: month + "-01", packaging: 0.5, taxRate: 4, flexCost: 12.9 }],
  )
  return {
    ...sales,
    organizationId: "o",
    month,
    fetchedAt: "2024-12-31T12:00:00Z",
    financial,
    productCosts,
  }
}
const totals = [{ period: month, merchandise: 999, taxes: 888, other: 1.5 }]

describe("DRE e caixa", () => {
  it("separa a principal de revenda, encargos e consumo com pagamentos parciais sem incluir a parcela outra vez", () => {
    const result = reconcileDreCash(
      [
        { ...credit, payableId: "invoice" },
        { ...credit, payStatus: "pending" },
        { ...expense, payableId: "invoice", amount: 60, stockCents: 6000 },
        { ...expense, payableId: "invoice", amount: 62.55, stockCents: 4000, feeCents: 265 },
        { ...expense, payableId: "tax", amount: 9 },
      ],
      categories,
      bills,
    )
    expect(result.groups.map((g) => [g.source, g.amount])).toEqual([
      ["Encargos de cartão", 2.65],
      ["Fatura ou reembolso", 19.9],
    ])
    expect(result.excluded).toEqual(
      expect.arrayContaining([
        { reason: "stock", amount: 100, count: 2 },
        { reason: "tax", amount: 9, count: 1 },
        { reason: "linked", amount: 100, count: 1 },
        { reason: "pending", amount: 100, count: 1 },
      ]),
    )
    expect(result.needsReview).toBe(false)
  })
  it("impede somar vendas ML do caixa com o faturamento e preserva entradas manuais da mesma categoria", () => {
    const r = reconcileDreCash(
      [income, { ...income, externalSource: "mercado_livre" }],
      categories,
      [],
    )
    expect(r.groups).toMatchObject([{ amount: 200, count: 1 }])
    expect(r.excluded).toEqual([{ reason: "marketplace", amount: 200, count: 1 }])
  })
  it("não inventa vínculos pelo valor e bloqueia créditos avulsos conflitantes e lançamentos inconsistentes", () => {
    const a = reconcileDreCash(
      [
        credit,
        { ...expense, payableId: "invoice" },
        { ...expense, payableId: "outro" },
        { ...expense, feeCents: 11000 },
      ],
      categories,
      bills,
    )
    expect(a.groups).toMatchObject([{ amount: 100, source: "Fatura ou reembolso" }])
    expect(a.needsReview).toBe(true)
    expect(a.excluded).toMatchObject([
      { reason: "review", amount: 100 },
      { reason: "invalid", count: 2 },
    ])
    expect(reconcileDreCash([credit], categories, []).groups).toMatchObject([
      { amount: 100, source: "Parcela paga avulsa" },
    ])
  })
  it("mantém fonte por custo, soma em centavos e não substitui pendências por zero", () => {
    const current = summary()
    expect(salesStatement(current, month, totals)).toMatchObject({
      known: 90,
      total: 90,
      profit: 110,
      margin: 55,
    })
    expect(salesStatement(current, month, [])).toMatchObject({
      total: null,
      profit: null,
      margin: null,
      missingCosts: [{ label: "Outras despesas / Ads" }],
    })
    const noPackaging = { ...current, productCosts: { ...current.productCosts, packaging: null } }
    expect(salesStatement(noPackaging, month, totals).profit).toBeNull()
    expect(previousMonth("2025-01")).toBe(month)
  })
  it("calcula apenas com a conferência válida, separa rascunhos e mantém o CSV seguro", () => {
    const lines = salesStatement(summary(), month, totals)
    const groups = reconcileDreCash([{ ...expense, amount: 19.9 }, income], categories, [])
    const reconciliation = { ...groups, selected: [groups.groups[0].id], revision: 1, stale: false }
    const cash = { income: 200, expense: 19.9, result: 180.1, reconciliation }
    expect(reconcileStatement(lines, cash)).toMatchObject({ adjustment: -19.9, operating: 90.1 })
    expect(reconcileStatement(lines, cash, [])).toMatchObject({ operating: null, estimate: 110 })
    expect(reconcileStatement(lines, { ...cash, reconciliation: null }).operating).toBeNull()
    for (const change of [{ stale: true }, { revision: 0 }, { needsReview: true }]) {
      const changed = { ...cash, reconciliation: { ...reconciliation, ...change } }
      expect(reconcileStatement(lines, changed).operating).toBeNull()
      expect(statementCsv(month, lines, changed)).toContain('"Resultado gerencial";Pendente;')
    }
    const csv = statementCsv(month, lines, cash)
    expect(csv).toContain('"Resultado gerencial";90,10;')
    expect(csv).toContain('"\'=1;""Compras""";-19,90;')
    expect(csv).toContain('"Vendas";200,00;"Caixa";"Fora da DRE"')
  })
})
