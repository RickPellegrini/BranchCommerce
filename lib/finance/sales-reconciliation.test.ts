// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { SalesReconciliation } from "@/components/workspace/sales-reconciliation"
import { summarizeCompleted } from "@/lib/mercadolivre/completed-sales"
import { getOutcomes } from "@/lib/mercadolivre/outcomes"
import { summarizeProductCosts } from "@/lib/mercadolivre/product-costs"
import {
  summarizeSales,
  type WorkspaceSalesSummary,
} from "@/lib/mercadolivre/workspace-sales-summary"

const month = "2026-12"
const orders = [10.01, 4.02, 1.03, 0.07].map((amount, index) => ({
  id: "200001234567890" + index,
  status: "paid",
  shipping: { id: [1, 2, 2, 3][index] },
  currency_id: "BRL",
  total_amount: amount,
  date_created: "2027-01-01T02:30:00Z",
  order_items: [{ item: { id: "MLB123", title: "Produto privado" }, quantity: index + 1 }],
}))

function report(status: string | null = "shipped", rows = orders): WorkspaceSalesSummary {
  const sales = summarizeSales(month, rows, true)
  const financial = summarizeCompleted(
    sales,
    new Map([
      ["1", { status: "delivered", cost: 1 }],
      ["2", { status, cost: 0 }],
      ["3", { status: "not_delivered", cost: 2 }],
    ]),
  )
  const costs = summarizeProductCosts(sales, financial, null)
  return {
    ...sales,
    financial,
    month,
    organizationId: "test",
    fetchedAt: "",
    outcomes: getOutcomes(sales, financial, costs),
  }
}
function show(summary = report()) {
  const { container } = render(createElement(SalesReconciliation, { summary }))
  return container
}
const text = (node: Node) => node.textContent?.replaceAll("\u00a0", " ")
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("expõe os dois totais e abre a composição dos pagos sem sobrepor os grupos", () => {
  const container = show()
  const details = container.querySelector("details")!
  expect(details.open).toBe(false)
  const header = details.querySelector("summary")!
  expect(text(header)).toContain("Pagos · 4 · R$ 15,13")
  expect(text(header)).toContain("Entregues · 1 · R$ 10,01")
  fireEvent.click(header)
  expect(details.open).toBe(true)
  expect(
    [...details.querySelectorAll("tbody tr")].map((row) => [...row.children].map(text)),
  ).toEqual([
    ["Entregues", "1", "R$ 10,01"],
    ["Aguardando entrega", "2", "R$ 5,05"],
    ["Outros envios", "1", "R$ 0,07"],
  ])
  expect(text(details)).toContain("Unidades pagas · 10")
  expect(text(details)).toContain("Ticket médio dos pagos · R$ 3,78")
})

it("não publica totais de lista incompleta, truncada ou repetida", () => {
  const full = report()
  for (const invalid of [
    { ...full, complete: false },
    { ...full, recent: full.recent.slice(0, 2) },
    { ...full, recent: full.recent.map(() => full.recent[0]) },
  ]) {
    const container = show(invalid)
    expect(container.querySelector("details")).toBeNull()
    expect(text(container)).toContain("lista completa")
  }
})

it("preserva os pagos íntegros sem tratar envio não verificado como pendente ou entregue", () => {
  const container = show(report(null))
  expect(text(container)).toContain("Pagos · 4 · R$ 15,13")
  expect(text(container)).toContain("Entregues · A confirmar")
  expect(container.querySelector("table, button")).toBeNull()
})

it("não soma moeda diferente como zero nem publica um CSV parcial", () => {
  const container = show(
    report("shipped", [{ ...orders[0], currency_id: "USD" }, ...orders.slice(1)]),
  )
  expect(text(container)).toContain("Pagos · 4")
  expect(text(container)).not.toContain("R$")
  expect(container.querySelector("button")).toBeNull()
})

it("baixa somente campos de conciliação, com ID íntegro e data de São Paulo", async () => {
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:pedidos")
  vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() })
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
  show()
  fireEvent.click(screen.getByText("Conferir pedidos"))
  fireEvent.click(screen.getByRole("button", { name: /Baixar pedidos pagos/ }))
  const csv = await new Promise<string>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(createObjectURL.mock.calls[0][0])
  })
  expect(csv.split("\r\n")).toHaveLength(5)
  expect(csv).toContain("#2000012345678900;31/12/2026;10,01;delivered")
  expect(csv).not.toContain("Produto privado")
})

it("impede que campos manipulados virem fórmulas na exportação", () => {
  const badId = report("shipped", [{ ...orders[0], id: "=2+1" }])
  expect(show(badId).querySelector("button")).toBeNull()
  expect(show(report("shipped;=2+1")).querySelector("button")).toBeNull()
})

it("deixa a auditoria complementar dentro da composição recolhida", () => {
  const { container } = render(
    createElement(SalesReconciliation, { summary: report() }, "Conferir origem"),
  )
  expect(container.querySelector("details")?.lastElementChild?.textContent).toContain(
    "Conferir origem",
  )
})

it("mantém a consulta de origem disponível mesmo sem pedidos pagos ou com lista parcial", () => {
  for (const summary of [report("shipped", []), { ...report(), complete: false }]) {
    const { container } = render(createElement(SalesReconciliation, { summary }, "Conferir origem"))
    expect(text(container)).toContain("Conferir origem")
    expect(container.querySelector("details, button")).toBeNull()
  }
})

it("compara bases sem somar duas vezes um frete compartilhado nem zerar custos faltantes", () => {
  const summary = report()
  summary.productCosts = summarizeProductCosts(summary, summary.financial, [
    { itemId: "MLB123", validFrom: "2026-12-01", unitCost: 1 },
  ])
  summary.financial.orders[orders[1].id].freight = 3
  summary.financial.orders[orders[2].id].freight = 3
  summary.productCosts.details[orders[3].id].merchandise = null
  const container = show(summary)
  const costRows = [...container.querySelectorAll("details details tbody tr")].map((row) =>
    [...row.children].map(text),
  )
  expect(costRows).toContainEqual(["Frete ML", "R$ 6,00", "R$ 1,00"])
  expect(costRows).toContainEqual(["Mercadorias", "—", "R$ 1,00"])
  expect(text(container)).toContain("1 de 4 pedidos pagos (R$ 0,07 em vendas)")
  summary.financial.orders[orders[1].id].freight = 2
  const other = show(summary)
  expect(text(other)).toContain("Frete ML—R$ 1,00")
})
