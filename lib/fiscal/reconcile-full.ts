import { object, units } from "../mercadolivre/full-api"
import type { FiscalRow } from "./types"

// Keep only comparable values in the per-page cache. A missing amount or SKU
// cannot establish a discrepancy. Never infer money from payment or buyer data.
export function fullSaleFacts(order: Record<string, unknown>) {
  const total = order.total_amount
  const cents =
    order.currency_id === "BRL" &&
    typeof total === "number" &&
    total >= 0 &&
    Number.isSafeInteger(Math.round(total * 100)) &&
    Math.round(total * 100) / 100 === total
      ? Math.round(total * 100)
      : undefined
  const items = order.order_items
  if (!Array.isArray(items) || items.length < 1 || items.length > 200) return { cents }
  const lines = items.map((raw) => {
    const line = object(raw)
    const sku = object(line.item).seller_sku
    return {
      qty: units(line.quantity),
      sku: typeof sku === "string" && sku.length <= 60 ? sku.trim().toUpperCase() : "",
    }
  })
  return { cents, lines }
}

export type FullDifference = {
  number: string
  series: string
  invoiceCents: number
  orderCents?: number
  invoiceUnits?: number
  orderUnits?: number
  codes?: boolean
}

export function fullDifference(
  sale: ReturnType<typeof fullSaleFacts>,
  invoice: Pick<FiscalRow, "items" | "number" | "series" | "amountCents">,
): FullDifference | undefined {
  const { number, series, amountCents: invoiceCents } = invoice
  const orderCents = sale.cents
  const difference: FullDifference = { number, series, invoiceCents, orderCents }
  let mismatch = orderCents != null && invoiceCents !== orderCents
  if (sale.lines && sale.lines.every((item) => !!item.qty)) {
    const orderUnits = sale.lines.reduce((n, item) => n + item.qty!, 0)
    // Signed XML quantities have up to four decimal places. Accumulate as integers.
    const quantities = invoice.items.map((item) => Math.round(Number(item.qty) * 10000))
    const scaled = quantities.reduce((a, b) => a + b, 0)
    if (Number.isSafeInteger(scaled) && Number.isSafeInteger(orderUnits * 10000)) {
      difference.orderUnits = orderUnits
      difference.invoiceUnits = scaled / 10000
      if (scaled !== orderUnits * 10000) mismatch = true
      if (sale.lines.every((line) => line.sku) && invoice.items.every((item) => item.sku.trim())) {
        const balance = new Map<string, number>()
        for (const { sku, qty } of sale.lines)
          balance.set(sku, (balance.get(sku) ?? 0) + qty! * 10000)
        invoice.items.forEach((item, i) => {
          const code = item.sku.trim().toUpperCase()
          balance.set(code, (balance.get(code) ?? 0) - quantities[i])
        })
        if ([...balance.values()].some((n) => n !== 0)) {
          mismatch = true
          difference.codes = true
        }
      }
    }
  }
  return mismatch ? difference : undefined
}
