// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { WorkspaceMarketplace } from "@/components/workspace/workspace-marketplace"
import type { Id } from "@/convex/_generated/dataModel"

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(location.search) }))
vi.mock("@/components/workspace/workspace-listings", () => ({
  WorkspaceListings: ({ catalog }: { catalog: boolean }) =>
    catalog ? "Disputas de catálogo" : "Lista de anúncios",
}))

const organizationId = "empresa" as Id<"organizations">
const page = () =>
  createElement(WorkspaceMarketplace, { organizationId, managers: false, canViewReports: false })
const orders = (results: unknown[] = [], offset = 0) =>
  Response.json({
    ok: true,
    data: {
      organizationId,
      fetchedAt: "2026-12-28T13:00:00Z",
      paging: { total: results.length ? 12 : 0, offset, limit: 5 },
      results,
    },
  })
afterEach(() => {
  cleanup()
  window.history.replaceState(null, "", "/")
  vi.unstubAllGlobals()
})

it("abre o catálogo pelo link e acompanha a URL ao navegar e voltar sem perder outros parâmetros", () => {
  const api = vi.fn(async () => orders())
  vi.stubGlobal("fetch", api)
  const catalog = "/mercado-livre?tab=catalog&origem=financeiro#painel"
  window.history.replaceState(null, "", catalog)
  const { rerender } = render(page())
  expect(screen.getByText("Disputas de catálogo")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Anúncios" }))
  expect(location.search).toBe("?tab=listings&origem=financeiro")
  expect(location.hash).toBe("#painel")
  rerender(page())
  expect(screen.getByText("Lista de anúncios")).toBeTruthy()
  window.history.replaceState(null, "", catalog)
  rerender(page())
  expect(screen.getByText("Disputas de catálogo")).toBeTruthy()
  expect(api).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Pedidos" }))
  expect(location.search).toBe("?origem=financeiro")
})

it("ao voltar para pedidos, mostra a nova consulta e remove um erro anterior", async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ ok: false, error: "Falha na consulta" }, { status: 503 }),
    )
    .mockResolvedValueOnce(orders())
  vi.stubGlobal("fetch", api)
  window.history.replaceState(null, "", "/mercado-livre?tab=desconhecida")
  const { rerender } = render(page())
  expect((await screen.findByRole("alert")).textContent).toBe("Falha na consulta")
  fireEvent.click(screen.getByRole("button", { name: "Anúncios" }))
  rerender(page())
  fireEvent.click(screen.getByRole("button", { name: "Pedidos" }))
  rerender(page())
  expect(screen.getByText("Carregando pedidos…")).toBeTruthy()
  expect(await screen.findByText("Nenhum pedido encontrado.")).toBeTruthy()
  expect(screen.queryByRole("alert")).toBeNull()
  expect(api).toHaveBeenCalledTimes(2)
})

it("respeita o tamanho da página nos dois sentidos e a data da venda no Brasil", async () => {
  const row = {
    id: "1",
    date_created: "2026-12-27T02:30:00Z",
    total_amount: 10,
    currency_id: "BRL",
  }
  const api = vi.fn(async (url: string) =>
    orders([row], Number(new URL(url, location.href).searchParams.get("offset"))),
  )
  vi.stubGlobal("fetch", api)
  render(page())
  expect(await screen.findByText("26/12/2026")).toBeTruthy()
  expect(screen.queryByText("Total")).toBeNull()
  for (const name of ["Próxima", "Próxima", "Anterior"]) {
    fireEvent.click(await screen.findByRole("button", { name }))
  }
  expect(await screen.findByText("26/12/2026")).toBeTruthy()
  expect(
    api.mock.calls.map(([url]) => new URL(url, location.href).searchParams.get("offset")),
  ).toEqual(["0", "5", "10", "5"])
})
