// @vitest-environment jsdom
import { useContext, createElement } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { PracticeMemory } from "@/components/billing/practice-memory"
import { paidPractice } from "@/components/billing/practice-model"
import AdminLayout from "@/app/admin/layout"
import { TenantBootstrap } from "@/components/organizations/tenant-bootstrap"

const auth = vi.hoisted(() => ({
  id: "a",
  path: "/admin/assinaturas",
  verified: true,
  accept: vi.fn(),
  confirm: vi.fn(),
}))
vi.mock("next/navigation", () => ({ usePathname: () => auth.path }))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({
    isLoaded: true,
    isSignedIn: !!auth.id,
    user: {
      id: auth.id,
      primaryEmailAddress: {
        id: "email-" + auth.id,
        verification: { status: auth.verified ? "verified" : "unverified" },
      },
    },
  }),
  useAuth: () => ({ userId: auth.id, isLoaded: true, isSignedIn: !!auth.id }),
}))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => auth.accept,
  useAction: () => auth.confirm,
}))
vi.mock("@/components/organizations/connection-status", () => ({
  ConnectionStatus: () => "Conectando",
}))
const panel = () => createElement(AdminLayout, null, "Painel")
beforeEach(() => {
  vi.useFakeTimers()
  auth.id = "a"
  auth.verified = true
  auth.path = "/admin/assinaturas"
  auth.confirm.mockReset().mockResolvedValue(true)
  auth.accept.mockReset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})
it("aguarda confirmação, permite nova tentativa e interrompe acesso quando a renovação falha", async () => {
  auth.confirm.mockRejectedValueOnce(new Error("offline"))
  const view = render(panel())
  expect(screen.queryByText("Painel")).toBeNull()
  await act(async () => {})
  expect(screen.getByRole("alert")).toBeTruthy()
  await act(async () => {
    fireEvent.click(screen.getByRole("button"))
  })
  expect(screen.getByText("Painel")).toBeTruthy()
  auth.confirm.mockResolvedValueOnce(false)
  await act(() => vi.advanceTimersByTimeAsync(30000))
  expect(screen.queryByText("Painel")).toBeNull()
  view.unmount()
  await vi.advanceTimersByTimeAsync(60000)
  expect(auth.confirm).toHaveBeenCalledTimes(3)
})
it("suspende a confirmação em segundo plano e confirma ao voltar e ao trocar de identidade", async () => {
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false)
  const view = render(panel())
  await act(async () => {})
  expect(screen.getByText("Painel")).toBeTruthy()
  hidden.mockReturnValue(true)
  fireEvent(document, new Event("visibilitychange"))
  await act(() => vi.advanceTimersByTimeAsync(11000))
  expect(screen.queryByText("Painel")).toBeNull()
  hidden.mockReturnValue(false)
  await act(async () => {
    fireEvent(document, new Event("visibilitychange"))
  })
  expect(screen.getByText("Painel")).toBeTruthy()
  auth.id = "b"
  auth.confirm.mockResolvedValueOnce(false)
  view.rerender(panel())
  expect(screen.queryByText("Painel")).toBeNull()
  await act(async () => {})
  expect(screen.getByRole("alert")).toBeTruthy()
  expect(auth.confirm).toHaveBeenCalledTimes(3)
})
it.each(["/administrativo", "/administrativo/contratos"])(
  "confirma convites ao entrar em %s e mantém o Super Admin separado",
  async (path) => {
    auth.path = "/admin"
    const view = render(createElement(TenantBootstrap))
    auth.path = "/admin/organizacoes"
    view.rerender(createElement(TenantBootstrap))
    await act(async () => {})
    expect(auth.confirm).not.toHaveBeenCalled()
    expect(auth.accept).not.toHaveBeenCalled()
    auth.path = path
    view.rerender(createElement(TenantBootstrap))
    await act(async () => {})
    expect(auth.confirm).toHaveBeenCalledOnce()
    expect(auth.accept).toHaveBeenCalledOnce()
    auth.path = "/dashboard"
    view.rerender(createElement(TenantBootstrap))
    await act(async () => {})
    expect(auth.accept).toHaveBeenCalledOnce()
  },
)

it("reavalia os convites ao verificar o e-mail sem sair da conta", async () => {
  auth.path = "/dashboard"
  auth.verified = false
  auth.confirm.mockResolvedValue(false)
  const view = render(createElement(TenantBootstrap))
  await act(async () => {})
  expect(auth.accept).not.toHaveBeenCalled()
  auth.verified = true
  auth.confirm.mockResolvedValue(true)
  view.rerender(createElement(TenantBootstrap))
  await act(async () => {})
  expect(auth.accept).toHaveBeenCalledOnce()
})

it("ignora o retorno de uma verificação pendente ao entrar no Super Admin", async () => {
  auth.path = "/dashboard"
  let finish!: (verified: boolean) => void
  auth.confirm.mockReturnValueOnce(
    new Promise<boolean>((resolve) => {
      finish = resolve
    }),
  )
  const view = render(createElement(TenantBootstrap))
  auth.path = "/admin/simulador"
  view.rerender(createElement(TenantBootstrap))
  await act(async () => finish(true))
  expect(auth.accept).not.toHaveBeenCalled()
  auth.path = "/dashboard"
  view.rerender(createElement(TenantBootstrap))
  await act(async () => {})
  expect(auth.accept).toHaveBeenCalledOnce()
})

it("não perde os convites da nova conta se a verificação antiga falhar tarde", async () => {
  auth.path = "/dashboard"
  let rejectOld!: (e: Error) => void
  let resolveNew!: (verified: boolean) => void
  auth.confirm
    .mockReturnValueOnce(
      new Promise<boolean>((_, reject) => {
        rejectOld = reject
      }),
    )
    .mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        resolveNew = resolve
      }),
    )
  const view = render(createElement(TenantBootstrap))
  auth.id = "b"
  view.rerender(createElement(TenantBootstrap))
  await act(async () => rejectOld(new Error("offline")))
  expect(auth.accept).not.toHaveBeenCalled()
  await act(async () => resolveNew(true))
  expect(auth.accept).toHaveBeenCalledOnce()
})

it("só aceita convites depois de confirmar o titular da sessão atual", async () => {
  auth.path = "/dashboard"
  auth.confirm.mockResolvedValueOnce(false)
  const view = render(createElement(TenantBootstrap))
  await act(async () => {})
  expect(auth.accept).not.toHaveBeenCalled()
  auth.id = "b"
  view.rerender(createElement(TenantBootstrap))
  await act(async () => {})
  expect(auth.accept).toHaveBeenCalledTimes(1)
})

it("mantém a simulação na pausa, mas descarta o estado ao trocar a conta ou sair da rota", async () => {
  auth.path = "/admin/simulador"
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false)
  function Session() {
    const memory = useContext(PracticeMemory)
    if (!memory) return "Fora"
    const [state, save] = memory
    return createElement(
      "button",
      { onClick: () => save(paidPractice("gestao", Date.now())) },
      state.billing.status,
    )
  }
  const tree = () => createElement(AdminLayout, null, createElement(Session))
  const view = render(tree())
  await act(async () => {})
  fireEvent.click(screen.getByText("none"))
  expect(screen.getByText("active")).toBeTruthy()
  hidden.mockReturnValue(true)
  fireEvent(document, new Event("visibilitychange"))
  await act(() => vi.advanceTimersByTimeAsync(11000))
  expect(screen.queryByText("active")).toBeNull()
  hidden.mockReturnValue(false)
  await act(async () => {
    fireEvent(document, new Event("visibilitychange"))
  })
  expect(screen.getByText("active")).toBeTruthy()
  auth.id = "another"
  await act(async () => {
    view.rerender(tree())
  })
  fireEvent.click(screen.getByText("none"))
  auth.path = "/admin/assinaturas"
  await act(async () => {
    view.rerender(tree())
  })
  expect(screen.getByText("Fora")).toBeTruthy()
  auth.path = "/admin/simulador"
  await act(async () => {
    view.rerender(tree())
  })
  expect(screen.getByText("none")).toBeTruthy()
})
