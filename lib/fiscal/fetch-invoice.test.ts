import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "@/app/api/fiscal/buscar/route"
import { apiRoot } from "@/lib/mercadolivre/full-reader"

const mock = vi.hoisted(() => ({
  query: vi.fn(),
  connection: vi.fn(),
  access: vi.fn(),
  parse: vi.fn(),
  current: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "admin" }))
vi.mock("@/lib/store/server-key", () => ({ getStoreServerKey: () => "secret" }))
vi.mock("@/lib/crypto/token-cipher", () => ({ isEncrypted: () => false, decryptToken: vi.fn() }))
vi.mock("@/lib/mercadolivre/workspace-access", () => ({ marketplaceAccess: mock.access }))
vi.mock("@/lib/mercadolivre/storage", () => ({ getMlConnectionByAppUser: mock.connection }))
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
const request = vi.fn()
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
    vi.stubGlobal("fetch", request)
    mock.access.mockResolvedValue({
      organizationId: "org",
      manageIntegrations: true,
      client: { query: mock.query },
      stillCurrent: mock.current,
    })
    mock.current.mockResolvedValue(true)
    mock.query.mockResolvedValue({ sellerId: "33", issuer })
    mock.connection.mockResolvedValue({
      accessToken: "token",
      expiresAt: Date.now() + 120000,
      mlUserId: "33",
    })
    mock.parse.mockReturnValue([{ key, kind: "invoice", protocol: "123" }])
    request.mockImplementation(async (url: string) => {
      if (url === apiRoot + "/users/me") return Response.json({ id: 33 })
      if (url === apiRoot + "/orders/555") return Response.json({ id: 555, seller: { id: 33 } })
      if (url === apiRoot + "/users/33/invoices/orders/555") return Response.json(invoice)
      if (url === apiRoot + path) return new Response(bytes)
      throw Error("Unexpected URL")
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it("confere o vínculo duas vezes e devolve os bytes originais sem cache", async () => {
    const res = await submit()
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("application/octet-stream")
    expect(res.headers.get("cache-control")).toContain("no-store")
    expect(await res.text()).toBe(bytes)
    expect(mock.query).toHaveBeenCalledTimes(2)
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
      mlUserId: "99",
      accessToken: "token",
      expiresAt: Date.now() + 120000,
    })
    expect((await submit()).status).toBe(409)
    expect(request).not.toHaveBeenCalled()
  })
  it("recusa troca de organização durante a consulta", async () => {
    mock.current.mockResolvedValue(false)
    expect((await submit()).status).toBe(403)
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
  it.each([{ protocol: "456" }, { key: "0".repeat(44) }, { kind: "cancellation" }])(
    "bloqueia XML divergente %j",
    async (patch) => {
      mock.parse.mockReturnValue([{ key, kind: "invoice", protocol: "123", ...patch }])
      expect((await submit()).status).toBe(502)
    },
  )
  it("limita a leitura mesmo sem content-length", async () => {
    request
      .mockResolvedValueOnce(Response.json({ id: 33 }))
      .mockResolvedValueOnce(Response.json({ id: 555, seller: { id: 33 } }))
      .mockResolvedValueOnce(Response.json(invoice))
      .mockResolvedValueOnce(new Response(new Uint8Array(300 * 1024 + 1)))
    expect((await submit()).status).toBe(502)
    expect(mock.parse).not.toHaveBeenCalled()
  })
})
