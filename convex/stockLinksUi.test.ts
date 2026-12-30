// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, it, expect, vi } from "vitest"
import { FullWorkspace } from "../components/workspace/full-workspace"
import { allowedPage, routes } from "../lib/tenant/navigation"
import type { Id } from "./_generated/dataModel"
const state = vi.hoisted(() => ({
  admin: true,
  mutate: vi.fn(),
  count: null as number | null,
  active: false,
  reviews: [] as object[],
}))
vi.mock("convex/react", () => ({
  useQueries: () => ({
    result: {
      admin: state.admin,
      cfg: state.active ? { enabled: true, lastSync: Date.now(), lastSuccessAt: Date.now() } : null,
      sellerId: "42",
      products: [
        {
          sku: "SKU-TEST",
          productId: "id1",
          name: "Produto",
          links: state.active ? [{ _id: "link", itemId: "MLB12345", verifiedAt: Date.now() }] : [],
          available: 2,
          ...(state.count === null
            ? {}
            : {
                full: 0,
                blocked: 0,
                version: 1,
                review: {
                  canReconcile: true,
                  totals: { available: 10, unavailable: 0, inventories: 1 },
                },
                countReview: {
                  _id: "c1",
                  reported: state.count,
                  note: "Conferência manual",
                  recordedAt: Date.now(),
                },
              }),
        },
      ],
      recent: [],
      reviews: state.reviews,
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
  state.active = false
  state.count = null
  state.reviews = []
  state.mutate.mockReset()
})
it("limita a devolução ao menor total confirmado e pede uma contagem física sem preenchimento automático", () => {
  state.reviews = [
    {
      _id: "a",
      productId: "id1",
      orderId: "333",
      itemId: "MLB1",
      quantity: 6,
      state: "sent",
      returnLimit: 1,
      changed: 100,
      taskId: "t",
    },
  ]
  open()
  expect(screen.getByText("Conferir pedidos").closest("details")?.open).toBe(true)
  const quantity = screen.getByRole("spinbutton", {
    name: /Unidades devolvidas/,
  }) as HTMLInputElement
  expect(quantity.value).toBe("")
  expect(quantity.required).toBe(true)
  expect(quantity.max).toBe("1")
  expect((screen.getByLabelText("Comprovante da conferência") as HTMLInputElement).required).toBe(
    true,
  )
  fireEvent.change(quantity, { target: { value: "6" } })
  expect(quantity.validity.rangeOverflow).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: "Confirmar devolução" }))
  expect(state.mutate).not.toHaveBeenCalled()
})
it("não escolhe automaticamente entre a liberação da reserva e o despacho", () => {
  state.reviews = [
    {
      _id: "a",
      productId: "id1",
      orderId: "333",
      itemId: "MLB1",
      quantity: 6,
      state: "reserved",
      mismatch: true,
      changed: 100,
      taskId: "t",
    },
  ]
  open()
  const decision = screen.getByRole("combobox", { name: /reserva original/ }) as HTMLSelectElement
  expect(decision.required).toBe(true)
  expect(decision.value).toBe("")
  expect(Array.from(decision.options, (option) => option.value)).toEqual([
    "",
    "release",
    "dispatch",
  ])
  expect(screen.queryByRole("button", { name: "Confirmar devolução" })).toBeNull()
  expect(state.mutate).not.toHaveBeenCalled()
})
it("permite apenas a administradores abrir a sincronização", () => {
  expect(routes.automation).toBe("/estoque?aba=sincronizacao")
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
  expect(screen.getByRole("heading", { name: "Estoque" })).toBeTruthy()
  expect(screen.getByRole("link", { name: "Sincronização" }).getAttribute("aria-current")).toBe(
    "page",
  )
  expect(screen.getByRole("link", { name: "Produtos" }).getAttribute("href")).toBe("/estoque")
  expect(screen.getByText("Pausada").closest("details")?.open).toBe(false)
  expect(screen.getByText("Conferir saldos Full").closest("details")?.open).toBe(false)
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

it("mantém a quantidade contestada visível sem oferecer conciliação nem disparar ajustes", () => {
  state.count = 8
  open()
  expect(screen.getByText("Conferir saldos Full").closest("details")?.open).toBe(true)
  expect(screen.getByText(/No Mercado Livre · 10 disponíveis/).closest("details")?.open).toBe(true)
  expect(screen.getByText(/8 un. informadas. Conferência manual/)).toBeTruthy()
  expect(screen.getByText("Revisar contagem")).toBeTruthy()
  expect(screen.queryByText(/Conciliar saldo Full/)).toBeNull()
  expect(state.mutate).not.toHaveBeenCalled()
})

it.each([true, false])(
  "com sincronização recente respeita o bloqueio por contagem pendente (%s)",
  (pending) => {
    state.active = true
    state.count = pending ? 8 : null
    open()
    const label = screen.getByText("Ativar baixa automática") as HTMLButtonElement
    expect(label.disabled).toBe(pending)
    if (pending) {
      expect(screen.getByText(/Confira os saldos e vínculos do Full em SKU-TEST/)).toBeTruthy()
      fireEvent.click(label)
      expect(state.mutate).not.toHaveBeenCalled()
    }
  },
)
