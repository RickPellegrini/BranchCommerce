import type { summarizeSales } from "./workspace-sales-summary"
import type { CompletedSalesSummary } from "./completed-sales"
export type CostVersion = {
  itemId: string
  sku?: string
  validFrom: string
  unitCost: number
  updatedAt?: number
  effectiveAt?: number
  detached?: boolean
  packaging?: number | null
  taxRate?: number | null
  flexCost?: number | null
}
export type CostDefaults = {
  validFrom: string
  packaging: number
  packagingFull?: number
  taxRate: number | null
  flexCost: number | null
}
export function defaultPackaging(
  rule: CostDefaults | null | undefined,
  logistics: string | null | undefined,
) {
  if (!rule) return null
  // Only legacy rules with two different amounts need the shipment type.
  if (rule.packagingFull == null || rule.packagingFull === rule.packaging) return rule.packaging
  if (!logistics) return null
  return logistics === "fulfillment" ? rule.packagingFull : rule.packaging
}
const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" })
const sum = (values: (number | null)[]) =>
  values.every((v) => v !== null)
    ? values.reduce<number>((a, b) => a + Math.round((b ?? 0) * 100), 0) / 100
    : null
const cents = (n: number) => Math.round(n * 100) / 100
export function summarizeProductCosts(
  summary: ReturnType<typeof summarizeSales>,
  financial: CompletedSalesSummary,
  versions: CostVersion[] | null,
  defaults: CostDefaults[] | null = null,
  adjustments: { shipmentId: string; credit?: number; contract?: number }[] = [],
) {
  const edits = new Map(adjustments.map((a) => [a.shipmentId, a]))
  const byItem = new Map<string, CostVersion[]>()
  for (const v of versions ?? []) byItem.set(v.itemId, [...(byItem.get(v.itemId) ?? []), v])
  for (const records of byItem.values())
    records.sort(
      (a, b) =>
        b.validFrom.localeCompare(a.validFrom) || (b.effectiveAt ?? 0) - (a.effectiveAt ?? 0),
    )
  const rules = [...(defaults ?? [])].sort((a, b) => b.validFrom.localeCompare(a.validFrom))
  const details: Record<
    string,
    {
      merchandise: number | null
      packaging: number | null
      taxes: number | null
      contract: number | null
      override: number | null
      credit: number | null
      flex: number | null
    }
  > = {}
  const orders: Record<string, number | null> = {}
  const delivered = summary.recent.filter((r) => financial.orders[r.id]?.status === "delivered")
  const byShipment = new Map<string, typeof delivered>()
  for (const row of summary.recent) {
    const date = day.format(new Date(row.date))
    const rule = rules.find((x) => x.validFrom <= date)
    const logistics = financial.orders[row.id]?.logisticType
    const flex = logistics === "self_service" || logistics === "turbo"
    const valid = row.currency === "BRL" && row.items.length > 0 && row.itemsComplete !== false
    const merchandise: (number | null)[] = [],
      packaging: (number | null)[] = [],
      taxes: (number | null)[] = [],
      flexCosts: (number | null)[] = []
    for (const line of row.items) {
      const item = line.item
      const history = byItem.get(item.id ?? "") ?? []
      const manual = history.find((v) => v.effectiveAt === undefined && v.validFrom <= date)
      const weighted = history.find(
        (v) => v.effectiveAt !== undefined && v.effectiveAt <= new Date(row.date).getTime(),
      )
      const overrides =
        manual?.sku && weighted?.sku && manual.sku.trim().toUpperCase() !== weighted.sku
          ? undefined
          : manual
      const found =
        weighted &&
        !weighted.detached &&
        (weighted.effectiveAt ?? 0) >= (manual?.updatedAt ?? 0) &&
        (!weighted.sku || !item.seller_sku || weighted.sku === item.seller_sku.trim().toUpperCase())
          ? { ...overrides, unitCost: weighted.unitCost, sku: item.seller_sku ?? weighted.sku }
          : manual
      const price =
        item.variation_id != null ||
        (found?.sku && item.seller_sku && found.sku !== item.seller_sku)
          ? undefined
          : found
      const qty = line.quantity
      merchandise.push(price && qty != null ? cents(price.unitCost) * qty : null)
      const pack = price?.packaging ?? defaultPackaging(rule, logistics)
      packaging.push(pack != null && qty != null ? cents(pack) * qty : null)
      const tax = price?.taxRate ?? rule?.taxRate
      taxes.push(
        tax != null && qty != null && line.unit_price != null
          ? cents((line.unit_price * qty * tax) / 100)
          : null,
      )
      flexCosts.push(flex ? (price?.flexCost ?? rule?.flexCost ?? null) : logistics ? 0 : null)
    }
    const uniqueFlex = [...new Set(flexCosts)]
    const adjustment = row.shipmentId ? edits.get(row.shipmentId) : undefined
    const override = flex ? (adjustment?.contract ?? null) : null
    const contract = valid ? (override ?? (uniqueFlex.length === 1 ? uniqueFlex[0] : null)) : null
    const credit = logistics === "self_service" ? (adjustment?.credit ?? null) : 0
    const detail = {
      merchandise: valid && versions !== null ? sum(merchandise) : null,
      packaging: valid ? sum(packaging) : null,
      taxes: valid ? sum(taxes) : null,
      contract,
      override,
      credit,
      flex: contract != null && credit != null ? cents(contract - credit) : null,
    }
    details[row.id] = detail
    if (financial.orders[row.id]?.status === "delivered") {
      orders[row.id] = detail.merchandise
      if (row.shipmentId)
        byShipment.set(row.shipmentId, [...(byShipment.get(row.shipmentId) ?? []), row])
    }
  }
  const flexValues = new Map<string, number | null>()
  for (const [id, rows] of byShipment) {
    const values = [...new Set(rows.map((r) => details[r.id].flex))]
    flexValues.set(id, values.length === 1 ? values[0] : null)
  }
  const totals = (rows: typeof delivered, daily = false) => {
    const ids = [...new Set(rows.flatMap((r) => (r.shipmentId ? [r.shipmentId] : [])))]
    return {
      merchandise:
        financial.complete && versions !== null
          ? sum(rows.map((r) => details[r.id].merchandise))
          : null,
      packaging: financial.complete ? sum(rows.map((r) => details[r.id].packaging)) : null,
      taxes: financial.complete ? sum(rows.map((r) => details[r.id].taxes)) : null,
      flex: financial.complete
        ? sum(
            ids.map((id) =>
              daily &&
              new Set(byShipment.get(id)?.map((r) => day.format(new Date(r.date)))).size > 1
                ? null
                : (flexValues.get(id) ?? null),
            ),
          )
        : null,
    }
  }
  const monthly = totals(delivered)
  const dailyTotals = Object.fromEntries(
    financial.days.map((d) => [
      d.date,
      totals(
        delivered.filter((r) => day.format(new Date(r.date)) === d.date),
        true,
      ),
    ]),
  )
  return {
    total: monthly.merchandise,
    orders,
    details,
    packaging: monthly.packaging,
    taxes: monthly.taxes,
    flex: monthly.flex,
    dailyTotals,
    days: Object.fromEntries(Object.entries(dailyTotals).map(([d, v]) => [d, v.merchandise])),
    covered: Object.values(orders).filter((v) => v !== null).length,
    delivered: delivered.length,
  }
}
export type ProductCostSummary = ReturnType<typeof summarizeProductCosts>
