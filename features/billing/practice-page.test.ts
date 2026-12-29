import { afterEach, beforeEach, expect, it, vi } from "vitest"
import PracticePage from "@/app/admin/simulador/page"

const actor = vi.hoisted(() => ({ session: vi.fn(), current: vi.fn() }))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserIdOrRedirect: actor.session }))
vi.mock("@clerk/nextjs/server", () => ({ currentUser: actor.current }))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("404")
  },
}))
vi.mock("@/components/billing/practice", () => ({ PracticeGate: () => null }))
const verified = {
  emailAddress: "ricardo@branchcommercehub.com",
  verification: { status: "verified" },
}
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_BRANCH_BILLING_ENABLED", "true")
  actor.current.mockReset()
  actor.session.mockReset().mockResolvedValue("signed")
})
afterEach(() => {
  vi.unstubAllEnvs()
})
it("exige login antes de consultar o titular", async () => {
  actor.session.mockRejectedValue(new Error("login"))
  await expect(PracticePage()).rejects.toThrow("login")
  expect(actor.current).not.toHaveBeenCalled()
  expect(actor.session).toHaveBeenCalledWith("/sign-in?redirect_url=/admin/simulador")
})
it.each([
  null,
  { ...verified, emailAddress: "financeiro@example.test" },
  { ...verified, verification: { status: "unverified" } },
])(
  "oculta a página quando a conta não é a do titular verificado (%#)",
  async (primaryEmailAddress) => {
    actor.current.mockResolvedValue({ primaryEmailAddress })
    await expect(PracticePage()).rejects.toThrow("404")
  },
)
it("só monta o verificador de vínculo para o titular verificado com o módulo ativo", async () => {
  actor.current.mockResolvedValue({ primaryEmailAddress: verified })
  await expect(PracticePage()).resolves.toBeTruthy()
  vi.stubEnv("NEXT_PUBLIC_BRANCH_BILLING_ENABLED", "false")
  await expect(PracticePage()).rejects.toThrow("404")
})
