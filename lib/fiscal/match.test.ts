import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getFunctionName } from "convex/server"
import { POST } from "@/app/api/fiscal/consulta/route"
import { apiRoot, loader } from "@/lib/mercadolivre/full-reader"
import { matchFiscalSale } from "./match"

const mock = vi.hoisted(() => ({
  current: vi.fn(),
  query: vi.fn(),
  auth: vi.fn(),
  mutation: vi.fn(),
  connection: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: mock.auth }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({
    query: async (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
      getFunctionName(ref) === "organizations:getCurrent"
        ? mock.current()
        : mock.query(getFunctionName(ref), args),
    mutation: async (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
      mock.mutation(getFunctionName(ref), args),
  }),
}))
vi.mock("@/lib/mercadolivre/storage", () => ({ getValidMlConnection: mock.connection }))
vi.mock("@/lib/store/server-key", () => ({ getStoreServerKey: () => "server-secret" }))

const key = "352612" + "1".repeat(14) + "5".repeat(24)
const reference = "2000000001234567"
const target = { sellerId: "33", reference, key }
const sale = { id: reference, seller: { id: 33 }, shipping: { id: 79 } }
const invoice = {
  attributes: { invoice_key: key, environment_type: "production", status_code: 100 },
  issuer: { user_id: 33, identifications: { cnpj: "1".repeat(14) } },
  status: "authorized",
  transaction_status: "authorized",
  fiscal_data: { transaction_type: "sale" },
}
const pack = { id: 456, orders: [{ id: reference }], shipment: { id: 79 } }
const imported = { shipment_id: 79, sender_id: 33, fiscal_key: key, status: "approved" }
const path = "/users/33/invoices/orders/" + reference
const orderPath = "/orders/" + reference
const dataPath = "/shipments/79/invoice_data?siteId=MLB"
const shipments = "/shipments/79/orders"
const ml = new Map<string, unknown>()
const request = vi.fn(async (url: string, init?: RequestInit) => {
  const value = ml.get(url.slice(apiRoot.length)) ?? 404
  if (value instanceof Error) throw value
  expect(init?.redirect).toBe("error")
  expect(init?.method ?? "GET").toBe("GET")
  expect(init?.cache).toBe("no-store")
  expect(url.startsWith(apiRoot + "/")).toBe(true)
  return typeof value === "number"
    ? Response.json({ error: "private-response" }, { status: value })
    : Response.json(value)
})
const access = (role = "admin", org = "org") => ({
  access: { hunter: true, gestao: true, enforced: true },
  organization: { _id: org },
  membership: { role, authUserId: "test" },
})
const check = (ref = reference) => matchFiscalSale(loader("token"), { ...target, reference: ref })
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal("fetch", request)
  mock.current.mockResolvedValue(access())
  mock.auth.mockResolvedValue("test")
  mock.connection.mockResolvedValue({ accessToken: "secret-token", mlUserId: "33" })
  mock.query.mockResolvedValue(target)
  ml.clear()
  ml.set("/users/me", { id: 33 })
  ml.set(orderPath, sale)
  ml.set(path, invoice)
  ml.set(shipments, [{ seller_id: 33, order_id: reference }])
  ml.set(dataPath, imported)
})
afterEach(() => vi.unstubAllGlobals())

describe("Conferência de venda por chave completa", () => {
  it("mantém a referência completa e confirma o aplicativo da venda pela chave", async () => {
    expect(await check()).toEqual({ matched: true, orderId: reference, source: "faturador" })
    expect(request.mock.calls.map((c) => c[0])).toEqual(
      ["/users/me", orderPath, path].map((x) => apiRoot + x),
    )
  })
  it("confirma a relação nos dois sentidos quando a referência é um pacote", async () => {
    ml.set("/packs/456", pack)
    ml.set(orderPath, { ...sale, pack_id: 456 })
    expect(await check("456")).toMatchObject({ matched: true, orderId: reference })
    ml.set(orderPath, { ...sale, pack_id: 999 })
    expect(await check("456")).toMatchObject({ matched: false })
  })
  it("exige vínculo único no pacote e ignora o saldo de pedidos alheios ao vendedor", async () => {
    ml.set(orderPath, { ...sale, pack_id: 456 })
    ml.set("/packs/456", { ...pack, orders: [{ id: reference }, { id: 2 }] })
    expect(await check()).toMatchObject({ matched: false })
    ml.set("/packs/456", pack)
    ml.set(path, 404)
    ml.set(shipments, [
      { seller_id: 33, order_id: reference },
      { seller_id: 34, order_id: 11 },
    ])
    expect(await check()).toEqual({ matched: true, orderId: reference, source: "envio" })
    ml.set(shipments, [
      { seller_id: 33, order_id: reference },
      { seller_id: 33, order_id: 11 },
    ])
    expect(await check()).toMatchObject({ matched: false })
  })
  it.each([
    { status: "canceled" },
    { transaction_status: "cancelled" },
    { attributes: { ...invoice.attributes, cancellation_protocol: "999" } },
    { order_id: 1 },
    { attributes: { invoice_key: key.slice(0, -1) + "8" } },
    { attributes: { invoice_key: key, environment_type: "homologation" } },
    { attributes: { invoice_key: key, status_code: 155 } },
    { issuer: { user_id: 80 } },
    { issuer: { identifications: { cnpj: "0".repeat(14) } } },
    { fiscal_data: { transaction_type: "devolution" } },
  ])("não procura outro resultado diante de divergência no Faturador %#", async (override) => {
    ml.set(path, { ...invoice, ...override })
    expect(await check()).toMatchObject({ matched: false })
    expect(request).toHaveBeenCalledTimes(3)
  })
  it.each([
    { status: "denied" },
    { shipment_id: 78 },
    { sender_id: 44 },
    { fiscal_key: key.slice(1) },
  ])("descarta resposta externa inconsistente %#", async (override) => {
    ml.set(path, 404)
    ml.set(dataPath, { ...imported, ...override })
    expect(await check()).toMatchObject({ matched: false })
  })
  it("trata importação de 2027 e bloqueia complemento pendente", async () => {
    ml.set(path, 404)
    ml.set(dataPath, {
      ...imported,
      status: null,
      value_coverage: { status: "COMPLETED", pending_amount: 0 },
    })
    expect(await check()).toEqual({ matched: true, orderId: reference, source: "envio" })
    ml.set(dataPath, {
      ...imported,
      status: null,
      value_coverage: { status: "PENDING_COMPLEMENT", pending_amount: 20 },
    })
    expect(await check()).toMatchObject({
      matched: false,
      message: expect.stringMatching(/complementar/),
    })
  })
  it("não utiliza referência inválida ou identificador arredondado", async () => {
    expect(await check("../invalid")).toMatchObject({ matched: false })
    expect(request).not.toHaveBeenCalled()
    ml.set(orderPath, { ...sale, id: Number.MAX_SAFE_INTEGER + 1 })
    expect(await check()).toMatchObject({ matched: false })
  })
  it("rejeita contas divergentes e pedidos de terceiros", async () => {
    ml.set(orderPath, { ...sale, seller: { id: 777 } })
    expect(await check()).toMatchObject({ matched: false })
    ml.set("/users/me", { id: 777 })
    expect(await check()).toMatchObject({ matched: false })
    expect(request).toHaveBeenCalledTimes(3)
  })
})

const payload = { organizationId: "org", invoiceId: "nota" }
const send = (body: unknown = payload, origin = "https://app.example") =>
  POST(
    new Request("https://app.example/api/fiscal/consulta", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", origin },
    }),
  )
describe("POST de consulta segura", () => {
  it("só usa o número digitado se o XML não tiver referência e o ML confirmar a chave", async () => {
    const lookup = { ...payload, lookupId: reference }
    expect((await send(lookup)).status).toBe(409)
    expect(request).not.toHaveBeenCalled()
    mock.query.mockResolvedValue({ ...target, reference: "" })
    expect((await send()).status).toBe(409)
    ml.set(path, { ...invoice, attributes: { invoice_key: "outra" } })
    expect(await (await send(lookup)).json()).toMatchObject({ matched: false })
    expect(mock.mutation).not.toHaveBeenCalled()
    ml.set(path, invoice)
    expect(await (await send(lookup)).json()).toMatchObject({ matched: true })
    expect(mock.mutation).toHaveBeenCalledTimes(1)
  })
  it("envia à mutação só os dados conferidos pelo servidor e oculta chave e credenciais", async () => {
    const response = await send()
    expect(response.status).toBe(200)
    expect(response.headers.get("Cache-Control")).toContain("no-store")
    expect(await response.json()).toEqual({
      matched: true,
      message: "Venda vinculada pela chave completa da NF-e.",
    })
    expect(mock.query).toHaveBeenCalledWith("fiscal:matchTarget", {
      ...payload,
      serverKey: "server-secret",
    })
    expect(mock.connection).toHaveBeenCalledWith("test", "org")
    expect(mock.mutation).toHaveBeenCalledWith("fiscal:recordMatch", {
      ...payload,
      serverKey: "server-secret",
      orderId: reference,
      key,
      sellerId: "33",
      source: "faturador",
    })
  })
  it.each(["operator", "viewer", "finance", "purchasing", "stock"])(
    "bloqueia o perfil %s",
    async (role) => {
      mock.current.mockResolvedValue(access(role))
      expect((await send()).status).toBe(403)
      expect(mock.query).not.toHaveBeenCalled()
      expect(request).not.toHaveBeenCalled()
    },
  )
  it("impede troca de empresa, requisição externa, falsa chave e pedido indicados pelo cliente", async () => {
    expect((await send({ ...payload, organizationId: "other" })).status).toBe(403)
    expect((await send(payload, "https://outside.example")).status).toBe(403)
    expect((await send({ ...payload, key, orderId: reference })).status).toBe(400)
    mock.auth.mockRejectedValue(new Error("logout"))
    expect((await send()).status).toBe(401)
    expect(mock.connection).not.toHaveBeenCalled()
  })
  it("revalida acesso depois de ler o ML e rejeita mudança de conta", async () => {
    mock.current.mockResolvedValueOnce(access()).mockResolvedValueOnce(access("finance"))
    expect((await send()).status).toBe(403)
    mock.connection.mockResolvedValue({ mlUserId: "88" })
    expect((await send()).status).toBe(409)
    expect(mock.mutation).not.toHaveBeenCalled()
  })
  it.each([401, 403, 429, 500, 206])("não trata HTTP %d como ausência de nota", async (status) => {
    ml.set(path, status)
    const response = await send()
    expect(response.status).toBe(status === 429 ? 429 : 502)
    expect(await response.text()).not.toContain("private-response")
    expect(mock.mutation).not.toHaveBeenCalled()
    expect(request).toHaveBeenCalledTimes(3)
  })
  it("preserva o estado em caso de falha de consulta ou alteração concorrente", async () => {
    mock.query.mockRejectedValueOnce(new Error("sensitive"))
    expect((await send()).status).toBe(409)
    expect(request).not.toHaveBeenCalled()
    mock.mutation.mockRejectedValueOnce(new Error("sensitive"))
    const response = await send()
    expect(response.status).toBe(409)
    expect(await response.text()).not.toContain("sensitive")
  })
})
