// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, expect, it, vi } from "vitest"
import { WorkspaceFinance } from "@/components/workspace/workspace-finance"
import { WorkspaceListings } from "@/components/workspace/workspace-listings"
import type { Id } from "@/convex/_generated/dataModel"

const organizationId = "empresa" as Id<"organizations">
const session = vi.hoisted(() => ({ role: "finance", save: vi.fn(), history: vi.fn() }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }))
vi.mock("convex/react", () => ({
  useMutation: () => session.save,
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return
    switch (getFunctionName(ref)) {
      case "organizations:getCurrent":
        return { organization: { _id: organizationId }, membership: { role: session.role } }
      case "finance:getListingCosts":
        return { results: [] }
      case "finance:getWorkspaceSummary":
        return {
          income: 0,
          expense: 0,
          result: 0,
          complete: true,
          categories: [{ kind: "expense", _id: "c", name: "Outras despesas" }],
          pendingCredit: { count: 1, amount: 10 },
        }
      default:
        return []
    }
  },
  usePaginatedQuery: (_ref: unknown, args: unknown) => {
    session.history(args)
    return { status: "Exhausted", results: [] }
  },
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it.each(["finance", "admin"])(
  "exibe somente atalhos acessíveis para %s em falhas e anúncios sem custo",
  async (role) => {
    session.role = role
    const canConfigure = role === "admin"
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ ok: false, error: "Sem conexão" }, { status: 503 }))
        .mockResolvedValueOnce(
          Response.json({
            ok: true,
            data: {
              organizationId,
              paging: { total: 0, offset: 0, limit: 20 },
              listings: [],
              fetchedAt: "2026-12-28T13:00:00Z",
              complete: true,
            },
          }),
        ),
    )
    const props = { organizationId, home: false, canConfigure }
    const { rerender } = render(createElement(WorkspaceFinance, props))
    expect((await screen.findByRole("alert")).textContent).toBe("Sem conexão")
    expect(
      screen.getByRole("link", { name: "Configurar custos em Anúncios" }).getAttribute("href"),
    ).toBe("/mercado-livre?tab=listings")
    expect(!!screen.queryByRole("link", { name: "Ver integração" })).toBe(canConfigure)
    rerender(createElement(WorkspaceListings, { organizationId, catalog: false }))
    expect(await screen.findByText("Nenhum anúncio encontrado")).toBeTruthy()
    expect(!!screen.queryByRole("link", { name: /configure os custos padrão/ })).toBe(canConfigure)
  },
)

it("mostra o período do lançamento salvo e sai do filtro de parcelas pendentes", async () => {
  const props = { organizationId, home: false, canConfigure: false, tab: "cash" as const }
  render(createElement(WorkspaceFinance, props))
  fireEvent.change(screen.getByLabelText("Período"), { target: { value: "2024-03" } })
  fireEvent.click(screen.getByRole("button", { name: "Ver parcelas pendentes" }))
  for (const [label, value] of [
    ["Descrição", "Material"],
    ["Valor (R$)", "15.25"],
    ["Data", "2024-02-29"],
    ["Categoria", "c"],
  ]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  fireEvent.click(screen.getByRole("button", { name: "Registrar lançamento" }))
  expect(await screen.findByText("Lançamento registrado.")).toBeTruthy()
  expect(session.save).toHaveBeenCalledOnce()
  expect(screen.getByLabelText<HTMLInputElement>("Período").value).toBe("2024-02")
  expect(session.history).toHaveBeenLastCalledWith({
    organizationId,
    startDate: "2024-02-01",
    endDate: "2024-02-29",
    pendingCreditOnly: false,
  })
})

it("exige competência explícita para um imposto pago e limpa a opção depois de salvar", async () => {
  render(
    createElement(WorkspaceFinance, {
      organizationId,
      home: false,
      canConfigure: true,
      tab: "cash",
    }),
  )
  const option = screen.getByRole("checkbox", { name: "Pagamento de imposto já apurado" })
  expect(screen.queryByLabelText("Competência do imposto")).toBeNull()
  fireEvent.click(option)
  for (const [label, value] of [
    ["Descrição", "Guia"],
    ["Valor (R$)", "18,29"],
    ["Categoria", "c"],
    ["Data", "2025-01-15"],
    ["Competência do imposto", "2024-12"],
  ]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  fireEvent.click(screen.getByRole("button", { name: "Registrar lançamento" }))
  await screen.findByText("Lançamento registrado.")
  expect(session.save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      kind: "expense",
      amount: 18.29,
      taxPeriod: "2024-12",
      date: "2025-01-15",
    }),
  )
  expect(screen.queryByLabelText("Competência do imposto")).toBeNull()
})
