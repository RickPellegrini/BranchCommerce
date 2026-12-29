// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, render, screen, fireEvent } from "@testing-library/react"
import { afterEach, beforeEach, vi, expect, it } from "vitest"
import { getFunctionName } from "convex/server"
import type { Id } from "@/convex/_generated/dataModel"
import { Onboarding } from "@/components/workspace/workspace-settings"
import { rememberPlan, clearIntent, planIntent } from "@/components/onboarding/intent"
import { ProgressListener } from "@/components/onboarding/progress-listener"
const state = vi.hoisted(() => ({
  verified: true,
  plan: "gestao",
  confirm: vi.fn(),
  create: vi.fn(),
  openUserProfile: vi.fn(),
  visit: vi.fn(),
  update: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    user: {
      firstName: "Ana",
      primaryEmailAddress: { verification: { status: state.verified ? "verified" : "unverified" } },
    },
  }),
  useClerk: () => ({ openUserProfile: state.openUserProfile }),
}))
vi.mock("convex/react", () => ({
  useAction: (ref: Parameters<typeof getFunctionName>[0]) => {
    expect(getFunctionName(ref)).toBe("verifiedIdentity:confirm")
    return state.confirm
  },
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "onboarding:mine" ? { plan: state.plan } : [],
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) =>
    ({
      "organizations:createOwned": state.create,
      "onboarding:visit": state.visit,
      "onboarding:update": state.update,
    })[getFunctionName(ref)],
}))
beforeEach(() => {
  state.verified = true
  state.plan = "gestao"
  state.confirm.mockResolvedValue(true)
  state.create.mockRejectedValue(Error("private"))
  state.visit.mockResolvedValue(undefined)
  state.update.mockResolvedValue(undefined)
})
afterEach(() => {
  cleanup()
  clearIntent()
  vi.clearAllMocks()
  vi.useRealTimers()
  window.history.replaceState(null, "", "/")
})
it("preserva a preferência durante o login, ignora planos inexistentes e expira o link", () => {
  vi.useFakeTimers()
  window.history.replaceState(null, "", "/sign-up?plano=admin")
  rememberPlan()
  expect(planIntent()).toBeUndefined()
  window.history.replaceState(null, "", "/sign-up?plan=hunter")
  rememberPlan()
  window.history.replaceState(null, "", "/dashboard")
  expect(planIntent()).toBe("hunter")
  vi.advanceTimersByTime(3600001)
  expect(planIntent()).toBeUndefined()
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
    logoDataUrl: undefined,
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
