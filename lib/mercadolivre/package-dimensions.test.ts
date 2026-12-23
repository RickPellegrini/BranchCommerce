import { describe, expect, it } from "vitest"
import { packageDimensions } from "./package-dimensions"

describe("dimensões da embalagem", () => {
  it("converte unidades e arredonda para cima", () => {
    expect(
      packageDimensions([
        { id: "SELLER_PACKAGE_HEIGHT", value_name: "125 mm" },
        { id: "SELLER_PACKAGE_WIDTH", value_struct: { number: 0.3, unit: "m" } },
        { id: "SELLER_PACKAGE_LENGTH", value_name: "40 cm" },
        { id: "SELLER_PACKAGE_WEIGHT", value_name: "1,25 kg" },
      ]),
    ).toBe("13x30x40,1250")
  })
  it("não confunde peso do produto com peso da embalagem", () => {
    expect(packageDimensions([{ id: "WEIGHT", value_name: "2 kg" }])).toBeNull()
  })
})
