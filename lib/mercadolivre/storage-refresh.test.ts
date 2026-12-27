import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { getFunctionName } from "convex/server"
import { getValidMlConnection } from "./storage"
import { decryptToken } from "../crypto/token-cipher"
import { stockSyncStale } from "./sync-health"

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), refresh: vi.fn() }))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/auth/convex-http", () => ({ getConvexHttpClient: async () => mocks }))
vi.mock("@/lib/mercadolivre/oauth", () => ({ refreshMlAccessToken: mocks.refresh }))

const old = {
  _id: "test",
  organizationId: "org",
  mlUserId: "42",
  updatedAt: 1,
  expiresAt: 1,
  accessToken: "APP_USR-test",
  refreshToken: "test-old",
}
const rotated = {
  user_id: 42,
  access_token: "APP_USR-updated",
  refresh_token: "test-updated",
  expires_in: 900,
}
beforeEach(() => {
  vi.stubEnv("TOKEN_ENCRYPTION_KEY", "test-only")
  vi.stubEnv("STORE_SERVER_KEY", "test-key")
  mocks.query.mockResolvedValue(old)
  mocks.refresh.mockResolvedValue(rotated)
})
afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllEnvs()
})

it("faz uma única renovação do provedor em duas consultas concorrentes", async () => {
  let owner = "",
    updated: typeof old | undefined
  mocks.mutation.mockImplementation(async (fn, args) => {
    expect(args).toMatchObject({
      serverKey: "test-key",
      accountId: "test",
      organizationId: "org",
      updatedAt: 1,
      mlUserId: "42",
    })
    switch (getFunctionName(fn)) {
      case "mercadolivre:beginTokenRefresh":
        if (updated) return { status: "updated", account: updated }
        if (owner) return { status: "busy" }
        owner = args.refreshId
        return { status: "acquired" }
      case "mercadolivre:updateTokens":
        expect(args.refreshId).toBe(owner)
        expect(decryptToken(args.accessToken)).toBe(rotated.access_token)
        expect(decryptToken(args.refreshToken)).toBe(rotated.refresh_token)
        updated = {
          ...old,
          updatedAt: 2,
          accessToken: args.accessToken,
          refreshToken: args.refreshToken,
        }
        return true
      default:
        throw Error("unexpected mutation")
    }
  })
  const values = await Promise.all([getValidMlConnection("first"), getValidMlConnection("second")])
  expect(values.map((x) => x.accessToken)).toEqual([rotated.access_token, rotated.access_token])
  expect(mocks.refresh).toHaveBeenCalledTimes(1)
})
it.each(["wrong-user", "auth", "superseded"])(
  "libera sua própria trava após falha %s",
  async (scenario) => {
    const seen: string[] = []
    mocks.mutation.mockImplementation(async (fn) => {
      const name = getFunctionName(fn)
      seen.push(name)
      return name === "mercadolivre:beginTokenRefresh" ? { status: "acquired" } : false
    })
    if (scenario === "wrong-user") mocks.refresh.mockResolvedValue({ ...rotated, user_id: 43 })
    if (scenario === "auth") mocks.refresh.mockRejectedValue(new Error("HTTP 401"))
    await expect(getValidMlConnection("test")).rejects.toThrow()
    expect(seen).toEqual([
      "mercadolivre:beginTokenRefresh",
      ...(scenario === "superseded" ? ["mercadolivre:updateTokens"] : []),
      "mercadolivre:releaseTokenRefresh",
    ])
    expect(mocks.mutation.mock.calls.at(-1)?.[1].refreshId).toBe(
      mocks.mutation.mock.calls[0][1].refreshId,
    )
  },
)
it("aciona o aviso na segunda ausência de sincronização, sem alertar quando pausada", () => {
  expect(stockSyncStale(undefined, 2000000)).toBe(false)
  expect(stockSyncStale(1, 1800000)).toBe(false)
  expect(stockSyncStale(1, 1800001)).toBe(true)
})
