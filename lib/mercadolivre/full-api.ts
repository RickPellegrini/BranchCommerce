export function object(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {}
}
export function identifier(raw: unknown) {
  if (typeof raw === "string" && /^[a-zA-Z0-9_-]{1,60}$/.test(raw)) return raw
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0 ? String(raw) : ""
}
export function units(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

// A shipment can contain several lines of the same order, or orders from
// multiple sellers. Never use the legacy top-level shipment.order_id.
export function shipmentOrders(raw: unknown, sellerId: string) {
  if (!Array.isArray(raw) || raw.length > 100) throw Error("Relação de pedidos inválida.")
  const ids = new Set<string>()
  for (const entry of raw) {
    const row = object(entry)
    const id = identifier(row.order_id)
    if (!/^\d+$/.test(id) || !identifier(row.seller_id)) throw Error("Pedido inválido.")
    if (identifier(row.seller_id) === sellerId) ids.add(id)
  }
  if (!ids.size) throw Error("Pedido sem confirmação do vendedor.")
  return ids
}

export function forwardShipment(raw: unknown) {
  // The relation endpoint may return one shipment or a list containing returns.
  if (raw === null) return ""
  const rows = (Array.isArray(raw) ? raw : [raw]).map(object)
  const forward = rows.filter((r) => r.type === "forward")
  const id = identifier(forward[0]?.id)
  if (forward.length !== 1 || !/^\d+$/.test(id)) throw Error("Envio de compra não confirmado.")
  return id
}
export type OrderLine = { itemId: string; variationId: string; quantity: number }
export function lines(raw: unknown): OrderLine[] {
  const order = object(raw)
  if (
    !Array.isArray(order.order_items) ||
    !order.order_items.length ||
    order.order_items.length > 100
  )
    throw Error("Itens inconsistentes.")
  const totals = new Map<string, OrderLine>()
  for (const line of order.order_items) {
    const item = object(object(line).item)
    const itemId = identifier(item.id)
    const variationId = item.variation_id == null ? "" : identifier(item.variation_id)
    const quantity = units(object(line).quantity)
    if (
      !/^MLB\d+$/.test(itemId) ||
      !quantity ||
      (item.variation_id != null && !/^\d+$/.test(variationId))
    )
      throw Error("Confirme o vínculo.")
    const key = itemId + ":" + variationId
    totals.set(key, { itemId, variationId, quantity: quantity + (totals.get(key)?.quantity ?? 0) })
  }
  return [...totals.values()]
}
export function movement(sellerId: string, raw: unknown, pack: unknown) {
  const order = object(raw),
    shipment = object(pack)
  const orderId = identifier(order.id)
  if (!orderId || identifier(object(order.seller).id) !== sellerId)
    throw Error("Pedido fora da conta.")
  const shipmentId = identifier(object(order.shipping).id)
  const senders = [
    shipment.sender_id,
    object(shipment.sender).id,
    object(shipment.origin).sender_id,
  ].filter((v) => v != null)
  if (
    shipmentId &&
    (identifier(shipment.id) !== shipmentId ||
      !senders.length ||
      senders.some((v) => identifier(v) !== sellerId))
  )
    throw Error("Envio sem confirmação da conta.")
  const logistic = shipment.logistic_type ?? object(shipment.logistic).type
  const status = shipment.status
  const posted =
    status === "shipped" || status === "delivered" || !!object(shipment.status_history).date_shipped
  const canceled = order.status === "cancelled" || order.status === "invalid"
  if (logistic === "fulfillment") return "full"
  if (!shipmentId && canceled) return "cancel"
  if (
    typeof logistic !== "string" ||
    ![
      "self_service",
      "turbo",
      "xd_drop_off",
      "drop_off",
      "cross_docking",
      "custom",
      "me1",
    ].includes(logistic)
  )
    return "review"
  if ((canceled || status === "not_delivered" || status === "cancelled") && posted) return "return"
  if (canceled) return "cancel"
  if (status === "cancelled" || status === "not_delivered" || order.status !== "paid")
    return "review"
  if (posted) return "sent"
  return status === "pending" || status === "handling" || status === "ready_to_ship"
    ? "reserve"
    : "review"
}
export function operationPayload(input: unknown, sellerId: string) {
  const op = object(input)
  if (op.seller_id != null && identifier(op.seller_id) !== sellerId) return null
  const refs = Array.isArray(op.external_references)
    ? op.external_references
    : [op.external_references]
  const ids = new Set(
    refs
      .map((ref) => {
        const t = object(ref)
        return identifier(t.inbound_id ?? (t.type === "inbound_id" ? t.value : null))
      })
      .filter(Boolean),
  )
  const operationId = identifier(op.id ?? op.operation_id),
    inventoryId = identifier(op.inventory_id)
  const quantity = units(op.quantity ?? object(op.detail).quantity)
  const kind = identifier(op.type)
  if (!operationId || !inventoryId || ids.size !== 1 || !kind || !quantity) return null
  return { operationId, inventoryId, quantity, kind, inboundId: [...ids][0] }
}
