// Chrome serializes this function into the app tab's isolated world. Keep it
// self-contained and verify the origin again in case the tab navigated.
export async function queryBranch(origin, type, fields) {
  if (location.origin !== origin) {
    return { ok: false, error: "Abra a BranchCommerce na empresa correta e tente novamente." }
  }
  const access = type === "BRANCH_ACCESS"
  const item = type === "BRANCH_ITEM"
  const flex = type === "BRANCH_CATALOG_FLEX"
  const catalog = type === "BRANCH_CATALOG" || flex
  if (flex && !fields?.organizationId) return { ok: false, error: "Empresa não informada." }
  if (!access && !item && !catalog && type !== "BRANCH_V2_QUOTE")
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
    // The catalog endpoint verifies the active membership and organization
    // before contacting Mercado Livre. Only discover the organization here
    // when the calculator has not loaded it yet, or on the standalone page.
    const knownCatalogOrg = catalog && fields.organizationId != null
    const context = knownCatalogOrg ? null : await get("/api/workspace/context")
    const organizationId = knownCatalogOrg ? fields.organizationId : context?.data?.organizationId
    if ((context && !context.ok) || typeof organizationId !== "string" || !organizationId)
      return { ok: false, error: context?.error || login }
    if (access)
      return context?.data?.access?.hunter === true
        ? {
            ok: true,
            organizationId,
            ...(context.data.hunterProfile ? { hunterProfile: context.data.hunterProfile } : {}),
          }
        : { ok: false, error: "Confira o acesso ao Hunter na Branch." }
    if (
      ((!item && !catalog) || (item && fields.organizationId)) &&
      fields.organizationId !== organizationId
    )
      return { ok: false, error: changed }
    const allowed = flex
      ? ["product_id", "candidate_ids"]
      : catalog
        ? ["item_id", "product_id", "variation_id", "offset", "candidate_ids"]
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
      (flex
        ? "/api/ml/catalog-flex?"
        : catalog
          ? "/api/ml/catalog-offers?"
          : item
            ? "/api/ml/calculator-item?"
            : "/api/ml/quote?") + params,
    )
    if (!result.ok) return result
    if (result.data?.organizationId !== organizationId) return { ok: false, error: changed }
    if (flex) {
      const { productId, flexChecks, stopped } = result.data
      if (fields.product_id !== productId || !Array.isArray(flexChecks) || flexChecks.length > 6)
        return { ok: false, error: "Resposta de Flex inválida." }
      return {
        ok: true,
        organizationId,
        productId,
        stopped,
        flexChecks: flexChecks.map(({ itemId, state }) => ({ itemId, state })),
      }
    }
    return {
      ok: true,
      ...result.data,
      fee: result.data.saleFee,
      company: catalog ? (result.data.company ?? context?.data?.name) : context.data.name,
    }
  } catch {
    return { ok: false, error: "A BranchCommerce não respondeu. Tente novamente." }
  }
}
