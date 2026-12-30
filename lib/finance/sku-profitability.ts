import type { WorkspaceSalesSummary } from "../mercadolivre/workspace-sales-summary"

type Order = WorkspaceSalesSummary["recent"][number]
type Amount = number | null
type Breakdown = {
  gross: Amount
  merchandise: Amount
  fee: Amount
  packaging: Amount
  taxes: Amount
  freight: Amount
  contract: Amount
  credit: Amount
}

export const skuLabels = {
  gross: "Receita",
  merchandise: "Mercadoria",
  fee: "Tarifa ML",
  packaging: "Embalagem",
  taxes: "Imposto",
  freight: "Frete do vendedor",
  contract: "Contrato Flex / Turbo",
  credit: "Repasse da entrega",
} satisfies Record<keyof Breakdown, string>

const fields = Object.keys(skuLabels) as (keyof Breakdown)[]
const cents = (value: number | null | undefined) =>
  value != null && Number.isSafeInteger(Math.round(value * 100)) ? Math.round(value * 100) : null
const sum = (values: Amount[]) => {
  let total = 0
  for (const value of values) {
    if (value == null || !Number.isSafeInteger(total + value)) return null
    total += value
  }
  return total
}
const common = (values: Amount[]) => (new Set(values).size === 1 ? values[0] : null)

// Split only order/shipment amounts. Allocate whole cents first, then the largest
// remainders, so the allocated amounts always add back to the original expense.
function distribute(amount: Amount, weights: Amount[]) {
  const unknown = weights.map(() => null)
  if (amount == null || amount < 0 || !weights.length) return unknown
  if (weights.length === 1) return [amount]
  if (amount === 0) return weights.map(() => 0)
  const total = sum(weights)
  if (!total || total < 0) return unknown
  const remainders = weights.map((weight, index) => {
    const product = BigInt(amount) * BigInt(weight!)
    return {
      index,
      value: Number(product / BigInt(total)),
      remainder: Number(product % BigInt(total)),
    }
  })
  const result = remainders.map((r) => r.value)
  const rest = amount - result.reduce((n, value) => n + value, 0)
  for (const { index } of remainders.sort((a, b) => b.remainder - a.remainder).slice(0, rest))
    result[index]++
  return result
}

type Line = Breakdown & {
  key: string
  sku: string
  title: string
  listing: string
  units: number | null
  orderId: string
  allocated: boolean
}
function summarize(lines: Line[]) {
  const amounts = {} as Breakdown
  const missing: string[] = []
  for (const field of fields) {
    amounts[field] = sum(lines.map((line) => line[field]))
    if (amounts[field] === null) missing.push(skuLabels[field])
  }
  const { gross, credit, ...costs } = amounts
  const expense = sum([...Object.values(costs), credit == null ? null : -credit])
  const profit = gross != null && expense != null ? sum([gross, -expense]) : null
  return {
    ...amounts,
    expense,
    profit,
    missing,
    units: sum(lines.map((line) => line.units)),
    margin: gross && profit != null ? (100 * profit) / gross : null,
    allocated: lines.some((line) => line.allocated),
  }
}

export function skuProfitability(summary: WorkspaceSalesSummary) {
  const { financial, productCosts } = summary
  const shipments = new Map<string, Order[]>()
  const grouped = new Map<string, Line[]>()
  const unassigned: string[] = []
  for (const order of summary.recent) {
    if (financial.orders[order.id]?.status !== "delivered") continue
    const id = order.shipmentId ?? "missing-" + order.id
    const group = shipments.get(id) ?? []
    group.push(order)
    shipments.set(id, group)
  }
  for (const orders of shipments.values()) {
    const lines: Line[] = []
    let incomplete = false
    for (const order of orders) {
      if (
        order.itemsComplete === false ||
        order.currency !== "BRL" ||
        !order.items.length ||
        order.items.some((line) => !line.quantity)
      ) {
        incomplete = true
        unassigned.push(order.id)
        continue
      }
      const detail = productCosts?.details[order.id]
      const weights = order.items.map((line) => {
        const price = cents(line.unit_price)
        return price == null ? null : price * line.quantity!
      })
      const gross = distribute(cents(order.amount), weights)
      order.items.forEach(({ item, quantity, sale_fee }, i) => {
        const cost = order.items.length === 1 ? detail : detail?.lines?.[i]
        const sku = item.seller_sku?.trim() || ""
        const listing = [item.id, item.variation_id].filter((v) => v != null).join(" · ")
        const key = sku
          ? "sku:" + sku.toUpperCase()
          : item.id
            ? "item:" + listing
            : "line:" + order.id + ":" + i
        const fee = cents(sale_fee)
        lines.push({
          key,
          sku,
          listing,
          orderId: order.id,
          title: item.title || order.title,
          gross: gross[i],
          units: quantity!,
          merchandise: cents(cost?.merchandise),
          packaging: cents(cost?.packaging),
          taxes: cents(cost?.taxes),
          fee: fee == null ? null : fee * quantity!,
          freight: null,
          contract: null,
          credit: null,
          allocated: order.items.length > 1 && gross[i] !== weights[i],
        })
      })
    }
    // Do not allocate a whole pack to the visible items when part of it is missing.
    const shared = financial.orders[orders[0].id]?.shared
    if (!incomplete && orders[0].shipmentId && (!shared || orders.length > 1) && summary.complete) {
      const weights = lines.map((line) => line.gross)
      const detail = orders.map((o) => productCosts?.details[o.id])
      const freight = distribute(
        common(orders.map((o) => cents(financial.orders[o.id]?.freight))),
        weights,
      )
      const contract = distribute(common(detail.map((d) => cents(d?.contract))), weights)
      const credit = distribute(common(detail.map((d) => cents(d?.credit))), weights)
      lines.forEach((line, i) => {
        line.freight = freight[i]
        line.contract = contract[i]
        line.credit = credit[i]
        line.allocated ||= lines.length > 1
      })
    }
    for (const line of lines) {
      const group = grouped.get(line.key) ?? []
      group.push(line)
      grouped.set(line.key, group)
    }
  }
  const rows = [...grouped.values()].map((lines) => {
    const { key, sku, title } = lines[0]
    return {
      key,
      sku,
      title,
      listings: [...new Set(lines.map((l) => l.listing).filter(Boolean))],
      orders: [...new Set(lines.map((l) => l.orderId))],
      ...summarize(lines),
    }
  })
  rows.sort((a, b) => (a.profit ?? Infinity) - (b.profit ?? Infinity) || a.key.localeCompare(b.key))
  return {
    rows,
    unassigned,
    partial:
      !financial.complete || !summary.complete || financial.verified !== rowsOrderCount(shipments),
    pending: rows.filter((r) => r.profit == null).length,
    losses: rows.filter((r) => r.profit != null && r.profit < 0).length,
  }
}

function rowsOrderCount(groups: Map<string, Order[]>) {
  let count = 0
  for (const orders of groups.values()) count += orders.length
  return count
}
