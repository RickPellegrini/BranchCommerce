// @vitest-environment jsdom
import { createElement } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { AuthShell } from "@/components/workspace/auth-shell"
import { ClerkSignIn } from "@/components/auth/clerk-sign-in"
import { clearIntent, planIntent, rememberPlan } from "@/components/onboarding/intent"

const state = vi.hoisted(() => ({
  loaded: true,
  signedIn: true,
  signOut: vi.fn(),
  replace: vi.fn(),
}))
vi.mock("@clerk/nextjs", () => ({
  SignIn: () => "Login da Branch",
  useAuth: () => ({ isLoaded: state.loaded, isSignedIn: state.signedIn, sessionId: "active" }),
  useClerk: () => ({ signOut: state.signOut }),
}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: state.replace }),
  useSearchParams: () => new URLSearchParams(location.search),
}))

const login = () => createElement(AuthShell, null, createElement(ClerkSignIn))
const savedPlan = () => planIntent(new URLSearchParams())
beforeEach(() => {
  state.loaded = true
  state.signedIn = true
  state.signOut.mockReset().mockImplementation(async (done: () => void) => done())
  rememberPlan(new URLSearchParams("plano=gestao"))
  history.replaceState(null, "", "/sign-in?switch_account=1&redirect_url=https://example.invalid")
})
afterEach(() => {
  cleanup()
  clearIntent()
  vi.clearAllMocks()
  history.replaceState(null, "", "/")
})

it("entrar pelo link e voltar ao painel mantém a sessão e o plano", () => {
  state.loaded = false
  const view = render(login())
  expect(screen.queryByRole("button")).toBeNull()
  state.loaded = true
  view.rerender(login())
  expect(state.signOut).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Voltar ao painel" }))
  expect(state.replace).toHaveBeenCalledExactlyOnceWith("/dashboard")
  expect(state.signOut).not.toHaveBeenCalled()
  expect(savedPlan()).toBe("gestao")
})
it("só troca a sessão atual após o clique e limpa a escolha ao concluir a saída", async () => {
  let finish!: () => void
  state.signOut.mockImplementationOnce(
    (done: () => void) =>
      new Promise<void>((resolve) => {
        finish = () => {
          done()
          resolve()
        }
      }),
  )
  render(login())
  const button = screen.getByRole("button", { name: "Sair e trocar de conta" })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(state.signOut).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
    sessionId: "active",
  })
  expect(savedPlan()).toBe("gestao")
  expect(state.replace).not.toHaveBeenCalled()
  await act(async () => finish())
  expect(savedPlan()).toBeUndefined()
  expect(state.replace).toHaveBeenCalledExactlyOnceWith("/sign-in")
})
it("mantém a preferência em caso de erro e deixa tentar novamente", async () => {
  state.signOut.mockRejectedValueOnce(Error("interno"))
  render(login())
  const button = screen.getByRole("button", { name: "Sair e trocar de conta" })
  fireEvent.click(button)
  expect((await screen.findByRole("alert")).textContent).not.toContain("interno")
  expect(savedPlan()).toBe("gestao")
  expect(state.replace).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(button)
  })
  expect(state.signOut).toHaveBeenCalledTimes(2)
  expect(state.replace).toHaveBeenCalledWith("/sign-in")
})
it("abre o login normal se não existe sessão para trocar", () => {
  state.signedIn = false
  render(login())
  expect(screen.getByText("Login da Branch")).toBeTruthy()
  expect(state.signOut).not.toHaveBeenCalled()
})
