// Shipment data takes precedence over the order's shipping snapshot.
// A transport mode such as "me2" cannot identify Full, Flex or Agência.
const record = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {}
const code = (v: unknown): string | null =>
  typeof v === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(v) ? v : null

export function shippingFacts(shipment: unknown, orderShipping?: unknown) {
  const s = record(shipment)
  const logistic = record(s.logistic)
  const shipping = record(s.shipping)
  const order = record(orderShipping)
  const candidates = [
    s.logistic_type,
    logistic.type,
    shipping.logistic_type,
    order.logistic_type,
    record(order.logistic).type,
  ]
  const logisticType = candidates.map(code).find((v) => v && v !== "me2" && v !== "me1") ?? null
  return {
    status: code(s.status),
    logisticType,
    mode: code(s.mode) ?? code(logistic.mode) ?? code(shipping.mode) ?? code(order.mode),
  }
}
