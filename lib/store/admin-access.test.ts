import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { getFunctionName } from "convex/server"
import DashboardStorePage from "@/app/dashboard/loja/page"
import { StoreAdminPage } from "@/components/store/storefront"

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  user: vi.fn(),
  client: vi.fn(),
  query: vi.fn(),
  redirect: vi.fn(),
}))
vi.mock("@clerk/nextjs/server", () => ({ auth: m.auth, currentUser: m.user }))
vi.mock("@/lib/auth/convex-http", () => ({ getConvexHttpClient: m.client }))
vi.mock("@/components/store/storefront", () => ({ StoreAdminPage: () => null }))
vi.mock("next/navigation", () => ({ redirect: m.redirect, notFound: vi.fn() }))
function profile(emailAddress = "ricardo@branchcommercehub.com", status = "verified", id = "user") {
  return { id, primaryEmailAddress: { emailAddress, verification: { status } } }
}
beforeEach(() => {
  vi.stubEnv("ADMIN_EMAILS", "admin@example.test")
  m.auth.mockResolvedValue({ userId: "user" })
  m.user.mockResolvedValue(profile())
  m.client.mockResolvedValue({ query: m.query })
  m.query.mockResolvedValue([])
  m.redirect.mockImplementation(() => {
    throw new Error("redirect")
  })
})
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
})
it("leva visitantes ao login com retorno para a loja", async () => {
  m.auth.mockResolvedValue({ userId: null })
  await expect(DashboardStorePage()).rejects.toThrow("redirect")
  expect(m.redirect).toHaveBeenCalledWith("/sign-in?redirect_url=/dashboard/loja")
  expect(m.user).not.toHaveBeenCalled()
})
it.each([
  null,
  profile("outro@example.test"),
  profile("admin@example.test", "unverified"),
  profile("ricardo@branchcommercehub.com", "unverified"),
  profile("admin@example.test", "verified", "old"),
])("nega perfis sem verificação ou sem autorização sem encerrar a sessão %j", async (user) => {
  m.user.mockResolvedValue(user)
  expect((await DashboardStorePage()).type).not.toBe(StoreAdminPage)
  expect(m.client).not.toHaveBeenCalled()
  expect(m.redirect).not.toHaveBeenCalled()
})
it.each(["admin@example.test", "ricardo@branchcommercehub.com"])(
  "valida a permissão da empresa inclusive para %s",
  async (email) => {
    m.user.mockResolvedValue(profile(email))
    m.query.mockRejectedValueOnce(new Error("sem permissão"))
    expect((await DashboardStorePage()).type).not.toBe(StoreAdminPage)
    expect(m.redirect).not.toHaveBeenCalled()
    expect((await DashboardStorePage()).type).toBe(StoreAdminPage)
    expect(m.client).toHaveBeenCalledWith({ requireAuth: true })
    expect(getFunctionName(m.query.mock.calls[0][0])).toBe("storeCatalog:listAdminProducts")
    expect(m.query.mock.calls[0][1]).toEqual({ userId: "user", limit: 1 })
  },
)
