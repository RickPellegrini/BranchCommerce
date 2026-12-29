import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GET } from "@/app/api/fiscal/vendas/route"
import { apiRoot } from "@/lib/mercadolivre/full-reader"

const mock = vi.hoisted(() => ({
  login: vi.fn(),
  current: vi.fn(),
  scope: vi.fn(),
  connection: vi.fn(),
  fetch: vi.fn(),
}))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: mock.login }))
vi.mock("@/lib/store/server-key", () => ({ getStoreServerKey: () => "server-secret" }))
vi.mock("@/lib/mercadolivre/storage", () => ({ getValidMlConnection: mock.connection }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({
    query: async (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
      if (getFunctionName(ref) === "organizations:getCurrent") return mock.current()
      if (getFunctionName(ref) === "fiscal:connection") return mock.scope(args)
      throw Error("Consulta fora do escopo")
    },
  }),
}))

function company(role = "owner", gestao = true, id = "org") {
  return {
    organization: { _id: id },
    membership: { authUserId: "operator", role },
    access: { gestao, hunter: true },
  }
}
const scope = { sellerId: "77", issuer: "1".repeat(14) }
const order = {
  id: "2000000000000001",
  seller: { id: 77 },
  status: "paid",
  date_created: "2026-10-22T12:30:03.000-03:00",
  total_amount: 10.25,
  currency_id: "BRL",
  order_items: [
    { item: { title: "Produto A", seller_sku: "SECRET" } },
    { item: { title: "Produto B" } },
  ],
  buyer: { id: 234, first_name: "SECRET" },
  shipping: { id: 13, address: "SECRET" },
  payments: [{ label: "SECRET" }],
}
const list = (query = "organizationId=org", origin = "https://app.test") =>
  GET(
    new Request("https://app.test/api/fiscal/vendas?" + query, {
      headers: origin ? { origin } : {},
    }),
  )
function results(rows: unknown) {
  mock.fetch
    .mockResolvedValueOnce(Response.json({ id: 77 }))
    .mockResolvedValueOnce(Response.json({ results: rows }))
}

describe("Vendas recentes para consultar a nota", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal("fetch", mock.fetch)
    mock.login.mockResolvedValue("operator")
    mock.current.mockResolvedValue(company())
    mock.scope.mockResolvedValue(scope)
    mock.connection.mockResolvedValue({
      organizationId: "org",
      mlUserId: "77",
      accessToken: "test-token",
      expiresAt: Date.now() + 900000,
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each(["owner", "admin"])(
    "entrega a %s só os campos de seleção de vendas pagas, sem cache",
    async (role) => {
      mock.current.mockResolvedValue(company(role))
      results([
        order,
        { ...order, id: 2, status: "cancelled" },
        { ...order, id: 3, status: "canceled" },
        { ...order, id: 4, status: "confirmed" },
        { ...order, id: 5, cancel_detail: { code: "cancel" } },
      ])
      const response = await list("organizationId=org", "")
      expect(response.status).toBe(200)
      expect(response.headers.get("cache-control")).toContain("no-store")
      expect(await response.json()).toEqual({
        sales: [
          {
            orderId: order.id,
            date: "2026-10-22T15:30:03.000Z",
            title: "Produto A +1",
            amountCents: 1025,
          },
        ],
      })
      expect(mock.fetch).toHaveBeenCalledTimes(2)
      expect(mock.fetch.mock.calls[0][0]).toBe(apiRoot + "/users/me")
      const url = new URL(mock.fetch.mock.calls[1][0])
      expect(url.origin + url.pathname).toBe(apiRoot + "/orders/search")
      expect(Object.fromEntries(url.searchParams)).toEqual({
        seller: "77",
        sort: "date_desc",
        limit: "20",
        offset: "0",
        "order.status": "paid",
      })
      for (const [, opts] of mock.fetch.mock.calls) {
        expect(opts.method ?? "GET").toBe("GET")
        expect(opts).toMatchObject({
          redirect: "error",
          cache: "no-store",
          headers: { Authorization: "Bearer test-token" },
        })
      }
      expect(mock.scope).toHaveBeenCalledTimes(2)
      expect(mock.scope).toHaveBeenCalledWith({ organizationId: "org", serverKey: "server-secret" })
      expect(mock.connection).toHaveBeenCalledExactlyOnceWith("operator", "org")
    },
  )

  it("aceita um resultado vazio sem inventar notas ou pedidos", async () => {
    results([])
    expect(await (await list()).json()).toEqual({ sales: [] })
  })
  it("bloqueia seleção de conta e origem externa, inclusive parâmetros duplicados", async () => {
    expect((await list("organizationId=org", "https://other.test")).status).toBe(403)
    for (const query of [
      "",
      "organizationId=org&organizationId=other",
      "organizationId=org&seller=77",
      "organizationId=/",
    ])
      expect((await list(query)).status).toBe(400)
    expect(mock.current).not.toHaveBeenCalled()
    expect(mock.fetch).not.toHaveBeenCalled()
  })
  it("exige sessão, Gestão e permissão administrativa da empresa ativa", async () => {
    mock.login.mockRejectedValueOnce(Error("session"))
    expect((await list()).status).toBe(401)
    for (const value of [
      company("owner", false),
      company("owner", true, "other"),
      company("finance"),
      company("viewer"),
      company("stock"),
      company("operator"),
    ]) {
      mock.current.mockResolvedValueOnce(value)
      expect((await list()).status).toBe(403)
    }
    expect(mock.scope).not.toHaveBeenCalled()
    expect(mock.connection).not.toHaveBeenCalled()
    expect(mock.fetch).not.toHaveBeenCalled()
  })
  it("bloqueia a consulta quando a empresa tem vínculo fiscal conflitante", async () => {
    mock.scope.mockRejectedValueOnce(Error("SECRET"))
    const response = await list()
    expect(response.status).toBe(409)
    expect(await response.text()).not.toContain("SECRET")
    expect(mock.connection).not.toHaveBeenCalled()
    expect(mock.fetch).not.toHaveBeenCalled()
  })
  it("interrompe a leitura se o ML devolver outra conta", async () => {
    mock.fetch.mockResolvedValueOnce(Response.json({ id: 99 }))
    expect((await list()).status).toBe(403)
    expect(mock.fetch).toHaveBeenCalledTimes(1)
  })
  it.each([company("owner", true, "other"), company("finance"), company("owner", false)])(
    "descarta resultados após troca de acesso %#",
    async (latest) => {
      mock.current
        .mockResolvedValueOnce(company())
        .mockResolvedValueOnce(company())
        .mockResolvedValueOnce(latest)
      results([order])
      const response = await list()
      expect(response.status).toBe(403)
      expect(await response.text()).not.toContain(order.id)
      expect(mock.fetch).toHaveBeenCalledTimes(2)
    },
  )
  it.each([
    { ...scope, sellerId: "99" },
    { ...scope, issuer: "2".repeat(14) },
  ])("descarta resultados após troca de escopo fiscal %#", async (latest) => {
    mock.scope.mockResolvedValueOnce(scope).mockResolvedValueOnce(latest)
    results([order])
    const response = await list()
    expect(response.status).toBe(403)
    expect(await response.text()).not.toContain(order.id)
  })
  it.each([
    { seller: { id: 78 } },
    { seller: null },
    { currency_id: "USD" },
    { total_amount: 0.555 },
    { date_created: "ontem" },
    { id: Number.MAX_SAFE_INTEGER + 1 },
    { id: order.id },
  ])("recusa uma página com identificadores, valores ou datas inconsistentes %#", async (patch) => {
    results([order, { ...order, id: "2", ...patch }])
    const response = await list()
    expect(response.status).toBe(502)
    const data = await response.json()
    expect(Object.keys(data)).toEqual(["message"])
    expect(data.message).not.toContain(order.id)
  })
  it("não amplia o limite de vendas nem aceita uma resposta parcial do provedor", async () => {
    results(Array.from({ length: 21 }, (_, i) => ({ ...order, id: i + 1 })))
    expect((await list()).status).toBe(502)
    mock.fetch
      .mockResolvedValueOnce(Response.json({ id: 77 }))
      .mockResolvedValueOnce(Response.json({ results: [order] }, { status: 206 }))
    expect((await list()).status).toBe(502)
  })
})
