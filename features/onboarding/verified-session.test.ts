// @vitest-environment jsdom
import { createElement } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, afterEach, expect, it, vi } from "vitest"
import AdminLayout from "@/app/admin/layout"
import { TenantBootstrap } from "@/components/organizations/tenant-bootstrap"

const auth = vi.hoisted(() => ({
  id: "a",
  path: "/admin/assinaturas",
  accept: vi.fn(),
  confirm: vi.fn(),
}))
vi.mock("next/navigation", () => ({ usePathname: () => auth.path }))
vi.mock("@clerk/nextjs", () => ({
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
