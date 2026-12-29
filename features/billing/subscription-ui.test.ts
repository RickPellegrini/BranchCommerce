// @vitest-environment jsdom
import { createElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import type { Id } from "@/convex/_generated/dataModel"
import { billingNavigation } from "@/components/billing/navigation"
import { checkoutLink } from "@/components/billing/checkout"
import { Subscription } from "@/components/billing/subscription"
import { PlatformBilling } from "@/components/billing/platform-billing"
import { businessDate, DAY, dateAt, totals, type Company } from "@/components/billing/overview"

const hooks = vi.hoisted(() => ({
  verified: true,
  mine: {} as Record<string, unknown>,
  overview: {} as Record<string, unknown>,
  checkout: vi.fn(),
  cancel: vi.fn(),
  trial: vi.fn(),
  confirm: vi.fn(),
  activate: vi.fn(),
  grant: vi.fn(),
  schedule: vi.fn(),
  coupon: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => ({
  UserButton: () => null,
  useUser: () => ({
    user: {
      primaryEmailAddress: { verification: { status: hooks.verified ? "verified" : "unverified" } },
    },
  }),
}))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useAction: (ref: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(ref)) {
      case "billing:checkout":
        return hooks.checkout
      case "billing:cancel":
        return hooks.cancel
      case "verifiedIdentity:confirm":
        return hooks.confirm
      default:
        throw Error("Unexpected action")
    }
  },
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "billing:mine" ? hooks.mine : hooks.overview,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(ref)) {
      case "platformOrganizations:activateOwner":
        return hooks.activate
      case "billing:schedule":
        return hooks.schedule
      case "billing:grant":
        return hooks.grant
      case "billing:startTrial":
        return hooks.trial
      case "billing:coupon":
        return hooks.coupon
      default:
        throw Error("Unexpected mutation")
    }
  },
}))

const organizationId = "org-test" as Id<"organizations">
const company: Company = {
  organizationId,
  name: "Loja Teste",
  status: "none",
  plan: null,
  startsAt: null,
  until: null,
  amountCents: null,
  renewing: false,
  grantedUntil: null,
}
const shop = () => render(createElement(Subscription, { organizationId, name: company.name }))
const manager = async () => {
  render(createElement(PlatformBilling))
  await screen.findByText("Assinaturas da plataforma")
  fireEvent.click(screen.getByRole("button", { name: "Gerenciar Loja Teste" }))
}
beforeEach(() => {
  hooks.verified = true
  hooks.activate.mockResolvedValue(true)
  hooks.confirm.mockResolvedValue(true)
  hooks.cancel.mockResolvedValue(true)
  hooks.checkout.mockRejectedValue(new Error("private details"))
  hooks.mine = {
    ...company,
    canManage: true,
    ready: true,
    hunter: false,
    gestao: false,
    enforced: true,
    payments: [],
    checkoutUrl: null,
    blocked: false,
  }
  hooks.overview = { companies: [company], coupons: [], payments: [], partial: false }
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe("Navegação de assinatura", () => {
  it("mantém a navegação normal sem cobranças e nunca abre gestão por ausência de resposta", () => {
    expect(billingNavigation("owner", undefined, false, false)).toMatchObject({
      dashboard: true,
      hunter: true,
      owner: false,
      billing: false,
    })
    expect(
      billingNavigation("owner", { enforced: false, hunter: true, gestao: true }, true, false),
    ).toMatchObject({ dashboard: true, owner: false, billing: false })
    expect(billingNavigation("owner", undefined, true, false)).toMatchObject({
      dashboard: false,
      hunter: false,
      billing: true,
    })
  })
  it("separa Hunter, Gestão e proprietário sem substituir a permissão individual", () => {
    const hunter = { enforced: true, hunter: true, gestao: false }
    expect(billingNavigation("owner", hunter, true, false)).toMatchObject({
      dashboard: false,
      hunter: true,
      owner: true,
      billing: false,
    })
    expect(billingNavigation("admin", hunter, true, true)).toMatchObject({
      billing: false,
      restricted: true,
    })
    expect(billingNavigation("operator", hunter, true, false)).toMatchObject({
      hunter: true,
      owner: false,
    })
    expect(billingNavigation("stock", hunter, true, false)).toMatchObject({
      dashboard: false,
      hunter: false,
      billing: false,
    })
    expect(billingNavigation("finance", { ...hunter, gestao: true }, true, false)).toMatchObject({
      dashboard: true,
      hunter: false,
      owner: false,
    })
  })
  it("não expõe a cobrança ao membro sem acesso", () => {
    hooks.mine.canManage = false
    hooks.mine.payments = [
      { paymentId: "privado", at: Date.now(), amountCents: 1990, status: "approved" },
    ]
    shop()
    expect(screen.queryByText("privado")).toBeNull()
    expect(screen.queryByRole("button")).toBeNull()
  })
})

describe("Checkout", () => {
  it("confere o host exato inclusive ao retomar", () => {
    for (const input of ["https://mercadopago.com.br/f", "https://www.mercadopago.com.br/f"])
      expect(checkoutLink(input)).toBe(input)
    for (const bad of [
      "http://www.mercadopago.com.br",
      "https://mercadopago.com.br.evil.test",
      "javascript:alert(1)",
      "https://user@mercadopago.com.br",
      "https://mercadopago.com.br:9000/",
      "//www.mercadopago.com.br",
      "",
    ])
      expect(checkoutLink(bad)).toBeNull()
  })
  it.each([
    ["Assinar Hunter", "hunter"],
    ["Assinar Gestão", "gestao"],
    ["Comprar mentoria", "mentoria"],
  ])(
    "envia apenas o plano de %s sem preço do navegador e restringe cupons",
    async (label, plan) => {
      shop()
      expect(screen.getByText(/19,90/)).toBeTruthy()
      expect(screen.getByText(/59,90/)).toBeTruthy()
      expect(screen.getByText(/750,00/)).toBeTruthy()
      fireEvent.change(screen.getByLabelText(/Cupom da mentoria/), {
        target: { value: " valor_10 " },
      })
      fireEvent.click(screen.getByRole("button", { name: label }))
      expect(hooks.checkout).toHaveBeenCalledExactlyOnceWith({
        organizationId,
        plan,
        ...(plan === "mentoria" ? { coupon: "VALOR_10" } : {}),
      })
      expect(screen.getAllByRole("button").every((b) => (b as HTMLButtonElement).disabled)).toBe(
        true,
      )
      expect((await screen.findByRole("alert")).textContent).not.toContain("private details")
    },
  )
  it("exige e-mail verificado", () => {
    hooks.verified = false
    hooks.mine.trialAvailable = true
    shop()
    fireEvent.click(screen.getByText("Iniciar avaliação gratuita"))
    expect(hooks.confirm).not.toHaveBeenCalled()
    expect(hooks.trial).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText("Assinar Hunter"))
    expect(hooks.checkout).not.toHaveBeenCalled()
    expect(screen.getByRole("alert").textContent).toContain("e-mail")
  })
  it("desabilita o fluxo quando o provedor não está disponível", () => {
    hooks.mine.ready = false
    shop()
    fireEvent.click(screen.getByText("Comprar mentoria"))
    expect(hooks.checkout).not.toHaveBeenCalled()
    expect(screen.getByRole("status").textContent).toContain("indisponível")
  })
  it.each(["review", "granted", "scheduled", "internal", "disabled", "late", "active", "pending"])(
    "impede nova compra durante %s",
    (status) => {
      Object.assign(hooks.mine, { status, blocked: true, plan: "gestao" })
      shop()
      expect(screen.queryByRole("button", { name: /Assinar|Comprar/ })).toBeNull()
    },
  )
  it("ignora parâmetros de retorno, permite retomar o pagamento e aguarda aprovação", () => {
    window.history.replaceState(null, "", "/assinatura?status=approved&company=other")
    Object.assign(hooks.mine, {
      blocked: true,
      status: "pending",
      plan: "mentoria",
      checkoutUrl: "https://www.mercadopago.com.br/checkout",
    })
    shop()
    expect(screen.getByText("Pagamento pendente")).toBeTruthy()
    expect(screen.getByRole("link").getAttribute("href")).toEqual(hooks.mine.checkoutUrl)
    expect(hooks.checkout).not.toHaveBeenCalled()
    window.history.replaceState(null, "", "/")
  })
  it("oculta a sessão recusada e uma URL inválida sem expor dados do provedor", () => {
    Object.assign(hooks.mine, {
      status: "review",
      plan: "mentoria",
      checkoutUrl: "https://evil.test",
    })
    shop()
    expect(screen.queryByRole("link")).toBeNull()
  })
  it("mostra a mentoria paga antes do agendamento sem renovar automaticamente", () => {
    Object.assign(hooks.mine, {
      status: "scheduled",
      plan: "mentoria",
      amountCents: 75000,
      blocked: true,
    })
    shop()
    expect(screen.getByText(/Combine com a equipe/)).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })
  it("pede confirmação para cancelar e envia somente a empresa ativa", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true)
    Object.assign(hooks.mine, {
      status: "active",
      plan: "gestao",
      blocked: true,
      renewing: true,
      gestao: true,
      hunter: true,
    })
    shop()
    const manage = screen.getByText("Gerenciar renovação")
    expect(manage.closest("details")?.open).toBe(false)
    fireEvent.click(manage)
    const stop = screen.getByText("Cancelar renovação")
    fireEvent.click(stop)
    expect(hooks.cancel).not.toHaveBeenCalled()
    fireEvent.click(stop)
    expect(confirm).toHaveBeenCalledTimes(2)
    await screen.findByText(/Renovação cancelada/)
    expect(hooks.cancel).toHaveBeenCalledExactlyOnceWith({ organizationId })
  })
  it("espera acabar o período pago para trocar de plano", () => {
    Object.assign(hooks.mine, {
      status: "cancelled",
      plan: "hunter",
      blocked: true,
      until: Date.now() + DAY,
      hunter: true,
    })
    const view = shop()
    expect(screen.queryByText("Assinar Gestão")).toBeNull()
    expect(screen.getByText("Abrir Hunter")).toBeTruthy()
    Object.assign(hooks.mine, { blocked: false, until: Date.now() - DAY, hunter: false })
    view.rerender(createElement(Subscription, { organizationId, name: company.name }))
    expect(screen.getByText("Assinar Gestão")).toBeTruthy()
  })
})

describe("Painel da plataforma", () => {
  it("projeta apenas receita mensal renovável, sem somar mentoria, concessões ou pagamentos em atraso", () => {
    const now = Date.now()
    const active: Company = {
      ...company,
      status: "active",
      plan: "hunter",
      renewing: true,
      amountCents: 1990,
      until: now + DAY,
    }
    expect(
      totals(
        [
          active,
          { ...active, plan: "gestao", amountCents: 5990 },
          { ...active, plan: "mentoria", amountCents: 75000, renewing: false },
          { ...active, status: "late" },
          { ...active, status: "granted" },
          { ...active, status: "cancelled" },
          { ...active, until: now - 1 },
        ],
        now,
      ),
    ).toEqual({
      mrr: 7980,
      arr: 95760,
      hunter: 1,
      gestao: 1,
      mentoring: 1,
      ending: 1,
      late: 1,
      cancelled: 1,
    })
  })
  it("usa o início e o fim do dia da empresa em São Paulo", () => {
    expect(new Date(dateAt("2027-01-20")).toISOString()).toBe("2027-01-20T03:00:00.000Z")
    expect(new Date(dateAt("2027-01-20", true)).toISOString()).toBe("2027-01-21T02:59:59.999Z")
    expect(businessDate(Date.parse("2027-01-20T01:00:00Z"))).toBe("2027-01-19")
  })
  it("não carrega dados de empresas quando a verificação falha", async () => {
    hooks.activate.mockRejectedValueOnce(Error("DENIED"))
    render(createElement(PlatformBilling))
    expect((await screen.findByRole("alert")).textContent).toContain("identidade")
    expect(screen.queryByText("Loja Teste")).toBeNull()
  })
  it("exige motivo para acesso temporário e confirma datas", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true)
    hooks.overview.partial = true
    await manager()
    expect(screen.getByText(/Visão parcial/)).toBeTruthy()
    const date = businessDate(Date.now() + DAY)
    fireEvent.change(screen.getByLabelText("Último dia de acesso"), { target: { value: date } })
    fireEvent.change(screen.getByLabelText("Motivo para o histórico"), {
      target: { value: "    " },
    })
    fireEvent.click(screen.getByText("Conceder acesso"))
    expect(hooks.grant).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText("Motivo para o histórico"), {
      target: { value: "Teste piloto" },
    })
    fireEvent.click(screen.getByText("Conceder acesso"))
    await waitFor(() =>
      expect(hooks.grant).toHaveBeenCalledExactlyOnceWith({
        organizationId,
        plan: "hunter",
        reason: "Teste piloto",
        until: dateAt(date, true),
      }),
    )
  })
  it("agenda uma mentoria paga sem gerar cobrança", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true)
    hooks.overview.companies = [{ ...company, plan: "mentoria", status: "scheduled" }]
    await manager()
    const date = businessDate(Date.now() + DAY)
    fireEvent.change(screen.getByLabelText("Início combinado"), { target: { value: date } })
    fireEvent.click(screen.getByText("Confirmar início"))
    await waitFor(() =>
      expect(hooks.schedule).toHaveBeenCalledExactlyOnceWith({
        organizationId,
        startsAt: dateAt(date),
      }),
    )
    expect(hooks.checkout).not.toHaveBeenCalled()
  })
  it("desativa um cupom sem alterar contratos", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true)
    hooks.overview.coupons = [{ code: "AULA", percent: 10, until: Date.now() + DAY }]
    render(createElement(PlatformBilling))
    fireEvent.click(await screen.findByText("Desativar"))
    await screen.findByText("Cupom desativado.")
    expect(hooks.coupon).toHaveBeenCalledExactlyOnceWith({ code: "AULA", percent: 10, until: 0 })
    expect(hooks.cancel).not.toHaveBeenCalled()
  })
})

it("mostra a opção de avaliação apenas quando o servidor permite e não inicia pagamento", async () => {
  const view = shop()
  expect(screen.queryByText("Iniciar avaliação gratuita")).toBeNull()
  hooks.mine.trialAvailable = true
  view.rerender(createElement(Subscription, { organizationId, name: company.name }))
  fireEvent.click(screen.getByText("Iniciar avaliação gratuita"))
  expect(hooks.confirm).toHaveBeenCalledExactlyOnceWith({})
  expect(hooks.trial).not.toHaveBeenCalled()
  await waitFor(() => expect(hooks.trial).toHaveBeenCalledExactlyOnceWith({ organizationId }))
  expect(hooks.checkout).not.toHaveBeenCalled()
})
it.each(["recusa", "erro"])(
  "não ativa a avaliação em caso de %s na confirmação do e-mail e permite tentar de novo",
  async (reason) => {
    if (reason === "recusa") hooks.confirm.mockResolvedValueOnce(false)
    else hooks.confirm.mockRejectedValueOnce(new Error("private details"))
    hooks.mine.trialAvailable = true
    shop()
    fireEvent.click(screen.getByText("Iniciar avaliação gratuita"))
    expect(hooks.confirm).toHaveBeenCalledExactlyOnceWith({})
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain("confirmar seu e-mail")
    expect(alert.textContent).not.toContain("private details")
    expect(hooks.trial).not.toHaveBeenCalled()
    expect(hooks.checkout).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText("Iniciar avaliação gratuita"))
    await waitFor(() => expect(hooks.trial).toHaveBeenCalledExactlyOnceWith({ organizationId }))
  },
)
it("não ativa uma avaliação se sair da empresa durante a confirmação", async () => {
  hooks.mine.trialAvailable = true
  const view = shop()
  fireEvent.click(screen.getByText("Iniciar avaliação gratuita"))
  view.unmount()
  await hooks.confirm.mock.results[0].value
  await Promise.resolve()
  expect(hooks.trial).not.toHaveBeenCalled()
})
it("destaca o plano vindo do cadastro e mostra as duas telas locais sem abrir checkout", () => {
  hooks.mine.selected = "mentoria"
  shop()
  expect(screen.getByText("Sua escolha").closest("section")?.textContent).toContain("Seller Growth")
  const compare = screen.getByText("Comparar planos")
  expect(compare.closest("details")?.open).toBe(false)
  expect(screen.getByText("Assinar Hunter").closest("details")).toBe(compare.closest("details"))
  expect(screen.getByText("Comprar mentoria").closest("details")).toBeNull()
  fireEvent.click(compare)
  expect(compare.closest("details")?.open).toBe(true)
  expect(screen.getByAltText(/Ampliar calculadora/).getAttribute("src")).toBe(
    "/onboarding/hunter.png",
  )
  expect(screen.getByAltText(/Ampliar painel/).getAttribute("src")).toBe("/onboarding/gestao.png")
  expect(hooks.checkout).not.toHaveBeenCalled()
})

describe("Primeiro acesso e comunicação da cobrança", () => {
  const step = () =>
    document.querySelector('.bc-access-progress [aria-current="step"]')?.textContent
  it.each([
    ["hunter", "Assinar Hunter"],
    ["gestao", "Assinar Gestão"],
    ["mentoria", "Comprar mentoria"],
  ])("exibe %s primeiro, com as condições antes do botão", (key, label) => {
    hooks.mine.selected = key
    shop()
    const card = document.querySelector(".bc-billing-plan")!
    const conditions = card.querySelector(".bc-plan-hint")!
    const cta = screen.getByRole("button", { name: label })
    expect(card.contains(cta)).toBe(true)
    expect(conditions.compareDocumentPosition(cta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    if (key === "mentoria") {
      expect(conditions.textContent).toMatch(/data combinada.*sem renovação/)
      fireEvent.click(screen.getByText("Tenho um cupom"))
      expect(screen.getByLabelText(/Cupom da mentoria/).closest("details")?.open).toBe(true)
    } else {
      expect(conditions.textContent).toMatch(/mesmo e-mail.*Chrome do computador/)
      expect(card.textContent).toContain("Renovação mensal automática")
    }
    expect(step()).toBe("Plano")
    expect(hooks.checkout).not.toHaveBeenCalled()
  })
  it("permite contratar outra opção só depois de comparar e clicar no plano", async () => {
    hooks.mine.selected = "mentoria"
    shop()
    fireEvent.click(screen.getByText("Comparar planos"))
    expect(hooks.checkout).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Assinar Gestão" }))
    await screen.findByRole("alert")
    expect(hooks.checkout).toHaveBeenCalledExactlyOnceWith({ organizationId, plan: "gestao" })
  })
  it("separa espera, aprovação e renovação sem reiniciar o guia", () => {
    const receipt = { paymentId: "exemplo", status: "approved", at: Date.now(), amountCents: 1990 }
    Object.assign(hooks.mine, { blocked: true, status: "pending", plan: "hunter", renewing: true })
    const view = shop()
    const refresh = () =>
      view.rerender(createElement(Subscription, { organizationId, name: company.name }))
    expect(step()).toBe("Pagamento")
    expect(screen.getByText(/Se já pagou/).closest("section")?.dataset.tone).toBe("waiting")
    expect(screen.queryByRole("link")).toBeNull()
    Object.assign(hooks.mine, { status: "active", hunter: true, payments: [receipt] })
    refresh()
    expect(step()).toBe("Primeiro uso")
    expect(screen.getByRole("link", { name: "Abrir Hunter" }).getAttribute("href")).toBe(
      "/branch-hunter",
    )
    expect(screen.getByText("Histórico de pagamentos").closest("details")?.open).toBe(false)
    hooks.mine.payments = [{ ...receipt, paymentId: "nova" }, receipt]
    refresh()
    expect(step()).toBeUndefined()
    expect(screen.getAllByText("Aprovado")).toHaveLength(2)
  })
  it("mantém a nova compra pendente mesmo quando há uma recusa anterior no histórico", () => {
    Object.assign(hooks.mine, {
      blocked: true,
      status: "pending",
      plan: "mentoria",
      payments: [{ paymentId: "anterior", status: "rejected", at: Date.now(), amountCents: 75000 }],
    })
    shop()
    expect(step()).toBe("Pagamento")
    expect(screen.getByText(/Se já pagou/).closest("section")?.dataset.tone).toBe("waiting")
    expect(screen.queryByText("Último pagamento recusado")).toBeNull()
    expect(screen.getByText("Recusado").closest("details")).toBeTruthy()
    expect(screen.queryByText("Comprar mentoria")).toBeNull()
  })
  it("realça a recusa sem criar uma segunda assinatura nem liberar acesso", () => {
    Object.assign(hooks.mine, {
      blocked: true,
      status: "late",
      plan: "gestao",
      renewing: true,
      payments: [{ paymentId: "recusa", status: "rejected", at: Date.now(), amountCents: 5990 }],
    })
    shop()
    expect(step()).toBe("Pagamento")
    expect(screen.getByText("Último pagamento recusado").closest("section")?.dataset.tone).toBe(
      "error",
    )
    expect(screen.queryByRole("link")).toBeNull()
    expect(screen.queryByText("Assinar Gestão")).toBeNull()
  })
  it("mantém o agendamento acima dos dados da compra de mentoria", () => {
    Object.assign(hooks.mine, {
      blocked: true,
      status: "scheduled",
      plan: "mentoria",
      amountCents: 75000,
    })
    render(
      createElement(
        Subscription,
        { organizationId, name: company.name },
        createElement("div", null, "Agenda do aluno"),
      ),
    )
    expect(step()).toBe("Primeiro uso")
    const agenda = screen.getByText("Agenda do aluno")
    const details = screen.getByText("Resumo da compra")
    expect(agenda.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(details.closest("details")?.open).toBe(false)
    expect(screen.queryByRole("link")).toBeNull()
  })
})
