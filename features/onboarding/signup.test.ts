// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, render, screen, fireEvent } from "@testing-library/react"
import { afterEach, beforeEach, vi, expect, it } from "vitest"
import { getFunctionName } from "convex/server"
import type { Id } from "@/convex/_generated/dataModel"
import { Onboarding, PracticeSignup } from "@/components/workspace/workspace-settings"
import { AuthShell } from "@/components/workspace/auth-shell"
import { Subscription } from "@/components/billing/subscription"
import { rememberPlan, clearIntent, planIntent } from "@/components/onboarding/intent"
import { AccessProgress } from "@/components/onboarding/access-progress"
import { ProgressListener } from "@/components/onboarding/progress-listener"
const state = vi.hoisted(() => ({
  verified: true,
  plan: "gestao",
  connectedHook: vi.fn(),
  checkout: vi.fn(),
  confirm: vi.fn(),
  create: vi.fn(),
  openUserProfile: vi.fn(),
  visit: vi.fn(),
  update: vi.fn(),
}))
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => {
    state.connectedHook()
    return {
      isLoaded: true,
      user: {
        firstName: "Ana",
        primaryEmailAddress: {
          verification: { status: state.verified ? "verified" : "unverified" },
        },
      },
    }
  },
  useClerk: () => {
    state.connectedHook()
    return { openUserProfile: state.openUserProfile }
  },
}))
vi.mock("convex/react", () => ({
  useAction: (ref: Parameters<typeof getFunctionName>[0]) => {
    state.connectedHook()
    if (getFunctionName(ref) === "billing:checkout") return state.checkout
    if (getFunctionName(ref) === "billing:cancel") return vi.fn()
    expect(getFunctionName(ref)).toBe("verifiedIdentity:confirm")
    return state.confirm
  },
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => {
    state.connectedHook()
    if (getFunctionName(ref) === "billing:mine")
      return {
        status: "none",
        plan: null,
        canManage: true,
        ready: true,
        blocked: false,
        renewing: false,
        payments: [],
      }
    return getFunctionName(ref) === "onboarding:mine" ? { plan: state.plan } : []
  },
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => {
    state.connectedHook()
    return {
      "organizations:createOwned": state.create,
      "onboarding:visit": state.visit,
      "onboarding:update": state.update,
    }[getFunctionName(ref)]
  },
}))
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_BRANCH_BILLING_ENABLED", "true")
  state.verified = true
  state.plan = "gestao"
  state.checkout.mockRejectedValue(Error("local"))
  state.confirm.mockResolvedValue(true)
  state.create.mockRejectedValue(Error("private"))
  state.visit.mockResolvedValue(undefined)
  state.update.mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  clearIntent()
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  window.history.replaceState(null, "", "/")
})
function go(url: string) {
  window.history.replaceState(null, "", url)
}
it.each([
  ["/sign-up", "plano", "hunter"],
  ["/sign-up", "plan", "gestao"],
  ["/sign-up", "plano", "mentoria"],
  ["/sign-in", "plan", "hunter"],
  ["/sign-in", "plano", "gestao"],
  ["/sign-in", "plan", "mentoria"],
])("preserva %s?%s=%s no fluxo do Clerk", (route, key, plan) => {
  go(route + "?" + key + "=" + plan + "&utm_source=site")
  render(createElement(AuthShell, null, "Entrar"))
  go("/dashboard")
  expect(planIntent()).toBe(plan)
})
it("troca o destaque na mesma rota e não prolonga a preferência em retornos sem plano", () => {
  vi.useFakeTimers()
  go("/sign-up?plano=hunter")
  const view = render(createElement(AuthShell, null, "Entrar"))
  go("/sign-up?plan=mentoria")
  view.rerender(createElement(AuthShell, null, "Entrar"))
  go("/sign-up/verify-email-address")
  vi.advanceTimersByTime(3599999)
  view.rerender(createElement(AuthShell, null, "Entrar"))
  go("/dashboard")
  expect(planIntent()).toBe("mentoria")
  vi.advanceTimersByTime(1)
  expect(planIntent()).toBeUndefined()
})
it.each([
  "plano=admin",
  "plan=Gestao",
  "plan=",
  "plano",
  "plano=hunter%20",
  "plano=gestao&plan=hunter",
  "plan=hunter&plan=hunter",
  "plano=hunter&plano=mentoria",
  "plan=hunter&plano=",
  "switch_account=1",
])("não reutiliza a escolha anterior diante de %s", (query) => {
  go("/sign-up?plano=hunter")
  rememberPlan()
  go("/sign-in?" + query)
  expect(planIntent()).toBeUndefined()
  rememberPlan()
  go("/dashboard")
  expect(planIntent()).toBeUndefined()
})
it("rejeita armazenamento corrompido, data inválida e preferência futura", () => {
  const now = Date.now()
  for (const raw of [
    "{",
    "null",
    JSON.stringify({ plan: "admin", at: now }),
    ...[null, now + 60000, now - 3600000, String(now), now - 0.5].map((at) =>
      JSON.stringify({ plan: "hunter", at }),
    ),
  ]) {
    sessionStorage.setItem("branch:plan:v1", raw)
    expect(planIntent()).toBeUndefined()
  }
})
it("atualiza o plano no cadastro sem perder os dados digitados ao trocar o link", async () => {
  go("/dashboard?plano=hunter")
  const view = render(createElement(Onboarding))
  expect(screen.getByText("Branch Hunter")).toBeTruthy()
  fireEvent.change(screen.getByLabelText("Nome da empresa"), { target: { value: "Loja" } })
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "Vou começar do zero" } })
  go("/dashboard?plan=gestao")
  view.rerender(createElement(Onboarding))
  expect(screen.getByText("Branch Gestão")).toBeTruthy()
  expect(screen.queryByText("Branch Hunter")).toBeNull()
  fireEvent.click(screen.getByText("Criar empresa e ver planos"))
  expect(await screen.findByText(/Não foi possível criar/)).toBeTruthy()
  expect(state.create).toHaveBeenCalledExactlyOnceWith({
    name: "Loja",
    profile: { name: "Ana", experience: "Vou começar do zero", selected: "gestao" },
  })
  expect(state.checkout).not.toHaveBeenCalled()
})

it("não grava a preferência se a hora de validade acabar durante o cadastro", async () => {
  const now = Date.now()
  const clock = vi.spyOn(Date, "now").mockReturnValue(now)
  try {
    go("/sign-up?plano=hunter")
    rememberPlan()
    go("/dashboard")
    render(createElement(Onboarding))
    expect(screen.getByText("Branch Hunter")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Nome da empresa"), { target: { value: "Loja" } })
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Vou começar do zero" } })
    clock.mockReturnValue(now + 3600000)
    fireEvent.click(screen.getByText("Criar empresa e ver planos"))
    expect(await screen.findByText(/Não foi possível criar/)).toBeTruthy()
    expect(state.create).toHaveBeenCalledExactlyOnceWith({
      name: "Loja",
      profile: { name: "Ana", experience: "Vou começar do zero", selected: undefined },
    })
  } finally {
    clock.mockRestore()
  }
})

it("atualiza o destaque da assinatura ao navegar sem recarregar e rejeita planos ambíguos", () => {
  const props = { organizationId: "org" as Id<"organizations">, name: "Loja" }
  go("/assinatura?plan=hunter")
  const view = render(createElement(Subscription, props))
  const choice = () => screen.getByText("Sua escolha").closest("section")?.textContent
  expect(choice()).toContain("Branch Hunter")
  go("/assinatura?plano=mentoria")
  view.rerender(createElement(Subscription, props))
  expect(choice()).toContain("Mentoria Seller Growth")
  go("/assinatura?plan=gestao&plano=mentoria")
  view.rerender(createElement(Subscription, props))
  expect(screen.queryByText("Sua escolha")).toBeNull()
  expect(state.checkout).not.toHaveBeenCalled()
})

it("mostra o plano do link sem cobrar e usa exclusivamente o plano escolhido no checkout", async () => {
  const organizationId = "org" as Id<"organizations">
  go("/sign-up?plano=hunter")
  rememberPlan()
  go("/assinatura?plan=mentoria&price=1&coupon=XYZ")
  render(createElement(Subscription, { organizationId, name: "Loja" }))
  expect(screen.getByText("Sua escolha").closest("section")?.textContent).toContain(
    "Mentoria Seller Growth",
  )
  expect(state.checkout).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText(/Comparar planos/))
  expect(state.checkout).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Assinar Gestão" }))
  expect(await screen.findByText(/Não foi possível abrir o Mercado Pago/)).toBeTruthy()
  expect(state.checkout).toHaveBeenCalledExactlyOnceWith({ organizationId, plan: "gestao" })
})
it("mantém a escolha explícita mesmo quando a aba recusa o armazenamento", () => {
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error("disabled")
  })
  try {
    go("/sign-in?plan=gestao")
    rememberPlan()
    expect(planIntent()).toBe("gestao")
    go("/dashboard")
    expect(planIntent()).toBeUndefined()
  } finally {
    blocked.mockRestore()
  }
})
it("usa o perfil sem pedir cartão ou CNPJ e trata erros sem revelar dados", async () => {
  window.history.replaceState(null, "", "/sign-up?plano=mentoria")
  rememberPlan()
  window.history.replaceState(null, "", "/dashboard")
  render(createElement(Onboarding))
  expect(screen.getByDisplayValue("Ana")).toBeTruthy()
  fireEvent.change(screen.getByLabelText("Nome da empresa"), { target: { value: " Loja " } })
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "Vou começar do zero" } })
  fireEvent.click(screen.getByText("Criar empresa e ver planos"))
  expect(await screen.findByText(/Não foi possível criar/)).toBeTruthy()
  expect(state.confirm).toHaveBeenCalledWith({})
  expect(state.confirm).toHaveBeenCalledBefore(state.create)
  expect(state.create).toHaveBeenCalledWith({
    name: "Loja",
    profile: { name: "Ana", experience: "Vou começar do zero", selected: "mentoria" },
  })
  expect(document.body.textContent).not.toContain("private")
})
it("bloqueia o cadastro se o servidor não confirmar o e-mail e permite tentar de novo", async () => {
  state.confirm.mockResolvedValueOnce(false)
  render(createElement(Onboarding))
  fireEvent.change(screen.getByLabelText("Nome da empresa"), { target: { value: "Loja" } })
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "Vou começar do zero" } })
  fireEvent.click(screen.getByText("Criar empresa e ver planos"))
  expect(await screen.findByText(/Não foi possível confirmar seu e-mail/)).toBeTruthy()
  expect(state.confirm).toHaveBeenCalledWith({})
  expect(state.create).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText("Criar empresa e ver planos"))
  expect(await screen.findByText(/Não foi possível criar/)).toBeTruthy()
  expect(state.confirm).toHaveBeenCalledTimes(2)
  expect(state.create).toHaveBeenCalledOnce()
})
it("permite concluir a verificação antes de criar empresa", () => {
  state.verified = false
  render(createElement(Onboarding))
  fireEvent.click(screen.getByText("Verificar e-mail"))
  expect(state.openUserProfile).toHaveBeenCalledOnce()
  expect((screen.getByText("Criar empresa e ver planos") as HTMLButtonElement).disabled).toBe(true)
})
it.each(["gestao", "hunter", "mentoria"])(
  "respeita empresa e plano ao concluir o tour em %s",
  (plan) => {
    state.plan = plan
    const org = "a" as Id<"organizations">
    render(
      createElement(ProgressListener, {
        organizationId: org,
        product: true,
        dashboard: plan !== "hunter",
      }),
    )
    for (const organizationId of ["b", "a", "a"])
      window.dispatchEvent(
        new CustomEvent("branch:tour-complete", { detail: { organizationId, page: "home" } }),
      )
    expect(state.visit).toHaveBeenCalledWith({ organizationId: org, product: true })
    expect(state.update).toHaveBeenCalledTimes(plan === "gestao" ? 1 : 0)
    if (plan === "gestao")
      expect(state.update).toHaveBeenCalledWith({
        organizationId: org,
        step: "tour",
        action: "done",
      })
  },
)

it("simula o cadastro no mesmo formulário sem Clerk, Convex ou alteração da preferência de compra", async () => {
  go("/sign-up?plano=hunter")
  rememberPlan()
  go("/admin/simulador")
  const onCreated = vi.fn()
  state.verified = false
  render(createElement(PracticeSignup, { initialName: "Loja de exemplo", onCreated }))
  expect(screen.queryByRole("link")).toBeNull()
  expect(screen.getByDisplayValue("Ana")).toBeTruthy()
  expect(screen.getByDisplayValue("Loja de exemplo")).toBeTruthy()
  expect(screen.getByDisplayValue("Vou começar do zero")).toBeTruthy()
  const submit = screen.getByText("Criar empresa e ver planos") as HTMLButtonElement
  expect(submit.disabled).toBe(false)
  fireEvent.change(screen.getByLabelText("Nome da empresa"), { target: { value: "  " } })
  expect(submit.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText("Nome da empresa"), { target: { value: " Loja B " } })
  fireEvent.change(screen.getByLabelText("Como podemos chamar você?"), {
    target: { value: " Lu " },
  })
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "Vendo com frequência" } })
  fireEvent.click(submit)
  expect(await screen.findByText("Criar empresa e ver planos")).toBeTruthy()
  expect(onCreated).toHaveBeenCalledExactlyOnceWith({
    name: "Loja B",
    person: "Lu",
    experience: "Vendo com frequência",
  })
  expect(state.connectedHook).not.toHaveBeenCalled()
  expect(state.confirm).not.toHaveBeenCalled()
  expect(state.create).not.toHaveBeenCalled()
  expect(window.location.pathname).toBe("/admin/simulador")
  expect(planIntent()).toBe("hunter")
})

it.each([
  ["signup", "Cadastro", 0],
  ["plan", "Plano", 1],
  ["payment", "Pagamento", 2],
  ["start", "Primeiro uso", 3],
] as const)("indica uma etapa atual e progresso não interativo em %s", (stage, label, done) => {
  render(createElement(AccessProgress, { stage }))
  const steps = screen.getByRole("list", { name: "Etapas do primeiro acesso" })
  expect(steps.querySelectorAll("li")).toHaveLength(4)
  expect(steps.querySelectorAll('[aria-current="step"]')).toHaveLength(1)
  expect(steps.querySelector('[aria-current="step"]')?.textContent).toBe(label)
  expect(steps.querySelectorAll('[data-done="true"]')).toHaveLength(done)
  expect(steps.querySelector("button,a")).toBeNull()
})

it("orienta quem chega pelo link enquanto mantém a personalização do logo em Configurações", () => {
  vi.stubEnv("NEXT_PUBLIC_BRANCH_BILLING_ENABLED", "true")
  go("/sign-up?plano=mentoria")
  rememberPlan()
  go("/dashboard")
  render(createElement(Onboarding))
  expect(screen.getByText("Mentoria Seller Growth")).toBeTruthy()
  expect(screen.getByText("Cadastro").getAttribute("aria-current")).toBe("step")
  expect(document.querySelector('input[type="file"]')).toBeNull()
  expect(screen.getByText(/antes de pagar/)).toBeTruthy()
  expect(state.checkout).not.toHaveBeenCalled()
})
it("não sugere contratação quando a cobrança está desativada", () => {
  vi.stubEnv("NEXT_PUBLIC_BRANCH_BILLING_ENABLED", "false")
  go("/dashboard?plan=hunter")
  render(createElement(Onboarding))
  expect(screen.queryByRole("list", { name: "Etapas do primeiro acesso" })).toBeNull()
  expect(screen.queryByText("Branch Hunter")).toBeNull()
  expect(screen.getByRole("button", { name: "Criar empresa" })).toBeTruthy()
})
