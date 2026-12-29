// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { getFunctionName } from "convex/server"
import type { Id } from "@/convex/_generated/dataModel"
import { WorkspaceSettings } from "@/components/workspace/workspace-settings"

const organizationId = "org_1" as Id<"organizations">
const state = vi.hoisted(() => ({ role: "owner", company: "org_1", edit: vi.fn() }))
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    user: { fullName: "Ana", primaryEmailAddress: { emailAddress: "ana@example.com" } },
  }),
  useClerk: () => ({ openUserProfile: state.edit }),
}))
vi.mock("convex/react", () => ({
  useMutation: () => vi.fn(),
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(ref)
    if (name === "organizations:getCurrent")
      return {
        organization: { _id: state.company, name: "Loja" },
        membership: { role: state.role },
      }
    if (name === "organizations:listMine") return []
    if (name === "platformOrganizations:listCustomers") return { authorized: false }
    if (name === "ops:preferences") return { reviewAdjustments: true, alertDays: [1] }
    if (name === "finance:getMarketplaceCostDefaults") return []
    if (name === "organizations:listMembers" || name === "organizations:listInvitations") return []
    throw Error(name)
  },
}))
vi.mock("@/components/workspace/settings-subscription", () => ({
  SettingsSubscription: () => "Dados de cobrança",
}))
vi.mock("@/components/workspace/integration-card", () => ({
  IntegrationCard: () => "Conta de vendedor",
}))
function route(search = "") {
  window.history.replaceState(null, "", "/organizacoes" + search)
}
function settings(role: "owner" | "admin" | "viewer" = "owner", billingEnabled = true) {
  return createElement(WorkspaceSettings, { organizationId, role, billingEnabled })
}
afterEach(() => {
  cleanup()
  route()
  state.role = "owner"
  state.company = organizationId
  vi.clearAllMocks()
})
it("abre o perfil e dispara o tour do menu da empresa ativa sem navegar", () => {
  route("?aba=desconhecida")
  render(settings())
  const tour = vi.fn()
  window.addEventListener("branch:start-sidebar-tour", tour, { once: true })
  fireEvent.click(screen.getByRole("button", { name: "Tour do menu" }))
  expect(tour).toHaveBeenCalledWith(expect.objectContaining({ detail: { organizationId } }))
  fireEvent.click(screen.getByRole("button", { name: "Editar perfil" }))
  expect(state.edit).toHaveBeenCalledTimes(1)
  expect(window.location.search).toBe("?aba=desconhecida")
})
it("abre o plano do proprietário e retira o painel se a função ou a empresa mudar", () => {
  route()
  const view = render(settings())
  fireEvent.click(screen.getByRole("link", { name: "Gerenciar assinatura" }))
  expect(location.search).toBe("?aba=assinatura")
  view.rerender(settings())
  expect(screen.getByText("Dados de cobrança")).toBeTruthy()
  state.role = "admin"
  view.rerender(settings("admin"))
  expect(screen.queryByText("Dados de cobrança")).toBeNull()
  expect(screen.queryByRole("link", { name: /assinatura/i })).toBeNull()
  expect(screen.getByRole("link", { name: "Minha conta" }).getAttribute("aria-current")).toBe(
    "page",
  )
  state.role = "owner"
  state.company = "org_2"
  view.rerender(settings())
  expect(view.container.textContent).toBe("")
})
it("respeita a disponibilidade da cobrança e limita as configurações aos gestores", () => {
  route("?aba=assinatura")
  const view = render(settings("owner", false))
  expect(screen.queryByText("Dados de cobrança")).toBeNull()
  expect(screen.queryByRole("link", { name: /assinatura/i })).toBeNull()
  state.role = "viewer"
  view.rerender(settings("viewer"))
  expect(view.container.textContent).toBe("")
})
it.each(["ml_connected=1", "ml_error=denied"])(
  "mostra o retorno do Mercado Livre em Integração (%s)",
  (result) => {
    route("?aba=custos&" + result)
    const view = render(settings())
    expect(screen.getByText("Conta de vendedor")).toBeTruthy()
    fireEvent.click(screen.getByRole("link", { name: "Custos" }))
    view.rerender(settings())
    expect(location.search).toBe("?aba=custos")
    expect(screen.queryByText("Conta de vendedor")).toBeNull()
    expect(screen.getByLabelText(/Embalagem por unidade/)).toBeTruthy()
  },
)
it("mantém custos, convite e avisos em edição ao mudar de seção", () => {
  route("?aba=custos")
  const view = render(settings())
  function open(name: string) {
    fireEvent.click(screen.getByRole("link", { name }))
    view.rerender(settings())
  }
  fireEvent.change(screen.getByLabelText(/Embalagem por unidade/), { target: { value: "1,77" } })
  open("Equipe")
  fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "convite@example.com" } })
  open("Avisos")
  fireEvent.click(screen.getByRole("checkbox", { name: "6 dias" }))
  open("Minha conta")
  open("Custos")
  expect(screen.getByDisplayValue("1,77")).toBeTruthy()
  open("Equipe")
  expect(screen.getByDisplayValue("convite@example.com")).toBeTruthy()
  open("Avisos")
  expect(screen.getByRole("checkbox", { name: "6 dias", checked: true })).toBeTruthy()
})
