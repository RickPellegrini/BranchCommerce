// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, it, expect, vi } from "vitest"
import { FullWorkspace } from "../components/workspace/full-workspace"
import { allowedPage, routes } from "../lib/tenant/navigation"
import type { Id } from "./_generated/dataModel"
const state = vi.hoisted(() => ({ admin: true, mutate: vi.fn() }))
vi.mock("convex/react", () => ({
  useQueries: () => ({
    result: {
      admin: state.admin,
      sellerId: "42",
      products: [{ sku: "SKU-TEST", productId: "id1", name: "Produto", links: [], available: 2 }],
      recent: [],
      failed: [],
    },
  }),
  useMutation: () => state.mutate,
  useQuery: () => undefined,
}))
const open = () =>
  render(
    createElement(FullWorkspace, {
      organizationId: "org" as Id<"organizations">,
      section: "automation",
    }),
  )
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  state.admin = true
  state.mutate.mockReset()
})
it("permite apenas a administradores abrir a sincronização", () => {
  expect(routes.automation).toBe("/reposicao")
  expect(allowedPage("admin", "automation")).toBe(true)
  expect(allowedPage("owner", "automation")).toBe(true)
  for (const role of ["operator", "stock", "purchasing", "viewer", "finance"] as const)
    expect(allowedPage(role, "automation")).toBe(false)
  state.admin = false
  open()
  expect(screen.queryByRole("combobox")).toBeNull()
  expect(screen.getByText(/Área exclusiva/)).toBeTruthy()
})
it("prioriza a busca por SKU e mantém o histórico e ações manuais recolhidos", async () => {
  const read = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ ok: true, data: { matches: [], complete: true } }),
  })
  vi.stubGlobal("fetch", read)
  open()
  expect(screen.getByRole("heading", { name: "Sincronização de estoque" })).toBeTruthy()
  expect(screen.getByText("Pausada").closest("details")?.open).toBe(false)
  expect(screen.getByText("Sugestões de reposição").closest("details")?.open).toBe(false)
  expect(screen.getByText("Histórico de vendas e simulações").closest("details")?.open).toBe(false)
  fireEvent.change(screen.getByRole("combobox", { name: "Produto do estoque" }), {
    target: { value: "id1" },
  })
  expect(screen.getByText(/Avançado/).closest("details")?.open).toBe(false)
  expect(read).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Buscar por SKU" }))
  expect(await screen.findByText(/Nenhuma correspondência exata para SKU-TEST/)).toBeTruthy()
  expect(read).toHaveBeenCalledOnce()
  expect(state.mutate).not.toHaveBeenCalled()
})
