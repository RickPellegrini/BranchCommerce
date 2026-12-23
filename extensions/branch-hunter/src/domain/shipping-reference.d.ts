export type ShippingEstimate = {
  cost: number
  source:
    | "item"
    | "dimensions"
    | "billable"
    | "package"
    | "specification"
    | "physical"
    | "volume"
    | "category"
    | "same_product"
    | "profile"
    | "assumed"
    | "flex"
  grams: number | null
  standardOnly?: boolean
  sampleCount?: number
}
export const SHIPPING_REFERENCE_ROWS: [number | null, ...number[]][]
export function estimateGreenShipping(
  price: number,
  grams: number,
  optionalFast?: boolean,
): number | null
export function parcelGrams(dimensions: string | null | undefined): number | null
export function standardScenario(input: {
  price: number
  dimensions?: string | null
  specification?: boolean
  physicalGrams?: number | null
  volumeGrams?: number | null
  title?: string
  optionalFast?: boolean
}): ShippingEstimate | null
