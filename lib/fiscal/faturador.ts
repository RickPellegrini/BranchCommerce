import { onlyOrder, resolveFiscalOrder } from "./order-reference"
import { findFullInvoice } from "./fulfillment-invoice"
import { createHash } from "node:crypto"
import {
  identifier,
  lines,
  movement,
  object,
  shipmentOrders,
  type OrderLine,
} from "../mercadolivre/full-api"
import { apiRoot, type Load, SyncIssue, loader } from "../mercadolivre/full-reader"
import { shippingFacts } from "../mercadolivre/shipping-facts"

export type FiscalFinding = {
  state: "invoice" | "external" | "full" | "review" | "ready" | "uncertain" | "confirmed"
  message: string
  orderId: string
  resolvedOrderId?: string
  packId?: string
  saleDate?: string
  amountCents?: number
  logistics?: string
  title?: string
  items?: (OrderLine & { title?: string })[]
  ticket?: string
}
type Scope = { sellerId: string; issuer?: string }
type Candidate = { shipmentId: string; packId?: string; fingerprint: string }
type Inspection = { finding: FiscalFinding; candidate?: Candidate }
const numberId = /^[1-9]\d{0,23}$/
const logisticsLabels = new Map([
  ["fulfillment", "Full"],
  ["self_service", "Flex"],
  ["xd_drop_off", "Agência"],
  ["drop_off", "Agência"],
  ["cross_docking", "Coleta"],
])
const reviewMessage =
  "Confira a venda e o envio no Mercado Livre. A emissão está bloqueada para evitar duplicidade."
const uncertainMessage =
  "Ainda não foi possível confirmar a autorização. Consulte novamente sem emitir outra nota."

// A missing document in one source alone never authorizes a write.
async function lookup(load: Load, path: string) {
  try {
    return await load(path)
  } catch (error) {
    if (error instanceof SyncIssue && error.status === 404) return null
    throw error
  }
}

function authorized(
  invoice: Record<string, unknown>,
  scope: Scope,
  orderId: string,
  shipmentId: string,
  requireProof = true,
) {
  const attrs = object(invoice.attributes)
  const issuer = object(invoice.issuer)
  const cnpj = object(issuer.identifications).cnpj
  const key = attrs.invoice_key
  return (
    invoice.status === "authorized" &&
    invoice.transaction_status === "authorized" &&
    object(invoice.fiscal_data).transaction_type === "sale" &&
    (attrs.environment_type === "production" ||
      (!requireProof && attrs.environment_type == null)) &&
    attrs.cancellation_protocol == null &&
    (attrs.invoice_source == null || attrs.invoice_source === "internal") &&
    (["100", "150"].includes(String(attrs.status_code)) ||
      (!requireProof && attrs.status_code == null)) &&
    typeof key === "string" &&
    /^\d{6}[0-9A-Z]{12}\d{26}$/.test(key) &&
    key.slice(20, 22) === "55" &&
    (!scope.issuer || key.slice(6, 20) === scope.issuer) &&
    (cnpj == null || String(cnpj).replace(/[.\/-]/g, "") === key.slice(6, 20)) &&
    identifier(issuer.user_id) === scope.sellerId &&
    (invoice.seller_id == null || identifier(invoice.seller_id) === scope.sellerId) &&
    (!requireProof ||
      identifier(invoice.order_id) === orderId ||
      (Array.isArray(invoice.items) &&
        invoice.items.some((entry) => identifier(object(entry).external_order_id) === orderId))) &&
    (invoice.order_id == null || identifier(invoice.order_id) === orderId) &&
    (!Array.isArray(invoice.items) ||
      invoice.items.every(
        (entry) =>
          object(entry).external_order_id == null ||
          identifier(object(entry).external_order_id) === orderId,
      )) &&
    (object(invoice.shipment).id == null ||
      identifier(object(invoice.shipment).id) === shipmentId) &&
    (invoice.shipment_id == null || identifier(invoice.shipment_id) === shipmentId)
  )
}

export async function inspectSale(
  load: Load,
  scope: Scope,
  reference: string,
  allowPack = true,
): Promise<Inspection> {
  const { sellerId, issuer } = scope
  const view: Omit<FiscalFinding, "state" | "message"> = { orderId: reference }
  const stop = (message = reviewMessage, state: FiscalFinding["state"] = "review"): Inspection => ({
    finding: { ...view, state, message },
  })
  if (!numberId.test(sellerId) || !numberId.test(reference)) return stop()
  const user = await load("/users/me")
  if (identifier(user.id) !== sellerId || user.site_id !== "MLB")
    return stop("Confira se a conta vinculada é a vendedora no Brasil.")
  const resolved = await resolveFiscalOrder(load, sellerId, reference, allowPack)
  if (!resolved)
    return stop(
      "Não foi possível confirmar uma venda única para esta referência. Confira o vendedor e os pedidos do pacote.",
    )
  const { order, orderId, viaPack } = resolved
  if (viaPack) view.resolvedOrderId = orderId
  const shipmentId = identifier(object(order.shipping).id)
  const packId = order.pack_id == null ? undefined : identifier(order.pack_id)
  if (!numberId.test(shipmentId) || (packId !== undefined && !numberId.test(packId))) return stop()
  if (packId) view.packId = packId
  const created = typeof order.date_created === "string" ? Date.parse(order.date_created) : NaN
  if (Number.isFinite(created)) view.saleDate = new Date(created).toISOString()
  if (
    order.currency_id === "BRL" &&
    typeof order.total_amount === "number" &&
    order.total_amount > 0 &&
    Number.isSafeInteger(Math.round(order.total_amount * 100)) &&
    Math.round(order.total_amount * 100) / 100 === order.total_amount
  )
    view.amountCents = Math.round(order.total_amount * 100)
  if (Array.isArray(order.order_items)) {
    const title = object(object(order.order_items[0]).item).title
    if (typeof title === "string")
      view.title =
        title.slice(0, 95) +
        (order.order_items.length > 1 ? " e mais " + (order.order_items.length - 1) : "")
  }
  const shipment = await lookup(load, "/shipments/" + shipmentId)
  if (!shipment)
    return stop(
      "Pedido localizado, mas o envio não foi encontrado no Mercado Livre. Confira os detalhes da venda.",
    )
  if (shipment.pack_id != null && identifier(shipment.pack_id) !== packId) return stop()

  const kind = movement(sellerId, order, shipment)
  const { logisticType, mode } = shippingFacts(shipment)
  view.logistics = logisticsLabels.get(logisticType ?? "") ?? "Outra modalidade"
  const root = "/users/" + sellerId + "/invoices/"
  const isFull = kind === "full" || logisticType === "fulfillment"
  const existing =
    (await lookup(load, root + "orders/" + orderId)) ??
    (isFull ? await findFullInvoice(load, sellerId, orderId, shipmentId, shipment) : null)
  if (existing) {
    if (authorized(existing, scope, orderId, shipmentId, false))
      return stop("O Faturador já autorizou uma nota. Confira o XML antes de importar.", "invoice")
    if (
      existing.status === "cancelled" ||
      existing.status === "canceled" ||
      object(existing.attributes).cancellation_protocol != null
    )
      return stop(
        "Há registro de cancelamento. Confira a nota e o pedido antes de qualquer nova emissão.",
      )
    return stop(
      "O Faturador já tem um registro para a venda. Confira a situação no Mercado Livre antes de continuar.",
    )
  }
  if (isFull)
    return stop(
      "O Mercado Livre emite automaticamente no Full. O XML ainda não foi confirmado para este pedido.",
      "full",
    )
  const related = await lookup(load, root + "shipments/" + shipmentId)
  if (related)
    return stop(
      "O Faturador já tem um registro para o envio. Confira o pedido e a situação da nota.",
    )
  const external = await lookup(load, "/shipments/" + shipmentId + "/invoice_data?siteId=MLB")
  if (external)
    return stop(
      "Há dados de nota no envio. Confira o XML no emissor de origem antes de importar.",
      "external",
    )
  // Never create a candidate, reservation or write from a cart reference.
  if (viaPack)
    return stop(
      "Pacote localizado. Nenhuma nota confirmada. Confira a venda no Mercado Livre pelo número do pedido.",
    )
  if (packId) {
    const pack = await load("/packs/" + packId)
    const entry = object(Array.isArray(pack.orders) ? pack.orders[0] : null)
    if (
      packId === orderId ||
      onlyOrder(pack, packId) !== orderId ||
      identifier(object(pack.shipment).id) !== shipmentId ||
      [pack.seller_id, object(pack.seller).id, entry.seller_id, object(entry.seller).id].some(
        (id) => id != null && identifier(id) !== sellerId,
      )
    )
      return stop(
        "Carrinho com vários pedidos ou envio divergente. Confira o pacote inteiro no Mercado Livre.",
      )
    const docs = await lookup(load, "/packs/" + packId + "/fiscal_documents")
    if (docs && (!Array.isArray(docs.fiscal_documents) || docs.fiscal_documents.length > 0))
      return stop("Confira os documentos fiscais do pacote antes de emitir.", "external")
  }
  if (!issuer)
    return stop("Importe primeiro o XML de uma nota da empresa para confirmar o CNPJ do emitente.")
  const identity = object(user.identification)
  if (
    !/^[A-Z0-9]{12}\d{2}$/.test(issuer) ||
    identity.type !== "CNPJ" ||
    typeof identity.number !== "string" ||
    identity.number.replace(/[.\s\/-]/g, "") !== issuer
  )
    return stop(
      "Não foi possível confirmar o CNPJ do vendedor com o histórico fiscal desta empresa.",
    )
  if (
    order.status === "paid" &&
    order.cancel_detail == null &&
    shipment.status === "handling" &&
    shipment.substatus === "invoice_pending"
  )
    return stop(
      "O envio ainda está em preparação. Consulte novamente quando estiver pronto para envio.",
    )
  if (logisticType === "self_service" && shipment.substatus !== "invoice_pending")
    return stop(
      "O envio Flex não indica uma nota pendente. Confira a situação no Faturador antes de prosseguir.",
    )
  if (
    order.status !== "paid" ||
    [order.site_id, shipment.site_id].some((site) => site != null && site !== "MLB") ||
    [order.seller_id, shipment.seller_id].some((id) => id != null && identifier(id) !== sellerId) ||
    order.cancel_detail != null ||
    order.currency_id !== "BRL" ||
    kind !== "reserve" ||
    mode !== "me2" ||
    [
      object(shipment.logistic).mode,
      object(shipment.shipping).mode,
      object(order.shipping).mode,
    ].some((v) => v != null && v !== mode) ||
    !logisticType ||
    !["self_service", "xd_drop_off", "drop_off", "cross_docking"].includes(logisticType) ||
    shipment.status !== "ready_to_ship" ||
    shipment.substatus !== "invoice_pending" ||
    [
      shipment.logistic_type,
      object(shipment.logistic).type,
      object(shipment.shipping).logistic_type,
      object(order.shipping).logistic_type,
      object(object(order.shipping).logistic).type,
    ].some((v) => v != null && v !== logisticType)
  )
    return stop(
      "A emissão assistida exige uma venda paga por Agência, Coleta ou Flex, ainda aguardando a nota no envio.",
    )
  const assoc = await load.association("/shipments/" + shipmentId + "/orders")
  if (
    !Array.isArray(assoc) ||
    !assoc.length ||
    assoc.some(
      (entry) =>
        identifier(object(entry).seller_id) !== sellerId ||
        (object(entry).pack_id != null && identifier(object(entry).pack_id) !== packId),
    )
  )
    return stop(
      "O vínculo entre o envio e os pedidos ainda não foi confirmado. Consulte novamente no Mercado Livre.",
    )
  const orders = shipmentOrders(assoc, sellerId)
  if (orders.size !== 1 || !orders.has(orderId))
    return stop("O envio reúne outras vendas. Confira todos os pedidos do pacote no Mercado Livre.")
  const products = lines(order)
  if (
    products.length > 8 ||
    products.some(({ quantity }) => !Number.isSafeInteger(quantity)) ||
    !Number.isSafeInteger(Number(orderId)) ||
    !view.amountCents ||
    !view.saleDate
  )
    return stop()
  for (const { itemId, variationId } of products) {
    const item = await load(
      "/can_invoice/items/" + itemId + (variationId ? "/variations/" + variationId : ""),
    )
    if (
      item.status !== true ||
      identifier(item.seller_id) !== sellerId ||
      item.item_id !== itemId ||
      String(item.variation_id ?? "") !== variationId
    )
      return stop(
        "Revise os dados fiscais do anúncio " +
          itemId +
          (variationId ? " e da variação " + variationId : "") +
          " no Faturador.",
      )
  }
  const details = Array.isArray(order.order_items)
    ? order.order_items.map((row) => object(object(row).item))
    : []
  const items = products.map((line) => {
    const title = details.find(
      (item) =>
        identifier(item.id) === line.itemId && identifier(item.variation_id) === line.variationId,
    )?.title
    return typeof title === "string" ? { ...line, title: title.slice(0, 95) } : line
  })
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        sellerId,
        issuer,
        orderId,
        packId,
        shipmentId,
        logisticType,
        items,
        order.total_amount,
        order.date_created,
        order.last_updated,
        order.date_last_updated,
        shipment.last_updated,
        view.title,
      ]),
    )
    .digest("hex")
  return {
    finding: {
      ...view,
      state: "ready",
      items,
      message:
        "Confira o pedido e o valor. A emissão será solicitada ao Faturador do Mercado Livre.",
    },
    candidate: { shipmentId, ...(packId ? { packId } : {}), fingerprint },
  }
}

// Only after a durable reservation. A timeout is not evidence of rejection.
// Do not retry this POST or infer authorization from its HTTP status.
export async function requestInvoice(
  token: string,
  scope: Scope & { branch: boolean },
  orderId: string,
  shipmentId: string,
) {
  const unknown = { state: "uncertain", orderId, message: uncertainMessage } as const
  if (
    scope.branch !== true ||
    process.env.VERCEL_ENV !== "production" ||
    !scope.issuer ||
    !numberId.test(scope.sellerId) ||
    !numberId.test(orderId) ||
    !Number.isSafeInteger(Number(orderId)) ||
    !numberId.test(shipmentId)
  )
    return unknown
  try {
    const res = await fetch(apiRoot + "/users/" + scope.sellerId + "/invoices/orders", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ orders: [Number(orderId)] }),
      signal: AbortSignal.timeout(12000),
      redirect: "error",
      cache: "no-store",
    })
    if (![200, 201].includes(res.status)) return unknown
    const response = object(await res.json())
    // The immediate reply may omit optional attributes. Only a fresh, complete order query confirms authorization.
    if (!authorized(response, scope, orderId, shipmentId, false)) return unknown
    const verified = await loader(token)("/users/" + scope.sellerId + "/invoices/orders/" + orderId)
    if (
      !authorized(verified, scope, orderId, shipmentId) ||
      object(verified.attributes).invoice_key !== object(response.attributes).invoice_key
    )
      return unknown
    return {
      state: "confirmed",
      orderId,
      message: "O Faturador confirmou a autorização. Busque o XML para conferir e importar.",
    } as const
  } catch {
    return unknown
  }
}
