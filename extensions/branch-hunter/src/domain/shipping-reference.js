// What-if only: 0.3–0.5 kg, new product, green reputation table.
// These assumptions are not measurements of the listing.
;(() => {
  function estimateDefaultShipping(price) {
    if (!Number.isFinite(price) || price <= 0) return null
    const cents = Math.round(price * 100)
    const limits = [1900, 4900, 7900, 10000, 12000, 15000, 20000]
    const rates = [595, 695, 825, 1385, 1615, 1815, 2045, 2325]
    const index = limits.findIndex((limit) => cents < limit)
    const charge = rates[index < 0 ? rates.length - 1 : index]
    return (cents < 1900 ? Math.min(charge, Math.floor(cents / 2)) : charge) / 100
  }
  globalThis.BranchShippingReference = { estimateDefaultShipping }
})()
