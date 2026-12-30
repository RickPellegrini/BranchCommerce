import { z } from "zod"
import { normalizeItemId } from "./item-images"

const order = z.object({
  seller: z.object({ id: z.union([z.number(), z.string()]) }).nullish(),
  id: z.union([z.string(), z.number()]),
  // Optional reconciliation fields never change the value used by the statement.
  pack_id: z.unknown().optional(),
  paid_amount: z.unknown().optional(),
  status: z.string().nullish(),
  shipping: z
    .object({
      id: z.union([z.string(), z.number()]).nullish(),
      logistic_type: z.string().nullish(),
      mode: z.string().nullish(),
      logistic: z.object({ type: z.string().nullish() }).nullish(),
    })
    .nullish(),
  date_created: z.string().nullish(),
  total_amount: z.number().finite().nonnegative().nullish(),
  currency_id: z.string().nullish(),
  order_items: z
    .array(
      z.object({
        listing_type_id: z.string().nullish(),
        quantity: z.number().int().nonnegative().nullish(),
        unit_price: z.number().finite().nonnegative().nullish(),
        sale_fee: z.number().finite().nonnegative().nullish(),
        item: z
          .object({
            id: z.string().nullish(),
            title: z.string().nullish(),
            seller_sku: z.string().nullish(),
            variation_id: z.union([z.string(), z.number()]).nullish(),
          })
          .nullish(),
      }),
    )
    .nullish(),
})

export const salesPage = z.object({
  paging: z.object({
    total: z.number().int().nonnegative(),
    offset: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
  }),
  results: z.array(order),
})
type Order = z.infer<typeof order>
const dayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" })

export function monthRange(month: string) {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return null
  const [y, m] = month.split("-").map(Number)
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10)
  return {
    from: `${month}-01T00:00:00.000-03:00`,
    to: `${next}T00:00:00.000-03:00`,
    days: new Date(Date.UTC(y, m, 0)).getUTCDate(),
  }
}

export function summarizeSales(month: string, orders: Order[], complete: boolean) {
  const range = monthRange(month)!
  const unique = new Map<string, Order>()
  for (const row of orders) {
    if (unique.has(String(row.id))) complete = false
    unique.set(String(row.id), row)
  }
  let cents = 0,
    paid = 0,
    units = 0
  let monetaryComplete = complete,
    unitsComplete = complete
  const days = Array.from({ length: range.days }, (_, index) => ({
    date: `${month}-${String(index + 1).padStart(2, "0")}`,
    amount: 0,
    orders: 0,
  }))
  const recent: {
    id: string
    packId?: string | null
    paidAmount?: number | null
    shipmentId: string | null
    orderShipping?: Order["shipping"]
    date: string
    title: string
    items: {
      item: {
        id?: string | null
        title?: string | null
        seller_sku?: string | null
        variation_id?: string | number | null
      }
      quantity?: number | null
      unit_price?: number | null
      sale_fee?: number | null
    }[]
    itemsComplete?: boolean
    fee: number | null
    amount: number | null
    currency: string | null
  }[] = []
  const products = new Map<string, { id: string; title: string; units: number }>()
  let rankingComplete = true
  let totalFees = 0,
    feesComplete = true,
    abcComplete = true
  const revenueByProduct = new Map<
    string,
    { id: string; title: string; sku: string | null; units: number; cents: number }
  >()
  for (const row of unique.values()) {
    if (
      row.status !== "paid" ||
      !row.date_created ||
      !Number.isFinite(Date.parse(row.date_created))
    ) {
      complete = false
      continue
    }
    const date = dayFormat.format(new Date(row.date_created))
    if (!date.startsWith(month + "-")) continue // provider rounds date filters to hours
    paid += 1
    const day = days[Number(date.slice(-2)) - 1]
    day.orders += 1
    if (row.currency_id !== "BRL" || row.total_amount == null) monetaryComplete = false
    else {
      const amount = Math.round(row.total_amount * 100)
      cents += amount
      day.amount += amount
    }
    if (!row.order_items?.length || row.order_items.some((x) => x.quantity == null))
      unitsComplete = false
    else units += row.order_items.reduce((sum, x) => sum + (x.quantity ?? 0), 0)
    if (!row.order_items?.length) {
      rankingComplete = false
      abcComplete = false
    }
    let orderFees = 0
    let orderFeeComplete = row.currency_id === "BRL" && Boolean(row.order_items?.length)
    for (const line of row.order_items ?? []) {
      if (line.sale_fee == null || line.quantity == null) orderFeeComplete = false
      else orderFees += Math.round(line.sale_fee * 100) * line.quantity
      const productId = normalizeItemId(line.item?.id)
      if (!productId || line.quantity == null) {
        rankingComplete = false
        abcComplete = false
        continue
      }
      const prev = products.get(productId)
      products.set(productId, {
        id: productId,
        title: line.item?.title ?? productId,
        units: (prev?.units ?? 0) + line.quantity,
      })
      if (row.currency_id !== "BRL" || line.unit_price == null) abcComplete = false
      else {
        const existing = revenueByProduct.get(productId)
        revenueByProduct.set(productId, {
          id: productId,
          title: line.item?.title ?? productId,
          sku: line.item?.seller_sku ?? existing?.sku ?? null,
          units: (existing?.units ?? 0) + line.quantity,
          cents: (existing?.cents ?? 0) + Math.round(line.unit_price * 100) * line.quantity,
        })
      }
    }
    if (orderFeeComplete) totalFees += orderFees
    else feesComplete = false
    recent.push({
      id: String(row.id),
      packId:
        (typeof row.pack_id === "string" || Number.isSafeInteger(row.pack_id)) &&
        /^[1-9]\d*$/.test(String(row.pack_id))
          ? String(row.pack_id)
          : null,
      paidAmount:
        typeof row.paid_amount === "number" &&
        row.currency_id === "BRL" &&
        row.paid_amount >= 0 &&
        Number.isSafeInteger(Math.round(row.paid_amount * 100)) &&
        Math.round(row.paid_amount * 100) / 100 === row.paid_amount
          ? row.paid_amount
          : null,
      orderShipping: row.shipping,
      shipmentId:
        row.shipping?.id != null && /^\d+$/.test(String(row.shipping.id))
          ? String(row.shipping.id)
          : null,
      date: row.date_created,
      title:
        row.order_items
          ?.map((x) => x.item?.title)
          .filter(Boolean)
          .join(", ") || "Pedido",
      items: (row.order_items ?? []).flatMap((line) =>
        line.item ? [{ ...line, item: line.item }] : [],
      ),
      itemsComplete: Boolean(
        row.order_items?.length &&
        row.order_items.every((line) => line.item && line.quantity != null),
      ),
      fee: orderFeeComplete ? orderFees / 100 : null,
      amount: row.total_amount ?? null,
      currency: row.currency_id ?? null,
    })
  }
  const abcTotal = [...revenueByProduct.values()].reduce((sum, p) => sum + p.cents, 0)
  let cumulative = 0
  const abc =
    complete && abcComplete && abcTotal > 0
      ? [...revenueByProduct.values()]
          .sort((a, b) => b.cents - a.cents)
          .map((p) => {
            const before = cumulative / abcTotal
            cumulative += p.cents
            return {
              id: p.id,
              title: p.title,
              sku: p.sku,
              units: p.units,
              revenue: p.cents / 100,
              share: (p.cents / abcTotal) * 100,
              group: before < 0.8 ? "A" : before < 0.95 ? "B" : "C",
            }
          })
      : []
  return {
    fees: complete && feesComplete ? totalFees / 100 : null,
    abc,
    complete,
    monetaryComplete: complete && monetaryComplete,
    paid: complete ? paid : null,
    units: complete && unitsComplete ? units : null,
    gross: complete && monetaryComplete ? cents / 100 : null,
    average: complete && monetaryComplete && paid ? cents / 100 / paid : null,
    days: complete && monetaryComplete ? days.map((d) => ({ ...d, amount: d.amount / 100 })) : [],
    ranking:
      complete && rankingComplete
        ? [...products.values()].sort((a, b) => b.units - a.units).slice(0, 10)
        : [],
    recent: recent.sort((a, b) => Date.parse(b.date) - Date.parse(a.date)),
  }
}

export type WorkspaceSalesSummary = ReturnType<typeof summarizeSales> & {
  organizationId: string
  month: string
  fetchedAt: string
  outcomes?: import("./outcomes").Outcomes
  das?: { guideCents: number | null; rate: number | null; revision: number }
  flexCreditsAvailable?: boolean
  productCosts?: import("./product-costs").ProductCostSummary
  financial: import("./completed-sales").CompletedSalesSummary
}
