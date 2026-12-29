import { after } from "next/server"
import { canUseHunter } from "@/lib/branch-hunter/access"
import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import {
  packageAttributes,
  packageDimensions,
  physicalWeight,
  specificationDimensions,
  volumeWeight,
} from "@/lib/mercadolivre/package-dimensions"
import { parcelGrams } from "@/lib/mercadolivre/shipping-reference"

const id = z.string().regex(/^MLB\d{1,18}$/)
const grams = z.coerce.number().positive().int().max(9999999).optional()
const weightSource = z.enum(["package", "product"]).optional()
const input = z.object({
  item_id: id.optional(),
  category_id: id.optional(),
  product_id: id.optional(),
  variation_id: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
  page_dimensions: z.string().max(32).optional(),
  page_dimensions_source: z.enum(["product", "specification"]).optional(),
  page_weight: grams,
  page_weight_source: weightSource,
  page_volume: grams,
  page_volume_source: weightSource,
  title: z.string().trim().min(3).max(200).optional(),
})
const shippingSchema = z
  .object({
    mode: z.string().nullish(),
    logistic_type: z.string().nullish(),
    dimensions: z.string().nullish().catch(null),
    free_shipping: z.boolean().nullish(),
    tags: z.array(z.string()).nullish().catch(null),
  })
  .nullish()
  .catch(null)
const offerMetadata = {
  listing_type_id: z.string().nullish(),
  condition: z.string().nullish(),
  shipping: shippingSchema,
  tags: z.array(z.string()).nullish().catch(null),
}
const itemSchema = z.object({
  id,
  category_id: id,
  catalog_product_id: id.nullish().catch(null),
  catalog_listing: z.boolean().nullish().catch(null),
  currency_id: z.literal("BRL"),
  price: z.number().positive().nullish().catch(null),
  ...offerMetadata,
  attributes: packageAttributes,
  variations: z
    .array(
      z.object({
        id: z.union([z.string(), z.number()]),
        attributes: packageAttributes,
        catalog_product_id: id.nullish().catch(null),
      }),
    )
    .nullish()
    .catch(null),
})
const productSchema = z.object({
  id,
  category_id: id.nullish().catch(null),
  domain_id: z
    .string()
    .regex(/^MLB-[A-Z0-9_]+$/)
    .nullish()
    .catch(null),
  buy_box_winner: z
    .object({
      item_id: id,
      category_id: id.nullish().catch(null),
      ...offerMetadata,
    })
    .nullish()
    .catch(null),
  attributes: packageAttributes,
})
const suggestion = z.object({
  category_id: id,
  category_name: z.string().nullish(),
  domain_id: z.string().nullish(),
})
type Reading = { grams: number; source: "product" | "package" }
function bestWeight(...sources: (Reading | null | undefined)[]) {
  return sources.find((x) => x?.source === "package") ?? sources.find(Boolean) ?? null
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  if (!params.has("item_id") && params.get("catalog") === "false" && params.has("id"))
    params.set("item_id", params.get("id")!)
  const parsed = input.safeParse(Object.fromEntries(params))
  if (!parsed.success) return jsonError("Dados do anúncio inválidos.", 400)
  const page = parsed.data
  const { item_id, product_id, category_id, title, variation_id } = page
  if (!item_id && !category_id && !title && !product_id)
    return jsonError(
      params.has("id")
        ? "Atualize a extensão Branch Hunter e recarregue o anúncio."
        : "Aguarde o anúncio carregar e tente novamente.",
      400,
    )
  if (item_id && item_id === product_id)
    return jsonError("O identificador do produto não é uma oferta.", 400)
  try {
    const userId = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, { hunterStep: "extension" })
    if (!current || current.organization._id !== params.get("organizationId"))
      return jsonError("Empresa não selecionada.", 403)
    if (!canUseHunter(current))
      return jsonError("O plano ou o perfil atual não permite usar o Branch Hunter.", 403)
    const organizationId = current.organization._id
    const { accessToken } = await getValidMlConnection(userId, organizationId, "hunter")
    const deadline = AbortSignal.any([request.signal, AbortSignal.timeout(10800)])
    const get = (path: string) =>
      fetchMlApi<unknown>(
        path,
        accessToken,
        AbortSignal.any([deadline, AbortSignal.timeout(3400)]),
      ).catch(() => null)
    const raw = item_id
      ? await get("/items/" + item_id + (variation_id ? "?include_attributes=all" : ""))
      : null
    if (item_id && raw && typeof raw === "object" && "id" in raw && raw.id !== item_id)
      return jsonError("O anúncio mudou. Recarregue a página.", 409)
    const selected = itemSchema.safeParse(raw).data
    const variation = variation_id
      ? selected?.variations?.find((v) => String(v.id) === variation_id)
      : undefined
    const linkedProduct =
      variation?.catalog_product_id ?? selected?.catalog_product_id ?? product_id
    const shouldReadProduct =
      linkedProduct &&
      linkedProduct !== item_id &&
      !parcelGrams(selected?.shipping?.dimensions) &&
      !packageDimensions(variation?.attributes) &&
      !packageDimensions(selected?.attributes)
    const rawProduct = shouldReadProduct ? await get("/products/" + linkedProduct) : null
    const record = productSchema.safeParse(rawProduct).data
    const product =
      record?.id === linkedProduct &&
      (!selected || !record?.category_id || record.category_id === selected.category_id)
        ? record
        : undefined
    const catalogStatus = product
      ? "loaded"
      : rawProduct
        ? "invalid"
        : shouldReadProduct
          ? "unavailable"
          : "no_id"
    // The winner is a simulation reference only. Never replace a selected,
    // inaccessible offer with the price, shipping or variant of another seller.
    const winner = product?.buy_box_winner
    const reference =
      winner &&
      winner.item_id !== linkedProduct &&
      (!item_id || item_id === winner.item_id) &&
      (!product?.category_id || !winner.category_id || product.category_id === winner.category_id)
        ? winner
        : null
    const fallback =
      !item_id && reference
        ? itemSchema.safeParse(await get("/items/" + reference.item_id)).data
        : undefined
    const referenceItem =
      fallback &&
      fallback.id === reference?.item_id &&
      (!fallback.catalog_product_id || fallback.catalog_product_id === linkedProduct) &&
      (!product?.category_id || product.category_id === fallback.category_id) &&
      (!reference.category_id || reference.category_id === fallback.category_id)
        ? fallback
        : undefined
    const listing = selected ?? referenceItem
    const meta = listing ?? reference
    const shipping = listing?.shipping ?? reference?.shipping
    const pageDimensions = parcelGrams(page.page_dimensions) ? page.page_dimensions : null
    const inputs = [variation?.attributes, listing?.attributes, product?.attributes]
    const offerPackage =
      packageDimensions(variation?.attributes) ??
      (parcelGrams(shipping?.dimensions) ? shipping?.dimensions : null) ??
      packageDimensions(listing?.attributes)
    const productPackage =
      packageDimensions(product?.attributes) ??
      (page.page_dimensions_source === "product" ? pageDimensions : null)
    const dimensions =
      offerPackage ??
      productPackage ??
      pageDimensions ??
      inputs.map(specificationDimensions).find(Boolean) ??
      null
    const dimensionsSource = offerPackage
      ? null
      : productPackage
        ? "product"
        : dimensions
          ? "specification"
          : null
    const weight = bestWeight(
      ...inputs.map(physicalWeight),
      page.page_weight
        ? { grams: page.page_weight, source: page.page_weight_source ?? "product" }
        : null,
    )
    const volume = bestWeight(
      ...inputs.map(volumeWeight),
      page.page_volume
        ? { grams: page.page_volume, source: page.page_volume_source ?? "product" }
        : null,
    )

    let category =
      listing?.category_id ?? product?.category_id ?? reference?.category_id ?? category_id
    let categorySource = selected
      ? "listing"
      : referenceItem || product?.category_id || reference?.category_id
        ? "product"
        : category_id
          ? "page"
          : "suggestion"
    let categoryName: string | null = null
    const domain = product?.domain_id
    let domainIds: string[] = []
    if (!category && domain) {
      const categories = z
        .array(z.object({ id }))
        .safeParse(await get("/catalog_domains/" + domain + "/categories")).data
      domainIds = [...new Set(categories?.map((c) => c.id) ?? [])]
      if (domainIds.length === 1) {
        category = domainIds[0]
        categorySource = "domain"
      }
    }
    if (!category && title) {
      const query = new URLSearchParams({ q: title, limit: domainIds.length ? "3" : "1" })
      const rawMatches = await get("/sites/MLB/domain_discovery/search?" + query)
      const matches = Array.isArray(rawMatches)
        ? rawMatches.map((x) => suggestion.safeParse(x).data)
        : []
      const match = domainIds.length
        ? matches.find((m) => m && m.domain_id === domain && domainIds.includes(m.category_id))
        : undefined
      const first = match ?? matches.find(Boolean)
      category = first?.category_id
      categoryName = first?.category_name ?? null
      if (match) categorySource = "domain"
    }
    if (!category && !item_id && !reference && !dimensions && !weight && !volume)
      return jsonError("O Mercado Livre não identificou a categoria para cotar as tarifas.", 422)
    if ("hunterSetup" in current && current.hunterSetup) {
      after(async () => {
        // A session switch after the response may invalidate this update. The next success retries.
        await client
          .mutation(api.onboarding.update, {
            organizationId: current.organization._id,
            step: "extension",
            action: "done",
          })
          .catch(() => {})
      })
    }
    return jsonOk({
      organizationId,
      itemId: item_id ?? null,
      // A linked product (or another seller's winner) cannot establish the
      // catalog status of the selected listing.
      ...(typeof selected?.catalog_listing === "boolean"
        ? { catalogListing: selected.catalog_listing }
        : {}),
      productId: linkedProduct ?? null,
      ...(reference && !selected
        ? { quoteItemId: reference.item_id, referenceOffer: !item_id }
        : {}),
      ...(item_id && variation_id ? { variationId: variation_id } : {}),
      ...(selected ? { price: selected.price ?? null } : {}),
      category: category ?? null,
      categorySource: category ? categorySource : null,
      categoryName,
      catalogStatus,
      physicalWeight: weight,
      volumeWeight: volume,
      dimensions,
      dimensionsSource,
      listingType: meta?.listing_type_id ?? null,
      condition: meta?.condition ?? null,
      logistics: shipping?.logistic_type ?? null,
      mode: shipping?.mode ?? null,
      freeShipping: shipping?.free_shipping ?? null,
      mandatoryFreeShipping: shipping?.tags?.includes("mandatory_free_shipping") ?? false,
      specialCategory: !!(
        meta?.tags?.includes("supermarket_eligible") ||
        /^(?:MLB-)?(?:BOOKS|DOG_FOOD|CAT_FOOD|PET_FOOD|ANIMAL_FOOD)$/.test(domain ?? "") ||
        /\b(?:livros?|ra[cç][aã]o)\b/i.test(categoryName ?? "")
      ),
    })
  } catch {
    return jsonError(
      "Não foi possível consultar o anúncio. Confira a conexão com o Mercado Livre.",
      502,
    )
  }
}
