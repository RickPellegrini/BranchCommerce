// Read-only source for the fiscal archive. A ZIP alone is not an order index:
// the issuer's XML can lack xPed. Resolve sales through the authenticated
// seller's order search, then confirm the actual outbound shipment and NF-e.
import { forwardShipment, identifier, object, units } from "../mercadolivre/full-api"
import { type Load, loader, SyncIssue } from "../mercadolivre/full-reader"
import { shippingFacts } from "../mercadolivre/shipping-facts"
import { downloadAuthorizedXml } from "./fetch-invoice"
import { InvalidUpload } from "./parse"

type Scope = { sellerId: string; issuer: string }
type Window = { from: string; to: string; history: boolean; offset: number; limit?: number }
type Row = Record<string, unknown>
export type FullRead =
  | { status: "authorized"; orderId: string; packId?: string; key: string; bytes: Uint8Array }
  | { status: "canceled"; orderId: string; key?: string }
  | { status: "review" | "pending" | "other"; orderId: string }

const decimal = /^[1-9]\d{0,23}$/
const canceled = (v: unknown) => v === "canceled" || v === "cancelled"
const conflicts = (expected: string, ...ids: unknown[]) =>
  ids.some((v) => v != null && identifier(v) !== expected)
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
  const senders = [
    shipment.sender_id,
    object(shipment.sender).id,
    object(shipment.origin).sender_id,
  ]
  const logistic = object(shipment.logistic)
  const types = [shipment.logistic_type, logistic.type, object(shipment.shipping).logistic_type]
  const type = shippingFacts(shipment).logisticType
  if (
    identifier(shipment.id) !== shipmentId ||
    !senders.some((v) => v != null) ||
    conflicts(sellerId, ...senders, shipment.seller_id) ||
    (shipment.site_id != null && shipment.site_id !== "MLB") ||
    (logistic.direction != null && logistic.direction !== "forward") ||
    !type ||
    types.some((v) => v != null && v !== type)
  )
    return "review"
  if (type === "fulfillment") return "full"
  return ["drop_off", "xd_drop_off", "cross_docking", "self_service", "turbo", "custom"].includes(
    type,
  )
    ? "other"
    : "review"
}

// A package with multiple orders would require a many-to-many association.
// Leave it for review instead of attaching the whole invoice to one of them.
function singleOrder(
  pack: Row | null,
  sellerId: string,
  packId: string,
  orderId: string,
  shipmentId: string,
) {
  if (
    !pack ||
    identifier(pack.id) !== packId ||
    identifier(object(pack.shipment).id) !== shipmentId ||
    !Array.isArray(pack.orders) ||
    pack.orders.length !== 1
  )
    return false
  const entry = object(pack.orders[0])
  return (
    identifier(entry.id) === orderId &&
    !conflicts(
      sellerId,
      pack.seller_id,
      object(pack.seller).id,
      entry.seller_id,
      object(entry.seller).id,
    )
  )
}

function sameSale(
  invoice: Row,
  scope: Scope,
  orderId: string,
  shipmentId: string,
  viaShipment: boolean,
) {
  const issuer = object(invoice.issuer)
  const cnpj = object(issuer.identifications).cnpj
  const attrs = object(invoice.attributes)
  if (invoice.items != null && !Array.isArray(invoice.items)) return false
  const orders = [invoice.order_id]
  if (Array.isArray(invoice.items)) {
    for (const item of invoice.items) {
      const row = object(item)
      if (
        !Object.keys(row).length ||
        conflicts(scope.sellerId, row.seller_id) ||
        conflicts(identifier(invoice.id), row.invoice_id)
      )
        return false
      orders.push(row.external_order_id, row.order_id)
    }
  }
  return (
    identifier(issuer.user_id) === scope.sellerId &&
    !conflicts(scope.sellerId, invoice.seller_id) &&
    (invoice.site_id == null || invoice.site_id === "MLB") &&
    (cnpj == null || String(cnpj).replace(/[./-]/g, "") === scope.issuer) &&
    !conflicts(shipmentId, invoice.shipment_id, object(invoice.shipment).id) &&
    !conflicts(orderId, ...orders) &&
    (!viaShipment || orders.some((id) => id != null)) &&
    object(invoice.fiscal_data).transaction_type === "sale" &&
    (attrs.invoice_source == null || attrs.invoice_source === "internal") &&
    (attrs.environment_type == null || attrs.environment_type === "production")
  )
}

export function createFullSource(token: string, signal: AbortSignal, scope: Scope) {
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

  // Hold only the order references for one page, never the buyer or payment data.
  let current = new Map<string, Row>()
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
    const refs = new Map<string, Row>()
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
      })
    }
    const next = offset + refs.size
    const nextOffset = next < total ? next : null
    previous = { from, to, history, nextOffset, total }
    current = refs
    return { orderIds: [...refs.keys()], total, nextOffset }
  }

  async function readSale(orderId: string): Promise<FullRead> {
    const review = { status: "review", orderId } as const
    if (!decimal.test(orderId)) return review
    await confirmSeller()
    const cached = current.get(orderId)
    const order =
      cached?.complete && cached.status && object(cached.shipping).id != null
        ? cached
        : await lookup(load, "/orders/" + orderId)
    if (
      !order ||
      identifier(order.id) !== orderId ||
      conflicts(sellerId, order.seller_id) ||
      (order.site_id != null && order.site_id !== "MLB") ||
      (order !== cached && identifier(object(order.seller).id) !== sellerId)
    )
      return review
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
        return review
      }
      if (!shipmentId) return absent
    }
    if (!decimal.test(shipmentId)) return review
    const shipment = await lookup(load, "/shipments/" + shipmentId)
    if (!shipment) return absent
    const kind = shippingKind(shipment, sellerId, shipmentId)
    if (kind !== "full") return { status: kind, orderId }
    const packId = identifier(order.pack_id)
    if (
      (order.pack_id != null && !decimal.test(packId)) ||
      (shipment.pack_id != null && (!packId || identifier(shipment.pack_id) !== packId))
    )
      return review
    const pack = packId ? await lookup(load, "/packs/" + packId) : null
    if (packId && !singleOrder(pack, sellerId, packId, orderId, shipmentId)) return review

    const base = "/users/" + sellerId + "/invoices/"
    const byOrder = await lookup(load, base + "orders/" + orderId)
    const invoice = byOrder ?? (await lookup(load, base + "shipments/" + shipmentId))
    if (!invoice) return absent
    if (!sameSale(invoice, scope, orderId, shipmentId, !byOrder)) return review
    const attrs = object(invoice.attributes)
    const key = attrs.invoice_key
    if (
      key != null &&
      (typeof key !== "string" ||
        !/^\d{6}[0-9A-Z]{12}\d{26}$/.test(key) ||
        key.slice(6, 20) !== issuer ||
        key.slice(20, 22) !== "55")
    )
      return review
    // A canceled order is not proof of a canceled NF-e. Report the fiscal
    // status separately, without inventing an event XML or recording a debit.
    if (canceled(invoice.status) || canceled(invoice.transaction_status)) {
      return { status: "canceled", orderId, ...(typeof key === "string" ? { key } : {}) }
    }
    if (
      stopped ||
      canceled(shipment.status) ||
      canceled(pack?.status) ||
      attrs.cancellation_protocol != null ||
      attrs.cancellation_date != null
    )
      return review
    if (invoice.status === "pending" || invoice.status === "processing") return absent
    if (typeof key !== "string" || invoice.status !== "authorized") return review
    try {
      const bytes = await downloadAuthorizedXml(token, signal, scope, invoice, orderId, shipmentId)
      return { status: "authorized", orderId, ...(packId ? { packId } : {}), key, bytes }
    } catch (error) {
      if (signal.aborted) throw error
      if (error instanceof SyncIssue && error.status === 404) return absent
      if (error instanceof InvalidUpload || (error instanceof SyncIssue && !error.status))
        return review
      throw error
    }
  }

  return { page, read: readSale }
}
