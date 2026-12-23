;(() => {
  function calculateProfit(input) {
    input = { packaging: 0, credit: 0, full: 0, ...input }
    const keys = [
      "price",
      "productCost",
      "marketplaceFee",
      "shipping",
      "tax",
      "otherCosts",
      "packaging",
      "full",
      "credit",
    ]
    if (
      keys.some(
        (key) => typeof input[key] !== "number" || !Number.isFinite(input[key]) || input[key] < 0,
      ) ||
      input.price <= 0
    ) {
      return null
    }
    const cents = (value) => Math.round((value + Number.EPSILON) * 100)
    const revenue = cents(input.price)
    if (revenue <= 0) return null
    const acquisition = cents(input.productCost)
    const total = keys
      .slice(1)
      .reduce((sum, key) => sum + (key === "credit" ? -1 : 1) * cents(input[key]), 0)
    const profit = revenue - total
    return {
      netProfit: profit / 100,
      totalCosts: total / 100,
      margin: (profit / revenue) * 100,
      roi: acquisition > 0 ? (profit / acquisition) * 100 : null,
    }
  }
  // An incomplete simulation excludes unknown costs explicitly. It must never
  // be presented as a confirmed result.
  function calculateScenario(input) {
    input = { packaging: 0, credit: 0, full: 0, ...input }
    const keys = [
      "productCost",
      "marketplaceFee",
      "shipping",
      "tax",
      "otherCosts",
      "packaging",
      "full",
      "credit",
    ]
    const missing = keys.filter((key) => !Number.isFinite(input[key]) || input[key] < 0)
    const normalized = { ...input }
    for (const key of missing) normalized[key] = 0
    // Shipping is mandatory for a meaningful margin.
    return { result: missing.includes("shipping") ? null : calculateProfit(normalized), missing }
  }
  if (typeof module !== "undefined" && module.exports)
    module.exports = { calculateProfit, calculateScenario }
  else globalThis.BranchProfitCore = { calculateProfit, calculateScenario }
})()
