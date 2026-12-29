// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { getFunctionName } from "convex/server"
import { PlatformAudit } from "@/components/organizations/platform-audit"

const mocks = vi.hoisted(() => ({ page: vi.fn(), loadMore: vi.fn() }))
vi.mock("convex/react", () => ({
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0], args: object, opts: object) =>
    mocks.page(getFunctionName(ref), args, opts),
}))

const recent = [
  {
    id: "a",
    at: Date.UTC(2027, 0, 2, 4),
    actor: "Equipe",
    name: "Loja São Paulo",
    action: "Convite aceito",
  },
  {
    id: "b",
    at: Date.UTC(2027, 0, 2, 3),
    actor: "Super Admin",
    name: "Filial",
    action: "Ficha da empresa consultada",
  },
  {
    id: "c",
    at: Date.UTC(2027, 0, 2, 2, 59),
    actor: "Super Admin",
    name: "Loja São Paulo",
    action: "Empresa suspensa",
    reason: "Solicitação do titular",
  },
]
beforeEach(() => {
  mocks.page.mockReturnValue({ results: recent, status: "CanLoadMore", loadMore: mocks.loadMore })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it("agrupa por dia de São Paulo e mantém a ordem do histórico", () => {
  render(createElement(PlatformAudit))
  expect(mocks.page).toHaveBeenCalledWith("platformConsole:audit", {}, { initialNumItems: 15 })
  expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
    "2 de janeiro de 2027",
    "1 de janeiro de 2027",
  ])
  expect(
    screen.getAllByRole("listitem").map((li) => li.querySelector("time")?.textContent),
  ).toEqual(["01:00", "00:00", "23:59"])
  expect(screen.getByRole("status").textContent).toBe("3 registros carregados")
})

it("combina origem e busca por empresa, ação ou motivo sem acentos", () => {
  render(createElement(PlatformAudit))
  const search = screen.getByRole("searchbox")
  fireEvent.change(search, { target: { value: "sao paulo" } })
  expect(screen.getAllByRole("listitem")).toHaveLength(2)
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "Super Admin" } })
  expect(screen.getAllByRole("listitem")).toHaveLength(1)
  fireEvent.change(search, { target: { value: "solicitacao" } })
  expect(screen.getByText("Empresa suspensa")).toBeTruthy()
  fireEvent.change(search, { target: { value: " FICHA " } })
  expect(screen.getByText("Ficha da empresa consultada")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Limpar filtros" }))
  expect(document.activeElement).toBe(search)
  expect(screen.getAllByRole("listitem")).toHaveLength(3)
})

it("continua a paginação mesmo sem correspondências e preserva a busca", () => {
  const { rerender } = render(createElement(PlatformAudit))
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Loja nova" } })
  expect(screen.getByText("Carregue registros anteriores para continuar a busca.")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Ver mais registros" }))
  expect(mocks.loadMore).toHaveBeenCalledWith(15)
  mocks.page.mockReturnValue({
    results: [...recent, { ...recent[2], id: "d", name: "Loja nova" }],
    status: "Exhausted",
    loadMore: mocks.loadMore,
  })
  rerender(createElement(PlatformAudit))
  expect(screen.getByRole("status").textContent).toBe("1 de 4 registros")
  expect(screen.getByRole("listitem").textContent).toContain("Loja nova")
  expect(screen.queryByText("Ver mais registros")).toBeNull()
})

it("distingue primeiro carregamento de histórico vazio", () => {
  mocks.page.mockReturnValue({ results: [], status: "LoadingFirstPage", loadMore: mocks.loadMore })
  const { rerender } = render(createElement(PlatformAudit))
  expect(screen.getByText("Carregando histórico…")).toBeTruthy()
  expect(screen.queryByText("O histórico ainda não tem registros.")).toBeNull()
  mocks.page.mockReturnValue({ results: [], status: "Exhausted", loadMore: mocks.loadMore })
  rerender(createElement(PlatformAudit))
  expect(screen.getByText("O histórico ainda não tem registros.")).toBeTruthy()
})
