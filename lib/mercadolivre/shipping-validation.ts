export type ValidationSample = {
  itemId: string
  logisticType?: string
  actual: number
  itemQuote: number | null
  dimensionsQuote: number | null
  reference: number | null
}

export function shippingValidationMetrics(samples: ValidationSample[]) {
  const method = (key: "itemQuote" | "dimensionsQuote" | "reference") => {
    const valid = samples.filter((s) => s[key] != null)
    const errors = valid.map((s) => Math.abs(s[key]! - s.actual))
    return {
      count: valid.length,
      exact: errors.filter((e) => e < 0.005).length,
      meanRelativeError: (() => {
        const relative = valid
          .filter((s) => s.actual > 0)
          .map((s) => (Math.abs(s[key]! - s.actual) / s.actual) * 100)
        return relative.length
          ? Math.round((relative.reduce((a, b) => a + b, 0) / relative.length) * 100) / 100
          : null
      })(),
      meanAbsoluteError: errors.length
        ? Math.round((errors.reduce((a, b) => a + b, 0) / errors.length) * 100) / 100
        : null,
    }
  }
  return {
    item: method("itemQuote"),
    dimensions: method("dimensionsQuote"),
    reference: method("reference"),
  }
}

export type FreightComparison = ValidationSample & {
  soldAt: number | null
  automatic: number
  price: number
  grams: number | null
  source: string
  title: string
  logisticType: string
  priceChanged: boolean
}

export const logisticsLabel = (code: string) =>
  ({
    cross_docking: "Coleta",
    fulfillment: "Full",
    drop_off: "Postagem",
    xd_drop_off: "Agência",
  })[code] ?? "Outros"

export function summarizeComparisons(rows: FreightComparison[]) {
  const measure = (items: FreightComparison[]) =>
    shippingValidationMetrics(items.map((row) => ({ ...row, itemQuote: row.automatic }))).item
  const groups = (label: (r: FreightComparison) => string) => {
    const buckets = new Map<string, FreightComparison[]>()
    for (const row of rows) {
      const name = label(row)
      const bucket = buckets.get(name) ?? []
      bucket.push(row)
      buckets.set(name, bucket)
    }
    return Array.from(buckets, ([label, items]) => ({ label, ...measure(items) }))
  }
  return {
    overall: measure(rows),
    uniqueListings: new Set(rows.map((r) => r.itemId)).size,
    price: groups((r) =>
      r.price < 79 ? "Abaixo de R$ 79" : r.price < 200 ? "R$ 79 a R$ 199,99" : "R$ 200 ou mais",
    ),
    weight: groups((r) =>
      ["assumed", "profile", "category", "same_product"].includes(r.source)
        ? "Peso simulado"
        : r.grams == null
          ? "Sem peso"
          : r.grams <= 500
            ? "Até 500 g"
            : r.grams <= 2000
              ? "Acima de 500 g até 2 kg"
              : r.grams <= 5000
                ? "Acima de 2 até 5 kg"
                : "Acima de 5 kg",
    ),
    logistics: groups((r) => logisticsLabel(r.logisticType)),
    priceChange: groups((r) => (r.priceChanged ? "Preço alterado" : "Mesmo preço")),
  }
}

// Diagnostic only. Never use a charge from the sale being evaluated or from
// shipments delivered after checkout. Do not persist results per listing.
export type TimedFreight = {
  shipmentId: string
  itemId: string
  variationId?: string
  listingType: string
  logisticType: string
  price: number
  soldAt: number
  deliveredAt: number
  actual: number
}
export function earlierCharge(
  target: Omit<TimedFreight, "actual" | "deliveredAt">,
  history: TimedFreight[],
) {
  const prior = history
    .filter(
      (s) =>
        s.shipmentId !== target.shipmentId &&
        s.itemId === target.itemId &&
        s.variationId === target.variationId &&
        s.listingType === target.listingType &&
        s.logisticType === target.logisticType &&
        s.price === target.price &&
        s.soldAt > 0 &&
        s.soldAt <= s.deliveredAt &&
        s.deliveredAt < target.soldAt &&
        target.soldAt - s.deliveredAt <= 30 * 86400000,
    )
    .sort((a, b) => b.deliveredAt - a.deliveredAt)
    .slice(0, 3)
  if (new Set(prior.map((row) => row.shipmentId)).size !== 3 || prior[0].actual <= 0) return null
  return prior.every((row) => row.actual === prior[0].actual) ? prior[0].actual : null
}

export function testEarlierCharges(history: TimedFreight[], rows: FreightComparison[]) {
  const trials = rows.map((row, i) => ({ ...row, itemQuote: earlierCharge(history[i], history) }))
  const covered = trials.filter((r) => r.itemQuote != null)
  return {
    prior: shippingValidationMetrics(covered).item,
    equivalent: shippingValidationMetrics(
      covered.map((row) => ({ ...row, itemQuote: row.automatic })),
    ).item,
    disagreements: covered.filter((row) => row.itemQuote !== row.automatic).length,
    combined: shippingValidationMetrics(
      trials.map((row) => ({ ...row, itemQuote: row.itemQuote ?? row.automatic })),
    ).item,
  }
}
