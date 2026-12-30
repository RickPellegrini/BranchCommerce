import type { DatedReceivable as Payout } from "./payment-reconciliation"
import { earlier } from "../mercadolivre/full-planning"

export type Horizon = 30 | 60 | 90

export function lastDay(today: string, days: Horizon) {
  return earlier(today, 1 - days)
}

export type CashEvent = {
  date: string
  title: string
  cents: number
  source: "card" | "subscription" | "bill" | "receivable" | "manual" | "mp"
}

// A single payment can appear in both monthly reads. Conflicting copies are
// unresolved and must not be included, even if another identical copy follows.
export function verifiedPayouts(rows: Payout[], today: string) {
  const seen = new Map<string, Payout | null>()
  let partial = false
  for (const row of rows) {
    const previous = seen.get(row.paymentId)
    if (
      !row.paymentId ||
      !row.orderId ||
      !Number.isSafeInteger(row.amountCents) ||
      row.amountCents <= 0 ||
      !/^20\d\d-\d\d-\d\d$/.test(row.date) ||
      !Number.isFinite(Date.parse(row.date)) ||
      new Date(row.date).toISOString().slice(0, 10) !== row.date ||
      previous === null ||
      (previous &&
        (previous.amountCents !== row.amountCents ||
          previous.date !== row.date ||
          previous.orderId !== row.orderId))
    ) {
      partial = true
      seen.set(row.paymentId, null)
    } else seen.set(row.paymentId, row)
  }
  const events: CashEvent[] = []
  for (const row of seen.values()) {
    if (row && row.date >= today)
      events.push({
        date: row.date,
        title: "Mercado Pago · pedido " + row.orderId,
        source: "mp",
        cents: row.amountCents,
      })
  }
  return { events, partial }
}

export function projectCash(
  events: CashEvent[],
  today: string,
  days: Horizon,
  opening: number | null,
) {
  const until = lastDay(today, days)
  const groups = new Map<string, CashEvent[]>()
  let incoming = 0,
    outgoing = 0,
    cards = 0,
    subscriptions = 0,
    overdue = 0,
    lateReceivables = 0
  for (const event of events) {
    if (event.date > until) continue
    if (event.date < today) {
      if (event.cents > 0) {
        lateReceivables += event.cents
        continue
      }
      overdue -= event.cents
    }
    if (event.cents > 0) incoming += event.cents
    else outgoing -= event.cents
    if (event.source === "subscription") subscriptions -= event.cents
    if (event.source === "card" || event.source === "subscription") cards -= event.cents
    const date = event.date < today ? today : event.date
    const group = groups.get(date) ?? []
    group.push(event)
    groups.set(date, group)
  }

  // A missing opening balance allows changes and the required reserve to be
  // computed, but never a final balance or an actual overdraft date.
  let net = 0,
    minimum = 0,
    lowDate = today
  let firstNegative: string | null = opening !== null && opening < 0 ? today : null
  const timeline = [...groups.keys()].sort().map((date) => {
    const rows = groups.get(date)!
    const change = rows.reduce((sum, row) => sum + row.cents, 0)
    net += change
    if (net < minimum) {
      minimum = net
      lowDate = date
    }
    const closing = opening === null ? null : opening + net
    if (closing !== null && closing < 0 && !firstNegative) firstNegative = date
    return { date, rows, change, net, closing }
  })
  return {
    until,
    timeline,
    incoming,
    outgoing,
    overdue,
    lateReceivables,
    cards,
    subscriptions,
    net,
    lowDate,
    firstNegative,
    reserve: Math.max(0, -minimum),
    closing: opening === null ? null : opening + net,
    low: opening === null ? null : opening + minimum,
  }
}

type InventoryItem = {
  quantity: number | null
  full: number | null
  fullBlocked: number | null
  transit: number | null
  blocked: number | null
  unitCost?: number
  pendingCost?: boolean
}

// Match the physical base used for moving-average costs in supply.ts. Reserved
// units are already in quantity. Damaged receipts are outside that cost base.
export function valueInventory(products: InventoryItem[]) {
  const group = () => ({ units: 0, cents: 0, unpriced: 0 })
  const depot = group(),
    full = group(),
    transit = group(),
    total = group()
  let damaged = 0,
    fullBlocked = 0
  for (const p of products) {
    if (
      p.quantity === null ||
      p.full === null ||
      p.fullBlocked === null ||
      p.transit === null ||
      p.blocked === null
    )
      return null
    damaged += p.blocked
    fullBlocked += p.fullBlocked
    const add = (location: ReturnType<typeof group>, units: number) => {
      location.units += units
      total.units += units
      if (
        p.pendingCost ||
        p.unitCost === undefined ||
        !Number.isFinite(p.unitCost) ||
        p.unitCost < 0
      ) {
        location.unpriced += units
        total.unpriced += units
      } else {
        const cents = Math.round(units * p.unitCost * 100)
        location.cents += cents
        total.cents += cents
      }
    }
    add(depot, p.quantity)
    add(full, p.full + p.fullBlocked)
    add(transit, p.transit)
  }
  return { depot, full, transit, total, damaged, fullBlocked }
}
