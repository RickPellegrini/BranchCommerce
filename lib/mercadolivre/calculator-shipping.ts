import { categoryPackageEstimate } from "./category-shipping-estimate"
import { quoteSellerShipping, type ShippingQuoteContext } from "./seller-shipping-quote"
import {
  estimateGreenShipping,
  greenEligibility,
  parcelGrams,
  standardDelivery,
  standardScenario,
  type ShippingEstimate,
} from "./shipping-reference"

type Input = ShippingQuoteContext & {
  organizationId: string
  seller: string
  productId?: string
  auto: boolean
  simulate: boolean
  billable?: number
  physical?: number
  volume?: number
  specification: boolean
  fast: boolean
  flexCost?: number | null
  special: boolean
}
type Provider = (path: string, signal: AbortSignal) => Promise<unknown>

// Only the connected seller's shipping_options/free returns a seller quote.
// Public postcode quotes describe the buyer's choices and must not be substituted.
export async function calculateShipping(input: Input, provider: Provider) {
  const { seller, price, auto, dimensions, logistics, categoryId, mode, condition } = input
  const flex = logistics === "self_service" || logistics === "turbo"
  const eligible = condition === "new" && standardDelivery(mode, logistics) && !input.special
  const packed = parcelGrams(dimensions)
  const direct =
    input.simulate && !flex && (packed || input.itemId)
      ? await quoteSellerShipping(seller, input, provider)
      : null
  const cost = direct?.cost ?? null
  const measured = direct?.billableWeight ?? input.billable ?? null
  const billableWeight = measured ?? (input.specification ? null : packed)
  let estimate: ShippingEstimate | null = null
  let categoryEstimate = null
  let automaticReference: number | null = null
  let weightReference = null
  let shippingDiagnostic: string | null = null
  const attempts = [...(direct?.attempts ?? [])]
  let green: boolean | null = null
  if (cost !== null && direct?.source) {
    estimate = {
      cost,
      source:
        direct.source === "dimensions" && input.specification ? "specification" : direct.source,
      grams: measured ?? (direct.source === "dimensions" ? packed : null),
    }
  } else if (auto && flex && input.flexCost != null && input.flexCost > 0) {
    estimate = { cost: input.flexCost, source: "flex", grams: null }
  } else if (auto && input.simulate && eligible) {
    const hasMeasurements = !!(measured || packed || input.physical || input.volume)
    const sample =
      !hasMeasurements && categoryId
        ? await categoryPackageEstimate(
            input.organizationId,
            seller,
            categoryId,
            logistics,
            provider,
            input.productId,
          ).catch(() => null)
        : null
    if (sample) {
      const comparable = await quoteSellerShipping(
        seller,
        {
          price,
          listingType: input.listingType,
          mode: mode || "me2",
          logistics: sample.logistics,
          condition,
          freeShipping: input.freeShipping,
          categoryId,
          dimensions: sample.dimensions,
          requireContextForZero: true,
        },
        provider,
      )
      const grams = comparable.billableWeight ?? parcelGrams(sample.dimensions)
      if (comparable.cost == null) green = await sellerEligibility(seller, provider)
      const sampleCost = comparable.cost ?? estimateGreenShipping(price, grams ?? 0, input.fast)
      if (sampleCost != null) {
        categoryEstimate = {
          cost: sampleCost,
          count: sample.count,
          confidence: sample.confidence,
          method: comparable.cost == null ? "table" : "quote",
          source: sample.source,
        }
        estimate = {
          cost: sampleCost,
          source: sample.sameProduct ? "same_product" : "category",
          grams,
          sampleCount: sample.count,
          standardOnly: comparable.cost == null && green !== true,
        }
      } else shippingDiagnostic = "quote_failed"
    } else if (hasMeasurements) {
      green = await sellerEligibility(seller, provider)
      if (measured != null) {
        const rate = estimateGreenShipping(price, measured, input.fast)
        if (rate != null)
          estimate = {
            cost: rate,
            source: "billable",
            grams: measured,
            standardOnly: green !== true,
          }
      } else {
        estimate = standardScenario({
          price,
          dimensions,
          specification: input.specification,
          physicalGrams: input.physical,
          volumeGrams: input.volume,
          optionalFast: input.fast,
        })
        if (estimate) estimate.standardOnly = green !== true
      }
      if (estimate && green === true && (measured || packed)) automaticReference = estimate.cost
      if (estimate && estimate.source === "physical" && green === true)
        weightReference = { cost: estimate.cost, grams: estimate.grams }
    } else shippingDiagnostic = "no_sample"
  } else if (auto) shippingDiagnostic = flex ? "flex_unconfigured" : "outside_standard"
  return {
    shippingCost: cost,
    shippingSource: direct?.source ?? null,
    shippingEstimate: estimate,
    automaticReference,
    categoryEstimate,
    weightReference,
    shippingDiagnostic,
    referenceWeightSource:
      automaticReference != null
        ? direct?.billableWeight
          ? "ml"
          : input.billable
            ? "input"
            : "package"
        : null,
    billableWeight,
    shippingDebug: {
      attempts,
      hasDimensions: !!packed,
      hasBillableWeight: !!measured,
      hasItem: !!input.itemId,
      condition: condition ?? null,
      logistics: logistics ?? null,
      categoryFallback: shippingDiagnostic ?? (categoryEstimate ? "estimated" : "not_used"),
      source: estimate?.source ?? null,
      grams: estimate?.grams ?? null,
      standardOnly: estimate?.standardOnly ?? false,
    },
  }
}
async function sellerEligibility(seller: string, provider: Provider) {
  return greenEligibility(
    await provider("/users/" + seller, AbortSignal.timeout(2200)).catch(() => null),
  )
}
