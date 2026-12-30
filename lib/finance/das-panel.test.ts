// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { DasForecast } from "@/components/workspace/das-forecast"
import type { Id } from "@/convex/_generated/dataModel"
import type { TaxRow } from "./das-forecast"
const state = vi.hoisted(() => ({
  saved: vi.fn(),
  fetch: vi.fn(),
  revision: 0,
  guideCents: null as null | number,
  opening: null as string | null,
  rows: [] as TaxRow[],
}))
vi.mock("convex/react", () => ({
  useMutation: () => state.saved,
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "finance:taxHistory"
      ? state
      : [
          { validFrom: "2026-12-31", taxRate: 9 },
          { validFrom: "2025-10-01", taxRate: 4 },
        ],
}))
beforeEach(() => {
  state.saved.mockReset()
  state.fetch.mockReset()
  Object.assign(state, { revision: 0, opening: null, rows: [], guideCents: null })
  vi.stubGlobal("fetch", state.fetch)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const organizationId = "org" as Id<"organizations">
const month = "2026-03"
function view(complete = true, canConfigure = true) {
  return createElement(DasForecast, {
    organizationId,
    month,
    canConfigure,
    initiallyOpen: true,
    summary: { month, organizationId, complete, monetaryComplete: complete, gross: 48496.34 },
  })
}
const update = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
function report(id: string) {
  return new Response(
    JSON.stringify({
      ok: true,
      data: {
        organizationId: id,
        month: "2026-02",
        fetchedAt: "2026-03-01T00:00:00Z",
        total: { orders: 1, units: 1, amount: 20000 },
        byStatus: [{ orders: 1, units: 1, amount: 20000, status: "paid" }],
      },
    }),
  )
}
it("mostra apenas a guia registrada, sem simulações de pagamento", () => {
  const { container, rerender } = render(view())
  expect(container.querySelector("summary")?.textContent).toContain("Aguardando guia")
  expect(container.querySelector("a")?.getAttribute("href")).toBe(
    "/financeiro?tab=payables&month=2026-04",
  )
  expect(container.textContent).not.toContain("1.939,85")
  expect(screen.queryByLabelText("Simular outro faturamento (R$)")).toBeNull()
  state.guideCents = 118300
  rerender(view())
  expect(container.querySelector("summary")?.textContent).toContain("1.183,00")
  expect(state.saved).not.toHaveBeenCalled()
})
it("não estima pedidos parciais, nem permite configurar com permissão de leitura", () => {
  const { container } = render(view(false, false))
  expect(container.querySelector("summary")?.textContent).toContain("Aguardando guia")
  expect(screen.queryByLabelText("Abertura do CNPJ")).toBeNull()
})
it("busca só meses em branco e salva somente o histórico a pedido", async () => {
  state.fetch.mockResolvedValueOnce(report(organizationId))
  render(view())
  update("Abertura do CNPJ", "2026-01")
  update("Receita de 01/2026", "20.000,00")
  fireEvent.click(screen.getByText("Buscar vendas do Mercado Livre"))
  await waitFor(() =>
    expect((screen.getByLabelText("Receita de 02/2026") as HTMLInputElement).value).toBe(
      "20000,00",
    ),
  )
  expect(state.fetch).toHaveBeenCalledTimes(1)
  expect(screen.getByText("Faixa 2 · alíquota efetiva")).toBeTruthy()
  expect(state.saved).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText("Salvar histórico"))
  await waitFor(() =>
    expect(state.saved).toHaveBeenCalledWith({
      organizationId,
      month,
      opening: "2026-01",
      revision: 0,
      rows: [
        { month: "2026-01", cents: 2000000, source: "manual" },
        { month: "2026-02", cents: 2000000, source: "ml" },
      ],
    }),
  )
})
it("mantém lacunas se a resposta for de outra empresa e bloqueia rascunho antigo", async () => {
  state.fetch.mockResolvedValueOnce(report("other"))
  const { rerender } = render(view())
  update("Abertura do CNPJ", "2026-02")
  fireEvent.click(screen.getByText("Buscar vendas do Mercado Livre"))
  await screen.findByText(/meses sem cobertura/)
  expect((screen.getByLabelText("Receita de 02/2026") as HTMLInputElement).value).toBe("")
  state.revision++
  rerender(view())
  expect((screen.getByText("Salvar histórico") as HTMLButtonElement).disabled).toBe(true)
})
it("completa um mês novo automaticamente sem sobrescrever o manual nem lançar contas", async () => {
  state.opening = "2026-01"
  state.rows = [{ month: "2026-01", cents: 2000000, source: "manual" }]
  state.fetch.mockResolvedValueOnce(report(organizationId))
  render(view())
  await screen.findByText("Faixa 2 · alíquota efetiva")
  expect(state.fetch).toHaveBeenCalledTimes(1)
  expect(state.saved).not.toHaveBeenCalled()
})
