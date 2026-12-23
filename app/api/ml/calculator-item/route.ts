import {
  packageDimensions,
  specificationDimensions,
  physicalWeight,
} from "@/lib/mercadolivre/package-dimensions"
import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { fetchMlApi, getValidMlConnection } from "@/lib/mercadolivre/storage"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"

const id = z.string().regex(/^MLB\d{1,18}$/)
const input = z.object({
  item_id: id.optional(),
  category_id: id.optional(),
  product_id: id.optional(),
  page_dimensions: z
    .string()
    .regex(/^\d{1,6}x\d{1,6}x\d{1,6},\d{1,7}$/)
    .optional(),
  page_dimensions_source: z.enum(["product", "specification"]).optional(),
  title: z.string().trim().min(3).max(200).optional(),
})
const itemSchema = z.object({
  id,
  category_id: id,
  price: z.number().positive().nullish(),
  currency_id: z.literal("BRL"),
  listing_type_id: z.string().nullish(),
  condition: z.string().nullish(),
  attributes: z
    .array(
      z.object({
        id: z.string(),
        value_name: z.string().nullish(),
        value_struct: z.object({ number: z.number(), unit: z.string() }).nullish().catch(null),
      }),
    )
    .nullish(),
  shipping: z
    .object({
      mode: z.string().nullish(),
      logistic_type: z.string().nullish(),
      dimensions: z.string().nullish(),
      free_shipping: z.boolean().nullish(),
      tags: z.array(z.string()).nullish(),
    })
    .nullish(),
})
const suggestion = z.object({
  category_id: id,
  category_name: z.string().nullish(),
})

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  // Older extensions sent an ambiguous "id". Accept it only on an explicit
  // offer permalink, never as the product ID from a /p/ page.
  if (!params.has("item_id") && params.get("catalog") === "false" && params.has("id"))
    params.set("item_id", params.get("id")!)
  const parsed = input.safeParse(Object.fromEntries(params))
  if (!parsed.success) return jsonError("Dados do anúncio inválidos.", 400)
  const { item_id, category_id, title, product_id, page_dimensions, page_dimensions_source } =
    parsed.data
  if (!item_id && !category_id && !title && !product_id) {
    return jsonError(
      params.has("id")
        ? "Atualize a extensão Branch Hunter e recarregue o anúncio."
        : "Aguarde o anúncio carregar e tente novamente.",
      400,
    )
  }
  try {
    const userId = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current || current.organization._id !== params.get("organizationId"))
      return jsonError("Empresa não selecionada.", 403)
    const organizationId = current.organization._id
    const { accessToken } = await getValidMlConnection(userId, organizationId)

    // Only the offer the user has opened can supply its price and shipping.
    // Other sellers' offers may be inaccessible even with a valid connection.
    if (item_id) {
      const raw = await fetchMlApi<unknown>(
        `/items/${item_id}`,
        accessToken,
        AbortSignal.timeout(5500),
      ).catch(() => null)
      const listing = itemSchema.safeParse(raw)
      if (listing.success && listing.data.id === item_id) {
        const item = listing.data
        let dimensions = /^\d+x\d+x\d+,\d+$/.test(item.shipping?.dimensions ?? "")
          ? item.shipping!.dimensions
          : packageDimensions(item.attributes)
        let dimensionsSource: "product" | "specification" | null = null
        let weight = physicalWeight(item.attributes)
        if (!dimensions && page_dimensions) {
          dimensions = page_dimensions
          dimensionsSource = page_dimensions_source ?? "specification"
        }
        if (!dimensions && product_id) {
          const rawProduct = await fetchMlApi<unknown>(
            `/products/${product_id}`,
            accessToken,
            AbortSignal.timeout(4000),
          ).catch(() => null)
          const product = z
            .object({
              id,
              category_id: id.nullish(),
              attributes: itemSchema.shape.attributes,
            })
            .safeParse(rawProduct)
          if (
            product.success &&
            product.data.id === product_id &&
            (!product.data.category_id || product.data.category_id === item.category_id)
          ) {
            weight = physicalWeight(product.data.attributes) ?? weight
            const packed = packageDimensions(product.data.attributes)
            dimensions = packed ?? specificationDimensions(product.data.attributes)
            dimensionsSource = packed ? "product" : dimensions ? "specification" : null
          }
        }
        return jsonOk({
          organizationId,
          itemId: item.id,
          category: item.category_id,
          categorySource: "listing",
          price: item.price ?? null,
          listingType: item.listing_type_id ?? null,
          condition: item.condition ?? null,
          logistics: item.shipping?.logistic_type ?? null,
          mode: item.shipping?.mode ?? null,
          freeShipping: item.shipping?.free_shipping ?? null,
          mandatoryFreeShipping: item.shipping?.tags?.includes("mandatory_free_shipping") ?? false,
          dimensions,
          dimensionsSource,
          physicalWeight: weight,
        })
      }
      if (raw && typeof raw === "object" && "id" in raw && raw.id !== item_id)
        return jsonError("O anúncio mudou. Recarregue a página.", 409)
    }

    // A catalog product ID is never an offer ID. Use only explicit package
    // measurements from its technical sheet, when available, for a simulation.
    let productDimensions: string | null = page_dimensions ?? null
    let dimensionsSource: "product" | "specification" | null = page_dimensions
      ? (page_dimensions_source ?? "specification")
      : null
    let catalogStatus: "no_id" | "unavailable" | "invalid" | "loaded" = product_id
      ? "unavailable"
      : "no_id"
    let productWeight: ReturnType<typeof physicalWeight> = null
    let productCategory: string | undefined
    let catalogDomain: string | undefined
    let categoryFromDomain = false
    let winnerId: string | undefined
    let winnerContext:
      | {
          listing_type_id?: string | null
          condition?: string | null
          shipping?: z.infer<typeof itemSchema>["shipping"]
        }
      | undefined
    if (product_id) {
      const raw = await fetchMlApi<unknown>(
        `/products/${product_id}`,
        accessToken,
        AbortSignal.timeout(4000),
      ).catch(() => null)
      const product = z
        .object({
          id,
          category_id: id.nullish(),
          domain_id: z
            .string()
            .regex(/^MLB-[A-Z0-9_]+$/)
            .nullish()
            .catch(null),
          buy_box_winner: z
            .object({
              item_id: id.nullish(),
              category_id: id.nullish(),
              listing_type_id: z.string().nullish(),
              condition: z.string().nullish(),
              shipping: itemSchema.shape.shipping,
            })
            .nullish()
            .catch(null),
          attributes: itemSchema.shape.attributes.catch(null),
        })
        .safeParse(raw)
      if (raw != null && !product.success) catalogStatus = "invalid"
      if (product.success && product.data.id === product_id) {
        catalogStatus = "loaded"
        catalogDomain = product.data.domain_id ?? undefined
        productWeight = physicalWeight(product.data.attributes)
        const packageMeasures = packageDimensions(product.data.attributes)
        const specs = specificationDimensions(product.data.attributes)
        if (packageMeasures || specs) {
          productDimensions = packageMeasures ?? specs
          dimensionsSource = packageMeasures ? "product" : "specification"
        }
        winnerId = product.data.buy_box_winner?.item_id ?? undefined
        winnerContext = product.data.buy_box_winner ?? undefined
        productCategory =
          product.data.category_id ?? product.data.buy_box_winner?.category_id ?? undefined
      }
    }
    // Product records often contain a domain rather than a category ID.
    // Resolve the documented domain-to-category mapping before using a title guess.
    if (!productCategory && catalogDomain) {
      const raw = await fetchMlApi<unknown>(
        `/catalog_domains/${catalogDomain}/categories`,
        accessToken,
        AbortSignal.timeout(4000),
      ).catch(() => null)
      const categories = z.array(z.object({ id, name: z.string().optional() })).safeParse(raw)
      if (categories.success) {
        const ids = [...new Set(categories.data.map((c) => c.id))]
        if (ids.length === 1) {
          productCategory = ids[0]
          categoryFromDomain = true
        } else if (ids.length > 1 && title) {
          const query = new URLSearchParams({ q: title, limit: "3" })
          const matches = z
            .array(z.object({ category_id: id, domain_id: z.string().optional() }))
            .safeParse(
              await fetchMlApi<unknown>(
                `/sites/MLB/domain_discovery/search?${query}`,
                accessToken,
                AbortSignal.timeout(4000),
              ).catch(() => null),
            )
          const match = matches.success
            ? matches.data.find((m) => m.domain_id === catalogDomain && ids.includes(m.category_id))
            : undefined
          if (match) {
            productCategory = match.category_id
            categoryFromDomain = true
          }
        }
      }
    }
    // A product page may omit the selected offer. Its winning offer can
    // supply reference logistics for a simulation with the connected seller.
    // Keep the reference ID separate from the selected listing.
    if (!item_id && winnerId) {
      const raw = await fetchMlApi<unknown>(
        `/items/${winnerId}`,
        accessToken,
        AbortSignal.timeout(4000),
      ).catch(() => null)
      const winner = itemSchema.safeParse(raw)
      if (
        winner.success &&
        winner.data.id === winnerId &&
        (!productCategory || winner.data.category_id === productCategory)
      ) {
        const item = winner.data
        return jsonOk({
          organizationId,
          itemId: null,
          quoteItemId: item.id,
          category: item.category_id,
          categorySource: "product",
          physicalWeight: physicalWeight(item.attributes) ?? productWeight,
          referenceOffer: true,
          listingType: item.listing_type_id ?? null,
          condition: item.condition ?? null,
          logistics: item.shipping?.logistic_type ?? null,
          mode: item.shipping?.mode ?? null,
          freeShipping: item.shipping?.free_shipping ?? null,
          mandatoryFreeShipping: item.shipping?.tags?.includes("mandatory_free_shipping") ?? false,
          dimensions: /^\d+x\d+x\d+,\d+$/.test(item.shipping?.dimensions ?? "")
            ? item.shipping!.dimensions
            : (packageDimensions(item.attributes) ?? productDimensions),
          dimensionsSource:
            item.shipping?.dimensions || packageDimensions(item.attributes)
              ? null
              : dimensionsSource,
        })
      }
    }
    // The item detail endpoint can deny access to a different seller's
    // listing. Preserve the product's own winner metadata for a simulation.
    // Never substitute the winner for a different explicitly selected offer.
    if (winnerId && productCategory && (!item_id || item_id === winnerId)) {
      const dimensions = /^\d+x\d+x\d+,\d+$/.test(winnerContext?.shipping?.dimensions ?? "")
        ? winnerContext!.shipping!.dimensions
        : productDimensions
      return jsonOk({
        organizationId,
        itemId: item_id ?? null,
        quoteItemId: winnerId,
        category: productCategory,
        categorySource: "product",
        physicalWeight: productWeight,
        referenceOffer: !item_id,
        listingType: winnerContext?.listing_type_id ?? null,
        condition: winnerContext?.condition ?? null,
        logistics: winnerContext?.shipping?.logistic_type ?? null,
        mode: winnerContext?.shipping?.mode ?? null,
        freeShipping: winnerContext?.shipping?.free_shipping ?? null,
        mandatoryFreeShipping:
          winnerContext?.shipping?.tags?.includes("mandatory_free_shipping") ?? false,
        dimensions,
        dimensionsSource: winnerContext?.shipping?.dimensions ? "product" : dimensionsSource,
      })
    }
    if (productCategory) {
      return jsonOk({
        organizationId,
        itemId: item_id ?? null,
        category: productCategory,
        categorySource: categoryFromDomain ? "domain" : "product",
        catalogStatus,
        physicalWeight: productWeight,
        dimensions: productDimensions,
        dimensionsSource,
      })
    }

    // Even if a catalog record lacks a category, its winning offer can
    // still be used to request the seller's shipping simulation.
    const offerReference =
      !item_id && winnerId
        ? {
            quoteItemId: winnerId,
            referenceOffer: true,
            listingType: winnerContext?.listing_type_id ?? null,
            condition: winnerContext?.condition ?? null,
            logistics: winnerContext?.shipping?.logistic_type ?? null,
            mode: winnerContext?.shipping?.mode ?? null,
            freeShipping: winnerContext?.shipping?.free_shipping ?? null,
            mandatoryFreeShipping:
              winnerContext?.shipping?.tags?.includes("mandatory_free_shipping") ?? false,
          }
        : {}
    // The fee simulator also accepts a category and price without an item.
    // Never fabricate a listing, shipping details or a percentage.
    if (category_id) {
      return jsonOk({
        organizationId,
        itemId: item_id ?? null,
        category: category_id,
        categorySource: "page",
        ...offerReference,
        catalogStatus,
        physicalWeight: productWeight,
        ...(productDimensions ? { dimensions: productDimensions, dimensionsSource } : {}),
      })
    }
    if (title) {
      const query = new URLSearchParams({ q: title, limit: "1" })
      const matches = await fetchMlApi<unknown>(
        `/sites/MLB/domain_discovery/search?${query}`,
        accessToken,
        AbortSignal.timeout(6500),
      )
      const first = suggestion.safeParse(Array.isArray(matches) ? matches[0] : null)
      if (first.success)
        return jsonOk({
          organizationId,
          itemId: item_id ?? null,
          category: first.data.category_id,
          categorySource: "suggestion",
          ...offerReference,
          catalogStatus,
          physicalWeight: productWeight,
          categoryName: first.data.category_name ?? null,
          ...(productDimensions ? { dimensions: productDimensions, dimensionsSource } : {}),
        })
    }
    return jsonError("O Mercado Livre não identificou a categoria para cotar as tarifas.", 422)
  } catch {
    return jsonError(
      "Não foi possível consultar o anúncio. Confira a conexão com o Mercado Livre.",
      502,
    )
  }
}
