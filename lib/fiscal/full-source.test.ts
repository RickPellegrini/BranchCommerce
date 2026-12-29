import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { apiRoot, SyncIssue } from "../mercadolivre/full-reader"
import { createFullSource } from "./full-source"
import { InvalidUpload } from "./parse"

const parse = vi.hoisted(() => vi.fn())
vi.mock("./parse", async (original) => ({
  ...(await original<typeof import("./parse")>()),
  parseFiscalUpload: parse,
}))

const scope = { sellerId: "33", issuer: "12345678000195" }
const orderId = "2000000000000001"
const packId = "2000000000000002222"
const key = "35260112345678000195550010000000121123456786"
const invoiceByOrder = "/users/33/invoices/orders/" + orderId
const invoiceByShipment = "/users/33/invoices/shipments/22"
const path = "/users/33/invoices/documents/xml/88/authorized"
const orderPath = "/orders/" + orderId
const packPath = "/packs/" + packId
const shipmentPath = "/shipments/22"
const xml = "<nfeProc/>"
const file = { kind: "invoice", key, issuer: scope.issuer, protocol: "100000000000001" }
const order = {
  id: orderId,
  seller: { id: 33 },
  status: "paid",
  pack_id: packId,
  shipping: { id: 22 },
}
const pack = { id: packId, shipment: { id: 22 }, orders: [{ id: orderId, seller_id: 33 }] }
const shipment = {
  id: 22,
  origin: { sender_id: 33 },
  logistic: { type: "fulfillment" },
  pack_id: packId,
}
const attrs = {
  invoice_key: key,
  protocol: file.protocol,
  xml_location: path,
  environment_type: "production",
  invoice_source: "internal",
  status_code: 100,
}
const invoice = {
  id: 88,
  issuer: { user_id: 33, identifications: { cnpj: "12.345.678/0001-95" } },
  shipment: { id: 22 },
  status: "authorized",
  transaction_status: "authorized",
  fiscal_data: { transaction_type: "sale" },
  attributes: attrs,
  items: [{ external_order_id: orderId }],
}
const period = {
  from: "2026-01-01T00:00:00.000Z",
  to: "2026-01-31T23:59:59.999Z",
  offset: 0,
  history: true,
}
const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const paths = () => request.mock.calls.map(([url]) => url.slice(apiRoot.length))
let routes: Record<string, unknown>
const source = (signal = new AbortController().signal) =>
  createFullSource("test-access", signal, scope)

beforeEach(() => {
  routes = {
    "/users/me": { id: 33, site_id: "MLB" },
    [orderPath]: order,
    [packPath]: pack,
    [shipmentPath]: shipment,
    [invoiceByOrder]: invoice,
    [invoiceByShipment]: invoice,
    "/orders/search": { results: [order], paging: { offset: 0, total: 1 } },
    [path]: xml,
  }
  parse.mockReset().mockReturnValue([file])
  request.mockReset().mockImplementation(async (url) => {
    const suffix = url.slice(apiRoot.length).split("?")[0]
    const value = routes[suffix] ?? 404
    if (typeof value === "number") return new Response(null, { status: value })
    if (typeof value === "string") return new Response(value)
    return Response.json(value)
  })
  vi.stubGlobal("fetch", request)
})
afterEach(() => {
  vi.unstubAllGlobals()
  for (const [url, init] of request.mock.calls) {
    expect(url.startsWith(apiRoot + "/")).toBe(true)
    expect(init.method ?? "GET").toBe("GET")
    expect(init).toMatchObject({
      cache: "no-store",
      redirect: "error",
      headers: { Authorization: "Bearer test-access" },
    })
  }
})

describe("Histórico de vendas para o Full", () => {
  it("preserva o fuso, os IDs longos e a paginação. Valida a conta apenas uma vez por execução", async () => {
    routes["/orders/search"] = { results: [order], paging: { offset: 0, total: 2 } }
    const reader = source()
    expect(await reader.page({ ...period, limit: 1 })).toEqual({
      orderIds: [orderId],
      total: 2,
      nextOffset: 1,
    })
    const params = new URL(request.mock.calls[1][0]).searchParams
    expect(Object.fromEntries(params)).toEqual({
      seller: "33",
      sort: "date_desc",
      limit: "1",
      offset: "0",
      "order.date_created.from": "2026-01-01T00:00:00.000-00:00",
      "order.date_created.to": "2026-01-31T23:59:59.999-00:00",
    })
    expect(await reader.read(orderId)).toEqual({
      status: "authorized",
      key,
      orderId,
      packId,
      bytes: new TextEncoder().encode(xml),
    })
    expect(paths()).not.toContain(orderPath)
    const other = "2000000000000009999"
    routes["/orders/search"] = {
      results: [{ ...order, id: other }],
      paging: { offset: 1, total: 2 },
    }
    expect(await reader.page({ ...period, offset: 1, limit: 1 })).toEqual({
      orderIds: [other],
      total: 2,
      nextOffset: null,
    })
    expect(paths().filter((v) => v === "/users/me")).toHaveLength(1)
    expect(request.mock.calls.at(-1)?.[0]).toContain("offset=1")
  })

  it("consulta alterações recentes sem confundir uma janela vazia com erro", async () => {
    routes["/orders/search"] = { results: [], paging: { offset: 0, total: 0 } }
    expect(await source().page({ ...period, history: false })).toEqual({
      orderIds: [],
      total: 0,
      nextOffset: null,
    })
    const params = new URL(request.mock.calls[1][0]).searchParams
    expect(params.has("order.date_last_updated.from")).toBe(true)
    expect(params.has("order.date_created.from")).toBe(false)
  })

  it.each([
    { results: [order, order], paging: { total: 2 } },
    { results: [], paging: { total: 1 } },
    { results: [order], paging: { total: 0 } },
    { results: [order], paging: { offset: 1, total: 1 } },
    { results: [{ ...order, id: 1e20 }], paging: { total: 1 } },
    { results: [{ ...order, seller: { id: 44 } }], paging: { total: 1 } },
    { paging: { total: 0 } },
  ])("recusa página incompleta, repetida ou com outro vendedor", async (resp) => {
    routes["/orders/search"] = resp
    await expect(source().page(period)).rejects.toBeInstanceOf(SyncIssue)
    expect(parse).not.toHaveBeenCalled()
  })

  it("devolve o novo total se o conjunto encolhe antes da última página", async () => {
    const reader = source()
    routes["/orders/search"] = { results: [order], paging: { offset: 0, total: 2 } }
    await reader.page(period)
    routes["/orders/search"] = { results: [], paging: { offset: 1, total: 0 } }
    expect(await reader.page({ ...period, offset: 1 })).toEqual({
      orderIds: [],
      total: 0,
      nextOffset: null,
    })
    routes["/orders/search"] = { results: [order], paging: { offset: 1, total: 0 } }
    await expect(reader.page({ ...period, offset: 1 })).rejects.toBeInstanceOf(SyncIssue)
  })

  it("detecta sobreposição de IDs entre páginas consecutivas", async () => {
    const reader = source()
    routes["/orders/search"] = { results: [order], paging: { offset: 0, total: 2 } }
    await reader.page(period)
    routes["/orders/search"] = { results: [order], paging: { offset: 1, total: 2 } }
    await expect(reader.page({ ...period, offset: 1 })).rejects.toThrow("lista de vendas")
  })

  it.each([
    { limit: 51 },
    { limit: 0 },
    { offset: -2 },
    { offset: 1.5 },
    { from: "inválido" },
    { to: "2025-09-21T00:00:00.000Z" },
  ])("rejeita recorte inválido antes de acessar a API", async (patch) => {
    await expect(source().page({ ...period, ...patch })).rejects.toBeInstanceOf(SyncIssue)
    expect(request).not.toHaveBeenCalled()
  })
})

describe("NF-e de venda Full", () => {
  it("consulta uma venda individual por envio apenas depois de 404 por pedido", async () => {
    delete routes[invoiceByOrder]
    const result = await source().read(orderId)
    expect(result).toEqual({
      status: "authorized",
      key,
      orderId,
      packId,
      bytes: new TextEncoder().encode(xml),
    })
    expect(paths()).toEqual([
      "/users/me",
      orderPath,
      shipmentPath,
      packPath,
      invoiceByOrder,
      invoiceByShipment,
      path,
    ])
    expect(parse).toHaveBeenCalledOnce()
  })

  it("confere o único envio de ida de pedido sem pacote", async () => {
    routes[orderPath] = { ...order, shipping: {}, pack_id: null }
    routes[orderPath + "/shipments"] = [
      { id: 23, type: "return" },
      { id: 22, type: "forward" },
    ]
    routes[shipmentPath] = { id: 22, sender_id: 33, logistic_type: "fulfillment" }
    expect(await source().read(orderId)).toEqual({
      status: "authorized",
      key,
      orderId,
      bytes: new TextEncoder().encode(xml),
    })
    expect(paths()).not.toContain(packPath)
  })

  it.each(["cross_docking", "drop_off", "self_service"])(
    "ignora logística %s antes de consultar notas",
    async (type) => {
      routes[shipmentPath] = { ...shipment, logistic: { type } }
      expect(await source().read(orderId)).toEqual({ status: "other", orderId })
      expect(paths()).not.toContain(invoiceByOrder)
    },
  )

  it.each([401, 403, 429, 500, 503, 206])(
    "propaga falha HTTP %i sem repetir nem procurar por envio",
    async (code) => {
      routes[invoiceByOrder] = code
      await expect(source().read(orderId)).rejects.toMatchObject({ status: code })
      expect(paths()).not.toContain(invoiceByShipment)
      expect(parse).not.toHaveBeenCalled()
    },
  )

  it.each([
    { id: 33, site_id: "MLA" },
    { id: 54, site_id: "MLB" },
  ])("interrompe conta divergente", async (user) => {
    routes["/users/me"] = user
    await expect(source().read(orderId)).rejects.toThrow("vendedor")
    expect(paths()).toEqual(["/users/me"])
  })

  it.each([
    ["outro site", orderPath, { ...order, site_id: "MLA" }],
    ["outra venda", orderPath, { ...order, id: 77 }],
    ["outro vendedor", orderPath, { ...order, seller: { id: 32 } }],
    ["remetente ausente", shipmentPath, { ...shipment, origin: null }],
    ["remetente conflitante", shipmentPath, { ...shipment, sender_id: 44 }],
    ["logística conflitante", shipmentPath, { ...shipment, logistic_type: "self_service" }],
    ["logística desconhecida", shipmentPath, { ...shipment, logistic: { type: "unknown" } }],
    [
      "envio de devolução",
      shipmentPath,
      { ...shipment, logistic: { type: "fulfillment", direction: "return" } },
    ],
    ["pacote divergente", shipmentPath, { ...shipment, pack_id: 44 }],
    ["outro vendedor no envio", shipmentPath, { ...shipment, seller_id: 44 }],
    ["outro envio", shipmentPath, { ...shipment, id: 44 }],
    ["pacote coletivo", packPath, { ...pack, orders: [{ id: orderId }, { id: 34 }] }],
    ["outro vendedor no pacote", packPath, { ...pack, seller_id: 35 }],
    ["outro envio no pacote", packPath, { ...pack, shipment: { id: 24 } }],
    ["devolução", invoiceByOrder, { ...invoice, fiscal_data: { transaction_type: "devolution" } }],
    ["transferência", invoiceByOrder, { ...invoice, fiscal_data: { transaction_type: "inbound" } }],
    ["outro pedido na NF-e", invoiceByOrder, { ...invoice, order_id: 55 }],
    ["outro envio na NF-e", invoiceByOrder, { ...invoice, shipment_id: 11 }],
    [
      "outro emissor",
      invoiceByOrder,
      { ...invoice, issuer: { user_id: 33, identifications: { cnpj: "22222222222222" } } },
    ],
    ["outra nota em um item", invoiceByOrder, { ...invoice, items: [{ invoice_id: 89 }] }],
    ["outro vendedor em um item", invoiceByOrder, { ...invoice, items: [{ seller_id: 34 }] }],
    ["outro usuário no emissor", invoiceByOrder, { ...invoice, issuer: { user_id: 42 } }],
    [
      "outro pedido em um item",
      invoiceByOrder,
      { ...invoice, items: [...invoice.items, { external_order_id: 77 }] },
    ],
    [
      "chave de outra empresa",
      invoiceByOrder,
      {
        ...invoice,
        attributes: { ...attrs, invoice_key: key.replace(scope.issuer, "22222222222222") },
      },
    ],
    [
      "documento externo",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, invoice_source: "external" } },
    ],
    [
      "URL externa",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, xml_location: "https://example.invalid" + path } },
    ],
    [
      "homologação",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, environment_type: "homologation" } },
    ],
    [
      "status fiscal conflitante",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, status_code: 302 } },
    ],
    [
      "protocolo de cancelamento conflitante",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, cancellation_protocol: "100000000000002" } },
    ],
  ] as const)("reserva para revisão sem baixar o XML em caso de %s", async (_, route, value) => {
    routes[route] = value
    expect(await source().read(orderId)).toEqual({ orderId, status: "review" })
    expect(paths()).not.toContain(path)
  })

  it("exige vínculo explícito com a venda na nota acessada pelo envio", async () => {
    delete routes[invoiceByOrder]
    routes[invoiceByShipment] = { ...invoice, items: [] }
    expect(await source().read(orderId)).toEqual({ orderId, status: "review" })
    expect(paths()).not.toContain(path)
  })

  it("trata envio ausente conforme o status do pedido e propaga indisponibilidade", async () => {
    const reader = source()
    routes[orderPath] = { ...order, shipping: {} }
    expect(await reader.read(orderId)).toEqual({ orderId, status: "pending" })
    routes[orderPath] = { ...order, shipping: {}, status: "cancelled" }
    expect(await reader.read(orderId)).toEqual({ orderId, status: "other" })
    routes[orderPath + "/shipments"] = 429
    await expect(reader.read(orderId)).rejects.toMatchObject({ status: 429 })
    expect(paths()).not.toContain(invoiceByOrder)
  })

  it("distingue cancelamento fiscal de pedido cancelado sem nota", async () => {
    routes[orderPath] = { ...order, status: "cancelled" }
    const reader = source()
    delete routes[invoiceByOrder]
    delete routes[invoiceByShipment]
    expect(await reader.read(orderId)).toEqual({ orderId, status: "other" })
    routes[invoiceByOrder] = { ...invoice, status: "canceled", transaction_status: "canceled" }
    expect(await reader.read(orderId)).toEqual({ orderId, status: "canceled", key })
    routes[invoiceByOrder] = invoice
    expect(await reader.read(orderId)).toEqual({ orderId, status: "review" })
    expect(paths()).not.toContain(path)
  })

  it("deixa uma NF-e ainda não disponível para nova conferência", async () => {
    const reader = source()
    routes[path] = 404
    expect(await reader.read(orderId)).toEqual({ orderId, status: "pending" })
    delete routes[invoiceByOrder]
    delete routes[invoiceByShipment]
    expect(await reader.read(orderId)).toEqual({ orderId, status: "pending" })
  })

  it.each([
    [{ ...file, key: "0".repeat(44) }],
    [{ ...file, protocol: "100000000000009" }],
    [{ ...file, issuer: "22222222222222" }],
    [{ ...file, kind: "cancel" }],
    [file, file],
  ])("impede XML divergente de chegar ao arquivo", async (...rows) => {
    parse.mockReturnValueOnce(rows)
    expect(await source().read(orderId)).toEqual({ orderId, status: "review" })
  })

  it("não expõe XML com assinatura inválida", async () => {
    parse.mockImplementationOnce(() => {
      throw new InvalidUpload("invalid")
    })
    expect(await source().read(orderId)).toEqual({ orderId, status: "review" })
  })

  it("respeita a interrupção da consulta antes de abrir conexões", async () => {
    const abort = new AbortController()
    abort.abort()
    await expect(source(abort.signal).read(orderId)).rejects.toMatchObject({ name: "AbortError" })
    expect(request).not.toHaveBeenCalled()
  })
})
