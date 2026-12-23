import { describe, expect, it } from "vitest"
import { packageDimensions } from "./package-dimensions"

describe("dimensões da embalagem", () => {
  const attrs = [
    { id: "SELLER_PACKAGE_HEIGHT", value_name: "9 cm" },
    { id: "SELLER_PACKAGE_WIDTH", value_name: "17 cm" },
    { id: "SELLER_PACKAGE_LENGTH", value_name: "22 cm" },
    { id: "SELLER_PACKAGE_WEIGHT", value_struct: { number: 462, unit: "g" } },
  ]
  it("usa medidas do pacote em cm e gramas", () => {
    expect(packageDimensions(attrs)).toBe("9x17x22,462")
  })
  it("não presume dimensões a partir do peso do produto", () => {
    expect(packageDimensions([{ id: "WEIGHT", value_name: "462 g" }])).toBeNull()
    expect(packageDimensions(attrs.slice(0, 3))).toBeNull()
    expect(
      packageDimensions([
        ...attrs.slice(0, 3),
        { id: "SELLER_PACKAGE_WEIGHT", value_name: "2 kg" },
      ]),
    ).toBeNull()
  })
})
