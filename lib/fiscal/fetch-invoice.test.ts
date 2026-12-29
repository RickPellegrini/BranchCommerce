import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "@/app/api/fiscal/buscar/route"
import { apiRoot } from "@/lib/mercadolivre/full-reader"

const mock = vi.hoisted(() => ({
  query: vi.fn(),
  connection: vi.fn(),
  mutate: vi.fn(),
  refresh: vi.fn(),
  access: vi.fn(),
  parse: vi.fn(),
  current: vi.fn(),
}))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "admin" }))
vi.mock("@/lib/store/server-key", () => ({ getStoreServerKey: () => "secret" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: mock.connection, mutation: mock.mutate }),
}))
vi.mock("@/lib/mercadolivre/oauth", () => ({ refreshMlAccessToken: mock.refresh }))
vi.mock("@/lib/mercadolivre/workspace-access", () => ({ marketplaceAccess: mock.access }))
vi.mock("./parse", () => ({ parseFiscalUpload: mock.parse }))

const issuer = "1".repeat(14)
const key = "352612" + issuer + "5".repeat(24)
const path = "/users/33/invoices/documents/xml/812/authorized"
const invoice = {
  id: 812,
  status: "authorized",
  issuer: { user_id: 33 },
  fiscal_data: { transaction_type: "sale" },
  attributes: { invoice_key: key, xml_location: path, protocol: "123", invoice_source: "internal" },
}
const bytes = "<xml>original</xml>"
const account = {
  _id: "ml-account",
  organizationId: "org",
  accessToken: "token",
  refreshToken: "test-refresh",
  updatedAt: 1,
  mlUserId: "33",
}
const request = vi.fn()
const shipment = { id: 246, sender_id: 33, logistic_type: "fulfillment" }
const byShipment = { ...invoice, shipment: { id: 246 }, items: [{ external_order_id: "555" }] }
function respondByOrder(response: Response, shipping: unknown = { id: 246 }) {
  request
    .mockResolvedValueOnce(Response.json({ id: 33 }))
    .mockResolvedValueOnce(Response.json({ id: 555, seller: { id: 33 }, shipping }))
    .mockResolvedValueOnce(response)
}
function submit(orderId = "555") {
  return POST(
    new Request("https://app.test/api/fiscal/buscar", {
      method: "POST",
      headers: { origin: "https://app.test", "content-type": "application/json" },
      body: JSON.stringify({ organizationId: "org", orderId }),
    }),
  )
}

describe("Prévia do XML do Faturador", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", "test-key")
    vi.stubGlobal("fetch", request)
    mock.access.mockResolvedValue({
      organizationId: "org",
      manageIntegrations: true,
      client: { query: mock.query },
      stillCurrent: mock.current,
    })
    mock.current.mockResolvedValue(true)
    mock.query.mockResolvedValue({ sellerId: "33", issuer })
    mock.connection.mockResolvedValue({ ...account, expiresAt: Date.now() + 900000 })
    mock.parse.mockReturnValue([{ key, issuer, kind: "invoice", protocol: "123" }])
    request.mockImplementation(async (url: string) => {
      if (url === apiRoot + "/users/me") return Response.json({ id: 33 })
      if (url === apiRoot + "/orders/555") return Response.json({ id: 555, seller: { id: 33 } })
      if (url === apiRoot + "/users/33/invoices/orders/555") return Response.json(invoice)
      if (url === apiRoot + path) return new Response(bytes)
      throw Error("Unexpected URL")
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it("confere o vínculo duas vezes e devolve os bytes originais sem cache", async () => {
    const res = await submit()
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("application/octet-stream")
    expect(res.headers.get("cache-control")).toContain("no-store")
    expect(await res.text()).toBe(bytes)
    expect(mock.query).toHaveBeenCalledTimes(2)
    expect(mock.mutate).not.toHaveBeenCalled()
    expect(mock.refresh).not.toHaveBeenCalled()
    expect(mock.connection.mock.calls[0][1]).toMatchObject({
      appUserId: "admin",
      organizationId: "org",
    })
    expect(request).toHaveBeenCalledTimes(4)
    for (const [, init] of request.mock.calls) {
      expect(init.method ?? "GET").toBe("GET")
      expect(init.redirect).toBe("error")
      expect(init.cache).toBe("no-store")
    }
  })
  it("rejeita antes de consultar dados com identificador ou acesso inválido", async () => {
    expect((await submit("55/5")).status).toBe(400)
    mock.access.mockResolvedValueOnce({ organizationId: "org", manageIntegrations: false })
    expect((await submit()).status).toBe(403)
    mock.connection.mockResolvedValueOnce({
      ...account,
      mlUserId: "99",
      expiresAt: Date.now() + 900000,
    })
    expect((await submit()).status).toBe(409)
    expect(request).not.toHaveBeenCalled()
  })
  it("recusa troca de organização durante a consulta", async () => {
    mock.current.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect((await submit()).status).toBe(403)
  })
  it("consulta o envio Full após 404 da nota por pedido e confere o XML original", async () => {
    respondByOrder(new Response(null, { status: 404 }))
    request
      .mockResolvedValueOnce(Response.json(shipment))
      .mockResolvedValueOnce(Response.json(byShipment))
    const response = await submit()
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(bytes)
    expect(request.mock.calls.map(([url]) => url)).toEqual(
      [
        "/users/me",
        "/orders/555",
        "/users/33/invoices/orders/555",
        "/shipments/246",
        "/users/33/invoices/shipments/246",
        path,
      ].map((suffix) => apiRoot + suffix),
    )
    expect(mock.parse).toHaveBeenCalledOnce()
    expect(mock.query).toHaveBeenCalledTimes(2)
    expect(mock.mutate).not.toHaveBeenCalled()
  })
  it.each([
    [401, 409],
    [403, 403],
    [429, 429],
    [500, 502],
  ])("não procura por envio se o Faturador responde %i por pedido", async (status, expected) => {
    respondByOrder(new Response(null, { status }))
    expect((await submit()).status).toBe(expected)
    expect(request).toHaveBeenCalledTimes(3)
  })
  it("não tenta outra consulta quando a nota do pedido já existe mas é inválida", async () => {
    respondByOrder(Response.json({ ...invoice, status: "cancelled" }))
    expect((await submit()).status).toBe(502)
    expect(request).toHaveBeenCalledTimes(3)
  })
  it.each([null, { id: "../246" }, { id: 0 }])(
    "mantém 404 sem um identificador de envio válido %j",
    async (shipping) => {
      respondByOrder(new Response(null, { status: 404 }), shipping)
      expect((await submit()).status).toBe(404)
      expect(request).toHaveBeenCalledTimes(3)
    },
  )
  it("preserva 404 quando também não há nota pelo envio Full", async () => {
    respondByOrder(new Response(null, { status: 404 }))
    request
      .mockResolvedValueOnce(Response.json(shipment))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
    expect((await submit()).status).toBe(404)
    expect(request).toHaveBeenCalledTimes(5)
  })
  it.each([{ sender_id: 34 }, { logistic_type: "self_service" }])(
    "não busca nota de um envio de outra conta ou fora do Full %j",
    async (patch) => {
      respondByOrder(new Response(null, { status: 404 }))
      request.mockResolvedValueOnce(Response.json({ ...shipment, ...patch }))
      expect((await submit()).status).toBe(404)
      expect(request).toHaveBeenCalledTimes(4)
    },
  )
  it.each([
    [{ items: [{ external_order_id: "556" }] }, 404],
    [{ items: [{ external_order_id: "555" }, { external_order_id: "556" }] }, 404],
    [{ items: [] }, 404],
    [{ shipment: { id: 247 } }, 404],
    [{ issuer: { user_id: 34 } }, 404],
    [{ attributes: { ...invoice.attributes, invoice_source: "external" } }, 502],
  ])("não baixa XML por envio com dados divergentes %j", async (patch, expected) => {
    respondByOrder(new Response(null, { status: 404 }))
    request
      .mockResolvedValueOnce(Response.json(shipment))
      .mockResolvedValueOnce(Response.json({ ...byShipment, ...patch }))
    expect((await submit()).status).toBe(expected)
    expect(request).toHaveBeenCalledTimes(5)
    expect(mock.parse).not.toHaveBeenCalled()
  })
  it.each([
    { attributes: { ...invoice.attributes, xml_location: "https://other.test" + path } },
    { attributes: { ...invoice.attributes, invoice_source: "external" } },
    { issuer: { user_id: 35 } },
    { status: "cancelled" },
    { id: "../812" },
  ])("bloqueia metadados incompatíveis %j", async (patch) => {
    request
      .mockResolvedValueOnce(Response.json({ id: 33 }))
      .mockResolvedValueOnce(Response.json({ id: 555, seller: { id: 33 } }))
      .mockResolvedValueOnce(Response.json({ ...invoice, ...patch }))
    expect((await submit()).status).toBe(502)
    expect(request).toHaveBeenCalledTimes(3)
  })
  it.each([
    { issuer: "2".repeat(14) },
    { protocol: "456" },
    { key: "0".repeat(44) },
    { kind: "cancellation" },
  ])("bloqueia XML divergente %j", async (patch) => {
    mock.parse.mockReturnValue([{ key, issuer, kind: "invoice", protocol: "123", ...patch }])
    expect((await submit()).status).toBe(502)
  })
  it("limita a leitura mesmo sem content-length", async () => {
    request
      .mockResolvedValueOnce(Response.json({ id: 33 }))
      .mockResolvedValueOnce(Response.json({ id: 555, seller: { id: 33 } }))
      .mockResolvedValueOnce(Response.json(invoice))
      .mockResolvedValueOnce(new Response(new Uint8Array(300 * 1024 + 1)))
    expect((await submit()).status).toBe(502)
    expect(mock.parse).not.toHaveBeenCalled()
  })

  it("renova uma conexão expirada uma única vez e só envia a credencial renovada ao ML", async () => {
    mock.connection.mockResolvedValueOnce({ ...account, expiresAt: 1 })
    mock.mutate.mockResolvedValueOnce({ status: "acquired" }).mockResolvedValueOnce(true)
    mock.refresh.mockResolvedValueOnce({
      user_id: 33,
      access_token: "new",
      refresh_token: "next",
      expires_in: 1800,
    })
    const response = await submit()
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(bytes)
    expect(mock.refresh).toHaveBeenCalledExactlyOnceWith(account.refreshToken)
    expect(mock.mutate.mock.calls.map(([ref]) => getFunctionName(ref))).toEqual([
      "mercadolivre:beginTokenRefresh",
      "mercadolivre:updateTokens",
    ])
    for (const [, args] of mock.mutate.mock.calls)
      expect(args).toMatchObject({ accountId: account._id, organizationId: "org", mlUserId: "33" })
    expect(request).toHaveBeenCalledTimes(4)
    for (const [, init] of request.mock.calls) {
      expect(init.headers.Authorization).toBe("Bearer new")
      expect(init.method ?? "GET").toBe("GET")
    }
  })

  it("impede leitura se a renovação falha e oferece reconexão sem divulgar o erro do provedor", async () => {
    mock.connection.mockResolvedValueOnce({ ...account, expiresAt: 1 })
    mock.mutate.mockResolvedValueOnce({ status: "acquired" }).mockResolvedValueOnce(true)
    mock.refresh.mockRejectedValueOnce(Error("credencial-secreta"))
    const response = await submit()
    expect(response.status).toBe(409)
    const { message } = await response.json()
    expect(message).toMatch(/reconecte/i)
    expect(message).not.toContain("credencial-secreta")
    expect(mock.mutate.mock.calls.map(([ref]) => getFunctionName(ref))).toEqual([
      "mercadolivre:beginTokenRefresh",
      "mercadolivre:releaseTokenRefresh",
    ])
    expect(request).not.toHaveBeenCalled()
  })
  it("recusa uma conexão que passou a pertencer a outra empresa", async () => {
    mock.connection.mockResolvedValueOnce({
      ...account,
      organizationId: "other",
      expiresAt: Date.now() + 900000,
    })
    expect((await submit()).status).toBe(403)
    expect(request).not.toHaveBeenCalled()
  })
  it("descarta o XML quando o CNPJ muda durante a consulta", async () => {
    mock.query
      .mockResolvedValueOnce({ sellerId: "33", issuer })
      .mockResolvedValueOnce({ sellerId: "33", issuer: "2".repeat(14) })
    const response = await submit()
    expect(response.status).toBe(403)
    expect(await response.text()).not.toContain(bytes)
  })
  it.each([
    [401, 409, /reconecte/i],
    [403, 403, /permissões/i],
    [404, 404, /não encontrado/i],
    [429, 429, /limite/i],
  ])("trata HTTP %i sem repetir a consulta", async (status, expected, reason) => {
    request.mockResolvedValueOnce(new Response("corpo-interno", { status }))
    const response = await submit()
    expect(response.status).toBe(expected)
    expect(response.headers.get("cache-control")).toContain("no-store")
    const { message } = await response.json()
    expect(message).toMatch(reason)
    expect(message).not.toContain("corpo-interno")
    expect(request).toHaveBeenCalledTimes(1)
  })
  it("não tenta baixar XML de venda com cancelamento", async () => {
    request
      .mockResolvedValueOnce(Response.json({ id: 33 }))
      .mockResolvedValueOnce(
        Response.json({ id: 555, seller: { id: 33 }, cancel_detail: { reason: "cancel" } }),
      )
    expect((await submit()).status).toBe(502)
    expect(request).toHaveBeenCalledTimes(2)
  })

  describe("XML pelo número do pacote", () => {
    const pack = { id: 555, shipment: { id: 88 }, orders: [{ id: 777, seller_id: 33 }] }
    const order = {
      id: 777,
      pack_id: 555,
      seller: { id: 33 },
      shipping: { id: 88 },
      status: "paid",
    }
    const resolvedPath = "/users/33/invoices/orders/777"
    const packedInvoice = { ...invoice, order_id: 777, shipment: { id: 88 } }
    const paths = () => request.mock.calls.map(([url]) => url.slice(apiRoot.length))
    let data: Record<string, unknown>

    beforeEach(() => {
      data = {
        "/users/me": { id: 33 },
        "/packs/555": pack,
        "/orders/777": order,
        "/shipments/88": { ...shipment, id: 88 },
        [resolvedPath]: packedInvoice,
      }
      request.mockImplementation(async (url: string) => {
        if (!url.startsWith(apiRoot + "/")) throw Error("domínio inesperado")
        const suffix = url.slice(apiRoot.length)
        if (suffix === path) return new Response(bytes)
        if (suffix in data) return Response.json(data[suffix])
        return new Response(null, { status: 404 })
      })
    })
    afterEach(() => {
      expect(mock.mutate).not.toHaveBeenCalled()
      for (const [, init] of request.mock.calls) expect(init.method ?? "GET").toBe("GET")
    })

    it("busca o XML do único pedido vinculado ao pacote após 404", async () => {
      const res = await submit()
      expect(res.status).toBe(200)
      expect(await res.text()).toBe(bytes)
      expect(paths()).toEqual([
        "/users/me",
        "/orders/555",
        "/packs/555",
        "/orders/777",
        resolvedPath,
        path,
      ])
      expect(mock.parse).toHaveBeenCalledOnce()
    })

    it("também confere o pedido resolvido nos itens da nota Full por envio", async () => {
      delete data[resolvedPath]
      data["/users/33/invoices/shipments/88"] = {
        ...invoice,
        shipment: { id: 88 },
        items: [{ external_order_id: "777" }],
      }
      const res = await submit()
      expect(res.status).toBe(200)
      expect(await res.text()).toBe(bytes)
      expect(paths().slice(-4)).toEqual([
        resolvedPath,
        "/shipments/88",
        "/users/33/invoices/shipments/88",
        path,
      ])
    })

    it.each([
      ["pacote divergente", "/packs/555", { ...pack, id: 556 }],
      ["pacote cancelado", "/packs/555", { ...pack, status: "canceled" }],
      [
        "vários pedidos",
        "/packs/555",
        { ...pack, orders: [...pack.orders, { id: 778, seller_id: 33 }] },
      ],
      ["outro vendedor no pacote", "/packs/555", { ...pack, orders: [{ id: 777, seller_id: 34 }] }],
      ["outro vendedor no pedido", "/orders/777", { ...order, seller: { id: 34 } }],
      ["pedido cancelado", "/orders/777", { ...order, cancel_detail: { reason: "cancel" } }],
      ["outro pacote no pedido", "/orders/777", { ...order, pack_id: 556 }],
      ["envio divergente", "/orders/777", { ...order, shipping: { id: 89 } }],
      ["número do pacote na nota", resolvedPath, { ...packedInvoice, order_id: 555 }],
      [
        "item de outro pedido",
        resolvedPath,
        { ...packedInvoice, items: [{ external_order_id: "778" }] },
      ],
      ["outro envio na nota", resolvedPath, { ...packedInvoice, shipment: { id: 89 } }],
    ] as const)("não baixa XML do pacote com %s", async (_, suffix, value) => {
      data[suffix] = value
      expect((await submit()).ok).toBe(false)
      expect(paths()).not.toContain(path)
      if (suffix !== resolvedPath) expect(paths()).not.toContain(resolvedPath)
      expect(mock.parse).not.toHaveBeenCalled()
    })

    it.each([
      [401, 409],
      [403, 403],
      [429, 429],
      [500, 502],
    ])(
      "interrompe a busca sem consultar pacote quando o pedido responde HTTP %i",
      async (status, expected) => {
        request
          .mockResolvedValueOnce(Response.json(data["/users/me"]))
          .mockResolvedValueOnce(new Response(null, { status }))
        expect((await submit()).status).toBe(expected)
        expect(paths()).toEqual(["/users/me", "/orders/555"])
        expect(mock.parse).not.toHaveBeenCalled()
      },
    )
  })
})
