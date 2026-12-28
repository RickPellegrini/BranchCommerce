import { identifier, object, shipmentOrders } from "@/lib/mercadolivre/full-api"
import { type Load, SyncIssue } from "@/lib/mercadolivre/full-reader"

type Target = { key: string; reference: string; sellerId: string }
type Result =
  | { matched: true; orderId: string; source: "faturador" | "envio" }
  | { matched: false; message: string }

const decimalId = /^[1-9]\d{0,23}$/
const review = (message: string): Result => ({ matched: false, message })
const mismatch = "Dados divergentes no Mercado Livre. Confira a venda e a chave da nota."
const ambiguous = "Não foi possível identificar uma única venda. Confira os pedidos do pacote."

// A missing resource on one endpoint may exist on the other. Permission errors,
// rate limits and partial responses are not evidence that a document is absent.
async function lookup(load: Load, path: string) {
  try {
    return await load(path)
  } catch (error) {
    if (error instanceof SyncIssue && error.status === 404) return null
    throw error
  }
}

function onlyOrder(pack: Record<string, unknown>, packId: string) {
  if (
    identifier(pack.id) !== packId ||
    !Array.isArray(pack.orders) ||
    pack.orders.length !== 1 ||
    pack.status === "cancelled" ||
    pack.status === "canceled"
  )
    return ""
  const id = identifier(object(pack.orders[0]).id)
  return decimalId.test(id) ? id : ""
}

function authorizedSale(invoice: Record<string, unknown>, target: Target, orderId: string) {
  const attrs = object(invoice.attributes)
  const issuer = object(invoice.issuer)
  const cnpj = object(issuer.identifications).cnpj
  const kind = object(invoice.fiscal_data).transaction_type
  return (
    attrs.invoice_key === target.key &&
    attrs.cancellation_protocol == null &&
    invoice.status === "authorized" &&
    (invoice.transaction_status == null || invoice.transaction_status === "authorized") &&
    (kind == null || kind === "sale") &&
    (invoice.order_id == null || identifier(invoice.order_id) === orderId) &&
    (invoice.seller_id == null || identifier(invoice.seller_id) === target.sellerId) &&
    (issuer.user_id == null || identifier(issuer.user_id) === target.sellerId) &&
    (cnpj == null || String(cnpj).replace(/[./-]/g, "") === target.key.slice(6, 20)) &&
    (attrs.environment_type == null || attrs.environment_type === "production") &&
    (attrs.status_code == null || ["100", "150"].includes(String(attrs.status_code)))
  )
}

// The historical XML's compra/xPed may be an order or a pack. Never complete
// the truncated product-level xPed or guess a sale from the amount and SKU.
export async function matchFiscalSale(load: Load, target: Target): Promise<Result> {
  const { sellerId, reference, key } = target
  if (
    !decimalId.test(reference) ||
    !decimalId.test(sellerId) ||
    !/^\d{6}[0-9A-Z]{12}\d{26}$/.test(key)
  )
    return review("Confira a referência completa da compra e a chave no XML.")
  if (identifier((await load("/users/me")).id) !== sellerId)
    return review("A conta do Mercado Livre mudou. Confira a conexão.")

  let orderId = reference
  let order = await lookup(load, "/orders/" + reference)
  let pack = null
  if (!order) {
    pack = await lookup(load, "/packs/" + reference)
    if (!pack) return review("Referência da compra não localizada nos pedidos ou pacotes da conta.")
    orderId = onlyOrder(pack, reference)
    if (!orderId) return review(ambiguous)
    order = await lookup(load, "/orders/" + orderId)
    if (!order || identifier(order.pack_id) !== reference) return review(mismatch)
  }
  if (
    identifier(order.id) !== orderId ||
    identifier(object(order.seller).id) !== sellerId ||
    order.status === "cancelled" ||
    order.status === "canceled"
  )
    return review(mismatch)

  // The current ledger stores one order per note. Defer multi-order packs to review.
  const packId = identifier(order.pack_id)
  if (order.pack_id != null && !decimalId.test(packId)) return review(mismatch)
  if (!pack && packId) pack = await lookup(load, "/packs/" + packId)
  if (packId && (!pack || onlyOrder(pack, packId) !== orderId)) return review(ambiguous)
  const shipping = object(order.shipping).id
  const packShipment = object(pack?.shipment).id
  const shipmentId = identifier(shipping ?? packShipment)
  if (packShipment != null && identifier(packShipment) !== shipmentId) return review(mismatch)

  const invoice = await lookup(load, "/users/" + sellerId + "/invoices/orders/" + orderId)
  if (invoice) {
    if (!authorizedSale(invoice, target, orderId)) return review(mismatch)
    return { matched: true, orderId, source: "faturador" }
  }

  // An external XML was imported against a shipment, which can group orders.
  // Require an unambiguous reverse link before recording any single order.
  if (!decimalId.test(shipmentId))
    return review("Envio não identificado. Confira a referência na venda.")
  const association = await load.association("/shipments/" + shipmentId + "/orders")
  let orders
  try {
    orders = shipmentOrders(association, sellerId)
  } catch {
    return review(ambiguous)
  }
  if (orders.size !== 1 || !orders.has(orderId)) return review(ambiguous)
  const data = await lookup(load, "/shipments/" + shipmentId + "/invoice_data?siteId=MLB")
  if (!data)
    return review("Nenhum vínculo confirmado no Faturador ou no envio. Confira a nota na origem.")
  if (
    data.fiscal_key !== key ||
    identifier(data.sender_id) !== sellerId ||
    identifier(data.shipment_id) !== shipmentId
  )
    return review(mismatch)
  // The revised MLB import API can return status=null and value_coverage.
  if (data.value_coverage != null) {
    const coverage = object(data.value_coverage)
    if (coverage.status === "PENDING_COMPLEMENT")
      return review("O Mercado Livre indica uma diferença de valor. Confira a nota complementar.")
    if (
      coverage.status !== "COMPLETED" ||
      coverage.pending_amount !== 0 ||
      (data.status != null && data.status !== "approved")
    )
      return review(mismatch)
  } else if (data.status !== "approved") return review(mismatch)
  return { matched: true, orderId, source: "envio" }
}
