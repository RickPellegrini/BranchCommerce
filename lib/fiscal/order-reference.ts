import { identifier, object } from "../mercadolivre/full-api"
import { type Load, SyncIssue } from "../mercadolivre/full-reader"

const decimalId = /^[1-9]\d{0,23}$/

export function onlyOrder(pack: Record<string, unknown>, packId: string) {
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

// A number shown in the marketplace can point to the cart, not the underlying
// order. Never guess a match by price, date or a truncated number. Resolve only
// on a genuine order 404, not after permission, rate or connection failures.
export async function resolveFiscalOrder(
  load: Load,
  sellerId: string,
  reference: string,
  allowPack: boolean,
) {
  if (!decimalId.test(reference) || !decimalId.test(sellerId)) return null
  try {
    const order = await load("/orders/" + reference)
    if (identifier(order.id) !== reference || identifier(object(order.seller).id) !== sellerId)
      return null
    return { order, orderId: reference, viaPack: false }
  } catch (error) {
    if (!allowPack || !(error instanceof SyncIssue) || error.status !== 404) throw error
  }
  const pack = await load("/packs/" + reference)
  const orderId = onlyOrder(pack, reference)
  const shipmentId = identifier(object(pack.shipment).id)
  if (!orderId || orderId === reference || !decimalId.test(shipmentId)) return null
  const entry = object(Array.isArray(pack.orders) ? pack.orders[0] : null)
  if (
    [pack.seller_id, object(pack.seller).id, entry.seller_id, object(entry.seller).id].some(
      (id) => id != null && identifier(id) !== sellerId,
    )
  )
    return null
  const order = await load("/orders/" + orderId)
  if (
    identifier(order.id) !== orderId ||
    identifier(order.pack_id) !== reference ||
    identifier(object(order.shipping).id) !== shipmentId ||
    identifier(object(order.seller).id) !== sellerId ||
    order.status === "cancelled" ||
    order.status === "canceled" ||
    order.cancel_detail != null
  )
    return null
  return { order, orderId, viaPack: true }
}
