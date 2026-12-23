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
