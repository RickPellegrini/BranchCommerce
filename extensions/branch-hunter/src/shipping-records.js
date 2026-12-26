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
    "user_product_id",
    "family_id",
    "family_name",
    "inventory_id",
    "shipping_cost",
    "date_created",
    "last_updated",
    "sub_status",
    "health",
    "secure_thumbnail",
    "thumbnail_id",
    "catalog_listing_eligible",
    "initial_quantity",
  ])
  // These keys are metadata only on the direct winner of a known catalog.
  // In particular product_id may refer to its parent, not to this listing.
  const winnerFields = new Set([...fields, "tier", "deal_ids", "product_id"])
  const envelope = new Set(["id", "catalog_product_id", "site_id", "offers", "items", "title"])
  const pageFields = new Set(["paging", "results"])
  const pagingFields = new Set(["total", "offset", "limit"])
  const productFields = new Set([
    ...envelope,
    "buy_box_winner",
    "settings",
    "buy_box_winner_price_range",
    "buy_box_activation_date",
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

  const priceOnlyFields = new Set(["free_shipping", "tags", "mode", "logistic_type"])
  // An empty or cost-only copy is neutral. Unknown service declarations,
  // malformed flags and unknown tags still block a duplicate association.
  function noServiceDeclared(shipping) {
    if (shipping == null) return true
    if (!only(shipping, priceOnlyFields)) return false
    const { mode, logistic_type, free_shipping, tags = [] } = shipping
    return (
      mode == null &&
      logistic_type == null &&
      (free_shipping === undefined || typeof free_shipping === "boolean") &&
      Array.isArray(tags) &&
      tags.length <= 64 &&
      tags.every((tag) => tag === "mandatory_free_shipping" || tag === "free_shipping")
    )
  }
  function service(shipping, pairedFlex = false) {
    if (!shipping || typeof shipping !== "object" || Array.isArray(shipping)) return null
    const { mode, logistic_type: type, tags = [] } = shipping
    if (!Array.isArray(tags) || tags.length > 64 || tags.some((t) => typeof t !== "string"))
      return null
    const enabled = pairedFlex || type === "self_service" || tags.includes("self_service_in")
    const disabled = tags.includes("self_service_out") || tags.includes("self_service_available")
    // Distinguish conflicting declarations from an absent or unknown service.
    if (enabled && (disabled || (mode != null && mode !== "me2"))) return false
    if (mode === "me1" && types.has(type)) return false
    if (mode === "custom" && type != null && type !== "custom") return false
    if (mode === "me2" && type === "custom") return false
    const logistics = types.has(type) ? type : mode === "me1" || mode === "custom" ? mode : null
    const flexActive = enabled ? true : disabled ? false : null
    const signal = { logistics, flexActive, unclearMode: false }
    if (mode === "me2" && type == null && !enabled) return { ...signal, me2: true }
    return logistics || flexActive !== null ? signal : null
  }

  // The public catalog and its winner can independently declare the base
  // service and Flex. Merge only corroborated identities in this document.
  // https://developers.mercadolivre.com.br/pt_br/usuarios-e-aplicativos/envios-flex
  function mergeRecord(prior, seller, price, signal) {
    if (prior && (prior.seller !== seller || prior.price !== price)) return "json_conflict"
    // A copy with no shipping data cannot add a service or erase a match.
    // Remember its identity so a different seller or price still disqualifies it.
    if (signal === null) return prior ?? { seller, price, signal: null }
    const first = prior?.signal
    const logistics = first?.logistics ?? signal.logistics
    const flexActive = first?.flexActive ?? signal.flexActive
    const me2 = first?.me2 || signal.me2
    if (
      (first &&
        !seller &&
        (first.logistics !== signal.logistics ||
          first.flexActive !== signal.flexActive ||
          first.me2 !== signal.me2)) ||
      (signal.logistics && logistics !== signal.logistics) ||
      (signal.flexActive != null && flexActive !== signal.flexActive) ||
      ((flexActive || me2) && (logistics === "me1" || logistics === "custom"))
    )
      return "json_conflict"
    const combined = { logistics, flexActive, unclearMode: false }
    if (me2 && !logistics && !flexActive) combined.me2 = true
    return { price, seller, signal: combined }
  }

  function offers(root, product) {
    if (Array.isArray(root)) return root
    if (only(root, fields)) return [root]
    // Only a standalone catalog page. A search, recommendation or state
    // object may also have a results array, so never follow that key alone.
    if (only(root, pageFields)) {
      const { paging, results } = root
      if (!only(paging, pagingFields) || !Array.isArray(results)) return null
      const { total, offset = 0, limit } = paging
      if (
        !Number.isSafeInteger(total) ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        results.length > total - offset ||
        (limit !== undefined &&
          (!Number.isSafeInteger(limit) || limit < 1 || results.length > limit))
      )
        return null
      return results
    }
    if (
      (!only(root, envelope) && !only(root, productFields)) ||
      (root.offers && root.items) ||
      (root.site_id != null && root.site_id !== "MLB") ||
      (root.status != null && root.status !== "active") ||
      (root.id != null && root.id !== product) ||
      (root.catalog_product_id != null && root.catalog_product_id !== product)
    )
      return null
    const rows = root.offers ?? root.items ?? []
    if (!Array.isArray(rows)) return null
    // Only a direct winner of this exact product can inherit a missing
    // catalog ID. Never infer a winner flag or a seller from a store name.
    const winner = root.buy_box_winner
    if (
      (root.id !== product && root.catalog_product_id !== product) ||
      !only(winner, winnerFields) ||
      !itemCode(winner.item_id) ||
      (winner.product_id != null &&
        (!itemCode(winner.product_id) ||
          (winner.product_id !== product && winner.product_id !== root.parent_id))) ||
      (winner.catalog_product_id !== undefined && winner.catalog_product_id !== product)
    )
      return rows
    const row = { catalog_product_id: product }
    for (const key of Object.keys(winner)) if (fields.has(key)) row[key] = winner[key]
    return [...rows, row]
  }

  // Only report a listing when the caller asks about it. Unrelated listings,
  // script contents, seller IDs, prices and parsing errors never leave here.
  function reporter(trace, product) {
    if (typeof trace !== "function") return null
    const documentCodes = new Set()
    const last = new Map()
    return (id, code, signal) => {
      if (id === null) {
        if (documentCodes.has(code)) return
        documentCodes.add(code)
      } else {
        if (!itemCode(id) || id === product || last.get(id) === code) return
        if (last.size >= 100 && !last.has(id)) return
        last.set(id, code)
      }
      try {
        if (signal) trace(id, code, { ...signal })
        else trace(id, code)
      } catch {
        // A local diagnostic must never change an offer decision.
      }
    }
  }

  function read(doc, product, trace) {
    const empty = () => null
    if (!itemCode(product)) return empty
    const report = reporter(trace, product)
    const limited = () => {
      report?.(null, "json_limit")
      return empty
    }
    const records = new Map()
    let scripts = 0,
      size = 0,
      count = 0
    const blocks = []
    let ignored = false
    for (const script of doc.querySelectorAll('script[type^="application/json" i]')) {
      const name = script.getAttribute("id")
      if (
        !/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(
          script.getAttribute("type").trim(),
        ) ||
        (name && !publicName.test(name)) ||
        script.getAttribute("src") != null ||
        script.closest?.(
          '[hidden], [aria-hidden=true], [class*="recommend" i], [data-testid*="recommend" i]',
        )
      ) {
        ignored = true
        continue
      }
      if (++scripts > 12) return limited()
      const text = script.textContent
      if (!text || text.length > 250000) {
        report?.(null, text ? "json_limit" : "json_format")
        continue
      }
      size += text.length
      if (size > 500000) return limited()
      let root
      try {
        root = JSON.parse(text)
      } catch {
        report?.(null, "json_format")
        continue
      }
      const paginated = Array.isArray(root?.results)
      const rows = offers(root, product)
      if (!rows) {
        report?.(null, "json_format")
        continue
      }
      if (paginated) report?.(null, "json_paged")
      blocks.push({ rows, paginated })
    }
    const projected = globalThis.BranchShippingComponents?.collect(doc, product, report)
    if (projected?.length) blocks.push({ rows: projected, paginated: true })
    for (const { rows, paginated } of blocks) {
      for (const row of rows) {
        if (++count > 100) return limited()
        if (!only(row, fields)) {
          report?.(null, "json_format")
          continue
        }
        // A generic search result can carry a bare id. The paginated
        // catalog format names the exact listing and identifies its seller.
        const id = paginated ? row.item_id : (row.item_id ?? row.id)
        if (!itemCode(id) || id === product) {
          report?.(null, "json_format")
          continue
        }
        if (row.catalog_product_id !== product) {
          records.set(id, "json_catalog")
          continue
        }
        if (row.id != null && row.id !== id) {
          if (itemCode(row.id)) records.set(row.id, "json_id")
          records.set(id, "json_id")
          continue
        }
        const nestedSeller = row.seller?.id
        const seller = sellerCode(row.seller_id ?? nestedSeller)
        const price =
          typeof row.price === "string" && /^\d+(?:\.\d{1,2})?$/.test(row.price)
            ? Number(row.price)
            : row.price
        const signal = service(
          row.shipping,
          rows === projected && row.shipping?.additional_type === "self_service",
        )
        const prior = records.get(id)
        // A rejection is sticky within this document, even if a later script
        // repeats the same listing with seemingly valid shipping information.
        if (typeof prior === "string") continue
        if (row.site_id != null && row.site_id !== "MLB") records.set(id, "json_catalog")
        else if (
          row.currency_id !== "BRL" ||
          !Number.isFinite(price) ||
          price <= 0 ||
          Math.round(price * 100) / 100 !== price
        )
          records.set(id, "json_price")
        else if (
          ((paginated || row.seller_id != null || nestedSeller != null) && seller === null) ||
          (nestedSeller != null && sellerCode(nestedSeller) !== seller)
        )
          records.set(id, "json_seller")
        else if ((row.status != null && row.status !== "active") || row.catalog_listing === false)
          records.set(id, "json_inactive")
        else if (
          row.variation_id != null ||
          (row.variations != null && (!Array.isArray(row.variations) || row.variations.length))
        )
          records.set(id, "json_variant")
        else if (signal === false) records.set(id, "json_conflict")
        else if (!signal && (!seller || !noServiceDeclared(row.shipping)))
          records.set(id, "json_no_signal")
        else records.set(id, mergeRecord(prior, seller, price, signal))
      }
    }
    if (!scripts && !projected?.length) report?.(null, "json_absent")
    if (ignored && globalThis.BranchShippingComponents) report?.(null, "json_other")
    const lookup = (itemId, price, sellerId) => {
      const row = records.get(itemId)
      if (!row) report?.(itemId, "json_missing")
      else if (typeof row === "string") report?.(itemId, row)
      else if (!row.signal) report?.(itemId, "json_no_signal")
      else if (row.price !== price) report?.(itemId, "json_price")
      else if (row.seller && row.seller !== sellerCode(sellerId))
        report?.(itemId, sellerId == null ? "json_wait_seller" : "json_seller")
      else {
        report?.(itemId, "json_ok", row.signal)
        return { ...row.signal }
      }
      return null
    }
    // A separate schema.org offer can independently identify the same
    // seller. Never expose the record or accept a seller-less match here.
    lookup.matchesSeller = (itemId, price, sellerId) => {
      const row = records.get(itemId)
      return !!row?.signal && !!row.seller && row.seller === sellerId && row.price === price
    }
    return lookup
  }
  globalThis.BranchShippingRecords = { read }
})()
