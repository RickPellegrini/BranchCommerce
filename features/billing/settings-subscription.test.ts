// @vitest-environment jsdom
import { createElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import type { Id } from "@/convex/_generated/dataModel"
import type { OrganizationRole } from "@/convex/tenant"
import { SettingsSubscription } from "@/components/workspace/settings-subscription"

const state = vi.hoisted(() => ({ mine: vi.fn(), cancel: vi.fn() }))
vi.mock("convex/react", () => ({
  useQuery: (fn: Parameters<typeof getFunctionName>[0], args: unknown) =>
    state.mine(getFunctionName(fn), args),
  useAction: (fn: Parameters<typeof getFunctionName>[0]) => {
    if (getFunctionName(fn) !== "billing:cancel") throw Error("Ação de cobrança indevida")
    return state.cancel
  },
}))

const organizationId = "organization-A" as Id<"organizations">
const view = (role: OrganizationRole = "owner") =>
  render(createElement(SettingsSubscription, { organizationId, name: "Loja Azul", role }))
const active = {
  canManage: true,
  ready: true,
  blocked: true,
  plan: "gestao",
  status: "active",
  hunter: true,
  gestao: true,
  renewing: true,
  amountCents: 5100,
  until: Date.UTC(2027, 1, 5, 2),
  payments: [
    { status: "approved", amountCents: 5100, paymentId: "12345", at: Date.UTC(2027, 0, 5, 2) },
  ],
}
beforeEach(() => {
  state.mine.mockReturnValue(active)
  state.cancel.mockResolvedValue(true)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

describe("Configurações da assinatura", () => {
  it.each(["admin", "finance", "stock", "operator", "purchasing", "viewer"] as const)(
    "não consulta a cobrança no perfil %s",
    (role) => {
      const { container } = view(role)
      expect(container.textContent).toBe("")
      expect(state.mine).not.toHaveBeenCalled()
    },
  )
  it("oculta a assinatura quando o servidor nega a gestão da empresa", () => {
    state.mine.mockReturnValue({ ...active, canManage: false })
    view()
    expect(screen.queryByText("Branch Gestão")).toBeNull()
    expect(screen.queryByText(/12345/)).toBeNull()
    expect(screen.queryByRole("button")).toBeNull()
  })
  it("identifica a conta interna sem oferecer compra nem renovação", () => {
    state.mine.mockReturnValue({ ...active, status: "internal", ready: false, payments: [] })
    view()
    expect(screen.getByText("Empresa interna")).toBeTruthy()
    expect(screen.getByText(/sem mensalidade/)).toBeTruthy()
    expect(screen.queryByText("Gerenciar renovação")).toBeNull()
    expect(screen.queryByRole("link")).toBeNull()
    expect(screen.queryByRole("button")).toBeNull()
  })
  it("usa preço e data da empresa, mantendo histórico e cancelamento no painel", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true)
    view()
    expect(state.mine).toHaveBeenCalledWith("billing:mine", { organizationId })
    expect(screen.getByText("Branch Gestão")).toBeTruthy()
    expect(screen.getByText("Mensalidade").parentElement?.textContent).toMatch(/51,00/)
    expect(screen.getByText("Próxima renovação").parentElement?.textContent).toMatch(/04\/02\/2027/)
    fireEvent.click(screen.getByText("Histórico de pagamentos"))
    expect(screen.getByText("Pagamento 12345")).toBeTruthy()
    fireEvent.click(screen.getByText("Gerenciar renovação"))
    const button = screen.getByRole("button", { name: "Cancelar renovação" })
    fireEvent.click(button)
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Loja Azul"))
    expect(state.cancel).not.toHaveBeenCalled()
    fireEvent.click(button)
    await screen.findByText(/Renovação cancelada/)
    expect(state.cancel).toHaveBeenCalledExactlyOnceWith({ organizationId })
  })
  it("mantém o período pago após o cancelamento", () => {
    state.mine.mockReturnValue({ ...active, status: "cancelled", renewing: false })
    view()
    expect(screen.queryByText("Gerenciar renovação")).toBeNull()
    expect(screen.getByText("Fim do período")).toBeTruthy()
    expect(screen.queryByText("Ver planos")).toBeNull()
  })
  it("direciona a mentoria para o agendamento sem cobrar de novo", () => {
    state.mine.mockReturnValue({
      ...active,
      status: "scheduled",
      plan: "mentoria",
      hunter: false,
      gestao: false,
      renewing: false,
      until: null,
      startsAt: null,
    })
    view()
    expect(screen.getByText("Pagamento único")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Abrir minha mentoria" }).getAttribute("href")).toBe(
      "/assinatura",
    )
    expect(screen.queryByText("Gerenciar renovação")).toBeNull()
  })
  it("preserva a tentativa de pagamento pendente", () => {
    state.mine.mockReturnValue({
      ...active,
      status: "pending",
      hunter: false,
      gestao: false,
      until: null,
    })
    view()
    expect(
      screen.getByRole("link", { name: "Ver situação do pagamento" }).getAttribute("href"),
    ).toBe("/assinatura")
    expect(screen.queryByText("Ver planos")).toBeNull()
    expect(state.cancel).not.toHaveBeenCalled()
  })
})
