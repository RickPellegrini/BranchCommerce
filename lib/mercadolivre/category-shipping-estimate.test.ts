import { describe, expect, it, vi } from "vitest"
import {
  billableGrams,
  categoryPackageEstimate,
  representativePackage,
} from "./category-shipping-estimate"

describe("estimativa por categoria", () => {
  it("considera peso cubado quando superior ao físico", () => {
    expect(billableGrams("30x20x15,800")).toBe(1500)
    expect(billableGrams("0x20x15,800")).toBeNull()
  })
  it("exige amostra da mesma logística e escolhe uma embalagem observada", () => {
    const rows = [500, 1000, 1500].map((grams) => ({
      grams,
      dimensions: `10x10x10,${grams}`,
      logistics: "drop_off",
    }))
    expect(representativePackage(rows)?.dimensions).toBe("10x10x10,1000")
    expect(representativePackage(rows, "fulfillment")).toBeNull()
    expect(representativePackage(rows.slice(0, 2))).toBeNull()
  })
  it("usa somente dados verificados da conta e mantém baixa confiança com pouca amostra", async () => {
    const items = [1, 2, 3].map((n) => ({
      id: "MLB" + n,
      seller_id: 123,
      category_id: "MLB99",
      condition: "new",
      title: "Produto " + n,
      shipping: { dimensions: `10x10x10,${n * 500}`, logistic_type: "drop_off" },
    }))
    const provider = vi.fn(async (path: string) =>
      path.includes("/items/search")
        ? { results: items.map((i) => i.id) }
        : items.map((body) => ({ code: 200, body })),
    )
    expect(
      await categoryPackageEstimate("test-org", "123", "MLB99", "drop_off", provider),
    ).toMatchObject({
      source: "account",
      count: 3,
      confidence: "low",
      dimensions: "10x10x10,1000",
    })
  })
  it("não fabrica peso sem amostra", async () => {
    const provider = vi.fn(async () => {
      throw new Error("unavailable")
    })
    expect(await categoryPackageEstimate("empty-org", "123", "MLB98", null, provider)).toBeNull()
  })
})
