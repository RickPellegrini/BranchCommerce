import { describe, expect, it } from "vitest"
import { shippingValidationMetrics } from "./shipping-validation"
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
