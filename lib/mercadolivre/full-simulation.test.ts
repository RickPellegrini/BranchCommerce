import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "@/app/api/ml/stock-simulation/route"

const mocks = vi.hoisted(() => ({
  requireAuthenticatedAppUserId: vi.fn(),
  marketplaceAccess: vi.fn(),
  stillCurrent: vi.fn(),
  query: vi.fn(),
  mutation: vi.fn(),
  getMlConnectionByAppUser: vi.fn(),
  getValidMlConnection: vi.fn(),
  provider: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({
  requireAuthenticatedAppUserId: mocks.requireAuthenticatedAppUserId,
}))
vi.mock("@/lib/mercadolivre/workspace-access", () => ({
  marketplaceAccess: mocks.marketplaceAccess,
}))
vi.mock("@/lib/mercadolivre/storage", () => ({
  getMlConnectionByAppUser: mocks.getMlConnectionByAppUser,
  getValidMlConnection: mocks.getValidMlConnection,
}))

const origin = "https://app.example.test"
const organizationId = "org-a",
  sellerId = "42",
  itemId = "MLB1234567"
const access = {
  organizationId,
  manageIntegrations: true,
  stillCurrent: mocks.stillCurrent,
  client: { query: mocks.query, mutation: mocks.mutation },
}
const dashboard = {
  admin: true,
  sellerId,
  accountConflict: false,
  cfg: { sellerId, enabled: true, liveAt: undefined },
  products: [{ links: [{ itemId, variationId: "123" }] }],
}
const connection = () => ({
  mlUserId: sellerId,
  accessToken: "teste",
  expiresAt: Date.now() + 3600000,
})
const simulate = (requestOrigin: string | null = origin, org = organizationId) =>
  POST(
    new Request(origin + "/api/ml/stock-simulation?organizationId=" + org, {
      method: "POST",
      headers: requestOrigin ? { origin: requestOrigin } : {},
    }),
  )

function provider(
  shipment = { status: "shipped", logistic: { type: "self_service" } },
  variation = "123",
  count = 1,
) {
  const order = {
    id: 2000014428837134,
    status: "paid",
    seller: { id: 42 },
    shipping: { id: 9001 },
    date_created: new Date(Date.now() - 60000).toISOString(),
    last_updated: new Date(Date.now() - 1000).toISOString(),
    order_items: [{ item: { id: itemId, variation_id: variation }, quantity: 3 }],
    buyer: { name: "private-buyer-test" },
  }
  const orders = Array.from({ length: count }, (_, i) => ({ ...order, id: order.id + i }))
  const replies: Record<string, unknown> = {
    "/users/me": { id: 42 },
    "/orders/search": { paging: { offset: 0, total: count, limit: 50 }, results: orders },
    ...Object.fromEntries(orders.map((o) => ["/orders/" + o.id, o])),
    "/shipments/9001": { id: 9001, origin: { sender_id: 42 }, ...shipment },
  }
  mocks.provider.mockImplementation(async (input: string | URL) => {
    const path = new URL(input).pathname
    if (!(path in replies)) throw Error("Unexpected read")
    return Response.json(replies[path])
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireAuthenticatedAppUserId.mockResolvedValue("owner")
  mocks.marketplaceAccess.mockImplementation(async (org: string) =>
    org === organizationId ? access : null,
  )
  mocks.stillCurrent.mockResolvedValue(true)
  mocks.query.mockResolvedValue(dashboard)
  mocks.getMlConnectionByAppUser.mockResolvedValue(connection())
  vi.stubGlobal("fetch", mocks.provider)
  provider()
})
afterEach(() => {
  vi.unstubAllGlobals()
  expect(mocks.getValidMlConnection).not.toHaveBeenCalled()
  expect(mocks.mutation).not.toHaveBeenCalled()
  for (const [url, init] of mocks.provider.mock.calls) {
    expect(new URL(url).origin).toBe("https://api.mercadolibre.com")
    expect(init?.method ?? "GET").toBe("GET")
    expect(init?.body ?? null).toBeNull()
    expect(new URL(url).pathname).not.toBe("/oauth/token")
  }
})

describe("read-only stock simulation", () => {
  it.each(["https://foreign.example.test", null])(
    "rejects an invalid origin (%s)",
    async (foreign) => {
      expect((await simulate(foreign)).ok).toBe(false)
      expect(mocks.provider).not.toHaveBeenCalled()
    },
  )
  it("blocks requests for a different organization", async () => {
    expect((await simulate(origin, "org-b")).ok).toBe(false)
    expect(mocks.getMlConnectionByAppUser).not.toHaveBeenCalled()
    expect(mocks.provider).not.toHaveBeenCalled()
  })
  it("requires integration management in the active organization", async () => {
    mocks.marketplaceAccess.mockResolvedValue({ ...access, manageIntegrations: false })
    expect((await simulate()).ok).toBe(false)
    expect(mocks.provider).not.toHaveBeenCalled()
  })
  it.each([
    ["non-administrator", { admin: false }],
    ["conflicting account", { accountConflict: true }],
    ["paused automation", { cfg: { ...dashboard.cfg, enabled: false } }],
    ["live automation", { cfg: { ...dashboard.cfg, liveAt: Date.now() - 60000 } }],
    ["mismatched seller", { sellerId: "84", cfg: { ...dashboard.cfg, sellerId: "84" } }],
  ] as const)("rejects %s before using the provider", async (_label, patch) => {
    mocks.query.mockResolvedValue({ ...dashboard, ...patch })
    expect((await simulate()).ok).toBe(false)
    expect(mocks.provider).not.toHaveBeenCalled()
  })
  it("refuses expired credentials without renewing them", async () => {
    mocks.getMlConnectionByAppUser.mockResolvedValue({
      ...connection(),
      expiresAt: Date.now() - 2000,
    })
    expect((await simulate()).ok).toBe(false)
    expect(mocks.provider).not.toHaveBeenCalled()
  })
  it("discards results when the current membership changes", async () => {
    mocks.stillCurrent.mockResolvedValue(false)
    expect((await simulate()).ok).toBe(false)
  })
  it.each([
    ["seller", { sellerId: "84", cfg: { ...dashboard.cfg, sellerId: "84" } }],
    ["links", { products: [] }],
    ["automation mode", { cfg: { ...dashboard.cfg, liveAt: Date.now() } }],
  ] as const)(
    "discards results after a %s change during the provider read",
    async (_label, patch) => {
      mocks.query.mockResolvedValueOnce(dashboard).mockResolvedValue({ ...dashboard, ...patch })
      expect((await simulate()).ok).toBe(false)
      expect(mocks.provider).toHaveBeenCalled()
    },
  )
  it("rejects a different provider identity before reading any orders", async () => {
    mocks.provider.mockResolvedValueOnce(Response.json({ id: 84 }))
    expect((await simulate()).ok).toBe(false)
    expect(mocks.provider).toHaveBeenCalledTimes(1)
  })
  it("never returns the body of a failed provider response", async () => {
    mocks.provider.mockResolvedValueOnce(new Response("secret-provider-response", { status: 403 }))
    const response = await simulate()
    expect(response.ok).toBe(false)
    expect(await response.text()).not.toContain("secret-provider-response")
  })
  it("checks the actual order and shipment and returns only aggregate local units", async () => {
    const response = await simulate()
    expect(response.ok).toBe(true)
    expect(response.headers.get("cache-control")).toContain("no-store")
    const result = await response.json()
    expect(result).toMatchObject({
      ok: true,
      data: {
        scanned: 1,
        complete: true,
        checked: 1,
        unlinked: 0,
        full: 0,
        sent: 3,
        reserve: 0,
        review: 0,
      },
    })
    expect(JSON.stringify(result)).not.toMatch(
      /accessToken|Bearer teste|private-buyer-test|2000014428837134|MLB1234567/,
    )
    expect(mocks.getMlConnectionByAppUser).toHaveBeenCalledWith("owner", organizationId)
    expect(mocks.stillCurrent).toHaveBeenCalled()
    const [ref, scope] = mocks.query.mock.calls[0]
    expect(getFunctionName(ref)).toBe("full:dashboard")
    expect(scope).toEqual({ organizationId })
    const paths = mocks.provider.mock.calls.map(([url]) => new URL(url).pathname)
    expect(paths).toEqual([
      "/users/me",
      "/orders/search",
      "/orders/2000014428837134",
      "/shipments/9001",
    ])
    expect(new Headers(mocks.provider.mock.calls[3][1].headers).get("x-format-new")).toBe("true")
  })
  it("does not treat a Full shipment as a local dispatch", async () => {
    provider({ status: "shipped", logistic: { type: "fulfillment" } })
    const response = await simulate()
    expect(response.ok).toBe(true)
    expect((await response.json()).data).toMatchObject({ full: 3, sent: 0, reserve: 0 })
  })
  it("separates a prepared shipment from dispatched units", async () => {
    provider({ status: "ready_to_ship", logistic: { type: "self_service" } })
    const response = await simulate()
    expect(response.ok).toBe(true)
    expect((await response.json()).data).toMatchObject({ full: 0, sent: 0, reserve: 3 })
  })
  it("marks capped results as partial and never treats unverified orders as dispatched", async () => {
    provider(undefined, undefined, 11)
    const response = await simulate()
    expect(response.ok).toBe(true)
    expect((await response.json()).data).toMatchObject({
      scanned: 11,
      checked: 10,
      complete: false,
      sent: 30,
    })
    expect(
      mocks.provider.mock.calls.filter(([url]) => /^\/orders\/\d+$/.test(new URL(url).pathname)),
    ).toHaveLength(10)
  })
  it("does not subtract another variation from a linked product", async () => {
    provider(undefined, "999")
    const response = await simulate()
    expect(response.ok).toBe(true)
    const { data } = await response.json()
    expect(data.sent).toBe(0)
    expect(data.unlinked).toBe(3)
  })
})
