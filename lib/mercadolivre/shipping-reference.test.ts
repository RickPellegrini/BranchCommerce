import { describe, it, expect } from "vitest"
import { estimateGreenShipping, SHIPPING_REFERENCE_ROWS } from "./shipping-reference"
describe("tabela verde oficial", () => {
  it("preserves all 240 values", () => {
    expect(SHIPPING_REFERENCE_ROWS).toHaveLength(30)
    expect(SHIPPING_REFERENCE_ROWS.every((r) => r.length === 9)).toBe(true)
  })
  it("uses weight and price boundaries", () => {
    expect(estimateGreenShipping(200, 300)).toBe(21.65)
    expect(estimateGreenShipping(200, 301)).toBe(23.25)
    expect(estimateGreenShipping(79, 1000)).toBe(14.45)
    expect(estimateGreenShipping(78.99, 1000)).toBe(8.45)
    expect(estimateGreenShipping(78.99, 1000, true)).toBe(14.45)
    expect(estimateGreenShipping(5, 300)).toBe(2.5)
    expect(estimateGreenShipping(200, 150001)).toBe(262.85)
    expect(estimateGreenShipping(200, 0)).toBeNull()
  })
})
