import { identifier, object } from "../mercadolivre/full-api"
import { type Load, SyncIssue } from "../mercadolivre/full-reader"
import { shippingFacts } from "../mercadolivre/shipping-facts"

const numeric = /^[1-9]\d{0,23}$/

// Only use this secondary lookup after a 404 for the order. A shipment may
// contain a different order, multiple sellers, returns or warehouse transfers.
export async function findFullInvoice(
  load: Load,
  sellerId: string,
  orderId: string,
  shipmentId: string,
  knownShipment?: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  if (![sellerId, orderId, shipmentId].every((id) => numeric.test(id))) return null
  try {
    const shipment = knownShipment ?? (await load("/shipments/" + shipmentId))
    const senders = [
      shipment.sender_id,
      object(shipment.sender).id,
      object(shipment.origin).sender_id,
    ].filter((v) => v != null)
    if (
      identifier(shipment.id) !== shipmentId ||
      !senders.length ||
      senders.some((v) => identifier(v) !== sellerId) ||
      shippingFacts(shipment).logisticType !== "fulfillment" ||
      [
        shipment.logistic_type,
        object(shipment.logistic).type,
        object(shipment.shipping).logistic_type,
      ].some((v) => v != null && v !== "fulfillment")
    )
      return null
    const invoice = await load("/users/" + sellerId + "/invoices/shipments/" + shipmentId)
    if (
      identifier(object(invoice.issuer).user_id) !== sellerId ||
      (invoice.seller_id != null && identifier(invoice.seller_id) !== sellerId) ||
      [invoice.shipment_id, object(invoice.shipment).id].some(
        (v) => v != null && identifier(v) !== shipmentId,
      ) ||
      object(invoice.fiscal_data).transaction_type !== "sale"
    )
      return null
    const orders = [
      invoice.order_id,
      ...(Array.isArray(invoice.items)
        ? invoice.items.map((item) => object(item).external_order_id)
        : []),
    ].filter((v) => v != null)
    if (!orders.length || orders.some((v) => identifier(v) !== orderId)) return null
    return invoice
  } catch (error) {
    if (error instanceof SyncIssue && error.status === 404) return null
    throw error
  }
}
