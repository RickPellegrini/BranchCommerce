// ML help 40538, 23/12/2026. Grams and centavos. One source for the site
// and the isolated extension (also available before the first network response).
;(() => {
  const SHIPPING_REFERENCE_ROWS = [
    [300, 565, 685, 815, 1295, 1495, 1695, 1905, 2165],
    [500, 595, 695, 825, 1385, 1615, 1815, 2045, 2325],
    [1000, 605, 715, 845, 1445, 1685, 1905, 2135, 2445],
    [1500, 615, 735, 865, 1475, 1715, 1945, 2175, 2545],
    [2000, 625, 745, 875, 1505, 1765, 1985, 2225, 2555],
    [3000, 635, 865, 915, 1645, 1915, 2165, 2435, 2705],
    [4000, 645, 875, 975, 1785, 2075, 2335, 2635, 2925],
    [5000, 655, 885, 1025, 1975, 2285, 2605, 2925, 3245],
    [6000, 665, 895, 1035, 2595, 2915, 3335, 3645, 4085],
    [7000, 675, 905, 1045, 2755, 3165, 3675, 4085, 4525],
    [8000, 685, 925, 1055, 2945, 3435, 3925, 4415, 4935],
    [9000, 695, 935, 1065, 3025, 3525, 4035, 4535, 5075],
    [10000, 705, 945, 1085, 3825, 4505, 5195, 5875, 6585],
    [11000, 705, 965, 1105, 4165, 4855, 5545, 6235, 6935],
    [13000, 715, 1005, 1145, 4255, 4975, 5685, 6385, 7095],
    [15000, 725, 1025, 1165, 4555, 5295, 6055, 6815, 7565],
    [17000, 735, 1045, 1185, 4895, 5655, 6405, 7135, 7935],
    [20000, 745, 1065, 1205, 5515, 6435, 7355, 8275, 9195],
    [25000, 765, 1105, 1225, 6455, 7575, 8545, 9625, 10685],
    [30000, 775, 1125, 1245, 6645, 7605, 8625, 9715, 10785],
    [40000, 785, 1145, 1265, 6835, 7965, 8975, 10005, 10795],
    [50000, 795, 1165, 1285, 7095, 8185, 9285, 10345, 11165],
    [60000, 805, 1185, 1305, 7555, 8725, 9905, 11025, 11905],
    [70000, 815, 1205, 1325, 8095, 9375, 10595, 11805, 12745],
    [80000, 825, 1225, 1345, 8465, 9795, 11075, 12335, 13315],
    [90000, 835, 1245, 1365, 9405, 10835, 12295, 13695, 14785],
    [100000, 845, 1265, 1385, 10745, 12485, 14045, 15645, 16885],
    [125000, 855, 1285, 1405, 12015, 13895, 15695, 17485, 18885],
    [150000, 865, 1285, 1425, 12745, 14705, 16655, 18555, 20035],
    [null, 875, 1285, 1445, 16705, 19335, 21845, 24345, 26285],
  ]
  const positive = (n) => Number.isFinite(n) && n > 0
  function estimateGreenShipping(price, grams, optionalFast = false) {
    if (!positive(price) || !positive(grams)) return null
    const cents = Math.round(price * 100)
    if (!Number.isSafeInteger(cents) || cents < 1) return null
    const limits = [1900, 4900, 7900, 10000, 12000, 15000, 20000]
    const band = limits.findIndex((limit) => cents < limit)
    const row = SHIPPING_REFERENCE_ROWS.find(([limit]) => limit === null || grams <= limit)
    if (optionalFast && cents < 7900) return row[4] / 100
    const charge = row[1 + (band < 0 ? limits.length : band)]
    return (cents < 1900 ? Math.min(charge, Math.floor(cents / 2)) : charge) / 100
  }

  // cm³ / 6000 gives kg. Do not add volumetric and actual weights.
  function parcelGrams(dimensions) {
    if (typeof dimensions !== "string" || !/^\d{1,4}x\d{1,4}x\d{1,4},\d{1,7}$/.test(dimensions))
      return null
    const [h, w, l, g] = dimensions.split(/[x,]/).map(Number)
    if (![h, w, l, g].every(positive)) return null
    const grams = Math.max(g, Math.ceil((h * w * l) / 6))
    return grams <= 9999999 ? grams : null
  }

  // Explicitly hypothetical size classes, only when no listing, measurements or
  // category sample can be used. Never send these as actual weights to a provider.
  function hypotheticalWeight(title) {
    const name = String(title || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
    if (
      /\b(peca|refil|capa|suporte|controle|acessorio|resistencia|filtro|placa|borracha|gaveta|prateleira|porta|protetor|miniatura|brinquedo|adesivo|para|p\/)\b/.test(
        name.split(/\b(geladeira|refrigerador|freezer|ferro|bola|bolas|grill|sanduicheira)\b/)[0],
      )
    )
      return null
    if (
      /^(?:kit (?:de )?\d+ |[0-9]+ )?(?:tubo (?:de |com )?\d* ?)?bolas? (?:de )?(?:beach tennis|tenis|tennis|padel)\b/.test(
        name,
      ) &&
      !/\b(?:caixa|fardo|\d{2,}\s*(?:bolas|unidades|tubos))\b/.test(name)
    )
      return 400
    if (/\bferro (?:de passar|a vapor|eletrico|passar)\b/.test(name)) return 2500
    if (
      /^(?:geladeira|refrigerador|freezer)\b/.test(name) &&
      !/\b(portatil|mini|carro|caminhao|frigobar)\b/.test(name)
    ) {
      const liters = Number(name.match(/\b(\d{2,3})\s*(?:l|litros)\b/)?.[1])
      // A size scenario, never convert the fridge's capacity to a measured weight.
      return liters >= 450 ? 160000 : liters >= 300 ? 135000 : liters < 200 ? 60000 : 110000
    }
    if (/^(?:grill|sanduicheira)\b/.test(name)) return 3000
    return null
  }

  function standardScenario({
    price,
    dimensions,
    specification,
    physicalGrams,
    volumeGrams,
    title,
    optionalFast,
  }) {
    const parcel = parcelGrams(dimensions)
    const physical = positive(physicalGrams) ? physicalGrams : 0
    const cubic = positive(volumeGrams) ? volumeGrams : 0
    const profile = hypotheticalWeight(title)
    let source, grams
    if (parcel) {
      grams = specification ? Math.max(parcel, physical, cubic) : parcel
      source = specification ? "specification" : "package"
    } else if (physical || cubic) {
      grams = Math.max(physical, cubic)
      source = cubic > physical ? "volume" : "physical"
    } else {
      grams = profile ?? 2000
      source = profile ? "profile" : "assumed"
    }
    const cost = estimateGreenShipping(price, grams, optionalFast)
    return cost === null ? null : { cost, grams, source, standardOnly: true }
  }

  const shipping = { SHIPPING_REFERENCE_ROWS, estimateGreenShipping, parcelGrams, standardScenario }
  if (typeof module !== "undefined" && module.exports) module.exports = shipping
  else globalThis.BranchShippingReference = shipping
})()
