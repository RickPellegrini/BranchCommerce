import { describe, expect, it } from "vitest"
import { parseCatalogCompetition, safeListingUrl, winnerDifference } from "./catalog-competition"

describe("catalog competition", () => {
  const result = {
    item_id: "MLB123",
    status: "competing",
    currency_id: "BRL",
    current_price: 52.9,
    price_to_win: 44.01,
    winner: { item_id: "MLB456", currency_id: "BRL", price: 42.42 },
  }
  it("keeps the actual winner's price distinct from the suggested price", () => {
    const c = parseCatalogCompetition(result, "MLB123")
    expect(c?.price_to_win).toBe(44.01)
    expect(winnerDifference(c)).toBe(10.48)
  })
  it("does not assume losing or zero when status or prices are unavailable", () => {
    expect(parseCatalogCompetition({ ...result, status: "other" }, "MLB123")).toBeNull()
    expect(parseCatalogCompetition({ ...result, consistent: false }, "MLB123")).toBeNull()
    expect(parseCatalogCompetition(result, "MLB999")).toBeNull()
    expect(
      winnerDifference(parseCatalogCompetition({ ...result, winner: null }, "MLB123")),
    ).toBeNull()
    expect(
      winnerDifference(
        parseCatalogCompetition({ ...result, winner: { price: 25, currency_id: "ARS" } }, "MLB123"),
      ),
    ).toBeNull()
  })
  it("keeps an explicit non-competing result", () => {
    expect(
      parseCatalogCompetition(
        { ...result, status: "listed", price_to_win: null, winner: null },
        "MLB123",
      )?.status,
    ).toBe("listed")
  })
  it("allows only HTTPS Mercado Livre Brazil URLs", () => {
    expect(safeListingUrl("https://produto.mercadolivre.com.br/MLB123")).not.toBeNull()
    expect(safeListingUrl("https://mercadolivre.com.br.evil.example/")).toBeNull()
    expect(safeListingUrl("javascript:alert(1)")).toBeNull()
    expect(safeListingUrl("https://user:pass@mercadolivre.com.br/")).toBeNull()
  })
})
