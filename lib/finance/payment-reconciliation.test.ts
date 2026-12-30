import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { GET } from "@/app/api/mp/workspace-reconciliation/route"
import { reconcilePayments, reconciliationPage, sellerFreight } from "./payment-reconciliation"

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  renew: vi.fn(),
  current: vi.fn(),
  ml: vi.fn(),
  mp: vi.fn(),
  orders: vi.fn(),
  fetch: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: mocks.session }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: mocks.current }),
}))
vi.mock("@/lib/mercadolivre/storage", () => ({
  getMlConnectionByAppUser: mocks.ml,
  fetchMlApi: mocks.orders,
}))
vi.mock("@/lib/mercadopago/storage", () => ({
  getMpConnectionByAppUser: mocks.mp,
  getValidMpConnection: mocks.renew,
}))

const now = new Date("2026-03-03T02:15:00Z")
const organizationId = "one"
const month = "2026-03"
const current = {
  organization: { _id: organizationId },
  access: { gestao: true },
  membership: { authUserId: "me", role: "finance" },
}
const ml = {
  _id: "ml",
  organizationId,
  mlUserId: "42",
  accessToken: "ml-private",
  expiresAt: +now + 360000,
}
const mp = {
  _id: "mp",
  organizationId,
  mpUserId: "42",
  accessToken: "mp-private",
  expiresAt: +now + 360000,
}
const ref = { id: 123, status: "approved", transaction_amount: 100, transaction_amount_refunded: 0 }
const sale = {
  id: 17,
  seller: { id: 42 },
  date_created: "2026-03-01T03:00:00Z",
  buyer: { nickname: "private" },
  total_amount: 100,
  currency_id: "BRL",
  status: "paid",
  order_items: [{ quantity: 2, sale_fee: 4.95 }],
  shipping: { id: 7 },
  payments: [ref],
}
const payment = {
  ...ref,
  currency_id: "BRL",
  live_mode: true,
  collector_id: "42",
  order: { type: "mercadolibre", id: "17" },
  transaction_details: { net_received_amount: 80.1 },
  fee_details: [
    { fee_payer: "collector", amount: 9.9 },
    { fee_payer: "payer", amount: 2 },
  ],
  money_release_date: "2026-03-04T02:10:00Z",
  money_release_status: "pending",
  payer: { name: "private" },
  status_detail: "accredited",
}
const freight = {
  senders: [
    { user_id: 42, cost: 10 },
    { user_id: 8, cost: 300 },
  ],
  receiver: { cost: 100 },
}
function page(results: unknown[], total = results.length, offset = 0) {
  return { paging: { offset, total, limit: 50 }, results }
}
function report(orders: unknown[], payments: unknown[], cost: number | null = 1000) {
  return reconcilePayments({
    organizationId,
    month,
    now,
    orders: reconciliationPage.parse(page(orders)).results,
    details: new Map(payments.map((p, i) => [String(123 + i), p])),
    freight: new Map([["7", cost]]),
  })
}
function request(suffix = "") {
  return new Request(
    "https://app.test/api/mp/workspace-reconciliation?organizationId=one&month=2026-03" + suffix,
  )
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(now)
  vi.resetAllMocks()
  vi.stubGlobal("fetch", mocks.fetch)
  mocks.session.mockResolvedValue("me")
  mocks.current.mockResolvedValue(current)
  mocks.ml.mockResolvedValue(ml)
  mocks.mp.mockResolvedValue(mp)
  mocks.fetch.mockImplementation(async () => Response.json(payment))
  mocks.orders.mockImplementation(async (path: string) =>
    path.startsWith("/orders/") ? page([sale]) : freight,
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("concilia em centavos sem descontar duas vezes as tarifas ou incluir frete do comprador", () => {
  expect(sellerFreight(freight, "42")).toBe(1000)
  expect(sellerFreight(freight, "900")).toBeNull()
  expect(
    sellerFreight({ senders: [...freight.senders, { user_id: "42", cost: 0 }] }, "42"),
  ).toBeNull()
  expect(report([sale], [payment])).toMatchObject({
    complete: true,
    pendingCents: 8010,
    releasedCents: 0,
    refundedCents: 0,
    rows: [
      {
        reason: "matched",
        amountCents: 10000,
        feesMlCents: 990,
        freightCents: 1000,
        feesMpCents: 990,
        expectedCents: 8010,
        netCents: 8010,
        deltaCents: 0,
      },
    ],
    receivables: [{ paymentId: "123", orderId: "17", date: "2026-03-03", amountCents: 8010 }],
  })
})
it("mantém uma diferença de um centavo, sem transformá-la em crédito de frete", () => {
  const data = report(
    [sale],
    [
      {
        ...payment,
        transaction_details: { net_received_amount: "80.11" },
        money_release_status: "released",
        money_release_date: "2026-03-02T12:00:00Z",
      },
    ],
  )
  expect(data).toMatchObject({
    complete: true,
    releasedCents: 8011,
    pendingCents: 0,
    receivables: [],
    rows: [{ reason: "different", deltaCents: 1 }],
  })
})
it("combina dois pagamentos identificados, separando o liberado da previsão", () => {
  const refs = [
    { ...ref, transaction_amount: 25 },
    { ...ref, id: 124, transaction_amount: 75 },
  ]
  const data = report(
    [{ ...sale, payments: refs }],
    [
      { ...payment, ...refs[0], transaction_details: { net_received_amount: 20.1 } },
      {
        ...payment,
        ...refs[1],
        transaction_details: { net_received_amount: 60 },
        money_release_status: "released",
        money_release_date: null,
      },
    ],
  )
  expect(data).toMatchObject({
    releasedCents: 6000,
    pendingCents: 2010,
    receivables: [{ amountCents: 2010, paymentId: "123" }],
    rows: [{ reason: "matched" }],
  })
})
it.each([
  { id: 900 },
  { collector_id: 123 },
  { live_mode: false },
  { currency_id: "USD" },
  { order: { id: 97 } },
  { transaction_amount: 109 },
  { transaction_amount_refunded: null },
  { transaction_details: {} },
  { transaction_details: { net_received_amount: 12.345 } },
  { status: "charged_back" },
  { status: "in_mediation" },
  { money_release_status: null },
  { money_release_schema: "payment_in_flow" },
  { money_release_date: "2026-02-30T00:00:00Z" },
  { money_release_date: "2026-03-02T23:00:00-03:00" },
  { status_detail: "partially_refunded" },
  { refunds: [{}] },
  { captured: false },
])("não projeta nem concilia com dados insuficientes ou contraditórios %#", (change) => {
  const data = report([sale], [{ ...payment, ...change }])
  expect(data.receivables).toEqual([])
  expect(data.complete).toBe(false)
  expect(data.rows[0].reason).not.toBe("matched")
})
it("distingue líquido zero de ausente e não extrapola valores a partir do bruto", () => {
  const zero = report([sale], [{ ...payment, transaction_details: { net_received_amount: 0 } }])
  expect(zero.rows[0]).toMatchObject({ netCents: 0, deltaCents: -8010 })
  expect(zero.receivables).toEqual([])
  const missing = report([sale], [{ ...payment, transaction_details: null }])
  expect(missing.rows[0]).toMatchObject({ netCents: null, deltaCents: null })
  expect(missing.pendingCents).toBeNull()
})
it("sinaliza reembolso parcial sem abater o mesmo ajuste do líquido novamente", () => {
  const data = report([sale], [{ ...payment, transaction_amount_refunded: 15.99 }])
  expect(data).toMatchObject({
    refundedCents: 1599,
    receivables: [],
    releasedCents: null,
    pendingCents: null,
    rows: [{ reason: "refund", netCents: 8010, deltaCents: null }],
  })
})
it("não duplica um pagamento ou rateia frete sem comprovação", () => {
  const shared = report([sale, { ...sale, id: 18 }], [payment])
  expect(
    shared.rows.every(
      (r) => r.reason === "sharedPayment" && r.netCents === null && r.freightCents === null,
    ),
  ).toBe(true)
  expect(shared.receivables).toEqual([])
  const joint = report([{ ...sale, id: 20, payments: [] }, sale], [payment])
  expect(joint.rows[1]).toMatchObject({
    reason: "sharedShipment",
    freightCents: null,
    deltaCents: null,
  })
  expect(report([sale], [payment], null).rows[0].reason).toBe("missingCosts")
})

it("usa apenas os vínculos OAuth da empresa e pedidos do mês em São Paulo, sem devolver dados pessoais", async () => {
  mocks.orders
    .mockResolvedValueOnce(page([{ ...sale, id: 42, date_created: "2026-04-01T03:00:00Z" }], 2))
    .mockResolvedValueOnce(page([sale], 2, 1))
  const response = await GET(request("&seller=other&paymentId=888"))
  expect(response.headers.get("cache-control")).toContain("no-store")
  const body = await response.json()
  expect(body).toMatchObject({
    ok: true,
    data: { organizationId, month, complete: true, rows: [{ orderId: "17", reason: "matched" }] },
  })
  expect(JSON.stringify(body)).not.toContain("private")
  expect(mocks.ml).toHaveBeenCalledWith("me", "one")
  expect(mocks.mp).toHaveBeenCalledWith("me", "one")
  expect(mocks.orders).toHaveBeenCalledTimes(3)
  expect(mocks.orders.mock.calls[1][0]).toContain("offset=1")
  expect(mocks.orders.mock.calls[0][0]).toContain("seller=42")
  expect(mocks.orders).toHaveBeenCalledWith(
    "/shipments/7/costs",
    "ml-private",
    expect.any(AbortSignal),
  )
  expect(mocks.fetch).toHaveBeenCalledTimes(1)
  expect(mocks.fetch).toHaveBeenCalledWith(
    "https://api.mercadopago.com/v1/payments/123",
    expect.objectContaining({
      method: "GET",
      cache: "no-store",
      headers: expect.objectContaining({ Authorization: "Bearer mp-private" }),
    }),
  )
})
it("exige sessão, empresa ativa, plano e leitura financeira antes de procurar os tokens", async () => {
  mocks.session.mockRejectedValueOnce(new Error("private"))
  expect((await GET(request())).status).toBe(401)
  for (const identity of [
    { ...current, access: { gestao: false } },
    { ...current, membership: { role: "viewer" } },
    { ...current, organization: { _id: "two" } },
  ]) {
    mocks.current.mockResolvedValueOnce(identity)
    expect((await GET(request())).status).toBe(403)
  }
  expect((await GET(request("&month=2026-03"))).status).toBe(400)
  expect(mocks.ml).not.toHaveBeenCalled()
  expect(mocks.mp).not.toHaveBeenCalled()
})
it.each([
  null,
  { ...mp, mpUserId: "99" },
  { ...mp, organizationId: "other" },
  { ...mp, liveMode: false },
  { ...mp, expiresAt: +now },
])("recusa conta ausente, expirada ou divergente %#", async (connection) => {
  mocks.mp.mockResolvedValueOnce(connection)
  expect((await GET(request())).status).toBe(409)
  expect(mocks.orders).not.toHaveBeenCalled()
  expect(mocks.fetch).not.toHaveBeenCalled()
})
it("descarta a resposta quando a empresa, permissão ou conta mudou", async () => {
  mocks.current.mockResolvedValueOnce(current).mockResolvedValueOnce(null)
  expect((await GET(request())).status).toBe(403)
  mocks.mp.mockResolvedValueOnce(mp).mockResolvedValueOnce({ ...mp, mpUserId: "99" })
  expect((await GET(request())).status).toBe(409)
  mocks.ml.mockResolvedValueOnce(ml).mockResolvedValueOnce(null)
  expect((await GET(request())).status).toBe(409)
})
it.each([
  page([{ ...sale, seller: { id: 94 } }]),
  page([sale, sale]),
  page([sale], 1, 10),
  page([], 1),
  page([{ ...sale, payments: [{ id: "/other/path" }] }]),
  page([{ ...sale, id: Number.MAX_SAFE_INTEGER + 1 }]),
])(
  "não consulta pagamentos para vendedor, sequência ou identificador inválido %#",
  async (issue) => {
    mocks.orders.mockResolvedValueOnce(issue)
    expect((await GET(request())).ok).toBe(false)
    expect(mocks.fetch).not.toHaveBeenCalled()
  },
)
it("distingue falha do provedor de mês sem pedidos e impede vazamentos", async () => {
  mocks.fetch.mockResolvedValueOnce(new Response("private", { status: 401 }))
  const response = await GET(request())
  expect(response.status).toBe(502)
  expect(await response.text()).not.toContain("private")
  mocks.orders.mockResolvedValueOnce(page([]))
  expect(await (await GET(request())).json()).toMatchObject({
    ok: true,
    data: { complete: true, rows: [], receivables: [] },
  })
})
it("marca falta de detalhes de um pedido preservando os repasses verificados do outro", async () => {
  mocks.orders.mockResolvedValueOnce(
    page([sale, { ...sale, id: 18, shipping: null, payments: [{ ...ref, id: 928 }] }]),
  )
  mocks.fetch.mockResolvedValueOnce(Response.json(payment)).mockRejectedValueOnce(Error("private"))
  const body = await (await GET(request())).json()
  expect(body.data).toMatchObject({
    complete: false,
    pendingCents: 8010,
    rows: [{ reason: "matched" }, { reason: "missingPayment", netCents: null }],
  })
})

it("mantém o mês consultável sem valor na referência e aguarda confirmação se a liberação estiver ausente", () => {
  const references = [{ id: 123, status: "approved" }]
  const data = report(
    [{ ...sale, payments: references }],
    [{ ...payment, money_release_status: null }],
  )
  expect(data).toMatchObject({
    releasedCents: null,
    pendingCents: null,
    complete: false,
    rows: [{ reason: "releaseUnknown" }],
  })
})
it("distingue cancelamento sem cobrança de pagamento desconhecido", () => {
  const empty = { ...sale, status: "cancelled", payments: [], paid_amount: 0, shipping: null }
  expect(report([empty], [])).toMatchObject({
    complete: true,
    rows: [{ reason: "noCharge", expectedCents: null }],
    receivables: [],
  })
  for (const row of [
    { ...empty, payments: null },
    { ...empty, paid_amount: 1 },
    { ...empty, shipping: sale.shipping },
  ]) {
    expect(report([row], []).complete).toBe(false)
  }
})
it("renova o acesso expirado só para o vendedor da empresa ativa e confere a identidade", async () => {
  const expired = { ...mp, expiresAt: +now - 1, refreshToken: "private" }
  mocks.mp.mockResolvedValueOnce(expired)
  mocks.renew.mockResolvedValueOnce(mp)
  const response = await GET(request())
  expect(response.status).toBe(200)
  expect(mocks.renew).toHaveBeenCalledWith("me", organizationId)
  expect(JSON.stringify(await response.json())).not.toContain("private")
})
it.each([
  { ...mp, mpUserId: "43" },
  { ...mp, organizationId: "other" },
  { ...mp, liveMode: false },
  { ...mp, _id: "other" },
  null,
])("não usa renovação divergente ou ausente %#", async (value) => {
  mocks.mp.mockResolvedValueOnce({ ...mp, expiresAt: +now - 1, refreshToken: "private" })
  mocks.renew.mockResolvedValueOnce(value)
  expect((await GET(request())).status).toBe(409)
  expect(mocks.fetch).not.toHaveBeenCalled()
})
