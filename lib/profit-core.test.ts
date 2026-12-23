import { describe, expect, it } from "vitest"
import { calculateProfit } from "@/extensions/branch-hunter/src/domain/profit-core"

describe("shared profit calculation", () => {
  it("subtracts only explicit fees and costs", () => {
    const result = calculateProfit({
      price: 100,
      productCost: 50,
      marketplaceFee: 12.5,
      shipping: 5,
      tax: 4,
      otherCosts: 3,
    })
    expect(result).toMatchObject({ netProfit: 25.5, totalCosts: 74.5, margin: 25.5, roi: 51 })
  })
  it("does not pretend missing values are zero", () => {
    expect(
      calculateProfit({
        price: 100,
        productCost: 50,
        marketplaceFee: NaN,
        shipping: 0,
        tax: 0,
        otherCosts: 0,
      }),
    ).toBeNull()
  })
  it("handles negative profit and zero acquisition without infinite ROI", () => {
    expect(
      calculateProfit({
        price: 10,
        productCost: 0,
        marketplaceFee: 20,
        shipping: 0,
        tax: 0,
        otherCosts: 0,
      }),
    ).toMatchObject({ netProfit: -10, roi: null })
  })
})
it("separa crédito Flex, embalagem e custos adicionais sem duplicar a tarifa fixa", () => {
  const input = {
    price: 100,
    productCost: 0,
    marketplaceFee: 0,
    shipping: 12.9,
    credit: 1,
    packaging: 2,
    tax: 4,
    otherCosts: 0,
  }
  expect(calculateProfit(input)?.netProfit).toBe(82.1)
  expect(calculateProfit({ ...input, credit: 0, full: 3 })?.netProfit).toBe(78.1)
  expect(calculateProfit({ ...input, credit: -1 })).toBeNull()
  expect(calculateProfit({ ...input, credit: NaN })).toBeNull()
})

import { calculateScenario } from "@/extensions/branch-hunter/src/domain/profit-core"

it("permite simular margem parcial sem inventar custos desconhecidos", () => {
  const scenario = calculateScenario({
    price: 100,
    productCost: 60,
    marketplaceFee: 10,
    tax: 4,
    otherCosts: 0,
    shipping: NaN,
  })
  expect(scenario.missing).toEqual(["shipping"])
  expect(scenario.result).toBeNull()
})

it("atualiza o resultado quando o frete é informado", () => {
  const scenario = calculateScenario({
    price: 100,
    productCost: 60,
    marketplaceFee: 10,
    tax: 4,
    otherCosts: 0,
    shipping: 12,
  })
  expect(scenario.missing).toEqual([])
  expect(scenario.result?.netProfit).toBe(14)
  expect(calculateScenario({ price: NaN }).result).toBeNull()
})
