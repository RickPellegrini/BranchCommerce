import { NextRequest } from "next/server"
import { it, expect, vi, beforeEach, afterEach } from "vitest"
import { POST } from "@/app/api/store/checkout/mp-preference/route"
import { GET } from "@/app/api/store/order-status/route"
import { hashStoreCartToken } from "./cart-token"

const mock = vi.hoisted(() => ({
  client: vi.fn(),
  mutation: vi.fn(),
  query: vi.fn(),
  request: vi.fn(),
}))
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: "customer" }) }))
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({ value: "browser" }) }) }))
vi.mock("@/lib/auth/convex-http", () => ({ getConvexHttpClient: mock.client }))

const order = { _id: "order", orderNumber: "BC-TEST", shippingTotal: 14.9 }
const preference = {
  id: "first",
  external_reference: order.orderNumber,
  init_point: "https://example.test/first",
}
const checkout = () =>
  POST(
    new NextRequest("https://example.test/checkout", {
      method: "POST",
      body: JSON.stringify({
        customer: { name: "Teste", email: "test@example.test" },
        shippingAddress: {
          zipCode: "01001000",
          street: "Rua",
          number: "12",
          district: "Centro",
          city: "São Paulo",
          state: "SP",
        },
      }),
    }),
  )
beforeEach(() => {
  vi.stubEnv("MERCADO_PAGO_STORE_ACCESS_TOKEN", "fake")
  vi.stubEnv("STORE_SERVER_KEY", "test")
  vi.stubGlobal("fetch", mock.request)
  mock.client.mockResolvedValue({ mutation: mock.mutation, query: mock.query })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

it("retoma a preferência sem criar outro pagamento e exige sessão no checkout identificado", async () => {
  mock.mutation
    .mockResolvedValueOnce({
      order: { ...order, mpPreferenceId: "first" },
      items: [],
      reused: true,
    })
    .mockResolvedValueOnce({ preferenceId: "first" })
  mock.request.mockResolvedValueOnce(Response.json(preference))
  const response = await checkout()
  expect(await response.json()).toMatchObject({
    ok: true,
    preferenceId: "first",
    initPoint: preference.init_point,
  })
  expect(mock.client).toHaveBeenCalledWith({ requireAuth: true })
  expect(mock.request).toHaveBeenCalledExactlyOnceWith(
    "https://api.mercadopago.com/checkout/preferences/first",
    expect.objectContaining({ cache: "no-store" }),
  )
})
it("usa a preferência vencedora quando duas solicitações concorrem", async () => {
  mock.mutation
    .mockResolvedValueOnce({ order, items: [], reused: false })
    .mockResolvedValueOnce({ preferenceId: "first" })
  mock.request
    .mockResolvedValueOnce(
      Response.json({ id: "second", init_point: "https://example.test/second" }),
    )
    .mockResolvedValueOnce(Response.json(preference))
  const response = await checkout()
  expect(mock.request.mock.calls[0][1].method).toBe("POST")
  expect(mock.request.mock.calls[1][0]).toBe(
    "https://api.mercadopago.com/checkout/preferences/first",
  )
  expect(await response.json()).toMatchObject({
    ok: true,
    preferenceId: "first",
    initPoint: preference.init_point,
  })
})
it("consulta o pedido com a sessão e o cookie do servidor, sem propagar e-mail da URL ou permitir cache", async () => {
  mock.query.mockResolvedValueOnce({ order })
  const response = await GET(
    new NextRequest("https://example.test/consulta?orderNumber=BC-TEST&email=test@example.test"),
  )
  expect(mock.client).toHaveBeenCalledOnce()
  expect(mock.query.mock.calls[0][1]).toEqual({
    orderNumber: "BC-TEST",
    cartTokenHash: hashStoreCartToken("browser"),
  })
  expect(response.headers.get("Cache-Control")).toBe("private, no-store")
  expect(response.status).toBe(200)
})

it("oculta diagnósticos internos ao falhar na preparação do pedido", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  try {
    mock.mutation.mockRejectedValueOnce(new Error("detalhes internos do pedido"))
    const response = await checkout()
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      ok: false,
      error: "Não foi possível preparar o pedido. Confira o carrinho e tente novamente.",
    })
    expect(log.mock.calls.flat().join(" ")).not.toContain("detalhes internos")
    expect(mock.request).not.toHaveBeenCalled()
  } finally {
    log.mockRestore()
  }
})
