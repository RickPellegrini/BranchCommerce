import { after } from "next/server"
import { canUseHunter } from "@/lib/branch-hunter/access"
import { calculateShipping } from "@/lib/mercadolivre/calculator-shipping"
import {
  estimateGreenShipping,
  parcelGrams,
  standardDelivery,
} from "@/lib/mercadolivre/shipping-reference"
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
  category_id: z
    .string()
    .regex(/^MLB\d+$/)
    .optional(),
  product_id: z
    .string()
    .regex(/^MLB\d{1,18}$/)
    .optional(),
  variation_id: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
  dimensions_source: z.enum(["product", "specification"]).optional(),
  volume_weight: z.coerce.number().int().positive().max(9999999).optional(),
  special_category: z.enum(["true", "false"]).optional(),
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
    z.coerce.number().positive().finite().max(9999999).optional(),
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

type Quote = z.infer<typeof quoteInput>
type Fee = z.infer<typeof feeSchema>
async function fetchFee(
  input: Quote,
  weight: number | null,
  token: string,
  signal: AbortSignal,
): Promise<{ fee: Fee | null; partial: boolean }> {
  const { category_id, price, listing_type_id, shipping_mode, logistic_type } = input
  if (!category_id) return { fee: null, partial: true }
  const base = { category_id, price: String(price), listing_type_id, currency_id: "BRL" }
  const params = new URLSearchParams(base)
  if (shipping_mode) params.set("shipping_mode", shipping_mode)
  if (logistic_type) params.set("logistic_type", logistic_type)
  if (weight) params.set("billable_weight", String(Math.ceil(weight)))
  for (const detailed of [true, false]) {
    if (signal.aborted || (!detailed && params.size === 4)) break
    try {
      const raw = await fetchMlApi<unknown>(
        "/sites/MLB/listing_prices?" + (detailed ? params : new URLSearchParams(base)),
        token,
        AbortSignal.any([signal, AbortSignal.timeout(3500)]),
      )
      for (const candidate of Array.isArray(raw) ? raw : [raw]) {
        const fee = feeSchema.safeParse(candidate)
        if (fee.success && fee.data.listing_type_id === listing_type_id)
          return {
            fee: fee.data,
            partial: !detailed || !shipping_mode || !logistic_type || !weight,
          }
      }
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "status" in error &&
        [401, 403, 429].includes(Number(error.status))
      )
        break
    }
  }
  return { fee: null, partial: true }
}

export async function GET(request: Request) {
  const search = new URL(request.url).searchParams
  for (const key of ["shipping_mode", "logistic_type", "dimensions", "category_id"])
    if (search.get(key) === "") search.delete(key)
  const parsed = quoteInput.safeParse(Object.fromEntries(search))
  if (!parsed.success) return jsonError("Confira o preço e os dados do anúncio.", 400)
  const input = parsed.data
  const {
    organizationId,
    item_id,
    category_id,
    free_shipping,
    price,
    logistic_type,
    shipping_mode,
    reference_grams,
    billable_weight,
  } = input
  const auto = input.auto_shipping === "true"
  const dimensions = parcelGrams(input.dimensions) ? input.dimensions : undefined
  if (item_id && item_id === input.product_id) return jsonError("Informe o código da oferta.", 400)
  if (input.dimensions && !dimensions && !item_id)
    return jsonError("Confira as medidas da embalagem.", 400)
  if (
    !category_id &&
    !(
      auto &&
      (item_id ||
        dimensions ||
        input.physical_weight ||
        input.volume_weight ||
        billable_weight ||
        ["self_service", "turbo"].includes(logistic_type ?? ""))
    )
  )
    return jsonError("Confira a categoria do anúncio.", 400)
  if (
    !auto &&
    !item_id &&
    !dimensions &&
    (billable_weight || shipping_mode || logistic_type) &&
    !(shipping_mode && logistic_type && billable_weight)
  )
    return jsonError("Confira os dados de envio para cotar o frete.", 400)
  try {
    const userId = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, { hunterStep: "simulation" })
    if (!current || current.organization._id !== organizationId)
      return jsonError("Empresa não selecionada.", 403)
    if (!canUseHunter(current, true))
      return jsonError("O plano ou o perfil atual não permite usar o Branch Hunter.", 403)
    const connection = await getValidMlConnection(userId, current.organization._id, "hunter")
    const condition =
      auto && (!input.condition || input.condition === "not_specified") ? "new" : input.condition
    const fast = input.reference_fast === "true" && price < 79 && free_shipping === "true"
    const flex = ["self_service", "turbo"].includes(logistic_type ?? "")
    let flexCost: number | null = null
    if (auto && flex) {
      flexCost = await client
        .query(api.finance.getHunterFlexCost, { organizationId: current.organization._id })
        .catch(() => null)
    }
    // Bound the provider budget independently from login. A slow or failed
    // listing price lookup must not discard a successful shipping quote.
    const deadline = AbortSignal.any([request.signal, AbortSignal.timeout(14000)])
    const shipDeadline = AbortSignal.any([deadline, AbortSignal.timeout(9500)])
    const shipping = await calculateShipping(
      {
        seller: connection.mlUserId,
        organizationId,
        price,
        listingType: input.listing_type_id,
        condition,
        itemId: item_id,
        productId: input.product_id,
        variationId: input.variation_id,
        categoryId: category_id,
        mode: shipping_mode,
        logistics: logistic_type,
        auto,
        simulate: free_shipping != null,
        freeShipping: free_shipping === "true",
        dimensions,
        specification: input.dimensions_source === "specification",
        physical: input.physical_weight,
        volume: input.volume_weight,
        billable: billable_weight,
        fast,
        flexCost,
        special: input.special_category === "true",
        preferDimensions: !auto,
        requireContextForZero: auto,
      },
      (path, signal) =>
        fetchMlApi(path, connection.accessToken, AbortSignal.any([signal, shipDeadline])),
    )
    const { fee, partial } = await fetchFee(
      input,
      shipping.billableWeight,
      connection.accessToken,
      deadline,
    )
    if (!fee && !shipping.shippingEstimate)
      return jsonError("Não foi possível consultar a tarifa. Confira a conexão.", 502)
    if ("hunterSetup" in current && current.hunterSetup) {
      after(async () => {
        // A session switch after the response may invalidate this update. The next success retries.
        await client
          .mutation(api.onboarding.update, {
            organizationId: current.organization._id,
            step: "simulation",
            action: "done",
          })
          .catch(() => {})
      })
    }
    return jsonOk({
      organizationId,
      saleFee: fee?.sale_fee_amount ?? null,
      partial,
      commissionPercent: fee?.sale_fee_details?.percentage_fee ?? null,
      fixedFee: fee?.sale_fee_details?.fixed_fee ?? null,
      ...shipping,
      referenceShipping:
        input.reference_green === "true" &&
        free_shipping === "true" &&
        condition === "new" &&
        input.special_category !== "true" &&
        standardDelivery(shipping_mode, logistic_type)
          ? estimateGreenShipping(price, reference_grams ?? shipping.billableWeight ?? 0, fast)
          : null,
      currency: "BRL",
      fetchedAt: new Date().toISOString(),
    })
  } catch {
    return jsonError("Confira sua conexão com o Mercado Livre.", 502)
  }
}
