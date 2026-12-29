// @vitest-environment jsdom
import { createElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { PlatformBilling } from "@/components/billing/platform-billing"
import { totals, type Company } from "@/components/billing/overview"
import type { Id } from "@/convex/_generated/dataModel"

const calls = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  activate: vi.fn(async () => true),
}))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: object) =>
    calls.query(getFunctionName(ref), args),
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "platformOrganizations:activateOwner"
      ? calls.activate
      : calls.mutation,
}))
const company: Company = {
  organizationId: "store" as Id<"organizations">,
  name: "Loja teste",
  plan: "gestao",
  status: "active",
  startsAt: 1,
  until: Date.now() + 500000,
  amountCents: 5990,
  paymentStatus: "approved",
  renewalStatus: "authorized",
  renewing: true,
  grantedUntil: null,
}
const reply = { companies: [company], payments: [], coupons: [], partial: false }
beforeEach(() => {
  calls.query.mockReturnValue(reply)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
describe("Atalhos do Super Admin", () => {
  it("carrega apenas um cliente e abre os seus controles sem modificar nada", async () => {
    calls.query.mockReturnValue({
      ...reply,
      companies: [
        { ...company, status: "none", plan: null, renewing: false, paymentStatus: "none" },
      ],
    })
    render(createElement(PlatformBilling, { companyId: company.organizationId }))
    expect(await screen.findByText("Conceder acesso")).toBeTruthy()
    expect(calls.query).toHaveBeenCalledWith("billing:overview", {
      company: company.organizationId,
    })
    expect(screen.queryByText("Cupons da mentoria")).toBeNull()
    expect(calls.mutation).not.toHaveBeenCalled()
  })
  it.each([
    { status: "internal", suspended: false },
    { status: "active", suspended: true },
  ])(
    "não oferece concessões ou agendamento para $status com suspensão $suspended",
    async (flags) => {
      calls.query.mockReturnValue({ ...reply, companies: [{ ...company, ...flags }] })
      render(createElement(PlatformBilling, { companyId: company.organizationId }))
      await screen.findByText("Cobrança do período")
      expect(screen.queryByText("Gerenciar")).toBeNull()
      expect(screen.queryByText("Conceder acesso")).toBeNull()
      if (flags.suspended) expect(screen.getByRole("status").textContent).toContain("suspensa")
      expect(calls.mutation).not.toHaveBeenCalled()
    },
  )
  it("exibe somente as mentorias ao navegar pelo atalho", async () => {
    calls.query.mockReturnValue({
      ...reply,
      companies: [
        company,
        {
          ...company,
          organizationId: "mentor",
          name: "Aluno",
          plan: "mentoria",
          paymentStatus: "scheduled",
          status: "scheduled",
        },
      ],
    })
    render(createElement(PlatformBilling, { section: "mentorias" }))
    await screen.findByText("Aluno")
    expect(screen.queryByText("Loja teste")).toBeNull()
    expect(screen.getByText("Pago · início pendente")).toBeTruthy()
    expect(screen.queryByText("Cupons da mentoria")).toBeNull()
    expect(calls.mutation).not.toHaveBeenCalled()
  })
  it("abre os cupons diretamente e sem mostrar o histórico de outras empresas", async () => {
    render(createElement(PlatformBilling, { section: "cupons" }))
    await screen.findByText("Cupons da mentoria")
    expect(calls.query).toHaveBeenCalledWith("billing:overview", { couponsOnly: true })
    expect(screen.queryByText("Loja teste")).toBeNull()
    expect(calls.mutation).not.toHaveBeenCalled()
  })
  it("não infla a receita com pausas, suspensões, pendências ou registros estornados", () => {
    expect(
      totals(
        [
          company,
          { ...company, suspended: true },
          { ...company, renewalStatus: "paused" },
          { ...company, renewalStatus: "pending" },
          { ...company, paymentStatus: "refunded" },
        ],
        Date.now(),
      ),
    ).toMatchObject({ mrr: 5990, gestao: 1 })
  })
})

describe("Navegação e filtros de assinaturas", () => {
  it("prioriza a lista de empresas e permite isolar as cobranças em atraso", async () => {
    calls.query.mockReturnValue({
      ...reply,
      companies: [
        company,
        {
          ...company,
          name: "Órbita",
          organizationId: "late",
          status: "late",
          paymentStatus: "late",
        },
      ],
    })
    render(createElement(PlatformBilling))
    await screen.findByText("Loja teste")
    expect(screen.getByText("Funil de ativação").closest("details")?.open).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: /Ver atrasos/ }))
    expect(screen.queryByText("Loja teste")).toBeNull()
    expect(screen.getByText("1 de 2 empresas")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Buscar empresa"), { target: { value: "orbita" } })
    expect(screen.getByText("Órbita")).toBeTruthy()
    fireEvent.click(screen.getByText("Limpar filtros"))
    expect(screen.getByText("Loja teste")).toBeTruthy()
    expect(calls.mutation).not.toHaveBeenCalled()
  })
  it("mantém os controles junto da empresa e devolve o foco ao acionador", async () => {
    render(createElement(PlatformBilling))
    const button = await screen.findByRole("button", { name: "Gerenciar Loja teste" })
    fireEvent.click(button)
    const form = screen.getByRole("form", { name: "Acesso de Loja teste" })
    expect(button.closest("tr")?.nextElementSibling?.contains(form)).toBe(true)
    expect(document.activeElement).toBe(form)
    expect(
      screen.getByRole("link", { name: "Ver pagamentos desta empresa" }).getAttribute("href"),
    ).toBe("/admin/assinaturas?empresa=store")
    fireEvent.click(screen.getByRole("button", { name: "Fechar controles de Loja teste" }))
    expect(document.activeElement).toBe(button)
    expect(calls.mutation).not.toHaveBeenCalled()
  })
  it("separa pedidos sem início de mentorias já agendadas", async () => {
    const mentor = { ...company, plan: "mentoria", status: "scheduled" }
    calls.query.mockReturnValue({
      ...reply,
      companies: [mentor, { ...mentor, organizationId: "two", startsAt: null, name: "Em espera" }],
    })
    render(createElement(PlatformBilling, { section: "mentorias" }))
    fireEvent.click(await screen.findByRole("button", { name: /A agendar/ }))
    expect(screen.getByText("Em espera")).toBeTruthy()
    expect(screen.queryByText("Loja teste")).toBeNull()
    expect(calls.mutation).not.toHaveBeenCalled()
  })
  it("filtra cupons ativos e pesquisa por código sem alterar descontos", async () => {
    calls.query.mockReturnValue({
      ...reply,
      coupons: [
        { code: "ZERO", percent: 20, until: 0 },
        { code: "NOVO", percent: 10, until: Date.now() + 86400000 },
      ],
    })
    render(createElement(PlatformBilling, { section: "cupons" }))
    fireEvent.click(await screen.findByRole("button", { name: /Ativos/ }))
    expect(screen.queryByText("ZERO")).toBeNull()
    expect(screen.getByText("NOVO")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Buscar cupom"), { target: { value: "zero" } })
    expect(screen.getByText("Nenhum cupom corresponde aos filtros.")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /Todos/ }))
    expect(screen.getByText("ZERO")).toBeTruthy()
    expect(calls.mutation).not.toHaveBeenCalled()
  })
})
