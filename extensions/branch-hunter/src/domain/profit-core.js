;(() => {
  function calculateProfit(input) {
    const keys = ["price", "productCost", "marketplaceFee", "shipping", "tax", "otherCosts"]
    if (
      keys.some(
        (key) => typeof input[key] !== "number" || !Number.isFinite(input[key]) || input[key] < 0,
      ) ||
      input.price <= 0
    ) {
      return null
    }
    const cents = (value) => Math.round(value * 100)
    const revenue = cents(input.price)
    const acquisition = cents(input.productCost)
    const total = keys.slice(1).reduce((sum, key) => sum + cents(input[key]), 0)
    const profit = revenue - total
    return {
      netProfit: profit / 100,
      totalCosts: total / 100,
      margin: (profit / revenue) * 100,
      roi: acquisition > 0 ? (profit / acquisition) * 100 : null,
    }
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { calculateProfit }
  else globalThis.BranchProfitCore = { calculateProfit }
})()
