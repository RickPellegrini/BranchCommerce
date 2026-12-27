// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Workspace } from "@/components/workspace/workspace"
import { dueHref } from "@/components/workspace/payable-notice"
import type { WorkspacePage } from "./navigation"

const session = vi.hoisted(() => ({ role: "owner", holder: false, reads: vi.fn() }))
vi.mock("@clerk/nextjs", () => ({ UserButton: () => null }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(location.search) }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => vi.fn(),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return
    const name = getFunctionName(ref)
    const organization = { _id: "company", name: "Empresa teste" }
    if (name === "organizations:getCurrent")
      return { organization, membership: { role: session.role } }
    if (name === "organizations:listMine") return [{ organization }]
    if (name === "ops:myReimbursements") return session.holder
    session.reads(name)
  },
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args !== "skip") session.reads(getFunctionName(ref))
    return { results: [] }
  },
}))
vi.mock("@/components/workspace/workspace-documents", () => ({}))
vi.mock("@/components/workspace/workspace-settings", () => ({}))
vi.mock("@/components/workspace/workspace-marketplace", () => ({}))
vi.mock("@/components/workspace/supply-workspace", () => ({}))
vi.mock("@/components/workspace/full-workspace", () => ({}))
vi.mock("@/components/workspace/ops-workspace", () => ({
  OpsBell: () => null,
  OpsOverview: () => null,
}))
vi.mock("@/components/workspace/cards-workspace", () => ({
  CardsWorkspace: ({ section }: { section: string }) => section,
}))
vi.mock("@/components/workspace/workspace-revenue", () => ({
  WorkspaceRevenue: ({ dre }: { dre: boolean }) => (dre ? "demonstrativo do mês" : "resumo mensal"),
}))
beforeEach(() => {
  session.role = "owner"
  session.holder = false
  session.reads.mockClear()
})
afterEach(cleanup)

const links = [
  ["Resultado e custos", "/financeiro"],
  ["Contas a pagar", "/financeiro?tab=payables"],
  ["Caixa", "/financeiro?tab=cash"],
  ["Cartões e faturas", "/cartoes"],
  ["Reembolsos", "/reembolsos"],
  ["DRE", "/financeiro?tab=dre"],
]
function page(url: string, module: WorkspacePage = "finance") {
  window.history.replaceState(null, "", url)
  return createElement(Workspace, { module })
}
const nav = () => screen.getByRole("navigation", { name: "Módulos" })
const current = () => within(nav()).getByRole("link", { current: "page" }).textContent

it.each(["owner", "admin", "finance"])(
  "agrupa os seis destinos financeiros sem repetir abas para %s",
  (role) => {
    session.role = role
    render(page("/financeiro"))
    const group = within(nav()).getByText("Financeiro").parentElement!
    expect(
      within(group)
        .getAllByRole("link")
        .map((a) => [a.textContent, a.getAttribute("href")]),
    ).toEqual(links)
    expect(current()).toBe("Resultado e custos")
    const main = screen.getByRole("main")
    expect(main.textContent).toContain("resumo mensal")
    expect(within(main).getByRole("heading", { level: 1 }).textContent).toBe(current())
    expect(main.querySelector('[role="tab"], .bc-finance-tabs')).toBeNull()
    expect(
      within(main).queryByRole("button", {
        name: /^(Resultado e custos|Contas a pagar|Movimentações de caixa|Caixa|DRE)$/,
      }),
    ).toBeNull()
    expect(session.reads).not.toHaveBeenCalledWith("finance:listWorkspaceTransactions")
  },
)

it("acompanha a URL, inclusive lembretes e links antigos, destacando só o destino aberto", () => {
  const view = render(page("/financeiro?tab=cash"))
  expect(current()).toBe("Caixa")
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(current())
  expect(session.reads).toHaveBeenCalledWith("finance:listWorkspaceTransactions")
  for (const [url, name, content] of [
    ["/financeiro?tab=dre", "DRE", "demonstrativo do mês"],
    ["/financeiro?tab=desconhecida", "Resultado e custos", "resumo mensal"],
  ]) {
    view.rerender(page(url))
    expect(current()).toBe(name)
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(name)
    expect(screen.getByRole("main").textContent).toContain(content)
  }
  view.rerender(page("/cartoes", "cards"))
  expect(current()).toBe("Cartões e faturas")
  view.rerender(page("/reembolsos", "reimbursements"))
  expect(current()).toBe("Reembolsos")
})

it("respeita os links do aviso de vencimentos e da fatura no mês selecionado", () => {
  const view = render(page(dueHref))
  expect(current()).toBe("Contas a pagar")
  expect(
    screen.getByRole("heading", { level: 1, name: "Vencimentos próximos e em atraso" }),
  ).toBeTruthy()
  expect(screen.getByRole("link", { name: "Ver por mês" }).getAttribute("href")).toBe(
    "/financeiro?tab=payables",
  )
  view.rerender(page("/financeiro?tab=payables&month=2026-11"))
  expect(current()).toBe("Contas a pagar")
  expect(screen.getByRole("heading", { level: 1, name: "Contas a pagar" })).toBeTruthy()
  expect(screen.getByLabelText<HTMLInputElement>("Mês de vencimento").value).toBe("2026-11")
  view.rerender(page("/financeiro?tab=payables&month=2026-12"))
  expect(screen.getByLabelText<HTMLInputElement>("Mês de vencimento").value).toBe("2026-12")
  expect(screen.getByRole("link", { name: /Atrasadas e próximos/ }).getAttribute("href")).toBe(
    dueHref,
  )
})

it("preserva o resumo do início mesmo quando recebe uma aba financeira", () => {
  render(page("/dashboard?tab=dre", "home"))
  expect(current()).toBe("Início")
  expect(screen.getByRole("main").textContent).toContain("resumo mensal")
  expect(screen.queryByText("demonstrativo do mês")).toBeNull()
})

it.each(["stock", "purchasing", "operator", "viewer"])(
  "não expõe o menu nem consulta dados financeiros ao abrir link direto como %s",
  (role) => {
    session.role = role
    render(page("/financeiro?tab=cash"))
    expect(within(nav()).queryByText("Financeiro")).toBeNull()
    expect(
      nav().querySelector('a[href^="/financeiro"],a[href="/cartoes"],a[href="/reembolsos"]'),
    ).toBeNull()
    expect(screen.getByText("Acesso restrito")).toBeTruthy()
    expect(session.reads).not.toHaveBeenCalled()
  },
)

it("mantém apenas os reembolsos pessoais de quem não gerencia o financeiro", () => {
  session.role = "stock"
  session.holder = true
  render(page("/reembolsos", "reimbursements"))
  expect(current()).toBe("Meus reembolsos")
  expect(nav().querySelector('a[href^="/financeiro"],a[href="/cartoes"]')).toBeNull()
  expect(session.reads).not.toHaveBeenCalled()
})

it("fecha o menu compacto ao escolher um destino financeiro", () => {
  render(page("/financeiro"))
  const menu = screen.getByRole("button", { name: "Menu de módulos" })
  fireEvent.click(menu)
  expect(menu.getAttribute("aria-expanded")).toBe("true")
  const link = within(nav()).getByRole("link", { name: "DRE" })
  link.addEventListener("click", (event) => event.preventDefault())
  fireEvent.click(link)
  expect(menu.getAttribute("aria-expanded")).toBe("false")
})
