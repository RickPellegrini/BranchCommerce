// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, it, expect, vi } from "vitest"
import { getFunctionName } from "convex/server"
import { Workspace } from "@/components/workspace/workspace"

const state = vi.hoisted(() => {
  vi.stubEnv("NEXT_PUBLIC_BRANCH_BILLING_ENABLED", "true")
  return { role: "owner", hunter: true, gestao: false, queries: [] as string[] }
})
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }))
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }))
vi.mock("@clerk/nextjs", () => ({ UserButton: () => null }))
vi.mock("@/components/billing/subscription", () => ({
  Subscription: () => "Assinatura do responsável",
}))
vi.mock("@/components/workspace/integration-card", () => ({
  IntegrationCard: () => "Vincular vendedor",
}))
vi.mock("@/components/workspace/ops-workspace", () => ({
  OpsBell: () => "Fila de operações",
  OpsOverview: () => null,
}))
vi.mock("@/components/workspace/workspace-finance", () => ({
  WorkspaceFinance: () => "Dados financeiros",
}))
vi.mock("@/components/workspace/home-agenda", () => ({ HomeAgenda: () => "Agenda interna" }))
vi.mock("@/components/workspace/payable-notice", () => ({ PayableNotice: () => "Contas internas" }))
vi.mock("@/components/workspace/supply-workspace", () => ({
  SupplyWorkspace: () => "Dados de estoque",
}))
vi.mock("@/components/workspace/company-logo", () => ({ CompanyAvatar: () => null }))
vi.mock("@/components/workspace/workspace-documents", () => ({ WorkspaceDocuments: () => null }))
vi.mock("@/components/workspace/workspace-settings", () => ({
  WorkspaceSettings: () => null,
  Onboarding: () => null,
}))
vi.mock("@/components/workspace/workspace-marketplace", () => ({
  WorkspaceMarketplace: () => null,
}))
vi.mock("@/components/workspace/cards-workspace", () => ({ CardsWorkspace: () => null }))
vi.mock("@/components/workspace/full-workspace", () => ({ FullWorkspace: () => null }))
vi.mock("@/components/workspace/fiscal-workspace", () => ({ FiscalWorkspace: () => null }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => vi.fn().mockResolvedValue(undefined),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined
    const key = getFunctionName(ref)
    state.queries.push(key)
    const organization = { _id: "test", name: "Empresa" }
    if (key === "organizations:getCurrent")
      return {
        organization,
        membership: { role: state.role },
        access: { enforced: true, hunter: state.hunter, gestao: state.gestao },
      }
    if (key === "organizations:listMine") return [{ organization }]
    if (key === "onboarding:mine") return null
    if (!state.gestao) throw Error(`Unexpected request ${key}`)
    return null
  },
}))

beforeEach(() => {
  state.hunter = true
  state.gestao = false
  state.role = "owner"
  state.queries = []
})
afterEach(cleanup)

it("redireciona a interface de um link financeiro restrito para o Hunter sem montar consultas de gestão", () => {
  render(createElement(Workspace, { module: "finance" }))
  expect(screen.getByRole("heading", { name: "Branch Hunter" })).toBeTruthy()
  expect(document.body.textContent).toContain("Vincular vendedor")
  expect(screen.getByRole("link", { name: "Minha assinatura" }).getAttribute("href")).toBe(
    "/assinatura",
  )
  expect(document.body.textContent).not.toContain("Dados financeiros")
  expect(document.body.textContent).not.toContain("Contas internas")
  expect(document.body.textContent).not.toContain("Fila de operações")
  expect(screen.queryByText("Estoque")).toBeNull()
  expect([...new Set(state.queries)]).toEqual([
    "organizations:getCurrent",
    "organizations:listMine",
    "onboarding:mine",
  ])
})

it("remove dados e links de gestão em tempo real quando a empresa perde o acesso", () => {
  state.gestao = true
  const view = render(createElement(Workspace, { module: "home" }))
  expect(document.body.textContent).toContain("Dados financeiros")
  expect(document.body.textContent).toContain("Agenda interna")
  state.gestao = false
  state.hunter = false
  view.rerender(createElement(Workspace, { module: "home" }))
  expect(document.body.textContent).toContain("Assinatura do responsável")
  expect(document.body.textContent).not.toContain("Dados financeiros")
  expect(document.body.textContent).not.toContain("Agenda interna")
  expect(document.body.textContent).not.toContain("Baixar extensão")
})

it("não mostra assinatura, dados ou calculadora ao estoquista sem gestão", () => {
  state.role = "stock"
  render(createElement(Workspace, { module: "home" }))
  expect(screen.getByRole("heading", { name: "Acesso restrito" })).toBeTruthy()
  expect(screen.queryByText("Minha assinatura")).toBeNull()
  expect(document.body.textContent).not.toContain("Dados de estoque")
  expect(document.body.textContent).not.toContain("Baixar extensão")
  expect(document.body.textContent).not.toContain("Agenda interna")
})

it("preserva a tela do estoquista com gestão e bloqueia a rota de contratação", () => {
  state.role = "stock"
  state.gestao = true
  const view = render(createElement(Workspace, { module: "stock" }))
  expect(document.body.textContent).toContain("Dados de estoque")
  expect(screen.queryByText("Minha assinatura")).toBeNull()
  expect(document.body.textContent).not.toContain("Dados financeiros")
  view.rerender(createElement(Workspace, { module: "home", subscriptionPage: true }))
  expect(screen.getByRole("heading", { name: "Acesso restrito" })).toBeTruthy()
  expect(document.body.textContent).not.toContain("Assinatura do responsável")
})

it("mantém cada seção financeira no tour e deixa os ajustes sem o aviso de contas", () => {
  state.gestao = true
  const view = render(createElement(Workspace, { module: "settings" }))
  const modules = () =>
    Array.from(view.container.querySelectorAll("[data-tour-module]"), (e) =>
      e.getAttribute("data-tour-module"),
    )
  expect(modules().filter((key) => key?.startsWith("finance-"))).toEqual([
    "finance-summary",
    "finance-payables",
    "finance-cash",
    "finance-dre",
  ])
  expect(modules()).toContain("billing")
  expect(modules()).toContain("settings")
  expect(document.body.textContent).not.toContain("Contas internas")
  view.rerender(createElement(Workspace, { module: "stock" }))
  expect(document.body.textContent).toContain("Contas internas")
  state.role = "stock"
  view.rerender(createElement(Workspace, { module: "stock" }))
  expect(modules()).toContain("stock")
  expect(modules()).not.toContain("billing")
  expect(modules()).not.toContain("settings")
  expect(modules().some((key) => key?.startsWith("finance-"))).toBe(false)
})
