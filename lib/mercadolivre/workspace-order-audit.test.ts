import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { GET } from "@/app/api/ml/workspace-order-audit/route"
import { GET as summary } from "@/app/api/ml/workspace-sales-summary/route"

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  current: vi.fn(),
  getValidMlConnection: vi.fn(),
  getMlConnectionByAppUser: vi.fn(),
  fetchMlApi: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: mocks.auth }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: mocks.current }),
}))
vi.mock("@/lib/mercadolivre/storage", () => mocks)

const org = {
  access: { gestao: true },
  organization: { _id: "one" },
  membership: { role: "finance", authUserId: "member" },
}
const account = { _id: "private", organizationId: "one", mlUserId: "77", accessToken: "secret" }
const order = {
  id: 1,
  seller: { id: 77 },
  buyer: { nickname: "private" },
  status: "paid",
  currency_id: "BRL",
  total_amount: 0.1,
  date_created: "2026-03-01T03:00:00Z",
  order_items: [{ quantity: 2, item: { title: "private" } }],
}
const request = (extra = "", month = "2026-03") =>
  new Request(
    "https://app.test/api/ml/workspace-order-audit?organizationId=one&month=" + month + extra,
  )
function page(results: unknown[], total = results.length, offset = 0) {
  mocks.fetchMlApi.mockResolvedValueOnce({ paging: { offset, total, limit: 50 }, results })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-05-01T01:00:00Z"))
  vi.resetAllMocks()
  mocks.auth.mockResolvedValue("member")
  mocks.current.mockResolvedValue(org)
  mocks.getValidMlConnection.mockResolvedValue(account)
  mocks.getMlConnectionByAppUser.mockResolvedValue(account)
})
afterEach(() => {
  vi.useRealTimers()
})

it("pagina todos os status por criação em São Paulo, sem dados dos pedidos nem filtro de pagamentos", async () => {
  page(
    [
      { ...order, id: 6, date_created: "2026-04-01T03:00:00Z" },
      { ...order, id: 5, date_created: "2026-04-01T02:59:59Z", total_amount: 0.2 },
      { ...order, id: 4, status: "confirmed", total_amount: 86.29 },
    ],
    6,
  )
  page(
    [
      { ...order, id: 3, status: "cancelled", total_amount: 10 },
      order,
      { ...order, id: 2, date_created: "2026-03-01T02:59:59Z" },
    ],
    6,
    3,
  )
  const res = await GET(request("&seller=999&order.status=paid&detail=true"))
  expect(res.headers.get("cache-control")).toContain("no-store")
  expect(await res.json()).toEqual({
    ok: true,
    data: {
      organizationId: "one",
      month: "2026-03",
      fetchedAt: new Date().toISOString(),
      total: { orders: 4, amount: 96.59, units: 8 },
      byStatus: [
        { status: "paid", orders: 2, amount: 0.3, units: 4 },
        { status: "confirmed", orders: 1, amount: 86.29, units: 2 },
        { status: "cancelled", orders: 1, amount: 10, units: 2 },
      ],
    },
  })
  expect(mocks.fetchMlApi).toHaveBeenCalledTimes(2)
  for (const [index, [path, token, signal]] of mocks.fetchMlApi.mock.calls.entries()) {
    const url = new URL(path, "https://app.test")
    expect(url.pathname).toBe("/orders/search")
    expect(Object.fromEntries(url.searchParams)).toEqual({
      seller: "77",
      sort: "date_desc",
      limit: "50",
      offset: index ? "3" : "0",
      "order.date_created.from": "2026-03-01T00:00:00.000-03:00",
      "order.date_created.to": "2026-04-01T00:00:00.000-03:00",
    })
    expect(token).toBe("secret")
    expect(signal).toBeInstanceOf(AbortSignal)
  }
})

it("mantém medidas ausentes como nulas sem confundir com zero", async () => {
  page([
    order,
    { ...order, id: 2, currency_id: "USD" },
    { ...order, id: 3, status: "cancelled", order_items: [], total_amount: 0 },
    {
      ...order,
      id: 4,
      status: "payment_in_process",
      order_items: [{ quantity: null }],
      total_amount: null,
    },
  ])
  expect((await (await GET(request())).json()).data).toMatchObject({
    total: { orders: 4, amount: null, units: null },
    byStatus: [
      { status: "paid", orders: 2, amount: null, units: 4 },
      { status: "cancelled", orders: 1, amount: 0, units: null },
      { status: "payment_in_process", orders: 1, amount: null, units: null },
    ],
  })
})
it("só mostra um período vazio se o total confere", async () => {
  page([])
  expect((await (await GET(request())).json()).data).toMatchObject({
    total: { orders: 0, amount: 0, units: 0 },
    byStatus: [],
  })
})

it.each([
  { id: "1" },
  { id: "bad" },
  { id: Number.MAX_SAFE_INTEGER + 1 },
  { date_created: null },
  { date_created: "2026-02-31T10:00:00Z" },
  { status: "" },
  { status: "buyer@example.test" },
  { seller: null },
])("não divulga resultados parciais com pedido repetido ou inválido %#", async (change) => {
  page([order], 2)
  page([{ ...order, id: 2, ...change }], 2, 1)
  expect(await (await GET(request())).json()).toEqual({ ok: false, error: expect.any(String) })
})
it.each([
  [0, 2],
  [1, 3],
  [1, 2],
])("rejeita página fora de sequência, alterada ou vazia %#", async (offset, total) => {
  page([order], 2)
  page(total === 2 && offset === 1 ? [] : [{ ...order, id: 2 }], total, offset)
  expect((await GET(request())).ok).toBe(false)
})
it("recusa vendedor divergente também no resumo de pagamentos antes de buscar envios", async () => {
  for (const endpoint of [GET, summary]) {
    page([{ ...order, seller: { id: 84 }, shipping: { id: 123 } }])
    expect((await endpoint(request())).status).toBe(403)
  }
  expect(mocks.fetchMlApi).toHaveBeenCalledTimes(2)
})
it.each(["2026-13", "2026-05", "2025-04", "2026-01&month=2026-03"])(
  "recusa período inválido ou fora do histórico %s",
  async (month) => {
    expect((await GET(request("", month))).ok).toBe(false)
    expect(mocks.fetchMlApi).not.toHaveBeenCalled()
  },
)
it("impede acesso sem sessão, plano, papel financeiro ou vínculo", async () => {
  mocks.auth.mockRejectedValueOnce(Error("private"))
  expect((await GET(request())).status).toBe(401)
  for (const identity of [
    { ...org, access: { gestao: false } },
    { ...org, membership: { role: "viewer" } },
    { ...org, organization: { _id: "two" } },
  ]) {
    mocks.current.mockResolvedValueOnce(identity)
    expect((await GET(request())).status).toBe(403)
  }
  expect(mocks.getValidMlConnection).not.toHaveBeenCalled()
  mocks.getValidMlConnection.mockResolvedValueOnce({ ...account, organizationId: "two" })
  expect((await GET(request())).status).toBe(409)
  expect(mocks.fetchMlApi).not.toHaveBeenCalled()
})
it("descarta a resposta se a permissão ou a conta mudar", async () => {
  page([order])
  mocks.current.mockResolvedValueOnce(org).mockResolvedValueOnce(null)
  expect((await GET(request())).status).toBe(403)
  page([order])
  mocks.getMlConnectionByAppUser.mockResolvedValueOnce({ ...account, mlUserId: "78" })
  expect((await GET(request())).status).toBe(409)
})
it("interrompe consultas canceladas e não repassa o erro externo", async () => {
  const aborted = new Request(request(), { signal: AbortSignal.abort() })
  expect((await GET(aborted)).ok).toBe(false)
  expect(mocks.fetchMlApi).not.toHaveBeenCalled()
  mocks.fetchMlApi.mockRejectedValueOnce(Error("private"))
  const response = await GET(request())
  expect(response.status).toBe(502)
  expect(await response.text()).not.toContain("private")
})
