// Only project public listing fields from known product/offer containers. No
// global traversal, execution, network requests or storage of the source model.
;(() => {
  const object = (v) => v && typeof v === "object" && !Array.isArray(v)
  const markers = new Set([
    "__PRELOADED_STATE__",
    "__NEXT_DATA__",
    "__INITIAL_STATE__",
    "pdp-data",
    "product-page-data",
    "catalog-data",
  ])
  const sellerLists = new Set([
    "sellers",
    "other_sellers",
    "otherSellers",
    "seller_list",
    "sellerList",
  ])
  const allowed = new Set([
    "offers",
    "items",
    ...sellerLists,
    "buy_box",
    "buybox",
    "buyBox",
    "buy_box_winner",
    "item",
    "offer",
    "rows",
    "offers_table",
    "sellers_table",
    "purchase_options",
  ])
  function readModel(script) {
    const id = script.getAttribute("id")
    const text = script.textContent || ""
    if (
      markers.has(id) &&
      /^application\/json(?:\s*;.*)?$/i.test(script.getAttribute("type") || "")
    )
      return JSON.parse(text)
    // Only a standalone JSON literal assigned to a known product model.
    // No JavaScript expressions, window access, callbacks or chained statements.
    const match = text.match(
      /^\s*(?:window\.)?__(?:PRELOADED|INITIAL)_STATE__\s*=\s*(\{[\s\S]*\})\s*;?\s*$/,
    )
    return match ? JSON.parse(match[1]) : null
  }
  function project(record, product, groupSeller) {
    if (
      !object(record) ||
      record.variation_id != null ||
      record.variationId != null ||
      record.catalog_listing === false ||
      (record.status != null && record.status !== "active") ||
      (record.site_id != null && record.site_id !== "MLB") ||
      (record.variations != null && (!Array.isArray(record.variations) || record.variations.length))
    )
      return null
    const item = record.item_id ?? record.itemId ?? record.id
    if (
      !/^MLB[1-9]\d{0,17}$/.test(item) ||
      item === product ||
      [record.item_id, record.itemId, record.id].some((x) => x != null && x !== item)
    )
      return null
    // Only a direct offer in a seller group may omit its own seller. The
    // public row must still confirm this exact seller, item and BRL price.
    const hasSeller = ["seller_id", "sellerId", "seller"].some((k) => Object.hasOwn(record, k))
    if (!hasSeller && record.item_id == null && record.itemId == null) return null
    const seller = hasSeller
      ? (record.seller_id ?? record.sellerId ?? record.seller?.id)
      : groupSeller
    if (
      !/^[1-9]\d{0,17}$/.test(seller) ||
      [record.seller_id, record.sellerId, record.seller?.id].some(
        (x) => x != null && String(x) !== String(seller),
      )
    )
      return null
    if (
      object(record.price) &&
      record.price.value != null &&
      record.price.amount != null &&
      record.price.amount !== record.price.value
    )
      return null
    const price = object(record.price) ? (record.price.value ?? record.price.amount) : record.price
    const currencies = [
      record.currency_id,
      record.currencyId,
      record.price?.currency_id,
      record.price?.currencyId,
    ].filter((v) => v != null)
    if (!currencies.length || currencies.some((x) => x !== "BRL")) return null
    const source = record.shipping
    if (source != null && !object(source)) return null
    const types = [
      source?.logistic_type,
      source?.logisticType,
      record.shipping_logistic_type,
      record.shippingLogisticType,
    ].filter((x) => x != null)
    const modes = [source?.mode, record.shipping_mode, record.shippingMode].filter((x) => x != null)
    if (new Set(modes).size > 1) return null
    // Only combine signals from two distinct fields of this exact offer.
    // Aliases of the same field must agree. Never inherit a seller-wide service.
    const declared = new Set(types)
    const dual =
      declared.size === 2 &&
      declared.has("self_service") &&
      (declared.has("xd_drop_off") || declared.has("cross_docking") || declared.has("fulfillment"))
    if (declared.size > 1 && !dual) return null
    if (dual) {
      if (
        !source ||
        !(source.logistic_type ?? source.logisticType) ||
        !(record.shipping_logistic_type ?? record.shippingLogisticType) ||
        (source.logistic_type != null &&
          source.logisticType != null &&
          source.logistic_type !== source.logisticType) ||
        (record.shipping_logistic_type != null &&
          record.shippingLogisticType != null &&
          record.shipping_logistic_type !== record.shippingLogisticType)
      )
        return null
      declared.delete("self_service")
    }
    // Only direct shipping fields on this listing. Preserve negative tags
    // alongside positive ones so the records reader rejects conflicting Flex.
    const tags = new Set()
    for (const list of [source?.tags, record.shipping_tags, record.shippingTags]) {
      if (list === undefined) continue
      if (!Array.isArray(list) || list.length > 64 || list.some((v) => typeof v !== "string"))
        return null
      for (const tag of list) tags.add(tag)
    }
    if (tags.size > 64 || (!types.length && !modes.length && !tags.size)) return null
    // A single tag has to pass the same ownership checks as a dual declaration.
    // An inactive service in a nested option is never a listing-wide badge.
    if (dual || declared.has("self_service") || tags.has("self_service_in")) {
      if (
        [record, source].some(
          (data) =>
            data &&
            ([data.quantity, data.item_quantity, data.itemQuantity].some(
              (v) => v != null && v !== 1 && v !== "1",
            ) ||
              [
                data.enabled,
                data.available,
                data.active,
                data.isActive,
                data.is_available,
                data.has_flex,
                data.hasFlex,
              ].some((v) => v != null && v !== true) ||
              (data.status != null && !["active", "available"].includes(data.status)) ||
              [data.item_id, data.itemId].some((v) => v != null && v !== item) ||
              [data.catalog_product_id, data.catalogProductId].some(
                (v) => v != null && v !== product,
              ) ||
              [data.seller_id, data.sellerId, data.seller?.id].some(
                (v) =>
                  v != null &&
                  ((typeof v !== "string" && !Number.isSafeInteger(v)) ||
                    String(v) !== String(seller)),
              ) ||
              [data.site_id, data.siteId].some((v) => v != null && v !== "MLB") ||
              [data.shipping_mode, data.shippingMode].some((v) => v != null && v !== "me2") ||
              data.variation_id != null ||
              data.variationId != null),
        )
      )
        return null
    }
    return {
      item_id: item,
      seller_id: seller,
      catalog_product_id: product,
      price,
      currency_id: "BRL",
      shipping: {
        mode: modes[0],
        logistic_type: [...declared][0],
        tags: [...tags],
        ...(dual ? { additional_type: "self_service" } : {}),
      },
    }
  }
  function collect(doc, product, report) {
    const result = []
    let chars = 0,
      nodes = 0,
      models = 0
    const visit = (obj, inherited, depth, owner, scope) => {
      if (!obj || depth > 6) return
      if (++nodes > 700) throw new RangeError()
      if (Array.isArray(obj)) {
        if (obj.length > 120) throw new RangeError()
        for (const v of obj) visit(v, inherited, depth + 1, owner, object(v) ? scope : undefined)
        return
      }
      if (!object(obj)) return
      if (
        [obj.type, obj.id].some(
          (v) =>
            typeof v === "string" &&
            /recommend|related|sponsor|advertis|alternative|carousel|history|similar/i.test(v),
        )
      )
        return
      const sellers = [owner, obj.seller_id, obj.sellerId, obj.seller?.id].filter((v) => v != null)
      if (
        sellers.some(
          (v) =>
            !(
              (typeof v === "string" && /^[1-9]\d{0,17}$/.test(v)) ||
              (Number.isSafeInteger(v) && v > 0)
            ),
        ) ||
        new Set(sellers.map(String)).size > 1
      )
        return
      const seller = sellers[0]
      const catalogs = [
        obj.catalog_product_id,
        obj.catalogProductId,
        obj.product_id,
        obj.productId,
      ].filter((v) => v != null)
      if (
        catalogs.some((id) => id !== product) ||
        (obj.site_id != null && obj.site_id !== "MLB") ||
        (obj.siteId != null && obj.siteId !== "MLB") ||
        obj.catalogListing === false ||
        obj.variation_id != null ||
        obj.variationId != null ||
        obj.catalog_listing === false ||
        (obj.status != null && obj.status !== "active")
      )
        return
      if (obj.variations != null && (!Array.isArray(obj.variations) || obj.variations.length))
        return
      const verified = inherited || catalogs.includes(product)
      if (verified) {
        const row = project(obj, product, scope === "groupOffer" ? owner : undefined)
        if (row) result.push(row)
      }
      // Do not reuse an ancestor's seller across other offers, components
      // or products. Require a local declaration on the seller group itself.
      const group =
        scope === "seller" &&
        (obj.seller_id ?? obj.sellerId ?? obj.seller?.id) != null &&
        (obj.id == null ||
          ((typeof obj.id === "string" || Number.isSafeInteger(obj.id)) &&
            String(obj.id) === String(seller))) &&
        obj.item_id == null &&
        obj.itemId == null
      function collection(container, key) {
        const contents = container[key]
        let next
        if (Array.isArray(contents)) {
          if (sellerLists.has(key)) next = "seller"
          else if (group && container === obj && key === "offers") next = "groupOffer"
        }
        visit(contents, verified, depth + 1, seller, next)
      }
      for (const k of allowed) if (Object.hasOwn(obj, k)) collection(obj, k)
      for (const key of ["initialState", "pageState", "pdp", "product"]) {
        const value = obj[key]
        if (!object(value)) continue
        if (key === "product" && value.id != null && value.id !== product) continue
        visit(value, verified || (key === "product" && value.id === product), depth + 1, seller)
      }
      const components = obj.components
      if (Array.isArray(components)) {
        if (components.length > 200) throw new RangeError()
        for (const component of components) {
          if (allowed.has(component?.type) || allowed.has(component?.id))
            visit(component, verified, depth + 1, seller)
        }
      } else if (object(components)) {
        for (const key of allowed) if (Object.hasOwn(components, key)) collection(components, key)
      }
    }
    const scripts = doc.querySelectorAll("script:not([src])")
    if (scripts.length > 450) {
      report?.(null, "model_limit")
      return []
    }
    for (const el of scripts) {
      if (
        el.closest?.(
          '[hidden],[aria-hidden=true], [class*="recommend" i], [data-testid*="recommend" i]',
        )
      )
        continue
      const known = markers.has(el.getAttribute("id"))
      const type = el.getAttribute("type")
      if (!known && type && !/^(?:text|application)\/javascript$/i.test(type)) continue
      const text = el.textContent || ""
      if (
        !known &&
        !/^\s*(?:window\.)?__(?:PRELOADED|INITIAL)_STATE__\s*=/.test(text.slice(0, 128))
      )
        continue
      chars += text.length
      if (++models > 4 || chars > 3000000) {
        report?.(null, "model_limit")
        return []
      }
      let raw
      try {
        raw = readModel(el)
      } catch {
        report?.(null, "model_format")
        continue
      }
      if (!object(raw)) {
        report?.(null, "model_format")
        continue
      }
      const root = el.getAttribute("id") === "__NEXT_DATA__" ? raw.props?.pageProps : raw
      if (!object(root)) continue
      try {
        visit(root, false, 0)
      } catch {
        report?.(null, "model_limit")
        return []
      }
    }
    if (models) report?.(null, result.length ? "model_rows" : "model_empty")
    return result
  }
  globalThis.BranchShippingComponents = Object.freeze({ collect })
})()
