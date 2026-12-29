// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createElement as h } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { currentGuideId, matchesGuide, visibleGuides } from "@/components/onboarding/guide-catalog"
import { ModuleGuide } from "@/components/onboarding/module-guide"
import { routes } from "@/lib/tenant/navigation"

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
