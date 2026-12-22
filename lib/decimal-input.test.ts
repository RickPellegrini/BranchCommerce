import { describe, it, expect } from "vitest"
import { normalizeDecimalInput, decimalValidation } from "./decimal-input"
describe("entrada decimal BR", () => {
  it("normalizes both separators", () => {
    expect(normalizeDecimalInput("11,90", 2)).toBe("11.90")
    expect(normalizeDecimalInput("11.90", 2)).toBe("11.90")
    expect(normalizeDecimalInput("11,", 2)).toBe("11.")
  })
  it("blocks invalid chars, exponents and extra decimal places", () => {
    for (const s of ["1e2", "R$ 11", "12.3.4", "1,234", "-1"])
      expect(normalizeDecimalInput(s, 2)).toBeNull()
    expect(normalizeDecimalInput("1,2", 0)).toBeNull()
  })
  it("validates ranges", () => {
    expect(decimalValidation("11.90", 0, 100)).toBe("")
    expect(decimalValidation("101", 0, 100)).not.toBe("")
    expect(decimalValidation(".", 0)).not.toBe("")
  })
})
