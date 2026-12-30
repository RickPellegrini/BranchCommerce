import { normalizeItemId } from "./item-images"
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
  pending?: boolean
  variationId?: string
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
const knownCents = (values: (number | null)[]) =>
  values.reduce<number>((n, v) => n + Math.round((v ?? 0) * 100), 0)
const skuKey = (sku?: string | null) => sku?.trim().toUpperCase() || undefined

// Always compare dates of validity first. The edit time only resolves a same-day override.
// Callers select by exact organization, listing and variation, never by SKU alone.
export function selectProductCost(
  manual: CostVersion | undefined,
  weighted: CostVersion | undefined,
  sku?: string | null,
): CostVersion | undefined {
  if (
    !weighted ||
    weighted.detached ||
    (skuKey(weighted.sku) && skuKey(sku) && skuKey(weighted.sku) !== skuKey(sku))
  )
    return manual
  const overrides =
    skuKey(manual?.sku) && skuKey(weighted.sku) && skuKey(manual?.sku) !== skuKey(weighted.sku)
      ? undefined
      : manual
  if (
    !weighted.pending &&
    overrides &&
    (overrides.validFrom > weighted.validFrom ||
      (overrides.validFrom === weighted.validFrom &&
        (overrides.updatedAt ?? 0) > (weighted.effectiveAt ?? 0)))
  )
    return overrides
  return {
    ...weighted,
    sku: sku ?? weighted.sku,
    packaging: overrides?.packaging,
    taxRate: overrides?.taxRate,
    flexCost: overrides?.flexCost,
  }
}
export function summarizeProductCosts(
  summary: ReturnType<typeof summarizeSales>,
  financial: CompletedSalesSummary,
  versions: CostVersion[] | null,
  defaults: CostDefaults[] | null = null,
  adjustments: { shipmentId: string; credit?: number; contract?: number }[] = [],
  monthlyRate?: number | null,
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
      lines?: { merchandise: number | null; packaging: number | null; taxes: number | null }[]
    }
  > = {}
  const orders: Record<string, number | null> = {}
  const floors = new Map<string, { merchandise: number; taxes: number }>()
  const pendingDays = new Set<string>()
  const gaps = new Map<
    string,
    {
      itemId: string
      variationId: string
      sku: string
      title: string
      firstDate: string
      lastDate: string
      orders: Set<string>
      pending: boolean
      checkLink: boolean
    }
  >()
  const delivered = summary.recent.filter((r) => financial.orders[r.id]?.status === "delivered")
  // The first rate in this month can explain a gap, never change the historical ledger.
  const month = financial.days[0]?.date.slice(0, 7)
  const firstTax = month
    ? rules.filter((r) => r.validFrom.startsWith(month + "-") && r.taxRate != null).at(-1)
    : undefined
  const previewTaxes: (number | null)[] = []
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
      const itemId = normalizeItemId(item.id) ?? item.id?.trim()
      const history = byItem.get(itemId ?? "") ?? []
      const variation = String(item.variation_id ?? "")
      const manual = history.find(
        (v) =>
          v.effectiveAt === undefined && (v.variationId ?? "") === variation && v.validFrom <= date,
      )
      const weighted = history.find(
        (v) =>
          v.effectiveAt !== undefined &&
          (v.variationId ?? "") === variation &&
          v.effectiveAt <= Date.parse(row.date),
      )
      const found = selectProductCost(manual, weighted, item.seller_sku)
      const price =
        found?.sku && item.seller_sku && skuKey(found.sku) !== skuKey(item.seller_sku)
          ? undefined
          : found
      if (
        financial.orders[row.id]?.status === "delivered" &&
        row.currency === "BRL" &&
        versions &&
        itemId &&
        (!price || price.pending)
      ) {
        const sku = item.seller_sku?.trim() || ""
        const key = JSON.stringify([itemId, variation, skuKey(sku)])
        const missing = gaps.get(key) ?? {
          itemId,
          variationId: variation,
          sku,
          title: item.title?.trim() || itemId,
          firstDate: date,
          lastDate: date,
          orders: new Set<string>(),
          pending: false,
          checkLink: false,
        }
        missing.orders.add(row.id)
        if (date < missing.firstDate) missing.firstDate = date
        if (date > missing.lastDate) missing.lastDate = date
        if (price?.pending) {
          pendingDays.add(date)
          missing.pending = true
        }
        if (!price && (variation || found || weighted?.detached || weighted?.sku))
          missing.checkLink = true
        gaps.set(key, missing)
      }
      const qty = line.quantity
      merchandise.push(price && !price.pending && qty != null ? cents(price.unitCost * qty) : null)
      const pack = price?.packaging ?? defaultPackaging(rule, logistics)
      packaging.push(pack != null && qty != null ? cents(pack) * qty : null)
      const tax = price?.taxRate ?? monthlyRate ?? rule?.taxRate
      const lineTax = (rate?: number | null) =>
        rate != null && qty != null && line.unit_price != null
          ? cents((line.unit_price * qty * rate) / 100)
          : null
      taxes.push(lineTax(tax))
      if (firstTax && financial.orders[row.id]?.status === "delivered") {
        const rate = tax ?? (date < firstTax.validFrom ? firstTax.taxRate : null)
        previewTaxes.push(valid ? lineTax(rate) : null)
      }
      flexCosts.push(flex ? (price?.flexCost ?? rule?.flexCost ?? null) : logistics ? 0 : null)
    }
    const uniqueFlex = [...new Set(flexCosts)]
    const adjustment = row.shipmentId ? edits.get(row.shipmentId) : undefined
    const override = flex ? (adjustment?.contract ?? null) : null
    const contract = valid ? (override ?? (uniqueFlex.length === 1 ? uniqueFlex[0] : null)) : null
    const credit = logistics === "self_service" ? (adjustment?.credit ?? null) : 0
    const detail = {
      // Keep each listing/variation's effective cost. Reconstructing it from
      // the order total would assign another item's purchase price or tax rate.
      ...(valid && row.items.length > 1 && financial.orders[row.id]?.status === "delivered"
        ? {
            lines: merchandise.map((cost, i) => ({
              merchandise: versions !== null ? cost : null,
              packaging: packaging[i],
              taxes: taxes[i],
            })),
          }
        : {}),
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
      // An incomplete order still establishes a lower bound from its known BRL lines.
      if (row.currency === "BRL")
        floors.set(row.id, {
          merchandise: knownCents(merchandise),
          taxes: knownCents(taxes),
        })
      if (row.shipmentId)
        byShipment.set(row.shipmentId, [...(byShipment.get(row.shipmentId) ?? []), row])
    }
  }
  const flexValues = new Map<string, number | null>()
  const beforeCredits: (number | null)[] = []
  let missingFlexCredits = 0
  let missingContracts = 0
  for (const [id, rows] of byShipment) {
    // One shipment has one contract and one credit, including packs with multiple orders.
    const contracts = new Set(rows.map((r) => details[r.id].contract))
    const credits = new Set(rows.map((r) => details[r.id].credit))
    const methods = new Set(rows.map((r) => financial.orders[r.id]?.logisticType))
    const method = methods.size === 1 ? financial.orders[rows[0].id]?.logisticType : null
    const contract = contracts.size === 1 && method ? details[rows[0].id].contract : null
    const credit = credits.size === 1 ? details[rows[0].id].credit : null
    const pending = method === "self_service" && credits.size === 1 && credit === null
    if (pending) missingFlexCredits++
    if (contract === null && (method === "self_service" || method === "turbo")) missingContracts++
    const net = contract != null && credit != null ? cents(contract - credit) : null
    flexValues.set(id, net)
    beforeCredits.push(pending ? contract : net)
  }
  const totals = (rows: typeof delivered, daily = false) => {
    const ids = [...new Set(rows.flatMap((r) => (r.shipmentId ? [r.shipmentId] : [])))]
    return {
      merchandiseFloor: rows.reduce((n, r) => n + (floors.get(r.id)?.merchandise ?? 0), 0) / 100,
      taxesFloor: rows.reduce((n, r) => n + (floors.get(r.id)?.taxes ?? 0), 0) / 100,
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
  const preview =
    financial.complete &&
    monthly.taxes == null &&
    previewTaxes.length > 0 &&
    delivered.every((row) => row.items.length > 0)
      ? sum(previewTaxes)
      : null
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
    taxPreview:
      preview != null && firstTax?.taxRate != null
        ? { rate: firstTax.taxRate, validFrom: firstTax.validFrom, total: preview }
        : null,
    flex: monthly.flex,
    missingContracts,
    missingFlexCredits,
    flexBeforeCredit:
      financial.complete &&
      monthly.flex == null &&
      missingFlexCredits > 0 &&
      delivered.every((row) => !!row.shipmentId)
        ? sum(beforeCredits)
        : null,
    dailyTotals,
    pendingDays: [...pendingDays],
    missingByListing: [...gaps.values()]
      .map(({ orders, ...item }) => ({ ...item, orderCount: orders.size }))
      .sort(
        (a, b) =>
          b.orderCount - a.orderCount ||
          a.firstDate.localeCompare(b.firstDate) ||
          a.itemId.localeCompare(b.itemId) ||
          a.variationId.localeCompare(b.variationId) ||
          a.sku.localeCompare(b.sku),
      ),
    days: Object.fromEntries(Object.entries(dailyTotals).map(([d, v]) => [d, v.merchandise])),
    covered: Object.values(orders).filter((v) => v !== null).length,
    delivered: delivered.length,
  }
}
export type ProductCostSummary = ReturnType<typeof summarizeProductCosts>
