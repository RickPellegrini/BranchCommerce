import { describe, expect, it, vi } from "vitest"
import { quoteSellerShipping } from "./seller-shipping-quote"

const input = {
  price: 420,
  listingType: "gold_special",
  mode: "me2",
  logistics: "drop_off",
  condition: "new",
  freeShipping: true,
  itemId: "MLB123456",
  dimensions: "9x17x22,462",
}
const response = (cost: number | null) => ({
  coverage: { all_country: { list_cost: cost, currency_id: "BRL", billable_weight: 500 } },
})
describe("cotação do vendedor", () => {
  it("usa o anúncio primeiro e mantém zero confirmado", async () => {
    const fetcher = vi.fn().mockResolvedValue(response(0))
    const result = await quoteSellerShipping("123", input, fetcher)
    expect(result).toMatchObject({ cost: 0, billableWeight: 500, source: "item" })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0][0]).toContain("item_id=MLB123456")
  })
  it("tenta dimensões após recusa sem expor corpo do erro", async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce({ status: 403, body: "private" })
      .mockResolvedValueOnce(response(27.05))
    const result = await quoteSellerShipping("123", input, fetcher)
    expect(result).toMatchObject({
      cost: 27.05,
      source: "dimensions",
      attempts: [
        { source: "item", status: 403, outcome: "failed" },
        { source: "dimensions", status: null, outcome: "quoted" },
      ],
    })
    expect(JSON.stringify(result)).not.toContain("private")
  })
  it("não transforma resposta inválida ou ausência em frete grátis", async () => {
    const result = await quoteSellerShipping("123", input, vi.fn().mockResolvedValue({}))
    expect(result.cost).toBeNull()
    expect(result.attempts.every((a) => a.outcome === "invalid_response")).toBe(true)
  })
  it("não aplica tabela de transporte do ML ao contrato Flex", async () => {
    const fetcher = vi.fn()
    expect(
      (await quoteSellerShipping("123", { ...input, logistics: "self_service" }, fetcher)).cost,
    ).toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
  })
})
