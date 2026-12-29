// @vitest-environment jsdom
import { createElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { PracticeGate } from "@/components/billing/practice"

const state = vi.hoisted(() => ({
  permitted: true as boolean | undefined,
  forbidden: vi.fn(() => {
    throw new Error("O simulador tentou acessar um serviço real")
  }),
}))

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (getFunctionName(ref) !== "platformOrganizations:canPractice") return state.forbidden()
    expect(args).toEqual({})
    return state.permitted
  },
  useMutation: state.forbidden,
  useAction: state.forbidden,
  useConvex: state.forbidden,
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: state.forbidden,
  useClerk: state.forbidden,
  useAuth: state.forbidden,
}))

const route = "/admin/simulador"
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const click = (name: string | RegExp) => fireEvent.click(button(name))
const input = (name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } })
const panel = () => screen.getByRole("region", { name: "Primeiros passos" })
const settled = () => waitFor(() => expect(panel().getAttribute("aria-busy")).toBe("false"))
const access = (value: string) =>
  expect(screen.getByText("Acesso simulado · " + value)).toBeTruthy()
function internalLinks() {
  for (const a of document.querySelectorAll("a")) {
    expect(a.getAttribute("href")).toMatch(
      /^\/(?:admin\/assinaturas|onboarding\/(?:hunter|gestao)\.png)$/,
    )
  }
}
function register(plan: "Hunter" | "Gestão" | "Mentoria") {
  render(createElement(PracticeGate))
  click(plan)
  expect(button(plan).getAttribute("aria-pressed")).toBe("true")
  input("Nome da empresa", "Loja fictícia")
  input("Como podemos chamar você?", "Lia")
  input("Sua experiência no Mercado Livre", "Já fiz minhas primeiras vendas")
  click("Criar empresa e ver planos")
  expect(screen.getByText("Sua escolha").closest("section")?.textContent).toContain(plan)
  expect(button("Controles do teste").getAttribute("aria-expanded")).toBe("false")
  expect(screen.queryByRole("region", { name: "Controles da simulação" })).toBeNull()
  click("Controles do teste")
  expect(screen.getByText(/Loja fictícia ·/)).toBeTruthy()
  click("Controles do teste")
  access("Sem acesso")
  internalLinks()
}

beforeEach(() => {
  state.permitted = true
  window.history.replaceState(null, "", route)
  vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-28T15:00:00Z"))
  vi.stubGlobal("fetch", state.forbidden)
  vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(state.forbidden)
  vi.spyOn(window, "open").mockImplementation(state.forbidden)
  vi.spyOn(console, "error")
  window.addEventListener("beforeunload", state.forbidden)
})
afterEach(() => {
  try {
    internalLinks()
    expect(state.forbidden).not.toHaveBeenCalled()
    expect(window.location.pathname).toBe(route)
    expect(console.error).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener("beforeunload", state.forbidden)
    cleanup()
    window.history.replaceState(null, "", "/")
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  }
})

describe("Simulador interno de onboarding", () => {
  it("aguarda a verificação e não monta a experiência para usuários sem permissão", () => {
    state.permitted = undefined
    const view = render(createElement(PracticeGate))
    expect(screen.getByRole("status").textContent).toMatch(/Verificando/)
    expect(screen.queryByRole("button")).toBeNull()
    state.permitted = false
    view.rerender(createElement(PracticeGate))
    expect(screen.getByRole("alert").textContent).toMatch(/restrito/)
    expect(screen.queryByRole("button")).toBeNull()
  })
  it("Hunter mantém a recusa sem acesso, simula regularização, instalação, conexão e cálculo", async () => {
    register("Hunter")
    click("Assinar Hunter")
    expect(screen.getByText(/Compra de/).textContent).toMatch(/19,90/)
    access("Sem acesso")
    internalLinks()
    click("Recusar pagamento")
    expect(screen.getByText("Pagamento recusado. Nenhum acesso foi liberado.")).toBeTruthy()
    click("Controles do teste")
    fireEvent.click(screen.getByText(/Ver exemplos de e-mails/))
    expect(screen.getByText("Cliente · Pagamento recusado · Branch Hunter")).toBeTruthy()
    access("Sem acesso")
    expect(screen.queryByText("Abrir Hunter")).toBeNull()
    click("Simular regularização")
    access("Hunter")
    expect(screen.queryByText("Abrir painel")).toBeNull()
    click("Abrir Hunter")
    expect(panel().textContent).toContain("0 de 4 etapas")
    click("Baixar extensão")
    expect(screen.getByText(/receberia o arquivo/)).toBeTruthy()
    click("Concluir etapa no teste")
    click("Conectar Mercado Livre")
    expect(panel().textContent).toContain("2 de 4 etapas")
    click("Pular etapa")
    await settled()
    click("Abrir Mercado Livre")
    expect(screen.getByText(/compararia a margem/)).toBeTruthy()
    click("Concluir etapa no teste")
    expect(panel().textContent).toContain("100%")
    click("Minha assinatura")
    fireEvent.click(screen.getByText("Gerenciar renovação"))
    click("Cancelar renovação")
    access("Hunter")
    click("Controles do teste")
    click("Avançar até o fim")
    access("Sem acesso")
    fireEvent.click(screen.getByText("Comparar planos"))
    expect(button("Assinar Gestão")).toBeTruthy()
  })
  it("Gestão aguarda a análise, abre o painel, registra o tour e simula renovação, atraso e estorno", () => {
    register("Gestão")
    const choose = (area: HTMLElement, name: string | RegExp) =>
      fireEvent.click(within(area).getByRole("button", { name }))
    const nextAction = () => screen.getByRole("region", { name: "Próxima ação da simulação" })
    const simulate = (name: string) => {
      choose(screen.getByRole("banner"), "Controles do teste")
      choose(screen.getByRole("region", { name: "Controles da simulação" }), name)
    }
    click("Assinar Gestão")
    expect(screen.getByText(/Compra de/).textContent).toMatch(/59,90/)
    choose(nextAction(), "Colocar em análise")
    access("Sem acesso")
    expect(screen.queryByText("Abrir painel")).toBeNull()
    choose(nextAction(), "Aprovar pagamento")
    access("Hunter + Gestão")
    click("Abrir painel")
    expect(panel().textContent).toContain("0 de 8 etapas")
    choose(panel(), "Conectar Mercado Livre")
    choose(panel(), "Abrir Mercado Livre na Branch")
    click("Concluir etapa no teste")
    choose(panel(), /Ver todas as etapas/)
    choose(panel(), "Conheça o menu lateral")
    choose(panel(), "Iniciar tour")
    const tour = screen.getByRole("heading", { name: "Tour do menu lateral" }).closest("section")!
    const menu = within(tour).getByRole("group", { name: "Módulos de exemplo" })
    expect(menu.querySelectorAll("button")).toHaveLength(19)
    expect(menu.querySelector("a")).toBeNull()
    choose(tour, "Avançar")
    expect(within(menu).getByRole("button", { name: "Pendências", pressed: true })).toBeTruthy()
    choose(menu, "Cartões e faturas")
    expect(
      within(menu).getByRole("button", { name: "Cartões e faturas", pressed: true }),
    ).toBeTruthy()
    choose(tour, "Concluir etapa no teste")
    expect(panel().textContent).toContain("3 de 8 etapas")
    simulate("Simular renovação")
    expect(screen.getAllByText("Aprovado")).toHaveLength(2)
    simulate("Simular atraso")
    access("Sem acesso")
    choose(nextAction(), "Simular regularização")
    access("Hunter + Gestão")
    click("Abrir painel")
    expect(panel().textContent).toContain("3 de 8 etapas")
    simulate("Simular estorno")
    access("Sem acesso")
    expect(screen.getByText("Estornado")).toBeTruthy()
  })
  it("Mentoria exige pagamento, pedido de data, confirmação da equipe e início para liberar o material", async () => {
    register("Mentoria")
    fireEvent.click(screen.getByText("Tenho um cupom"))
    input(/Cupom de exemplo/, "invalido")
    click("Comprar mentoria")
    expect(screen.getByText(/Para simular o desconto/)).toBeTruthy()
    expect(screen.queryByText("Aprovar pagamento")).toBeNull()
    input(/Cupom de exemplo/, "teste10")
    click("Comprar mentoria")
    expect(screen.getByText(/Compra de/).textContent).toMatch(/675,00/)
    click("Recusar pagamento")
    access("Sem acesso")
    expect(screen.queryByText("Salvar respostas")).toBeNull()
    click("Comprar mentoria")
    click("Aprovar pagamento")
    access("Aguardando início")
    expect(screen.queryByText("Abrir painel")).toBeNull()
    click(/Ver todas as etapas/)
    expect(button(/Acesse os materiais/).hasAttribute("disabled")).toBe(true)
    click(/Conte sobre o seu negócio/)
    expect(screen.getByDisplayValue("Já fiz minhas primeiras vendas")).toBeTruthy()
    input(/gostaria de alcançar/, "Aprender sobre o catálogo")
    click("Salvar respostas")
    await settled()
    input("Data de preferência", "2027-01-12")
    click("Solicitar data")
    await settled()
    expect(screen.getByText(/Data solicitada/).textContent).toContain("12/01/2027")
    click("Confirmar data como equipe")
    access("Aguardando início")
    expect(screen.queryByText("Alterar solicitação")).toBeNull()
    click(/Ver todas as etapas/)
    expect(button(/Acesse os materiais/).hasAttribute("disabled")).toBe(true)
    click("Avançar até a primeira aula")
    access("Hunter + Gestão")
    expect(screen.getAllByText("12/04/2027").length).toBeGreaterThan(0)
    expect(screen.queryByText("Simular renovação")).toBeNull()
    click(/Acesse os materiais/)
    click("Abrir materiais de exemplo")
    expect(screen.getByText(/aluno recebe a planilha/)).toBeTruthy()
    click("Simular WhatsApp")
    expect(screen.getByText(/Nenhuma mensagem saiu/)).toBeTruthy()
    internalLinks()
    click("Controles do teste")
    click("Avançar até o fim")
    access("Sem acesso")
    expect(screen.queryByText("Abrir materiais de exemplo")).toBeNull()
  })
  it("preserva o cadastro ao mudar o destaque e só descarta o teste com confirmação", () => {
    render(createElement(PracticeGate))
    input("Nome da empresa", "Loja persistente")
    click("Gestão")
    expect(screen.getByDisplayValue("Loja persistente")).toBeTruthy()
    click("Criar empresa e ver planos")
    click("Assinar Gestão")
    expect(button("Aprovar pagamento")).toBeTruthy()
    expect(button("Controles do teste").getAttribute("aria-expanded")).toBe("false")
    click("Aprovar pagamento")
    access("Hunter + Gestão")
    expect(screen.queryByRole("button", { name: "Simular estorno" })).toBeNull()
    click("Hunter")
    click("Manter teste")
    access("Hunter + Gestão")
    expect(button("Gestão").getAttribute("aria-pressed")).toBe("true")
    click("Controles do teste")
    expect(button("Simular estorno")).toBeTruthy()
    click("Reiniciar")
    click("Manter teste")
    access("Hunter + Gestão")
    expect(screen.queryByRole("button", { name: "Simular estorno" })).toBeNull()
  })
  it("atalho de pagamento e reinício são locais e não carregam dados do plano anterior", () => {
    render(createElement(PracticeGate))
    click("Gestão")
    click("Entrar como pago")
    access("Hunter + Gestão")
    click("Conectar Mercado Livre")
    expect(panel().textContent).toContain("1 de 8 etapas")
    click("Controles do teste")
    click("Reiniciar")
    click("Descartar e recomeçar")
    expect(screen.queryByText(/Acesso simulado/)).toBeNull()
    click("Hunter")
    click("Entrar como pago")
    access("Hunter")
    expect(panel().textContent).toContain("0 de 4 etapas")
    click("Mentoria")
    click("Descartar e recomeçar")
    click("Entrar como pago")
    access("Aguardando início")
    click(/Ver todas as etapas/)
    expect(button(/Acesse os materiais/).hasAttribute("disabled")).toBe(true)
  })
})
