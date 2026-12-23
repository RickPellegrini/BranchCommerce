import { describe, it, expect } from "vitest"
import { calculateShipping } from "./calculator-shipping"
import { calculateScenario } from "@/extensions/branch-hunter/src/domain/profit-core"
import { SHIPPING_REFERENCE_ROWS, standardScenario } from "./shipping-reference"

// 50 synthetic SKUs. Measurements and prices exercise the boundaries,
// they are not measurements or charges from a seller.
const products = [
  "Bolinha de tênis",
  "Grip",
  "Mouse",
  "Cabo USB",
  "Prato infantil",
  "Fonte",
  "Estojo",
  "Garrafa",
  "Xícara",
  "Jogo de toalhas",
  "Ferro a vapor",
  "Secador",
  "Sanduicheira",
  "Grill",
  "Torradeira",
  "Chaleira",
  "Panela",
  "Fritadeira",
  "Ventilador",
  "Batedeira",
  "Aspirador",
  "Monitor",
  "Notebook",
  "Cafeteira",
  "Liquidificador",
  "Umidificador",
  "Impressora",
  "Caixa de som",
  "Cadeira",
  "Frigobar",
  "Micro-ondas",
  "Forno elétrico",
  "Televisor",
  "Purificador",
  "Geladeira",
  "Freezer",
  "Máquina de lavar",
  "Colchão",
  "Estante",
  "Armário",
  "Papel A4",
  "Balança",
  "Capa",
  "Teclado",
  "Luminária",
  "Brinquedo",
  "Almofada",
  "Mochila",
  "Cesto",
  "Bicicleta",
]
const prices = [
  9.99, 18.99, 19, 37.9, 48.99, 49, 78.99, 79, 99.99, 100, 119.99, 120, 149.99, 150, 199.99, 200,
  259.99, 410, 2469.05, 3999,
]
const logistics = [
  "drop_off",
  "xd_drop_off",
  "cross_docking",
  "fulfillment",
  "self_service",
  "turbo",
]
const cents = (v: number) => Math.round(v * 100)
const cases = products.map((title, index) => ({ title, index }))
describe("Custos, cubagem e plano em 50 produtos simulados", () => {
  it.concurrent.each(cases)("$title", async ({ title, index: i }) => {
    const price = prices[i % prices.length],
      logistic = logistics[i % logistics.length]
    const flex = i % logistics.length >= 4
    const grams = [175, 301, 500, 501, 1500, 1975, 2500, 4300, 11200, 155000][(i * 7) % 10]
    const h = 3 + ((i * 11) % 61),
      w = 4 + ((i * 17) % 73),
      l = 6 + ((i * 23) % 95)
    const dimensions = [h, w, l].join("x") + "," + grams
    const chargeable = Math.max(grams, Math.ceil((h * w * l) / 6))
    const row = SHIPPING_REFERENCE_ROWS.find(([upper]) => upper === null || chargeable <= upper)!
    const band = [19, 49, 79, 100, 120, 150, 200].filter((x) => price >= x).length
    const tariff = Math.min(row[1 + band]!, price < 19 ? Math.floor(cents(price) / 2) : Infinity)
    const offer = i % 4 === 0
    const direct = offer && i % 3 === 0
    const flexCents = [1290, 1450, 1800, 2230][i % 4]
    const expected = flex ? flexCents : direct ? tariff + 120 : tariff
    for (const listingType of ["gold_special", "gold_pro"]) {
      const requestPaths: string[] = []
      const data = await calculateShipping(
        {
          price,
          listingType,
          freeShipping: price >= 79,
          condition: "new",
          logistics: logistic,
          mode: "me2",
          seller: "987",
          organizationId: "org",
          itemId: offer ? "MLB" + (1000000 + i) : undefined,
          dimensions,
          simulate: true,
          auto: true,
          special: false,
          fast: false,
          specification: false,
          flexCost: flexCents / 100,
        },
        async (path) => {
          requestPaths.push(path)
          if (path === "/users/987") return { seller_reputation: { level_id: "5_green" } }
          if (!direct) throw new Error("sem cotação")
          return {
            coverage: {
              all_country: {
                currency_id: "BRL",
                list_cost: (tariff + 120) / 100,
                billable_weight: chargeable,
              },
            },
          }
        },
      )
      if (flex) expect(requestPaths).toHaveLength(0)
      else {
        const params = new URL(requestPaths[0], "https://test.invalid").searchParams
        expect(params.get("listing_type_id")).toBe(listingType)
        expect(params.get("logistic_type")).toBe(logistic)
        expect(params.get("item_price")).toBe(String(price))
      }
      expect(data.shippingEstimate?.cost).toBe(expected / 100)
      const local = standardScenario({ price, title, dimensions })
      expect(local?.grams).toBe(chargeable)
      expect(local?.cost).toBe(tariff / 100)
      const revenue = cents(price),
        fee = Math.round((revenue * (listingType === "gold_special" ? 11 : 16)) / 100)
      const tax = Math.round((revenue * [0, 4, 8, 12][i % 4]) / 100),
        paid = Math.round((revenue * [0, 30, 55, 85, 120][i % 5]) / 100)
      const scenario = calculateScenario({
        price,
        productCost: paid / 100,
        shipping: data.shippingEstimate!.cost,
        marketplaceFee: fee / 100,
        tax: tax / 100,
        otherCosts: 0,
      })
      const profit = revenue - paid - expected - fee - tax
      expect(scenario.missing).toEqual([])
      expect(scenario.result?.netProfit).toBe(profit / 100)
      expect(scenario.result?.margin).toBeCloseTo((100 * profit) / revenue)
      if (paid) expect(scenario.result?.roi).toBeCloseTo((100 * profit) / paid)
      else expect(scenario.result?.roi).toBeNull()
    }
  })
})
