import { z } from "zod"
import { salesPage } from "@/lib/mercadolivre/workspace-sales-summary"

const identifier = z
  .union([z.string().regex(/^[1-9]\d{0,24}$/), z.number().int().positive()])
  .transform(String)
const dateTime = z.iso.datetime({ offset: true })
const localDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" })
const reference = z.object({
  id: identifier,
  order_id: identifier.nullish(),
  collector: z.object({ id: identifier.nullish() }).nullish(),
  transaction_amount: z.unknown().optional(),
  transaction_amount_refunded: z.unknown().optional(),
  currency_id: z.string().nullish(),
  status: z.string().nullish(),
  status_detail: z.string().nullish(),
})

const order = salesPage.shape.results.element.extend({
  id: identifier,
  seller: z.object({ id: identifier }),
  date_created: dateTime,
  shipping: z.object({ id: identifier.nullish() }).nullish(),
  payments: z.array(reference).max(50).nullish(),
})
export const reconciliationPage = salesPage.extend({ results: z.array(order).max(50) })
export type ReconciliationOrder = z.output<typeof order>

const payment = z.object({
  id: identifier,
  collector_id: identifier,
  currency_id: z.literal("BRL"),
  live_mode: z.literal(true),
  order: z.object({ id: identifier.nullish(), type: z.string().nullish() }).nullish(),
  status: z.string(),
  status_detail: z.string().nullish(),
  captured: z.boolean().nullish(),
  transaction_amount: z.unknown().optional(),
  transaction_amount_refunded: z.unknown().optional(),
  transaction_details: z.object({ net_received_amount: z.unknown().optional() }).nullish(),
  refunds: z.array(z.unknown()).nullish(),
  fee_details: z.array(z.object({ fee_payer: z.string(), amount: z.unknown() })).nullish(),
  money_release_date: z.string().nullish(),
  money_release_status: z.string().nullish(),
  money_release_schema: z.string().nullish(),
})
const costs = z.object({
  currency_id: z.literal("BRL").nullish(),
  senders: z.array(z.object({ user_id: identifier, cost: z.unknown() })),
})

// Accept only cent-precise values. Never infer the seller's net from gross or fees.
function cents(raw: unknown) {
  const amount = typeof raw === "string" && /^\d{1,12}(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : raw
  if (typeof amount !== "number" || amount < 0) return null
  const value = Math.round(amount * 100)
  return Number.isSafeInteger(value) && value / 100 === amount ? value : null
}
function sum(values: (number | null)[]) {
  let total = 0
  for (const value of values) {
    if (value === null || !Number.isSafeInteger(total + value)) return null
    total += value
  }
  return total
}
export function sellerFreight(raw: unknown, seller: string) {
  const parsed = costs.safeParse(raw)
  const entries = parsed.data?.senders.filter((s) => s.user_id === seller)
  return entries?.length === 1 ? cents(entries[0].cost) : null
}

function readPayment(
  raw: unknown,
  ref: z.output<typeof reference>,
  sale: ReconciliationOrder,
  now: Date,
) {
  const p = payment.safeParse(raw).data
  if (
    !p ||
    p.id !== ref.id ||
    p.collector_id !== sale.seller.id ||
    (p.order?.id && p.order.id !== sale.id) ||
    (p.order?.type && p.order.type !== "mercadolibre") ||
    (ref.collector?.id && ref.collector.id !== sale.seller.id) ||
    (ref.order_id && ref.order_id !== sale.id) ||
    (ref.currency_id && ref.currency_id !== "BRL")
  )
    return null
  const gross = cents(p.transaction_amount)
  const net = cents(p.transaction_details?.net_received_amount)
  const refund = cents(p.transaction_amount_refunded)
  const charges = p.fee_details
  const fees =
    charges && charges.every((f) => f.fee_payer === "collector" || f.fee_payer === "payer")
      ? sum(charges.filter((f) => f.fee_payer === "collector").map((f) => cents(f.amount)))
      : null
  const refunded =
    p.status === "refunded" ||
    !!refund ||
    !!p.refunds?.length ||
    !!cents(ref.transaction_amount_refunded) ||
    [ref.status, ref.status_detail, p.status_detail].some((code) => code?.includes("refund"))
  const dispute = [p.status, ref.status].some((s) => s === "charged_back" || s === "in_mediation")
  const approved =
    p.status === "approved" &&
    ref.status === "approved" &&
    p.captured !== false &&
    (!p.status_detail || p.status_detail === "accredited") &&
    (!ref.status_detail || ref.status_detail === "accredited") &&
    (ref.transaction_amount == null || cents(ref.transaction_amount) === gross) &&
    (ref.transaction_amount_refunded == null || cents(ref.transaction_amount_refunded) === 0) &&
    gross !== null &&
    net !== null &&
    refund === 0 &&
    !refunded &&
    !dispute &&
    !p.money_release_schema
  const release = dateTime.safeParse(p.money_release_date).data
  const instant = release ? Date.parse(release) : NaN
  const date = Number.isFinite(instant) ? localDay.format(instant) : null
  const released =
    approved &&
    p.money_release_status === "released" &&
    (p.money_release_date == null || instant <= now.getTime())
  const pending = approved && p.money_release_status === "pending" && instant > now.getTime()
  return {
    id: p.id,
    gross,
    net,
    fees,
    refund,
    refunded,
    dispute,
    approved,
    released,
    pending,
    date,
  }
}

export type DatedReceivable = {
  paymentId: string
  orderId: string
  amountCents: number
  date: string
}
type Reason =
  | "matched"
  | "noCharge"
  | "different"
  | "sharedPayment"
  | "missingPayment"
  | "refund"
  | "dispute"
  | "unverified"
  | "missingCosts"
  | "sharedShipment"
  | "releaseUnknown"

function counts(ids: string[]) {
  const tally = new Map<string, number>()
  for (const id of ids) tally.set(id, (tally.get(id) ?? 0) + 1)
  return tally
}

export function reconcilePayments({
  organizationId,
  month,
  orders,
  details,
  freight,
  now,
  detailLimit = null,
}: {
  organizationId: string
  month: string
  orders: ReconciliationOrder[]
  details: ReadonlyMap<string, unknown>
  freight: ReadonlyMap<string, number | null>
  now: Date
  detailLimit?: number | null
}) {
  const paymentCounts = counts(orders.flatMap((o) => o.payments?.map((p) => p.id) ?? []))
  const shipmentCounts = counts(orders.flatMap((o) => (o.shipping?.id ? [o.shipping.id] : [])))
  const receivables: DatedReceivable[] = []
  const rows = orders.map((sale) => {
    const orderId = sale.id
    const amountCents = sale.currency_id === "BRL" ? cents(sale.total_amount) : null
    const feesMlCents =
      amountCents !== null && sale.order_items?.length
        ? sum(
            sale.order_items.map((item) => {
              const fee = cents(item.sale_fee)
              return fee !== null && item.quantity ? fee * item.quantity : null
            }),
          )
        : null
    const shipment = sale.shipping?.id
    const sharedShipment = !!shipment && (shipmentCounts.get(shipment) ?? 0) > 1
    const freightCents =
      shipment && !sharedShipment && amountCents !== null ? (freight.get(shipment) ?? null) : null
    const deductions = sum([feesMlCents, freightCents])
    const expectedCents =
      amountCents !== null && deductions !== null ? amountCents - deductions : null
    const refs = sale.payments ?? []
    const paymentIds = refs.map((p) => p.id)
    const shared = paymentIds.some((id) => (paymentCounts.get(id) ?? 0) > 1)
    const verified = shared
      ? []
      : refs.map((ref) => readPayment(details.get(ref.id), ref, sale, now))
    const payments = verified.filter((p) => p !== null)
    const known = payments.length > 0 && payments.length === refs.length
    const netCents = known ? sum(payments.map((p) => p.net)) : null
    const feesMpCents = known ? sum(payments.map((p) => p.fees)) : null
    const refundedCents = known ? sum(payments.map((p) => p.refund)) : null
    const grossCents = known ? sum(payments.map((p) => p.gross)) : null

    // A refund can reverse fees too. Never subtract its face value from an
    // already net payment, or book an apparent surplus as a freight credit.
    const verifiedSale =
      known &&
      sale.status === "paid" &&
      amountCents !== null &&
      amountCents === grossCents &&
      netCents !== null &&
      payments.every((p) => p.approved)
    const deltaCents =
      verifiedSale && expectedCents !== null && Number.isSafeInteger(netCents - expectedCents)
        ? netCents - expectedCents
        : null
    const hasRelease = verifiedSale && payments.some((p) => p.released || p.pending)
    const releasedCents = hasRelease
      ? sum(payments.filter((p) => p.released).map((p) => p.net))
      : null
    const pendingCents = hasRelease
      ? sum(payments.filter((p) => p.pending).map((p) => p.net))
      : null
    if (verifiedSale) {
      for (const p of payments) {
        if (p.pending && p.date && p.net !== null && p.net > 0) {
          receivables.push({ paymentId: p.id, orderId, date: p.date, amountCents: p.net })
        }
      }
    }
    let reason: Reason
    if (
      sale.status === "cancelled" &&
      sale.paid_amount === 0 &&
      sale.payments?.length === 0 &&
      !shipment
    )
      reason = "noCharge"
    else if (shared) reason = "sharedPayment"
    else if (!known) reason = "missingPayment"
    else if (payments.some((p) => p.dispute)) reason = "dispute"
    else if (payments.some((p) => p.refunded)) reason = "refund"
    else if (!verifiedSale) reason = "unverified"
    else if (sharedShipment) reason = "sharedShipment"
    else if (deltaCents === null) reason = "missingCosts"
    else if (deltaCents !== 0) reason = "different"
    else if (payments.some((p) => !p.pending && !p.released)) reason = "releaseUnknown"
    else reason = "matched"
    return {
      orderId,
      paymentIds,
      amountCents,
      feesMlCents,
      freightCents,
      expectedCents: reason === "noCharge" ? null : expectedCents,
      grossCents,
      netCents,
      feesMpCents,
      refundedCents,
      releasedCents,
      pendingCents,
      deltaCents,
      reason,
      releases: verifiedSale
        ? payments.map((p) => ({
            paymentId: p.id,
            amountCents: p.net,
            date: p.date,
            pending: p.pending,
            released: p.released,
          }))
        : [],
    }
  })
  const subtotal = (amounts: (number | null)[]) => {
    const available = amounts.filter((v) => v !== null)
    return available.length ? sum(available) : null
  }
  const complete =
    !detailLimit &&
    rows.every(
      (r) =>
        (r.reason === "matched" || r.reason === "different" || r.reason === "noCharge") &&
        r.releases.every((p) => p.pending || p.released),
    )
  return {
    organizationId,
    month,
    fetchedAt: now.toISOString(),
    complete,
    detailLimit,
    rows,
    receivables,
    releasedCents: subtotal(rows.map((r) => r.releasedCents)),
    pendingCents: subtotal(rows.map((r) => r.pendingCents)),
    refundedCents: subtotal(rows.map((r) => r.refundedCents)),
  }
}
export type PaymentReconciliationReport = ReturnType<typeof reconcilePayments>
