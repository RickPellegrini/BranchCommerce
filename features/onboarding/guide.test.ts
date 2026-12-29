// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createElement as h, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { currentGuideId, matchesGuide, visibleGuides } from "@/components/onboarding/guide-catalog"
import { ModuleGuide } from "@/components/onboarding/module-guide"
import { routes } from "@/lib/tenant/navigation"
import { sidebarExplanation, sidebarSteps } from "@/components/onboarding/sidebar-guide"
import { moduleId, sidebarItems, startSidebarTour } from "@/components/workspace/sidebar-items"

const stock = "Buscar produto, SKU ou anúncio"
function dashboard(org: string, user = "user", page = "stock", allowed = ["stock", "queue"]) {
  return h(
    "div",
    { className: "bc-app" },
    h(
      "header",
      { className: "bc-header" },
      h("div", {}, org),
      h("div", {}, h(ModuleGuide, { page, organizationId: org, userId: user, allowed })),
    ),
    h(
      "main",
      { className: "bc-content" },
      h("input", { "aria-label": stock }),
      h("select", { "aria-label": "Filtrar saldos" }),
    ),
  )
}

function Sidebar({
  page = "home",
  opened = false,
  org = "sidebar",
}: {
  page?: string
  opened?: boolean
  org?: string
}) {
  const [menuOpen, onMenuChange] = useState(opened)
  const links = [
    ["home", "Início"],
    ["stock", "Estoque"],
    ["billing", "Minha assinatura"],
    ["finance-summary", "Resultado e custos"],
    ["finance-payables", "Contas a pagar"],
    ["finance-cash", "Caixa"],
    ["finance-dre", "DRE"],
    ["settings", "Configurações"],
  ]
  return h(
    "div",
    { className: "bc-app" },
    h(
      "aside",
      { className: "bc-sidebar", "data-open": menuOpen },
      h("button", { onClick: () => startSidebarTour(org) }, "Tour"),
      ...links.map(([id, name]) =>
        h(
          "a",
          { href: "#", key: id, "data-tour-module": id, hidden: !menuOpen || id === "stock" },
          name,
        ),
      ),
    ),
    h(
      "header",
      { className: "bc-header" },
      h("div", {}, org),
      h(
        "div",
        {},
        h(ModuleGuide, {
          organizationId: org,
          userId: "user",
          page,
          allowed: ["home", "stock", "finance", "settings"],
          menuOpen,
          onMenuChange,
        }),
      ),
    ),
    h("main", { className: "bc-content" }, h("div", { className: "ha-top" }, "Agenda")),
  )
}

describe("Catálogo da central de ajuda", () => {
  it("mantém um guia por destino, incluindo as abas financeiras e os atalhos", () => {
    const guides = visibleGuides([...Object.keys(routes), "billing"])
    expect(guides).toHaveLength(20)
    expect(new Set(guides.map((item) => item.route)).size).toBe(guides.length)
    for (const item of guides) {
      for (const [selector] of item.steps)
        expect(() => document.querySelector(selector)).not.toThrow()
    }
    for (const route of Object.keys(routes))
      expect(guides.some((item) => item.id === currentGuideId(route))).toBe(true)
    expect(currentGuideId("finance", "payables")).toBe("finance.payables")
    expect(currentGuideId("finance", "unexpected")).toBe("finance.summary")
    expect(visibleGuides(["finance.dre"]).map((item) => item.title)).toEqual(["DRE"])
    expect(visibleGuides(["finance"])).toHaveLength(4)
  })
  it("tem explicações para todos os módulos e adapta a orientação ao perfil", () => {
    const ids = [...sidebarItems.map(moduleId), "branchhunter", "billing", "settings", "download"]
    const text = ids.map((id) => sidebarExplanation(id))
    expect(text.every(Boolean)).toBe(true)
    expect(new Set(text).size).toBe(ids.length)
    expect(sidebarExplanation("purchases", "Conferir compras")).not.toEqual(
      sidebarExplanation("purchases"),
    )
    expect(sidebarExplanation("reimbursements", "Meus reembolsos")).toContain("você pagou")
    expect(sidebarExplanation("constructor")).toBe("")
    const settings = (allowed: string[]) => visibleGuides(["settings", ...allowed])[0].steps
    expect(settings([]).some(([selector]) => selector.includes("assinatura"))).toBe(false)
    expect(settings(["billing"]).some(([selector]) => selector.includes("assinatura"))).toBe(true)
  })
  it("limita os resultados ao perfil e pesquisa as perguntas sem acentos", () => {
    const guides = visibleGuides(["calculator", "branchhunter", "unknown"])
    expect(guides.map((item) => item.id)).toEqual(["branchhunter"])
    expect(matchesGuide(guides[0], "  extensao  ANALISE ")).toBe(true)
    expect(matchesGuide(guides[0], "Cartões")).toBe(false)
    expect(visibleGuides([])).toEqual([])
    const home = visibleGuides(["home", "finance"]).find((item) => item.id === "home")!
    expect(matchesGuide(home, "Full")).toBe(false)
    expect(matchesGuide(home, "vencimento")).toBe(true)
  })
})

describe("Guia interativo por módulo", () => {
  beforeEach(() => {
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
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    })
    vi.spyOn(window, "scrollTo").mockImplementation(() => {})
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(25, 35, 240, 36),
    )
  })
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    vi.restoreAllMocks()
  })
  it("oferece o tour uma vez por empresa, usuário e módulo, mesmo se pular", async () => {
    const mounted = render(dashboard("primeira"))
    fireEvent.click(await screen.findByText("Pular"))
    mounted.rerender(dashboard("segunda"))
    expect(await screen.findByText("Pular")).toBeTruthy()
    mounted.rerender(dashboard("primeira"))
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    expect(screen.queryByText("Pular")).toBeNull()
    mounted.rerender(dashboard("primeira", "outra"))
    expect(await screen.findByText("Pular")).toBeTruthy()
    mounted.rerender(dashboard("primeira", "user", "queue"))
    expect(await screen.findByText("Pular")).toBeTruthy()
  })
  it("destaca controles reais, pula os ausentes e só informa a conclusão ao terminar", async () => {
    const finish = vi.fn()
    window.addEventListener("branch:tour-complete", finish)
    const mounted = render(dashboard("minha-loja"))
    fireEvent.click(await screen.findByText("Ver tour"))
    expect(screen.getByText("Localize o produto")).toBeTruthy()
    expect(screen.getByLabelText(stock).scrollIntoView).toHaveBeenCalled()
    expect(screen.getByText("1 de 3")).toBeTruthy()
    fireEvent.click(screen.getByText("Avançar"))
    expect(screen.getByText("Confira o saldo livre")).toBeTruthy()
    fireEvent.click(screen.getByText("Voltar"))
    fireEvent.click(screen.getByText("Pular tour"))
    expect(finish).not.toHaveBeenCalled()
    fireEvent(window, new CustomEvent("branch:start-tour", { detail: { organizationId: "outra" } }))
    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent(window, new CustomEvent("branch:start-tour"))
    fireEvent.click(screen.getByText("Avançar"))
    fireEvent.click(screen.getByText("Avançar"))
    fireEvent.click(screen.getByText("Concluir"))
    expect(finish).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ detail: { organizationId: "minha-loja", page: "stock" } }),
    )
    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent(window, new CustomEvent("branch:start-tour"))
    mounted.rerender(dashboard("outra-loja"))
    expect(screen.queryByRole("dialog")).toBeNull()
    window.removeEventListener("branch:tour-complete", finish)
  })
  it("permite reabrir, pesquisar e navegar sem mostrar módulos sem permissão", async () => {
    const mounted = render(dashboard("buscar"))
    fireEvent.click(await screen.findByText("Pular"))
    fireEvent.click(screen.getByRole("button", { name: "Central de ajuda" }))
    expect(screen.queryByText("Minha assinatura")).toBeNull()
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "pendencias" } })
    expect(screen.getByText("1 resultado")).toBeTruthy()
    fireEvent.click(screen.getByText("Pendências"))
    expect(screen.getByRole("link").getAttribute("href")).toBe("/pendencias")
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "inexistente" } })
    expect(screen.getByText(/Nenhum guia/)).toBeTruthy()
    fireEvent.click(screen.getByText("Ver tour"))
    expect(screen.getByText("Localize o produto")).toBeTruthy()
    mounted.rerender(dashboard("buscar", "user", "stock", ["queue"]))
    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent(window, new CustomEvent("branch:start-tour"))
    expect(screen.queryByRole("dialog")).toBeNull()
    mounted.rerender(dashboard("buscar", "user", "stock", []))
    expect(screen.queryByRole("button")).toBeNull()
  })
  it("abre o painel pelo link do checklist uma única vez e preserva o restante da URL", async () => {
    const original = location.href
    try {
      history.replaceState({ scope: 1 }, "", "/dashboard?other=ok&tour=1#agenda")
      render(dashboard("vinda-do-checklist", "user", "home", ["home"]))
      expect(await screen.findByText("Pular tour")).toBeTruthy()
      expect(location.pathname + location.search + location.hash).toBe("/dashboard?other=ok#agenda")
      expect(history.state).toEqual({ scope: 1 })
    } finally {
      history.replaceState(null, "", original)
    }
  })
  it("abre o menu real, percorre os módulos visíveis e preserva o contexto ao sair", async () => {
    const finish = vi.fn()
    window.addEventListener("branch:tour-complete", finish)
    try {
      render(h(Sidebar, { page: "settings", org: "empresa" }))
      const sidebar = screen.getByRole("complementary")
      const trigger = screen.getByText("Tour")
      trigger.focus()
      act(() => startSidebarTour("outra"))
      expect(screen.queryByRole("dialog")).toBeNull()
      fireEvent.click(trigger)
      expect(sidebar.dataset.open).toBe("true")
      expect(screen.getByRole("dialog", { name: "Início" })).toBeTruthy()
      expect(screen.getByText("1 de 6")).toBeTruthy()
      const options = screen.getAllByRole("option").map((o) => o.textContent)
      expect(options).toEqual([
        "1. Início",
        "2. Resultado e custos",
        "3. Contas a pagar",
        "4. Caixa",
        "5. DRE",
        "6. Configurações",
      ])
      expect(sidebarSteps(sidebar, visibleGuides(["finance.dre"])).map((step) => step[1])).toEqual([
        "DRE",
      ])
      fireEvent.click(screen.getByText("Avançar"))
      expect(screen.getByText(sidebarExplanation("finance-summary"))).toBeTruthy()
      fireEvent.change(screen.getByRole("combobox"), { target: { value: "4" } })
      expect(screen.getByText(sidebarExplanation("finance-dre"))).toBeTruthy()
      fireEvent.click(screen.getByText("Voltar"))
      expect(screen.getByText(sidebarExplanation("finance-cash"))).toBeTruthy()
      fireEvent.click(screen.getByText("Pular tour"))
      expect(sidebar.dataset.open).toBe("false")
      expect(document.activeElement).toBe(trigger)
      expect(finish).not.toHaveBeenCalled()
      fireEvent.click(screen.getByLabelText("Central de ajuda"))
      fireEvent.click(screen.getByRole("button", { name: "Tour do menu" }))
      fireEvent.change(screen.getByRole("combobox"), { target: { value: "5" } })
      fireEvent.click(screen.getByText("Concluir"))
      expect(screen.queryByRole("dialog")).toBeNull()
      expect(sidebar.dataset.open).toBe("false")
      expect(finish).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ detail: { organizationId: "empresa", page: "home" } }),
      )
    } finally {
      window.removeEventListener("branch:tour-complete", finish)
    }
  })
  it("inicia pela barra lateral no checklist e mantém o menu já aberto ao cancelar", () => {
    render(h(Sidebar, { opened: true, org: "inicio-checklist" }))
    fireEvent(window, new CustomEvent("branch:start-tour"))
    expect(screen.getByText(sidebarExplanation("home"))).toBeTruthy()
    fireEvent(screen.getByRole("dialog"), new Event("cancel"))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByRole("complementary").dataset.open).toBe("true")
    fireEvent.click(screen.getByLabelText("Central de ajuda"))
    fireEvent.click(screen.getByRole("button", { name: "Ver tour" }))
    expect(screen.getByText("Comece pela agenda")).toBeTruthy()
  })
  it("o link de primeiro acesso abre o tour lateral sem redirecionar para os módulos", async () => {
    const original = location.href
    try {
      history.replaceState(null, "", "/dashboard?tour=1&loja=a")
      render(h(Sidebar, { org: "url-menu" }))
      expect(await screen.findByText(sidebarExplanation("home"))).toBeTruthy()
      expect(location.pathname + location.search).toBe("/dashboard?loja=a")
    } finally {
      history.replaceState(null, "", original)
    }
  })
  it("funciona mesmo com o armazenamento bloqueado", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked")
    })
    const mounted = render(dashboard("anonima"))
    fireEvent.click(await screen.findByText("Pular"))
    mounted.unmount()
    render(dashboard("anonima"))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Central de ajuda" })).toBeTruthy(),
    )
    expect(screen.queryByText("Pular")).toBeNull()
  })
})
