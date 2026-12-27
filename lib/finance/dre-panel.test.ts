// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { DrePanel } from "@/components/workspace/dre-panel"
import type { Id } from "@/convex/_generated/dataModel"
import { summarizeSales } from "../mercadolivre/workspace-sales-summary"
import { summarizeCompleted } from "../mercadolivre/completed-sales"
import { summarizeProductCosts } from "../mercadolivre/product-costs"
import { salesStatement } from "./dre-statement"

const session = vi.hoisted(() => ({ save: vi.fn(), cash: null as unknown }))
vi.mock("convex/react", () => ({
  useMutation: () => session.save,
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "finance:getSaleCosts" ? [] : session.cash,
}))

const organizationId = "o" as Id<"organizations">
const month = "2024-03"
function summary(period: string) {
  const sales = summarizeSales(period, [], true)
  const financial = summarizeCompleted(sales, new Map())
  return {
    ...sales,
    financial,
    productCosts: summarizeProductCosts(sales, financial, []),
    month: period,
    organizationId,
    fetchedAt: period + "-21T12:00:00Z",
  }
}
function cash(basis: string) {
  return {
    income: 0,
    expense: 20,
    result: -20,
    reconciliation: {
      basis,
      revision: 0,
      selected: [],
      stale: false,
      needsReview: false,
      excluded: [],
      groups: [
        {
          id: "rent-direct",
          name: "Aluguel",
          source: "Caixa",
          amount: 20,
          count: 1,
          kind: "expense",
        },
      ],
    },
  }
}
function panel() {
  const data = summary(month)
  return createElement(DrePanel, {
    summary: data,
    statement: salesStatement(data, month, []),
    month,
    organizationId,
  })
}
beforeEach(() => {
  session.cash = cash("v1")
  session.save.mockReset()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("bloqueia exportação do rascunho e só persiste os complementos por confirmação", async () => {
  render(panel())
  fireEvent.click(screen.getByRole("checkbox", { name: /Aluguel/ }))
  expect((screen.getByRole("button", { name: /Exportar CSV/ }) as HTMLButtonElement).disabled).toBe(
    true,
  )
  expect(session.save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: /Confirmar seleção/ }))
  expect(session.save).toHaveBeenCalledWith({
    organizationId,
    month,
    basis: "v1",
    revision: 0,
    groups: ["rent-direct"],
  })
  await screen.findByText(/Seleção salva para 03\/2024/)
})

it("não confirma um rascunho após mudança concorrente no caixa e permite recarregar a seleção", () => {
  const view = render(panel())
  fireEvent.click(screen.getByRole("checkbox", { name: /Aluguel/ }))
  session.cash = cash("v2")
  view.rerender(panel())
  screen.getByText(/A seleção ou o caixa mudou/)
  fireEvent.click(screen.getByRole("button", { name: /Confirmar seleção/ }))
  expect(session.save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: /Descartar rascunho/ }))
  expect((screen.getByRole("checkbox", { name: /Aluguel/ }) as HTMLInputElement).checked).toBe(
    false,
  )
})

it.each(["o", "outra"])(
  "consulta só sob demanda e verifica a organização da comparação de %s",
  async (company) => {
    const load = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, data: { ...summary("2024-02"), organizationId: company } }),
    }))
    vi.stubGlobal("fetch", load)
    render(panel())
    expect(load).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: /Comparar com/ }))
    expect(load).toHaveBeenCalledWith(
      expect.stringContaining("organizationId=o&month=2024-02&detail=false"),
      expect.anything(),
    )
    if (company === organizationId) await screen.findByText("Diferença")
    else {
      await screen.findByText(/Não foi possível consultar/)
      expect(screen.queryByText("Diferença")).toBeNull()
    }
  },
)
