// Read-only source for the fiscal archive. A ZIP alone is not an order index:
// the issuer's XML can lack xPed. Resolve sales through the authenticated
// seller's order search, then confirm the actual outbound shipment and NF-e.
import { forwardShipment, identifier, object, units } from "../mercadolivre/full-api"
import { apiRoot, type Load, loader, SyncIssue } from "../mercadolivre/full-reader"
import { shippingFacts } from "../mercadolivre/shipping-facts"
import { downloadAuthorizedXml } from "./fetch-invoice"
import { fullDifference, fullSaleFacts, type FullDifference } from "./reconcile-full"
import { InvalidUpload } from "./parse"

type Scope = { sellerId: string; issuer: string }
type Window = { from: string; to: string; history: boolean; offset: number; limit?: number }
type Row = Record<string, unknown>
export type FullRead =
  | {
      status: "authorized"
      orderId: string
      packId?: string
      key: string
      bytes: Uint8Array
      difference?: FullDifference
    }
  | { status: "canceled"; orderId: string; key?: string }
  | { status: "review" | "pending" | "other"; orderId: string }

const decimal = /^[1-9]\d{0,23}$/
const canceled = (v: unknown) => v === "canceled" || v === "cancelled"
const conflicts = (expected: string, value: unknown) =>
  value != null && identifier(value) !== expected
const wrongAccount = () => new SyncIssue("Confira a conta do vendedor no Mercado Livre.")
const badPage = () =>
  new SyncIssue("A lista de vendas mudou ou veio incompleta. Repita a consulta.")

async function lookup(load: Load, path: string) {
  try {
    return await load(path)
  } catch (error) {
    if (error instanceof SyncIssue && error.status === 404) return null
    throw error
  }
}

// Never treat a transport mode, delivery speed or a listing's logistics as
// proof of fulfillment. Require the sending seller on the shipment itself.
function shippingKind(shipment: Row, sellerId: string, shipmentId: string) {
  const sender = object(shipment.sender)
  const origin = object(shipment.origin)
  const logistic = object(shipment.logistic)
  const shipping = object(shipment.shipping)
  const type = shippingFacts(shipment).logisticType
  if (identifier(shipment.id) !== shipmentId) return "shipment_id"
  if (shipment.sender_id == null && sender.id == null && origin.sender_id == null)
    return "shipment_sender_missing"
  if (conflicts(sellerId, shipment.sender_id)) return "shipment_sender_id"
  if (conflicts(sellerId, sender.id)) return "shipment_sender"
  if (conflicts(sellerId, origin.sender_id)) return "shipment_origin_sender"
  if (conflicts(sellerId, shipment.seller_id)) return "shipment_seller"
  if (shipment.site_id != null && shipment.site_id !== "MLB") return "shipment_site"
  if (logistic.direction != null && logistic.direction !== "forward") return "shipment_direction"
  if (!type) return "shipment_logistics_missing"
  if (shipment.logistic_type != null && shipment.logistic_type !== type)
    return "shipment_logistic_type"
  if (logistic.type != null && logistic.type !== type) return "shipment_logistic_nested"
  if (shipping.logistic_type != null && shipping.logistic_type !== type)
    return "shipment_shipping_logistic"
  if (type === "fulfillment") return "full"
  return ["drop_off", "xd_drop_off", "cross_docking", "self_service", "turbo", "custom"].includes(
    type,
  )
    ? "other"
    : "shipment_logistics_unknown"
}

// A package with multiple orders would require a many-to-many association.
// Leave it for review instead of attaching the whole invoice to one of them.
function packIssue(
  pack: Row | null,
  sellerId: string,
  packId: string,
  orderId: string,
  shipmentId: string,
) {
  if (!pack) return "pack_missing"
  if (identifier(pack.id) !== packId) return "pack_id"
  if (identifier(object(pack.shipment).id) !== shipmentId) return "pack_shipment"
  if (!Array.isArray(pack.orders)) return "pack_orders_missing"
  if (pack.orders.length !== 1) return "pack_order_count"
  const entry = object(pack.orders[0])
  if (identifier(entry.id) !== orderId) return "pack_order"
  if (conflicts(sellerId, pack.seller_id)) return "pack_seller_id"
  if (conflicts(sellerId, object(pack.seller).id)) return "pack_seller"
  if (conflicts(sellerId, entry.seller_id)) return "pack_order_seller_id"
  if (conflicts(sellerId, object(entry.seller).id)) return "pack_order_seller"
}

function saleIssue(
  invoice: Row,
  scope: Scope,
  orderId: string,
  shipmentId: string,
  viaShipment: boolean,
) {
  const issuer = object(invoice.issuer)
  const cnpj = object(issuer.identifications).cnpj
  const attrs = object(invoice.attributes)
  if (invoice.items != null && !Array.isArray(invoice.items)) return "invoice_items"
  let hasOrder = invoice.order_id != null
  if (Array.isArray(invoice.items)) {
    for (const item of invoice.items) {
      const row = object(item)
      if (!Object.keys(row).length) return "invoice_item_empty"
      if (conflicts(scope.sellerId, row.seller_id)) return "invoice_item_seller"
      if (conflicts(identifier(invoice.id), row.invoice_id)) return "invoice_item_invoice"
      if (conflicts(orderId, row.external_order_id)) return "invoice_item_external_order"
      if (conflicts(orderId, row.order_id)) return "invoice_item_order"
      if (row.external_order_id != null || row.order_id != null) hasOrder = true
    }
  }
  if (issuer.user_id == null) return "invoice_issuer_missing"
  if (identifier(issuer.user_id) !== scope.sellerId) return "invoice_issuer"
  if (conflicts(scope.sellerId, invoice.seller_id)) return "invoice_seller"
  if (invoice.site_id != null && invoice.site_id !== "MLB") return "invoice_site"
  if (cnpj != null && String(cnpj).replace(/[./-]/g, "") !== scope.issuer) return "invoice_cnpj"
  if (conflicts(shipmentId, invoice.shipment_id)) return "invoice_shipment_id"
  if (conflicts(shipmentId, object(invoice.shipment).id)) return "invoice_shipment"
  if (conflicts(orderId, invoice.order_id)) return "invoice_order"
  if (viaShipment && !hasOrder) return "invoice_order_missing"
  if (object(invoice.fiscal_data).transaction_type !== "sale") return "invoice_transaction"
  if (attrs.invoice_source != null && attrs.invoice_source !== "internal") return "invoice_source"
  if (attrs.environment_type != null && attrs.environment_type !== "production")
    return "invoice_environment"
}

// The shared XML loader rejects inconsistent metadata before downloading.
// Identify the failing field without reporting provider data or error messages.
function xmlIssue(invoice: Row, sellerId: string) {
  const attrs = object(invoice.attributes)
  const id = identifier(invoice.id)
  if (!decimal.test(id)) return "invoice_id"
  if (invoice.transaction_status != null && invoice.transaction_status !== "authorized")
    return "invoice_transaction_status"
  if (attrs.status_code != null && !["100", "150"].includes(String(attrs.status_code)))
    return "invoice_status_code"
  const path = "/users/" + sellerId + "/invoices/documents/xml/" + id + "/authorized"
  if (attrs.xml_location !== path && attrs.xml_location !== apiRoot + path) return "xml_location"
  return "xml_validation"
}

export function createFullSource(
  token: string,
  signal: AbortSignal,
  scope: Scope,
  onReview?: (orderId: string, reason: string) => void,
) {
  const { sellerId, issuer } = scope
  if (!token || !decimal.test(sellerId) || !/^[0-9A-Z]{12}\d{2}$/.test(issuer)) throw wrongAccount()
  const load = loader(token, signal)
  let account: Promise<void> | undefined
  function confirmSeller() {
    signal.throwIfAborted()
    return (account ??= load("/users/me").then((user) => {
      if (identifier(user.id) !== sellerId || user.site_id !== "MLB") throw wrongAccount()
    }))
  }

  // Hold only references and comparable order facts, never buyer or payment data.
  let current = new Map<string, Row & { facts: ReturnType<typeof fullSaleFacts> }>()
  let previous:
    | { from: string; to: string; history: boolean; nextOffset: number | null; total: number }
    | undefined
  async function page({ from, to, offset, limit = 50, history }: Window) {
    const start = Date.parse(from),
      end = Date.parse(to)
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start > end ||
      units(offset) == null ||
      !units(limit) ||
      limit > 50
    )
      throw badPage()
    await confirmSeller()
    const field = history ? "order.date_created" : "order.date_last_updated"
    const params = new URLSearchParams({
      seller: sellerId,
      sort: "date_desc",
      offset: String(offset),
      limit: String(limit),
      [field + ".from"]: new Date(start).toISOString().replace(/Z$/, "-00:00"),
      [field + ".to"]: new Date(end).toISOString().replace(/Z$/, "-00:00"),
    })
    const result = await load("/orders/search?" + params.toString())
    const paging = object(result.paging)
    const total = units(paging.total)
    const contiguous =
      previous?.from === from &&
      previous.to === to &&
      previous.history === history &&
      previous.nextOffset === offset &&
      previous.total === total
    if (
      total === undefined ||
      !Array.isArray(result.results) ||
      (paging.offset !== undefined && paging.offset !== offset) ||
      result.results.length > limit ||
      // A shrinking result set can put a valid offset past the last row.
      // Return its new total so the worker can restart this window from zero.
      (result.results.length > 0 && offset + result.results.length > total) ||
      (!result.results.length && offset < total)
    )
      throw badPage()
    const refs: typeof current = new Map()
    for (const raw of result.results) {
      const row = object(raw)
      const id = identifier(row.id)
      if (
        identifier(object(row.seller).id) !== sellerId ||
        conflicts(sellerId, row.seller_id) ||
        (row.site_id != null && row.site_id !== "MLB")
      )
        throw wrongAccount()
      if (!decimal.test(id) || refs.has(id) || (contiguous && current.has(id))) throw badPage()
      refs.set(id, {
        id,
        status: row.status,
        shipping: { id: object(row.shipping).id },
        canceled: row.cancel_detail != null,
        pack_id: row.pack_id,
        complete: "pack_id" in row,
        facts: fullSaleFacts(row),
      })
    }
    const next = offset + refs.size
    const nextOffset = next < total ? next : null
    previous = { from, to, history, nextOffset, total }
    current = refs
    return { orderIds: [...refs.keys()], total, nextOffset }
  }

  async function readSale(orderId: string): Promise<FullRead> {
    // Keep each diagnosis local to this read, including concurrent requests.
    function review(reason: string) {
      onReview?.(orderId, reason)
      return { status: "review", orderId } as const
    }
    if (!decimal.test(orderId)) return review("order_id_invalid")
    await confirmSeller()
    const cached = current.get(orderId)
    const order =
      cached?.complete && cached.status && object(cached.shipping).id != null
        ? cached
        : await lookup(load, "/orders/" + orderId)
    if (!order) return review("order_missing")
    if (identifier(order.id) !== orderId) return review("order_id")
    if (conflicts(sellerId, order.seller_id)) return review("order_seller_id")
    if (order.site_id != null && order.site_id !== "MLB") return review("order_site")
    if (order !== cached && identifier(object(order.seller).id) !== sellerId)
      return review("order_seller")
    const stopped =
      canceled(order.status) ||
      order.status === "invalid" ||
      order.cancel_detail != null ||
      order.canceled === true
    const absent = { status: stopped ? "other" : "pending", orderId } as const
    const shipping = object(order.shipping)
    let shipmentId = identifier(shipping.id)
    if (shipping.id == null) {
      const shipments = await load
        .association("/orders/" + orderId + "/shipments")
        .catch((error: unknown) => {
          if (error instanceof SyncIssue && error.status === 404) return null
          throw error
        })
      try {
        shipmentId = forwardShipment(shipments)
      } catch {
        return review("shipment_association")
      }
      if (!shipmentId) return absent
    }
    if (!decimal.test(shipmentId)) return review("shipment_id_invalid")
    const shipment = await lookup(load, "/shipments/" + shipmentId)
    if (!shipment) return absent
    const kind = shippingKind(shipment, sellerId, shipmentId)
    if (kind === "other") return { status: kind, orderId }
    if (kind !== "full") return review(kind)
    const packId = identifier(order.pack_id)
    if (order.pack_id != null && !decimal.test(packId)) return review("order_pack_id")
    if (shipment.pack_id != null && !packId) return review("shipment_pack_unexpected")
    if (shipment.pack_id != null && identifier(shipment.pack_id) !== packId)
      return review("shipment_pack_id")
    const pack = packId ? await lookup(load, "/packs/" + packId) : null
    if (packId) {
      const issue = packIssue(pack, sellerId, packId, orderId, shipmentId)
      if (issue) return review(issue)
    }

    const base = "/users/" + sellerId + "/invoices/"
    const byOrder = await lookup(load, base + "orders/" + orderId)
    const invoice = byOrder ?? (await lookup(load, base + "shipments/" + shipmentId))
    if (!invoice) return absent
    const issue = saleIssue(invoice, scope, orderId, shipmentId, !byOrder)
    if (issue) return review(issue)
    const attrs = object(invoice.attributes)
    const key = attrs.invoice_key
    if (key != null) {
      if (typeof key !== "string") return review("invoice_key_type")
      if (!/^\d{6}[0-9A-Z]{12}\d{26}$/.test(key)) return review("invoice_key_format")
      if (key.slice(6, 20) !== issuer) return review("invoice_key_issuer")
      if (key.slice(20, 22) !== "55") return review("invoice_key_model")
    }
    // A canceled order is not proof of a canceled NF-e. Report the fiscal
    // status separately, without inventing an event XML or recording a debit.
    if (canceled(invoice.status) || canceled(invoice.transaction_status)) {
      return { status: "canceled", orderId, ...(typeof key === "string" ? { key } : {}) }
    }
    if (stopped) return review("order_stopped")
    if (canceled(shipment.status)) return review("shipment_canceled")
    if (canceled(pack?.status)) return review("pack_canceled")
    if (attrs.cancellation_protocol != null) return review("invoice_cancel_protocol")
    if (attrs.cancellation_date != null) return review("invoice_cancel_date")
    if (invoice.status === "pending" || invoice.status === "processing") return absent
    if (typeof key !== "string") return review("invoice_key_missing")
    if (invoice.status !== "authorized") return review("invoice_status")
    try {
      const facts = order === cached ? cached.facts : fullSaleFacts(order)
      let difference: FullDifference | undefined
      const bytes = await downloadAuthorizedXml(
        token,
        signal,
        scope,
        invoice,
        orderId,
        shipmentId,
        (file) => {
          difference = fullDifference(facts, file)
        },
      )
      return {
        status: "authorized",
        orderId,
        ...(packId ? { packId } : {}),
        key,
        bytes,
        difference,
      }
    } catch (error) {
      if (signal.aborted) throw error
      if (error instanceof SyncIssue && error.status === 404) return absent
      if (error instanceof InvalidUpload) return review("xml_invalid_upload")
      if (error instanceof SyncIssue && !error.status) return review(xmlIssue(invoice, sellerId))
      throw error
    }
  }

  return { page, read: readSale }
}
