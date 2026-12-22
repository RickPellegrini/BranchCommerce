import { z } from "zod"

const order = z.object({
  id: z.union([z.string(), z.number()]),
  status: z.string().nullish(),
  date_created: z.string().nullish(),
  total_amount: z.number().finite().nonnegative().nullish(),
  currency_id: z.string().nullish(),
  order_items: z
    .array(
      z.object({
        quantity: z.number().int().nonnegative().nullish(),
        item: z.object({ id: z.string().nullish(), title: z.string().nullish() }).nullish(),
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
    date: string
    title: string
    items: { item: { id?: string | null; title?: string | null } }[]
    amount: number | null
    currency: string | null
  }[] = []
  const products = new Map<string, { id: string; title: string; units: number }>()
  let rankingComplete = true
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
    if (!row.order_items?.length) rankingComplete = false
    for (const line of row.order_items ?? []) {
      if (!line.item?.id || line.quantity == null) {
        rankingComplete = false
        continue
      }
      const prev = products.get(line.item.id)
      products.set(line.item.id, {
        id: line.item.id,
        title: line.item.title ?? line.item.id,
        units: (prev?.units ?? 0) + line.quantity,
      })
    }
    recent.push({
      id: String(row.id),
      date: row.date_created,
      title:
        row.order_items
          ?.map((x) => x.item?.title)
          .filter(Boolean)
          .join(", ") || "Pedido",
      items: (row.order_items ?? []).flatMap((line) => (line.item ? [{ item: line.item }] : [])),
      amount: row.total_amount ?? null,
      currency: row.currency_id ?? null,
    })
  }
  return {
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
}
