import type { CompletedSalesSummary } from "./completed-sales"
import type { ProductCostSummary } from "./product-costs"
import type { summarizeSales } from "./workspace-sales-summary"
export function sumMoney(values: (number | null | undefined)[]) {
  return values.some((x) => x == null || !Number.isFinite(x))
    ? null
    : values.reduce<number>((n, x) => n + Math.round((x ?? 0) * 100), 0) / 100
}
export function getOutcomes(
  summary: ReturnType<typeof summarizeSales>,
  financial: CompletedSalesSummary,
  costs: ProductCostSummary,
) {
  const groups = new Map<string, typeof summary.recent>()
  const rows: Record<
    string,
    { profit: number | null; margin: number | null; stage: "confirmed" | "pending" | "unknown" }
  > = {}
  const listings = new Map<
    string,
    { profit: (number | null)[]; gross: (number | null)[]; title: string }
  >()
  const waiting: (number | null)[] = []
  let pendingOrders = 0
  for (const row of summary.recent) {
    const key = row.shipmentId ?? "missing-" + row.id
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  for (const group of groups.values()) {
    const shipping = financial.orders[group[0].id]
    const stage =
      shipping?.status === "delivered"
        ? "confirmed"
        : ["pending", "handling", "ready_to_ship", "shipped", "in_transit"].includes(
              shipping?.status ?? "",
            )
          ? "pending"
          : "unknown"
    const flex = [...new Set(group.map((r) => costs.details[r.id]?.flex))]
    const gross = sumMoney(group.map((r) => (r.currency === "BRL" ? r.amount : null)))
    const expense = sumMoney([
      shipping?.freight,
      flex.length === 1 ? flex[0] : null,
      ...group.flatMap((r) => {
        const d = costs.details[r.id]
        return [r.fee, d?.merchandise, d?.packaging, d?.taxes]
      }),
    ])
    const profit =
      summary.complete && stage !== "unknown" && gross != null && expense != null
        ? sumMoney([gross, -expense])
        : null
    if (stage === "pending") {
      waiting.push(profit)
      pendingOrders += group.length
    }
    const ids = new Set(group.flatMap((r) => r.items.map((i) => i.item.id)))
    for (const r of group) {
      rows[r.id] = {
        profit: group.length === 1 ? profit : null,
        margin: group.length === 1 && profit != null && gross ? (100 * profit) / gross : null,
        stage,
      }
    }
    if (stage !== "confirmed") continue
    for (const id of ids) {
      if (!id || !/^MLB\d+$/.test(id)) continue
      const listing = listings.get(id) ?? { profit: [], gross: [], title: group[0].title }
      listing.profit.push(ids.size === 1 ? profit : null)
      listing.gross.push(gross)
      listings.set(id, listing)
    }
  }
  const reliable = financial.complete && summary.monetaryComplete
  const losses = reliable
    ? [...listings]
        .flatMap(([id, l]) => {
          const value = sumMoney(l.profit),
            gross = sumMoney(l.gross)
          return value != null && value < 0
            ? [{ id, title: l.title, profit: value, margin: gross ? (100 * value) / gross : null }]
            : []
        })
        .sort((a, b) => a.profit - b.profit)
    : []
  return { rows, losses, pendingOrders, pending: reliable ? sumMoney(waiting) : null }
}
export type Outcomes = ReturnType<typeof getOutcomes>
