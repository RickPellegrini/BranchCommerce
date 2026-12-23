export type ProfitInput = {
  packaging?: number
  credit?: number
  full?: number
  price: number
  productCost: number
  marketplaceFee: number
  shipping: number
  tax: number
  otherCosts: number
}
export type ProfitResult = {
  netProfit: number
  totalCosts: number
  margin: number
  roi: number | null
}
export function calculateProfit(input: ProfitInput): ProfitResult | null

export function calculateScenario(input: Partial<ProfitInput>): {
  result: ProfitResult | null
  missing: string[]
}
