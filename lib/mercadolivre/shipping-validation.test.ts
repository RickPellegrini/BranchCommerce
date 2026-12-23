import { describe, expect, it } from "vitest"
import { shippingValidationMetrics, earlierCharge } from "./shipping-validation"
describe("comparação de fretes", () => {
  it("mede cobertura e erro sem converter ausência em zero", () => {
    expect(
      shippingValidationMetrics([
        { itemId: "MLB1", actual: 20, itemQuote: 20, dimensionsQuote: 25, reference: null },
        { itemId: "MLB2", actual: 30, itemQuote: 26, dimensionsQuote: null, reference: 0 },
      ]),
    ).toEqual({
      item: { count: 2, exact: 1, meanAbsoluteError: 2, meanRelativeError: 6.67 },
      dimensions: { count: 1, exact: 0, meanAbsoluteError: 5, meanRelativeError: 25 },
      reference: { count: 1, exact: 0, meanAbsoluteError: 30, meanRelativeError: 100 },
    })
  })
  it("não declara precisão sem amostras", () => {
    expect(shippingValidationMetrics([]).item.meanAbsoluteError).toBeNull()
  })
})

it("mantém a previsão independente da própria venda, das entregas futuras e de outras variações", () => {
  const sale = {
    shipmentId: "4",
    itemId: "MLB1",
    price: 337.76,
    listingType: "gold_special",
    variationId: "123",
    logisticType: "fulfillment",
    soldAt: 3000,
  }
  const rows = ["1", "2", "3"].map((shipmentId, i) => ({
    ...sale,
    shipmentId,
    soldAt: 1,
    deliveredAt: 100 + i,
    actual: 25.45,
  }))
  const young = rows.slice(0, 2)
  expect(earlierCharge(sale, rows)).toBe(25.45)
  for (const invalid of [
    { shipmentId: "4" },
    { shipmentId: "1" },
    { variationId: "9" },
    { itemId: "MLB2" },
    { price: 338.75 },
    { deliveredAt: 3000 },
    { deliveredAt: NaN },
    { soldAt: 2000 },
    { logisticType: "cross_docking" },
    { listingType: "gold_pro" },
    { actual: 21.65 },
  ]) {
    expect(earlierCharge(sale, [...young, { ...rows[2], ...invalid }])).toBeNull()
  }
  expect(earlierCharge({ ...sale, soldAt: 31 * 86400000 }, rows)).toBeNull()
})
