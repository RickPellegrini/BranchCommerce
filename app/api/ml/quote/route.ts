import {
  categoryPackageEstimate,
  billableGrams,
} from "@/lib/mercadolivre/category-shipping-estimate"
import { quoteSellerShipping } from "@/lib/mercadolivre/seller-shipping-quote"
import { estimateGreenShipping } from "@/lib/mercadolivre/shipping-reference"
import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { getValidMlConnection, fetchMlApi } from "@/lib/mercadolivre/storage"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"

const quoteInput = z.object({
  organizationId: z.string().min(1),
  item_id: z
    .string()
    .regex(/^MLB\d+$/)
    .optional(),
  price: z.coerce.number().positive().finite(),
  category_id: z.string().regex(/^MLB\d+$/),
  listing_type_id: z.enum(["gold_special", "gold_pro"]),
  logistic_type: z
    .string()
    .regex(/^[a-z_]+$/)
    .optional(),
  shipping_mode: z
    .string()
    .regex(/^[a-z0-9_]+$/)
    .optional(),
  physical_weight: z.coerce.number().int().positive().max(10000000).optional(),
  billable_weight: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.coerce.number().positive().finite().optional(),
  ),
  dimensions: z
    .string()
    .regex(/^\d+x\d+x\d+,\d+$/)
    .optional(),
  auto_shipping: z.enum(["true", "false"]).optional(),
  reference_green: z.enum(["true", "false"]).optional(),
  reference_grams: z.coerce.number().int().positive().max(10000000).optional(),
  reference_fast: z.enum(["true", "false"]).optional(),
  free_shipping: z.enum(["true", "false"]).optional(),
  condition: z.enum(["new", "used", "not_specified"]).optional(),
})
const feeSchema = z.object({
  currency_id: z.literal("BRL"),
  listing_type_id: z.string(),
  sale_fee_amount: z.number().finite().nonnegative(),
  sale_fee_details: z
    .object({
      percentage_fee: z.number().finite().nonnegative().nullish(),
      fixed_fee: z.number().finite().nonnegative().nullish(),
    })
    .nullish()
    .catch(null),
})

export async function GET(request: Request) {
  const parsed = quoteInput.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!parsed.success) return jsonError("Confira o preço e os dados do anúncio.", 400)
  const input = parsed.data
  // With no shipping context, listing_prices can quote the fee independently.
  // Keep validation for callers that submit a manual shipping simulation.
  const feeOnly =
    !input.item_id &&
    !input.dimensions &&
    !input.billable_weight &&
    !input.shipping_mode &&
    !input.logistic_type
  if (
    !feeOnly &&
    !input.item_id &&
    !input.dimensions &&
    !(input.shipping_mode && input.logistic_type)
  )
    return jsonError("Confira os dados de envio para cotar o frete.", 400)
  try {
    const userId = await requireAuthenticatedAppUserId()
    const {
      organizationId,
      dimensions,
      physical_weight,
      free_shipping,
      condition,
      item_id,
      auto_shipping,
      reference_green,
      reference_grams,
      reference_fast,
      ...siteParams
    } = parsed.data
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current || current.organization._id !== organizationId)
      return jsonError("Empresa não selecionada.", 403)
    const connection = await getValidMlConnection(userId, current.organization._id)
    // Catalog pages frequently omit condition and dimensions. For a pre-sale
    // simulation, default to new only when the caller has not supplied a condition.
    const shippingCondition =
      condition === "not_specified" && auto_shipping === "true"
        ? "new"
        : (condition ?? (auto_shipping === "true" ? "new" : undefined))
    const shippingAttempts: { source: "item" | "dimensions"; outcome: string; status?: number }[] =
      []
    let shippingCost: number | null = null
    let shippingSource: "item" | "dimensions" | null = null
    let billableWeight = siteParams.billable_weight
    // Keep the item ID separate from listing_prices. It can be used instead
    // of dimensions for shipping, including listings with no package attributes.
    const contexts: Record<string, string>[] = []
    if (dimensions) {
      const measures = dimensions.split(/[x,]/).map(Number)
      if (!measures.every((v) => Number.isSafeInteger(v) && v > 0)) {
        if (!item_id) return jsonError("Dimensões e peso precisam ser positivos.", 400)
      } else contexts.push({ dimensions })
    }
    if (item_id) contexts.push({ item_id })
    const shippingSchema = z.object({
      coverage: z.object({
        all_country: z.object({
          list_cost: z.number().finite().nonnegative().nullish(),
          currency_id: z.literal("BRL"),
          billable_weight: z.number().finite().positive().nullish(),
        }),
      }),
    })
    if (free_shipping != null)
      for (const source of contexts) {
        const shippingParams = new URLSearchParams({
          ...source,
          verbose: "true",
          item_price: String(siteParams.price),
          listing_type_id: siteParams.listing_type_id,
          ...(siteParams.shipping_mode ? { mode: siteParams.shipping_mode } : {}),
          ...(siteParams.logistic_type ? { logistic_type: siteParams.logistic_type } : {}),
          ...(shippingCondition ? { condition: shippingCondition } : {}),
          free_shipping,
        })
        try {
          const response = shippingSchema.parse(
            await fetchMlApi<unknown>(
              `/users/${connection.mlUserId}/shipping_options/free?${shippingParams}`,
              connection.accessToken,
              AbortSignal.timeout(4500),
            ),
          )
          const shipping = response.coverage.all_country
          shippingCost = shipping.list_cost ?? null
          billableWeight = shipping.billable_weight ?? billableWeight
          shippingAttempts.push({
            source: source.item_id ? "item" : "dimensions",
            outcome: shippingCost === null ? "no_cost" : "quoted",
          })
          if (shippingCost !== null) {
            shippingSource = source.item_id ? "item" : "dimensions"
            break
          }
        } catch (error) {
          const status =
            error &&
            typeof error === "object" &&
            "status" in error &&
            typeof error.status === "number"
              ? error.status
              : undefined
          shippingAttempts.push({
            source: source.item_id ? "item" : "dimensions",
            outcome: "failed",
            ...(status ? { status } : {}),
          })
        }
      }
    if (!billableWeight && !item_id && !dimensions && !feeOnly)
      return jsonError("Informe o peso faturável real ou dimensões válidas para cotar.", 400)
    // If the direct quote has no cost, offer a clearly labelled table estimate
    // only for eligible sellers and a known or explicitly simulated package.
    let automaticReference: number | null = null
    let referenceWeightSource: "ml" | "package" | null = null
    if (
      auto_shipping === "true" &&
      shippingCost === null &&
      free_shipping === "true" &&
      shippingCondition === "new" &&
      !["self_service", "turbo"].includes(siteParams.logistic_type ?? "")
    ) {
      let weight = billableWeight ?? null
      if (weight != null) referenceWeightSource = "ml"
      if (weight == null && dimensions) {
        const [height, width, length, grams] = dimensions.split(/[x,]/).map(Number)
        if ([height, width, length, grams].every((n) => Number.isSafeInteger(n) && n > 0)) {
          weight = Math.max(grams, Math.ceil(((height * width * length) / 6000) * 1000))
          referenceWeightSource = "package"
        }
      }
      if (weight != null && Number.isFinite(weight)) {
        const seller = z
          .object({ reputation: z.object({ level_id: z.string().nullish() }).nullish() })
          .safeParse(
            await fetchMlApi<unknown>(
              `/users/${connection.mlUserId}`,
              connection.accessToken,
              AbortSignal.timeout(4000),
            ).catch(() => null),
          )
        if (seller.success && seller.data.reputation?.level_id === "5_green")
          automaticReference = estimateGreenShipping(siteParams.price, weight)
      }
    }
    // Only after direct quotes and observed measurements fail, use a representative
    // package from comparable listings belonging to this seller.
    let categoryEstimate: {
      cost: number
      count: number
      confidence: "low" | "medium"
      method: "quote" | "table"
      source: "account" | "marketplace"
    } | null = null
    let shippingDiagnostic: "no_sample" | "quote_failed" | null = null
    if (
      auto_shipping === "true" &&
      free_shipping === "true" &&
      shippingCondition === "new" &&
      shippingCost === null &&
      automaticReference === null &&
      !billableWeight &&
      !["self_service", "turbo"].includes(siteParams.logistic_type ?? "")
    ) {
      const sample = await categoryPackageEstimate(
        organizationId,
        connection.mlUserId,
        siteParams.category_id,
        siteParams.logistic_type,
        (path, signal) => fetchMlApi(path, connection.accessToken, signal),
      )
      if (!sample) shippingDiagnostic = "no_sample"
      if (sample) {
        const quote = await quoteSellerShipping(
          connection.mlUserId,
          {
            price: siteParams.price,
            listingType: siteParams.listing_type_id,
            mode: siteParams.shipping_mode,
            logistics: sample.logistics,
            condition: shippingCondition,
            freeShipping: true,
            dimensions: sample.dimensions,
          },
          (path, signal) => fetchMlApi(path, connection.accessToken, signal),
        )
        let cost = quote.cost
        let method: "quote" | "table" = "quote"
        if (cost == null) {
          const seller = z
            .object({ reputation: z.object({ level_id: z.string().nullish() }).nullish() })
            .safeParse(
              await fetchMlApi<unknown>(
                `/users/${connection.mlUserId}`,
                connection.accessToken,
                AbortSignal.timeout(4000),
              ).catch(() => null),
            )
          if (seller.success && seller.data.reputation?.level_id === "5_green") {
            cost = estimateGreenShipping(siteParams.price, billableGrams(sample.dimensions) ?? 0)
            method = "table"
          }
        }
        if (cost == null) shippingDiagnostic = "quote_failed"
        if (cost != null)
          categoryEstimate = {
            cost,
            count: sample.count,
            confidence: sample.confidence,
            method,
            source: sample.source,
          }
      }
    }
    // Physical weight alone is a lower-detail scenario, not a confirmed
    // billable weight. Keep the green-table assumption explicit in the UI.
    const weightReference =
      auto_shipping === "true" &&
      free_shipping === "true" &&
      shippingCondition === "new" &&
      shippingCost === null &&
      automaticReference === null &&
      categoryEstimate === null &&
      physical_weight &&
      (!siteParams.logistic_type ||
        ["drop_off", "cross_docking", "xd_drop_off", "fulfillment"].includes(
          siteParams.logistic_type,
        ))
        ? { cost: estimateGreenShipping(siteParams.price, physical_weight), grams: physical_weight }
        : null
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries({
      ...siteParams,
      billable_weight: billableWeight,
      currency_id: "BRL",
    })) {
      if (value != null) params.set(key, String(value))
    }
    const raw = await fetchMlApi<unknown>(
      `/sites/MLB/listing_prices?${params}`,
      connection.accessToken,
      AbortSignal.timeout(7000),
    )
    const candidates = (Array.isArray(raw) ? raw : [raw]).flatMap((entry) => {
      const parsedFee = feeSchema.safeParse(entry)
      return parsedFee.success ? [parsedFee.data] : []
    })
    const fee = candidates.find((x) => x.listing_type_id === siteParams.listing_type_id)
    if (!fee) return jsonError("O Mercado Livre não retornou a tarifa solicitada.", 502)
    return jsonOk({
      organizationId,
      saleFee: fee.sale_fee_amount,
      partial: !billableWeight || !siteParams.logistic_type || !siteParams.shipping_mode,
      commissionPercent: fee.sale_fee_details?.percentage_fee ?? null,
      fixedFee: fee.sale_fee_details?.fixed_fee ?? null,
      shippingCost,
      shippingSource,
      automaticReference,
      categoryEstimate,
      weightReference,
      shippingDiagnostic,
      shippingDebug: {
        attempts: shippingAttempts,
        hasDimensions: Boolean(dimensions),
        hasBillableWeight: Boolean(billableWeight),
        hasItem: Boolean(item_id),
        condition: shippingCondition ?? null,
        logistics: siteParams.logistic_type ?? null,
        categoryFallback: shippingDiagnostic ?? (categoryEstimate ? "estimated" : "not_used"),
      },
      referenceWeightSource: automaticReference != null ? referenceWeightSource : null,
      // Table is an explicitly confirmed reference for eligible new goods.
      // A package's physical weight alone is not a billable weight.
      referenceShipping:
        reference_green === "true" &&
        free_shipping === "true" &&
        shippingCondition === "new" &&
        (!siteParams.logistic_type ||
          ["drop_off", "cross_docking", "fulfillment", "xd_drop_off"].includes(
            siteParams.logistic_type,
          ))
          ? estimateGreenShipping(
              siteParams.price,
              reference_grams ?? billableWeight ?? 0,
              reference_fast === "true",
            )
          : null,
      billableWeight,
      currency: fee.currency_id,
      fetchedAt: new Date().toISOString(),
    })
  } catch {
    return jsonError("Tarifa indisponível. Confirme a conexão e as informações do anúncio.", 502)
  }
}
