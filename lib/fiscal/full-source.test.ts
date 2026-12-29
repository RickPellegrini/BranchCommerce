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
const source = (
  signal = new AbortController().signal,
  onReview?: (id: string, reason: string) => void,
) => createFullSource("test-access", signal, scope, onReview)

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
    ["order_site", "outro site", orderPath, { ...order, site_id: "MLA" }],
    ["order_id", "outra venda", orderPath, { ...order, id: 77 }],
    ["order_seller", "outro vendedor", orderPath, { ...order, seller: { id: 32 } }],
    ["shipment_sender_missing", "remetente ausente", shipmentPath, { ...shipment, origin: null }],
    ["shipment_sender_id", "remetente conflitante", shipmentPath, { ...shipment, sender_id: 44 }],
    [
      "shipment_logistic_nested",
      "logística conflitante",
      shipmentPath,
      { ...shipment, logistic_type: "self_service" },
    ],
    [
      "shipment_logistics_unknown",
      "logística desconhecida",
      shipmentPath,
      { ...shipment, logistic: { type: "unknown" } },
    ],
    [
      "shipment_direction",
      "envio de devolução",
      shipmentPath,
      { ...shipment, logistic: { type: "fulfillment", direction: "return" } },
    ],
    ["shipment_pack_id", "pacote divergente", shipmentPath, { ...shipment, pack_id: 44 }],
    ["shipment_seller", "outro vendedor no envio", shipmentPath, { ...shipment, seller_id: 44 }],
    ["shipment_id", "outro envio", shipmentPath, { ...shipment, id: 44 }],
    [
      "pack_order_count",
      "pacote coletivo",
      packPath,
      { ...pack, orders: [{ id: orderId }, { id: 34 }] },
    ],
    ["pack_seller_id", "outro vendedor no pacote", packPath, { ...pack, seller_id: 35 }],
    ["pack_shipment", "outro envio no pacote", packPath, { ...pack, shipment: { id: 24 } }],
    [
      "invoice_transaction",
      "devolução",
      invoiceByOrder,
      { ...invoice, fiscal_data: { transaction_type: "devolution" } },
    ],
    [
      "invoice_transaction",
      "transferência",
      invoiceByOrder,
      { ...invoice, fiscal_data: { transaction_type: "inbound" } },
    ],
    ["invoice_order", "outro pedido na NF-e", invoiceByOrder, { ...invoice, order_id: 55 }],
    ["invoice_shipment_id", "outro envio na NF-e", invoiceByOrder, { ...invoice, shipment_id: 11 }],
    [
      "invoice_cnpj",
      "outro emissor",
      invoiceByOrder,
      { ...invoice, issuer: { user_id: 33, identifications: { cnpj: "22222222222222" } } },
    ],
    [
      "invoice_item_invoice",
      "outra nota em um item",
      invoiceByOrder,
      { ...invoice, items: [{ invoice_id: 89 }] },
    ],
    [
      "invoice_item_seller",
      "outro vendedor em um item",
      invoiceByOrder,
      { ...invoice, items: [{ seller_id: 34 }] },
    ],
    [
      "invoice_issuer",
      "outro usuário no emissor",
      invoiceByOrder,
      { ...invoice, issuer: { user_id: 42 } },
    ],
    [
      "invoice_item_external_order",
      "outro pedido em um item",
      invoiceByOrder,
      { ...invoice, items: [...invoice.items, { external_order_id: 77 }] },
    ],
    [
      "invoice_key_issuer",
      "chave de outra empresa",
      invoiceByOrder,
      {
        ...invoice,
        attributes: { ...attrs, invoice_key: key.replace(scope.issuer, "22222222222222") },
      },
    ],
    [
      "invoice_source",
      "documento externo",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, invoice_source: "external" } },
    ],
    [
      "xml_location",
      "URL externa",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, xml_location: "https://example.invalid" + path } },
    ],
    [
      "invoice_environment",
      "homologação",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, environment_type: "homologation" } },
    ],
    [
      "invoice_status_code",
      "status fiscal conflitante",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, status_code: 302 } },
    ],
    [
      "invoice_cancel_protocol",
      "protocolo de cancelamento conflitante",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, cancellation_protocol: "100000000000002" } },
    ],
    ["order_missing", "pedido indisponível", orderPath, 404],
    [
      "order_stopped",
      "pedido cancelado com nota ativa",
      orderPath,
      { ...order, status: "cancelled" },
    ],
    ["order_seller_id", "ID do vendedor da venda", orderPath, { ...order, seller_id: 42 }],
    ["order_pack_id", "ID de pacote inválido", orderPath, { ...order, pack_id: "abc" }],
    ["shipment_pack_unexpected", "pacote somente no envio", orderPath, { ...order, pack_id: null }],
    ["shipment_id_invalid", "ID do envio inválido", orderPath, { ...order, shipping: { id: "-" } }],
    ["shipment_site", "site do envio", shipmentPath, { ...shipment, site_id: "MLA" }],
    ["shipment_sender", "remetente aninhado", shipmentPath, { ...shipment, sender: { id: 42 } }],
    [
      "shipment_origin_sender",
      "remetente na origem",
      shipmentPath,
      { ...shipment, origin: { sender_id: 42 } },
    ],
    [
      "shipment_logistics_missing",
      "logística ausente",
      shipmentPath,
      { ...shipment, logistic: null },
    ],
    [
      "shipment_logistic_type",
      "modo indevido",
      shipmentPath,
      { ...shipment, logistic_type: "me2" },
    ],
    [
      "shipment_shipping_logistic",
      "logística do campo shipping",
      shipmentPath,
      { ...shipment, shipping: { logistic_type: "drop_off" } },
    ],
    ["pack_id", "pacote inválido", packPath, { ...pack, id: 55 }],
    ["pack_missing", "pacote ausente", packPath, 404],
    ["pack_orders_missing", "pedidos não informados", packPath, { ...pack, orders: null }],
    ["pack_order", "outra venda no pacote", packPath, { ...pack, orders: [{ id: 77 }] }],
    ["pack_seller", "vendedor aninhado do pacote", packPath, { ...pack, seller: { id: 42 } }],
    [
      "pack_order_seller_id",
      "ID do vendedor do item",
      packPath,
      { ...pack, orders: [{ id: orderId, seller_id: 42 }] },
    ],
    [
      "pack_order_seller",
      "vendedor aninhado do item",
      packPath,
      { ...pack, orders: [{ id: orderId, seller: { id: 42 } }] },
    ],
    ["pack_canceled", "pacote cancelado", packPath, { ...pack, status: "cancelled" }],
    ["shipment_canceled", "envio cancelado", shipmentPath, { ...shipment, status: "canceled" }],
    ["invoice_issuer_missing", "emissor sem ID", invoiceByOrder, { ...invoice, issuer: {} }],
    ["invoice_items", "itens inválidos", invoiceByOrder, { ...invoice, items: {} }],
    ["invoice_item_empty", "item ausente", invoiceByOrder, { ...invoice, items: [null] }],
    [
      "invoice_item_order",
      "ID do pedido em um item",
      invoiceByOrder,
      { ...invoice, items: [{ order_id: 77 }] },
    ],
    ["invoice_site", "site da NF-e", invoiceByOrder, { ...invoice, site_id: "MLA" }],
    ["invoice_seller", "vendedor da NF-e", invoiceByOrder, { ...invoice, seller_id: 42 }],
    [
      "invoice_shipment",
      "envio aninhado da NF-e",
      invoiceByOrder,
      { ...invoice, shipment: { id: 42 } },
    ],
    ["invoice_id", "ID inválido da NF-e", invoiceByOrder, { ...invoice, id: "?" }],
    ["invoice_status", "situação não autorizada", invoiceByOrder, { ...invoice, status: "failed" }],
    [
      "invoice_transaction_status",
      "situação da transação",
      invoiceByOrder,
      { ...invoice, transaction_status: "failed" },
    ],
    [
      "invoice_cancel_date",
      "data de cancelamento",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, cancellation_date: "2026-01-01" } },
    ],
    [
      "invoice_key_missing",
      "chave ausente",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, invoice_key: null } },
    ],
    [
      "invoice_key_type",
      "chave numérica",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, invoice_key: 123 } },
    ],
    [
      "invoice_key_format",
      "chave incompleta",
      invoiceByOrder,
      { ...invoice, attributes: { ...attrs, invoice_key: "123" } },
    ],
    [
      "invoice_key_model",
      "outro modelo",
      invoiceByOrder,
      {
        ...invoice,
        attributes: { ...attrs, invoice_key: key.slice(0, 20) + "65" + key.slice(22) },
      },
    ],
  ] as const)("registra %s sem baixar o XML em caso de %s", async (reason, _, route, value) => {
    routes[route] = value
    const onReview = vi.fn()
    expect(await source(undefined, onReview).read(orderId)).toEqual({ orderId, status: "review" })
    expect(onReview.mock.calls).toEqual([[orderId, reason]])
    expect(paths()).not.toContain(path)
  })

  it("exige vínculo explícito com a venda na nota acessada pelo envio", async () => {
    delete routes[invoiceByOrder]
    routes[invoiceByShipment] = { ...invoice, items: [] }
    const onReview = vi.fn()
    expect(await source(undefined, onReview).read(orderId)).toEqual({ orderId, status: "review" })
    expect(onReview.mock.calls).toEqual([[orderId, "invoice_order_missing"]])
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
    const onReview = vi.fn()
    expect(await source(undefined, onReview).read(orderId)).toEqual({ orderId, status: "review" })
    expect(onReview.mock.calls).toEqual([[orderId, "xml_validation"]])
  })

  it("não expõe XML com assinatura inválida", async () => {
    parse.mockImplementationOnce(() => {
      throw new InvalidUpload("invalid")
    })
    const onReview = vi.fn()
    expect(await source(undefined, onReview).read(orderId)).toEqual({ orderId, status: "review" })
    expect(onReview.mock.calls).toEqual([[orderId, "xml_invalid_upload"]])
  })

  it("separa diagnósticos em paralelo e não registra sucessos nem falhas temporárias", async () => {
    const onReview = vi.fn()
    const reader = source(undefined, onReview)
    const other = "234"
    routes["/orders/" + other] = { ...order, id: other, shipping: {} }
    routes["/orders/" + other + "/shipments"] = [{ id: 7, type: "return" }]
    await Promise.all([reader.read(orderId), reader.read(other), reader.read("0")])
    expect(onReview.mock.calls.sort()).toEqual([
      ["0", "order_id_invalid"],
      [other, "shipment_association"],
    ])
    onReview.mockClear()
    routes[invoiceByOrder] = 429
    await expect(reader.read(orderId)).rejects.toMatchObject({ status: 429 })
    routes[invoiceByOrder] = { ...invoice, status: "canceled" }
    expect((await reader.read(orderId)).status).toBe("canceled")
    routes[invoiceByOrder] = { ...invoice, status: "pending" }
    expect((await reader.read(orderId)).status).toBe("pending")
    routes[shipmentPath] = { ...shipment, logistic: { type: "drop_off" } }
    expect((await reader.read(orderId)).status).toBe("other")
    expect(onReview).not.toHaveBeenCalled()
  })

  it("respeita a interrupção da consulta antes de abrir conexões", async () => {
    const abort = new AbortController()
    abort.abort()
    await expect(source(abort.signal).read(orderId)).rejects.toMatchObject({ name: "AbortError" })
    expect(request).not.toHaveBeenCalled()
  })
})
