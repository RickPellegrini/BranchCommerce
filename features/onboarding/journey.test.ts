// @vitest-environment jsdom
import { createElement, type ComponentProps } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import type { Id } from "@/convex/_generated/dataModel"
import { Journey } from "@/components/onboarding/journey"
import {
  dateWindow,
  dateSuggestions,
  journeySteps,
  materialLink,
  mentorContact,
} from "@/components/onboarding/journey-steps"

const api = vi.hoisted(() => ({ mine: vi.fn(), update: vi.fn() }))
type Ref = Parameters<typeof getFunctionName>[0]
vi.mock("convex/react", () => ({
  useQuery: (ref: Ref, args: unknown) => {
    expect(getFunctionName(ref)).toBe("onboarding:mine")
    return api.mine(args)
  },
  useMutation: (ref: Ref) => {
    expect(getFunctionName(ref)).toBe("onboarding:update")
    return api.update
  },
}))
const organizationId = "org-abc" as Id<"organizations">
const hunter = {
  plan: "hunter",
  name: "Teste",
  active: true,
  experience: "",
  budget: "",
  goal: "",
  requestedDate: "",
  startsAt: null,
  until: null,
  whatsapp: null,
  materialUrl: null,
  done: [],
  skipped: [],
  collapsed: false,
}
const dashboard = { ...hunter, plan: "gestao" }
const student = { ...hunter, plan: "mentoria", active: false }
const show = (placement: ComponentProps<typeof Journey>["placement"] = "home") =>
  createElement(Journey, { organizationId, placement })
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const href = (name: string) => screen.getByRole("link", { name }).getAttribute("href")
const click = (name: string | RegExp) => fireEvent.click(button(name))
const openSteps = () => click(/Ver todas as etapas/)
const choose = (name: RegExp) => {
  if (!screen.queryByRole("group", { name: "Etapas" })) openSteps()
  click(name)
  expect(screen.queryByRole("group", { name: "Etapas" })).toBeNull()
}
const saved = async (change: Record<string, unknown>) => {
  await waitFor(() => expect(screen.getByRole("region").getAttribute("aria-busy")).toBe("false"))
  expect(api.update).toHaveBeenLastCalledWith({ organizationId, ...change })
}
beforeEach(() => {
  api.update.mockResolvedValue(null)
  api.mine.mockReturnValue(hunter)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe("Primeiros passos por empresa e plano", () => {
  it("oculta a jornada sem acesso, durante a consulta e na assinatura sem mentoria", () => {
    api.mine
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce(null)
      .mockReturnValueOnce({ ...hunter, active: false })
    const view = render(show())
    expect(api.mine).toHaveBeenCalledWith({ organizationId })
    expect(view.container.childElementCount).toBe(0)
    for (const page of ["home", "hunter", "subscription"] as const) {
      view.rerender(show(page))
      expect(view.container.childElementCount).toBe(0)
    }
  })
  it("oferece instalação manual e confere o vínculo com a empresa sem confirmação fictícia", async () => {
    render(show("hunter"))
    expect(href("Baixar extensão")).toMatch(/^\/api\/branch-hunter\/download\?v=/)
    click("Marcar como concluída")
    await saved({ step: "extension", action: "done" })
    choose(/Conecte sua conta/)
    expect(href("Conectar Mercado Livre")).toBe("/api/ml/connect?organizationId=org-abc")
    expect(screen.queryByText("Marcar como concluída")).toBeNull()
    expect(screen.queryByText("Pular etapa")).toBeNull()
  })
  it("prioriza a conexão no telefone e explica como retomar a instalação no computador", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    const view = render(show("hunter"))
    expect(href("Conectar Mercado Livre")).toBe("/api/ml/connect?organizationId=org-abc")
    expect(screen.queryByRole("link", { name: "Baixar extensão" })).toBeNull()
    expect(screen.getByText(/Conecte a loja pelo celular/)).toBeTruthy()
    api.mine.mockReturnValue({ ...hunter, done: ["connect"] })
    view.rerender(show("hunter"))
    expect(screen.getByRole("heading", { name: "Continue no computador" })).toBeTruthy()
    expect(screen.queryByRole("link", { name: "Baixar extensão" })).toBeNull()
    expect(button("Já instalei a extensão")).toBeTruthy()
  })
  it("mostra a tarefa atual antes da lista e abre Anúncios direto na revisão de custos", () => {
    api.mine.mockReturnValue({ ...dashboard, done: ["connect", "sync"] })
    render(show())
    expect(screen.queryByRole("group", { name: "Etapas" })).toBeNull()
    expect(button(/Ver todas as etapas/).getAttribute("aria-expanded")).toBe("false")
    expect(href("Ver anúncios")).toBe("/mercado-livre?tab=listings")
    choose(/estoque inicial/)
    expect(document.activeElement?.textContent).toBe("Confira o estoque inicial")
    expect(api.update).not.toHaveBeenCalled()
  })
  it("permite pular e retomar custos, conta a etapa uma vez e mantém a simulação", async () => {
    const data = { ...hunter, done: ["extension", "connect"] }
    api.mine.mockReturnValue(data)
    const view = render(show("hunter"))
    click("Pular etapa")
    await saved({ step: "costs", action: "skip" })
    api.mine.mockReturnValue({ ...data, skipped: ["costs"] })
    view.rerender(show("hunter"))
    expect(screen.getByText("75%")).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Faça sua primeira simulação" })).toBeTruthy()
    expect(href("Abrir Mercado Livre")).toBe("https://www.mercadolivre.com.br/")
    choose(/Informe o custo/)
    click("Retomar etapa")
    await saved({ step: "costs", action: "undo" })
  })
  it("leva aos módulos da Gestão e abre o tour no próprio painel", async () => {
    api.mine.mockReturnValue({ ...dashboard, done: ["connect"] })
    render(show())
    expect(screen.getByText("1 de 8 etapas")).toBeTruthy()
    expect(href("Abrir Mercado Livre na Branch")).toBe("/mercado-livre")
    click("Marcar como concluída")
    await saved({ step: "sync", action: "done" })
    choose(/estoque inicial/)
    expect(href("Conferir estoque")).toBe("/estoque")
    choose(/contas e cartões/)
    expect(href("Abrir cartões e faturas")).toBe("/cartoes")
    const start = vi.fn()
    window.addEventListener("branch:start-tour", start, { once: true })
    choose(/Conheça o menu lateral/)
    click("Iniciar tour")
    expect(start).toHaveBeenCalledOnce()
  })
  it("persiste a escolha ao recolher e permite reabrir nas configurações depois de concluir", async () => {
    api.mine.mockReturnValue(dashboard)
    const view = render(show())
    click("Recolher")
    await saved({ collapsed: true })
    api.mine.mockReturnValue({ ...dashboard, collapsed: true })
    view.rerender(show())
    expect(screen.queryByRole("group", { name: "Etapas" })).toBeNull()
    click("Continuar")
    await saved({ collapsed: false })
    api.mine.mockReturnValue({ ...dashboard, done: journeySteps.gestao.map((s) => s.id) })
    view.rerender(show())
    expect(screen.queryByRole("region")).toBeNull()
    view.rerender(show("settings"))
    click("Rever guia")
    await saved({ collapsed: false })
    choose(/Conheça o menu lateral/)
    expect(href("Iniciar tour")).toBe("/dashboard?tour=1")
  })
  it("não vaza detalhes do servidor e permite tentar novamente", async () => {
    api.update.mockRejectedValueOnce(new Error("privado"))
    render(show("hunter"))
    click("Marcar como concluída")
    expect((await screen.findByRole("alert")).textContent).toContain("tente novamente")
    expect(screen.queryByText(/privado/)).toBeNull()
    click("Marcar como concluída")
    await saved({ step: "extension", action: "done" })
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

describe("Mentoria Seller Growth", () => {
  it("recebe os objetivos e a experiência mesmo sem capital informado", async () => {
    api.mine.mockReturnValue(student)
    render(show("subscription"))
    choose(/Conte sobre/)
    const field = screen.getByLabelText(/Experiência/)
    expect(field.getAttribute("maxlength")).toBe("100")
    expect(screen.getByLabelText(/gostaria/).getAttribute("maxlength")).toBe("500")
    expect(screen.getByLabelText(/Capital/).hasAttribute("required")).toBe(false)
    fireEvent.change(field, { target: { value: " Iniciando " } })
    fireEvent.change(screen.getByLabelText(/gostaria/), { target: { value: " Primeira venda " } })
    click("Salvar respostas")
    await saved({ profile: { experience: "Iniciando", goal: "Primeira venda", budget: "" } })
  })
  it("abre no agendamento, mantém a data e o rascunho ao alternar etapas e descarta ao trocar de empresa", () => {
    api.mine.mockReturnValue(student)
    const view = render(show("subscription"))
    expect(screen.getByRole("heading", { name: "Vamos marcar a primeira aula?" })).toBeTruthy()
    const { min, max } = dateWindow(Date.now())
    const dateInput = () => screen.getByLabelText(/Data de preferência/) as HTMLInputElement
    expect(dateInput().value).toBe(min)
    fireEvent.change(dateInput(), { target: { value: max } })
    choose(/Conte sobre/)
    fireEvent.change(screen.getByLabelText(/gostaria/), {
      target: { value: "Vender pelo catálogo" },
    })
    fireEvent.change(screen.getByLabelText(/Capital/), { target: { value: "R$ 1.200" } })
    click("Sugerir data")
    expect(dateInput().value).toBe(max)
    choose(/Conte sobre/)
    expect(screen.getByDisplayValue("Vender pelo catálogo")).toBeTruthy()
    expect(screen.getByDisplayValue("R$ 1.200")).toBeTruthy()
    view.rerender(
      createElement(Journey, {
        organizationId: "org-nova" as Id<"organizations">,
        placement: "subscription",
      }),
    )
    expect(dateInput().value).toBe(min)
    choose(/Conte sobre/)
    expect(screen.queryByDisplayValue("Vender pelo catálogo")).toBeNull()
    expect(screen.queryByDisplayValue("R$ 1.200")).toBeNull()
    expect(api.update).not.toHaveBeenCalled()
  })
  it("sugere cinco dias dentro do período, inclusive na virada do ano, e só solicita após a confirmação", async () => {
    const range = { min: "2026-12-29", max: "2027-06-26" }
    expect(dateSuggestions(range, "").map((d) => d.value)).toEqual([
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ])
    expect(dateSuggestions(range, range.max).at(-1)?.value).toBe(range.max)
    api.mine.mockReturnValue(student)
    render(show("subscription"))
    const dates = dateSuggestions(dateWindow(Date.now()), "")
    expect(button(dates[0].label).getAttribute("aria-pressed")).toBe("true")
    click(dates[4].label)
    expect(button(dates[4].label).getAttribute("aria-pressed")).toBe("true")
    expect(screen.getByDisplayValue(dates[4].value)).toBeTruthy()
    expect(api.update).not.toHaveBeenCalled()
    click("Solicitar data")
    await saved({ requestedDate: dates[4].value })
  })
  it("usa amanhã a 180 dias no fuso de São Paulo, inclusive na virada do ano", () => {
    expect(dateWindow(Date.parse("2027-01-01T02:59:00Z"))).toEqual({
      min: "2027-01-01",
      max: "2027-06-29",
    })
    expect(dateWindow(Date.parse("2027-01-01T03:00:00Z"))).toEqual({
      min: "2027-01-02",
      max: "2027-06-30",
    })
  })
  it("solicita uma data, permite alterá-la e aguarda confirmação antes de contar a etapa", async () => {
    const data = { ...student, done: ["profile"] }
    const { min, max } = dateWindow(Date.now())
    api.mine.mockReturnValue(data)
    const view = render(show("subscription"))
    const date = screen.getByLabelText(/Data de preferência/)
    expect(date.getAttribute("min")).toBe(min)
    expect(date.getAttribute("max")).toBe(max)
    expect(screen.queryByText("Marcar como concluída")).toBeNull()
    fireEvent.change(date, { target: { value: min } })
    click("Solicitar data")
    await saved({ requestedDate: min })
    api.mine.mockReturnValue({ ...data, requestedDate: min })
    view.rerender(show("subscription"))
    expect(screen.getByText("1 de 6 etapas")).toBeTruthy()
    expect(screen.getByRole("status").textContent).toContain("Aguardando confirmação")
    click("Alterar solicitação")
    fireEvent.change(screen.getByLabelText(/Data de preferência/), { target: { value: max } })
    click("Atualizar solicitação")
    await saved({ requestedDate: max })
    api.mine.mockReturnValue({
      ...data,
      requestedDate: max,
      startsAt: Date.parse("2027-01-02T03:00:00Z"),
    })
    view.rerender(show("subscription"))
    expect(screen.getByText("2 de 6 etapas")).toBeTruthy()
    expect(screen.getByRole("status").textContent).toContain("02/01/2027")
    choose(/Combine o primeiro encontro/)
    expect(screen.queryByLabelText(/Data de preferência/)).toBeNull()
    expect(screen.queryByText("Alterar solicitação")).toBeNull()
  })
  it("mostra a programação e o contato antes do início, mantendo materiais e ferramentas protegidos", () => {
    api.mine.mockReturnValue({ ...student, materialUrl: "https://example.com/arquivo" })
    render(show("subscription"))
    openSteps()
    expect(button(/Acesse os materiais/).hasAttribute("disabled")).toBe(true)
    expect(button(/Prepare as ferramentas/).hasAttribute("disabled")).toBe(true)
    expect(screen.queryByText("Abrir materiais")).toBeNull()
    choose(/Fale com a equipe/)
    expect(href("Enviar e-mail")).toMatch(/^mailto:/)
    choose(/Conheça as seis aulas/)
    expect(screen.getAllByRole("listitem")).toHaveLength(6)
    expect(screen.getByText(/Mês 3 · Aula 5/)).toBeTruthy()
    expect(screen.getByText(/Fornecedores e importação/)).toBeTruthy()
  })
  it("usa material HTTPS e contato configurado durante a mentoria", () => {
    api.mine.mockReturnValue({
      ...student,
      active: true,
      whatsapp: "5511999999999",
      materialUrl: "https://example.com/arquivo",
    })
    render(show())
    choose(/Acesse os materiais/)
    expect(href("Abrir materiais")).toBe("https://example.com/arquivo")
    expect(href("Abrir WhatsApp")).toMatch(/^https:\/\/wa.me\/5511999999999\?text=/)
  })
  it("oferece o guia e um contato quando o material está ausente ou inseguro", () => {
    expect(materialLink("https://foo:bar@example.com")).toBeNull()
    expect(materialLink("http://example.com")).toBeNull()
    expect(mentorContact("5511999999999/example.com")).toMatch(/^mailto:/)
    api.mine.mockReturnValue({ ...student, active: true, materialUrl: "javascript:void(0)" })
    render(show())
    choose(/Acesse os materiais/)
    expect(screen.queryByText("Abrir materiais")).toBeNull()
    expect(screen.getByText("Guia para a primeira aula")).toBeTruthy()
    expect(href("Enviar e-mail")).toMatch(/^mailto:/)
  })
})
