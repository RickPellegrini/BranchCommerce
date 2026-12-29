// @vitest-environment jsdom
import { StrictMode, createElement } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { getFunctionName } from "convex/server"
import { CompanyDrawer, type CompanyDrawerTab } from "@/components/organizations/company-drawer"
import type { Client } from "@/components/organizations/directory-model"
const mocks = vi.hoisted(() => ({
  inspect: vi.fn(),
  change: vi.fn(),
  pages: vi.fn(),
  more: vi.fn(),
}))
vi.mock("convex/react", () => ({
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(ref)
    if (name === "platformConsole:inspect") return mocks.inspect
    if (
      name === "platformOrganizations:suspendOrganization" ||
      name === "platformOrganizations:reactivateOrganization"
    )
      return mocks.change
    throw Error("Operação inesperada na ficha · " + name)
  },
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    mocks.pages(getFunctionName(ref), args),
}))
const now = Date.UTC(2026, 11, 12, 12)
const company = {
  name: "Loja teste",
  organizationId: "loja-1",
  organizationStatus: "active",
  createdAt: now,
  isPlatform: false,
  ownerEmail: "ana@example.org",
  memberCount: 2,
  loginCount: 2,
  pendingCount: 1,
  teamPartial: false,
  members: [
    {
      id: "m1",
      role: "owner",
      status: "active",
      email: "ana@example.org",
      name: "Ana",
      lastAccessAt: now,
    },
    {
      id: "m2",
      role: "stock",
      status: "active",
      email: "estoque@example.org",
      name: "Ivo",
      lastAccessAt: null,
    },
    {
      id: "m3",
      role: "finance",
      status: "disabled",
      email: "financeiro@example.org",
      name: "Leo",
      lastAccessAt: null,
    },
  ],
  invitations: [{ id: "i1", email: "convite@example.org", role: "viewer" }],
  plan: "gestao",
  status: "active",
  paymentStatus: "approved",
  renewalStatus: "authorized",
  hunter: true,
  gestao: true,
  enforced: true,
  amountCents: 5990,
  alerts: [],
} as unknown as Client
const report = {
  history: [{ id: "a", action: "Ficha consultada", at: now, actor: "Super Admin", reason: null }],
  payments: [{ paymentId: "456000", at: now, amountCents: 5990, status: "approved" }],
  syncs: [],
  items: 17,
  partial: false,
  linked: true,
  rule: null,
}
const ui = (tab: CompanyDrawerTab = "resumo", patch: Partial<Client> = {}) =>
  createElement(CompanyDrawer, {
    company: { ...company, ...patch },
    initialTab: tab,
    onClose: vi.fn(),
  })
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_BRANCH_BILLING_ENABLED", "true")
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value() {
      this.open = true
    },
  })
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value() {
      this.open = false
    },
  })
  mocks.inspect.mockResolvedValue(report)
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetAllMocks()
})
it("registra uma consulta por abertura e preserva o contexto ao alternar abas", async () => {
  render(createElement(StrictMode, null, ui()))
  await screen.findByText("Situação da empresa")
  click("Assinatura")
  expect(screen.getByText(/456000/)).toBeTruthy()
  expect(screen.getByRole("link", { name: "Gerenciar assinatura" }).getAttribute("href")).toBe(
    "/admin/assinaturas?empresa=loja-1",
  )
  click("Equipe")
  expect(screen.getByText("Vínculo desativado")).toBeTruthy()
  expect(screen.getByText("Proprietário")).toBeTruthy()
  expect(screen.getByText("Estoque")).toBeTruthy()
  expect(screen.getByText("Somente leitura")).toBeTruthy()
  expect(screen.getByRole("link", { name: "E-mail" }).getAttribute("href")).toContain(
    "mailto:convite%40example.org",
  )
  expect(screen.getByRole("link", { name: "WhatsApp" }).getAttribute("href")).toContain(
    "https://wa.me/",
  )
  click("Histórico")
  expect(screen.getByText("Ficha consultada")).toBeTruthy()
  click("Diagnóstico")
  expect(screen.getByText(/17 anúncios/)).toBeTruthy()
  expect(mocks.inspect).toHaveBeenCalledExactlyOnceWith({ organizationId: "loja-1" })
  expect(mocks.change).not.toHaveBeenCalled()
})
it("não expõe a equipe ou ações se a inspeção falhar ou mudar de empresa", async () => {
  const view = render(ui("equipe"))
  await screen.findByText("Ana")
  mocks.inspect.mockRejectedValueOnce(Error("Erro interno"))
  view.rerender(ui("equipe", { organizationId: "loja-2" as Client["organizationId"] }))
  expect(screen.queryByText("Ana")).toBeNull()
  await screen.findByRole("alert")
  click("Resumo")
  expect(screen.queryByText("Suspender empresa")).toBeNull()
  expect(screen.queryByText(/Erro interno/)).toBeNull()
})
it("projeta somente os módulos habilitados do login, sem entrar no cliente", async () => {
  render(ui("suporte"))
  await screen.findByText("Visualizar como cliente")
  expect(screen.getByRole("button", { name: "Minha assinatura" })).toBeTruthy()
  expect(screen.queryByText(/financeiro@example/)).toBeNull()
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "m2" } })
  expect(screen.queryByRole("button", { name: "Minha assinatura" })).toBeNull()
  expect(screen.queryByRole("button", { name: "DRE" })).toBeNull()
  click("Recebimentos")
  expect(screen.getByText(/Quando a mercadoria chegar/)).toBeTruthy()
  expect(screen.queryByRole("link")).toBeNull()
  expect(mocks.change).not.toHaveBeenCalled()
})
it("respeita o Hunter sem Dashboard e a suspensão da empresa", async () => {
  const view = render(ui("suporte", { gestao: false, plan: "hunter" }))
  await screen.findByRole("button", { name: "Branch Hunter" })
  expect(screen.queryByRole("button", { name: "Início" })).toBeNull()
  view.rerender(ui("suporte", { organizationStatus: "suspended" }))
  expect(screen.queryByRole("button", { name: "Branch Hunter" })).toBeNull()
  expect(screen.getByText(/O cadastro está bloqueado/)).toBeTruthy()
})
it("mantém a empresa da plataforma e as arquivadas protegidas", async () => {
  const view = render(ui("resumo", { isPlatform: true }))
  await screen.findByText("Situação da empresa")
  expect(screen.queryByText("Suspender empresa")).toBeNull()
  view.rerender(ui("resumo", { organizationStatus: "archived" }))
  expect(screen.queryByText("Reativar empresa")).toBeNull()
})
it("exige motivo, confirmação e escopo explícito para suspender sem cancelar o pagamento", async () => {
  render(ui())
  await screen.findByText("Situação da empresa")
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true)
  fireEvent.click(screen.getByText("Suspender empresa", { selector: "summary" }))
  const action = screen.getByRole("button", { name: "Suspender empresa" })
  expect(action.hasAttribute("disabled")).toBe(true)
  fireEvent.change(screen.getByLabelText("Motivo para o histórico"), {
    target: { value: "Revisão solicitada" },
  })
  fireEvent.click(action)
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/Loja teste.+não cancela/))
  expect(mocks.change).not.toHaveBeenCalled()
  fireEvent.click(action)
  await waitFor(() =>
    expect(mocks.change).toHaveBeenCalledExactlyOnceWith({
      organizationId: "loja-1",
      reason: "Revisão solicitada",
    }),
  )
})
it("autoriza a consulta paginada da equipe só depois de carregar a ficha", async () => {
  mocks.pages.mockImplementation((name: string) =>
    name.endsWith(":members")
      ? { status: "CanLoadMore", results: company.members, loadMore: mocks.more }
      : { status: "Exhausted", results: company.invitations },
  )
  render(ui("equipe", { teamPartial: true }))
  expect(mocks.pages).not.toHaveBeenCalled()
  await screen.findByText("Ana")
  click("Carregar mais logins")
  expect(mocks.pages).toHaveBeenCalledWith("platformConsole:members", { organizationId: "loja-1" })
  expect(mocks.pages).toHaveBeenCalledWith("platformConsole:invitations", {
    organizationId: "loja-1",
  })
  expect(mocks.more).toHaveBeenCalledWith(50)
})
