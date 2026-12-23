// Only standalone, declarative offer records. Do not walk page state, follow
// URLs or execute scripts. Retain only the keys needed to match a visible row.
;(() => {
  const publicName =
    /^(?:ml[-_])?(?:catalog[-_])?(?:product[-_])?(?:product|offers?|items?)(?:[-_]data)?$/i
  const itemCode = (v) => typeof v === "string" && /^MLB[1-9]\d{0,17}$/.test(v)
  const sellerCode = (v) =>
    (typeof v === "string" && /^[1-9]\d{0,17}$/.test(v)) || (Number.isSafeInteger(v) && v > 0)
      ? String(v)
      : null
  const fields = new Set([
    "id",
    "item_id",
    "catalog_product_id",
    "site_id",
    "price",
    "currency_id",
    "seller_id",
    "shipping",
    "status",
    "variation_id",
    "variations",
    "catalog_listing",
    "title",
    "condition",
    "listing_type_id",
    "category_id",
    "permalink",
    "available_quantity",
    "sold_quantity",
    // Public listing metadata can accompany shipping. Do not traverse it or
    // read service tags from the seller profile or listing-level tags.
    "official_store_id",
    "seller",
    "seller_address",
    "warranty",
    "original_price",
    "sale_terms",
    "tags",
    "accepts_mercadopago",
    "international_delivery_mode",
    "item_override_attributes",
    "buying_mode",
    "thumbnail",
    "pictures",
    "attributes",
    "domain_id",
  ])
  const envelope = new Set(["id", "catalog_product_id", "site_id", "offers", "items", "title"])
  const productFields = new Set([
    ...envelope,
    "buy_box_winner",
    "name",
    "family_name",
    "family_id",
    "category_id",
    "domain_id",
    "parent_id",
    "children_ids",
    "status",
    "permalink",
    "pictures",
    "attributes",
    "main_features",
    "pickers",
    "variation_attributes",
    "short_description",
    "date_created",
    "last_updated",
  ])
  const types = new Set([
    "fulfillment",
    "cross_docking",
    "xd_drop_off",
    "drop_off",
    "custom",
    "turbo",
  ])
  const only = (value, allowed) =>
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => allowed.has(key))

  function service(shipping) {
    if (!shipping || typeof shipping !== "object" || Array.isArray(shipping)) return null
    const { mode, logistic_type: type, tags = [] } = shipping
    if (!Array.isArray(tags) || tags.length > 64 || tags.some((t) => typeof t !== "string"))
      return null
    const enabled = type === "self_service" || tags.includes("self_service_in")
    const disabled = tags.includes("self_service_out")
    if (enabled && disabled) return null
    if (mode === "me1" && types.has(type)) return null
    if (mode === "custom" && type != null && type !== "custom") return null
    if (mode === "me2" && type === "custom") return null
    const logistics = types.has(type) ? type : mode === "me1" || mode === "custom" ? mode : null
    const flexActive = enabled ? true : disabled ? false : null
    const signal = { logistics, flexActive, unclearMode: false }
    if (mode === "me2" && type == null && !enabled) return { ...signal, me2: true }
    return logistics || flexActive !== null ? signal : null
  }

  function offers(root, product) {
    if (Array.isArray(root)) return root
    if (only(root, fields)) return [root]
    if (
      (!only(root, envelope) && !only(root, productFields)) ||
      (root.offers && root.items) ||
      (root.site_id != null && root.site_id !== "MLB") ||
      (root.status != null && root.status !== "active") ||
      (root.id != null && root.id !== product) ||
      (root.catalog_product_id != null && root.catalog_product_id !== product)
    )
      return []
    const rows = root.offers ?? root.items ?? []
    if (!Array.isArray(rows)) return []
    // Only a direct winner of this exact product can inherit a missing
    // catalog ID. Never infer a winner flag or a seller from a store name.
    const winner = root.buy_box_winner
    if (
      (root.id !== product && root.catalog_product_id !== product) ||
      !only(winner, fields) ||
      !itemCode(winner.item_id) ||
      (winner.catalog_product_id !== undefined && winner.catalog_product_id !== product)
    )
      return rows
    return [...rows, { ...winner, catalog_product_id: product }]
  }

  function read(doc, product) {
    const empty = () => null
    if (!itemCode(product)) return empty
    const records = new Map()
    let scripts = 0,
      size = 0,
      count = 0
    for (const script of doc.querySelectorAll('script[type="application/json"]')) {
      const name = script.getAttribute("id")
      if (
        (name && !publicName.test(name)) ||
        script.getAttribute("src") != null ||
        script.closest?.(
          '[hidden], [aria-hidden=true], [class*="recommend" i], [data-testid*="recommend" i]',
        )
      )
        continue
      if (++scripts > 12) return empty
      const text = script.textContent
      if (!text || text.length > 250000) continue
      size += text.length
      if (size > 500000) return empty
      let root
      try {
        root = JSON.parse(text)
      } catch {
        continue
      }
      for (const row of offers(root, product)) {
        if (++count > 100) return empty
        if (!only(row, fields) || row.catalog_product_id !== product) continue
        const id = row.item_id ?? row.id
        if (!itemCode(id) || id === product) continue
        if (row.id != null && row.id !== id) {
          if (itemCode(row.id)) records.set(row.id, null)
          records.set(id, null)
          continue
        }
        const nestedSeller = row.seller?.id
        const seller = sellerCode(row.seller_id ?? nestedSeller)
        const price =
          typeof row.price === "string" && /^\d+(?:\.\d{1,2})?$/.test(row.price)
            ? Number(row.price)
            : row.price
        const signal = service(row.shipping)
        const prior = records.get(id)
        if (
          (row.site_id != null && row.site_id !== "MLB") ||
          row.currency_id !== "BRL" ||
          !Number.isFinite(price) ||
          price <= 0 ||
          Math.round(price * 100) / 100 !== price ||
          ((row.seller_id != null || nestedSeller != null) && seller === null) ||
          (nestedSeller != null && sellerCode(nestedSeller) !== seller) ||
          (row.status != null && row.status !== "active") ||
          row.catalog_listing === false ||
          row.variation_id != null ||
          (row.variations != null && (!Array.isArray(row.variations) || row.variations.length)) ||
          !signal ||
          (records.has(id) &&
            (!prior ||
              prior.price !== price ||
              prior.seller !== seller ||
              prior.signal.logistics !== signal.logistics ||
              prior.signal.flexActive !== signal.flexActive))
        ) {
          records.set(id, null)
        } else records.set(id, { price, seller, signal })
      }
    }
    return (itemId, price, sellerId) => {
      const row = records.get(itemId)
      if (!row || row.price !== price || (row.seller && row.seller !== sellerCode(sellerId)))
        return null
      return { ...row.signal }
    }
  }
  globalThis.BranchShippingRecords = { read }
})()
