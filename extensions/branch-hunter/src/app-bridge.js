// Chrome serializes this function into the app tab's isolated world. Keep it
// self-contained and verify the origin again in case the tab navigated.
export async function queryBranch(origin, type, fields) {
  if (location.origin !== origin) {
    return { ok: false, error: "Abra a BranchCommerce na empresa correta e tente novamente." }
  }
  const item = type === "BRANCH_ITEM"
  const catalog = type === "BRANCH_CATALOG"
  if (!item && !catalog && type !== "BRANCH_V2_QUOTE")
    return { ok: false, error: "Consulta inválida." }
  const login = "Entre na BranchCommerce, selecione a empresa e tente novamente."
  const changed = "Empresa alterada. Recarregue o anúncio."
  const get = async (path) => {
    const response = await fetch(path, {
      credentials: "same-origin",
      cache: "no-store",
      mode: "same-origin",
      signal: AbortSignal.timeout(20000),
    })
    if (response.redirected || response.status === 401) return { ok: false, error: login }
    const body = await response.json()
    if (!response.ok || !body?.ok)
      return { ok: false, error: body?.error || "Consulta indisponível." }
    return body
  }
  try {
    const context = await get("/api/workspace/context")
    const organizationId = context.data?.organizationId
    if (!context.ok || !organizationId) return { ok: false, error: context.error || login }
    if (
      !item &&
      (!catalog || fields.organizationId != null) &&
      fields.organizationId !== organizationId
    )
      return { ok: false, error: changed }
    const allowed = catalog
      ? ["item_id", "product_id", "variation_id", "offset", "candidate_ids", "check_flex"]
      : item
        ? [
            "item_id",
            "variation_id",
            "category_id",
            "title",
            "product_id",
            "page_dimensions",
            "page_dimensions_source",
            "page_weight",
            "page_weight_source",
            "page_volume",
            "page_volume_source",
          ]
        : [
            "item_id",
            "variation_id",
            "product_id",
            "price",
            "category_id",
            "listing_type_id",
            "logistic_type",
            "shipping_mode",
            "billable_weight",
            "physical_weight",
            "volume_weight",
            "dimensions_source",
            "special_category",
            "dimensions",
            "condition",
            "free_shipping",
            "auto_shipping",
            "reference_green",
            "reference_grams",
            "reference_fast",
          ]
    const params = new URLSearchParams({ organizationId })
    for (const key of allowed) {
      const value = fields[key]
      if (value != null && value !== "") params.set(key, String(value))
    }
    const result = await get(
      (catalog ? "/api/ml/catalog-offers?" : item ? "/api/ml/calculator-item?" : "/api/ml/quote?") +
        params,
    )
    if (!result.ok) return result
    if (result.data?.organizationId !== organizationId) return { ok: false, error: changed }
    return { ok: true, ...result.data, fee: result.data.saleFee, company: context.data.name }
  } catch {
    return { ok: false, error: "A BranchCommerce não respondeu. Tente novamente." }
  }
}
