// Called exclusively for a product page whose visible buy box has already
// matched the individual listing. No script execution, other offers or I/O.
;(() => {
  const baseTypes = new Set([
    "fulfillment",
    "cross_docking",
    "xd_drop_off",
    "drop_off",
    "self_service",
    "turbo",
    "custom",
    "me1",
  ])
  const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v)
  const present = (v) => v != null
  const single = (v) => v == null || v === 1 || v === "1"
  // Accumulate only fixed reasons, never option data or destination values.
  // The enclosing page already matched the exact product, store, total and destination.
  function addressSignal(data, row, product, owners, conflict, trace) {
    const reasons = new Set()
    const check = (entry, issues) => {
      if (!object(entry)) {
        issues.add("promise_format")
        return
      }
      if (present(entry.item_id) && entry.item_id !== row.itemId) issues.add("promise_item")
      if (present(entry.catalog_product_id) && entry.catalog_product_id !== product)
        issues.add("promise_catalog")
      const id = entry.seller_id
      if (
        present(id) &&
        (!(typeof id === "string" || Number.isSafeInteger(id)) || !owners.has(String(id)))
      )
        issues.add("promise_seller")
      if (present(entry.variation_id) || present(entry.variationId)) issues.add("promise_variant")
      if (present(entry.site_id) && entry.site_id !== "MLB") issues.add("promise_site")
      if ([entry.currency_id, entry.price?.currency_id].some((c) => present(c) && c !== "BRL"))
        issues.add("promise_currency")
      if (present(entry.shipping_mode) && entry.shipping_mode !== "me2") issues.add("promise_mode")
      if (!single(entry.quantity) || !single(entry.item_quantity)) issues.add("promise_quantity")
      if (
        (present(entry.available) && entry.available !== true) ||
        (present(entry.enabled) && entry.enabled !== true) ||
        (present(entry.status) && !["available", "active"].includes(entry.status))
      )
        issues.add("promise_unavailable")
    }
    const promise = data.shipping_promise
    if (!single(data.quantity) || !single(data.item_quantity)) reasons.add("promise_quantity")
    check(promise, reasons)
    if (present(promise.showing_cart_promise) && promise.showing_cart_promise !== false)
      reasons.add("promise_cart")
    if (present(promise.showing_upselling) && promise.showing_upselling !== false)
      reasons.add("promise_upsell")
    const country = promise.destination_data?.country?.id
    if (present(country) && country !== "BR") reasons.add("promise_country")
    const options = promise.address_options
    let seen = false,
      valid = false
    if (!present(options)) reasons.add("promise_options_absent")
    else if (!Array.isArray(options)) reasons.add("promise_options_format")
    else if (!options.length) reasons.add("promise_empty")
    else {
      if (options.length > 64) reasons.add("promise_options_large")
      const rejected = new Set()
      let hasType = false
      // Inspect only the bounded address list. Never use pickup, recommendations
      // or an advertised delivery speed as evidence of Flex.
      for (const option of options.slice(0, 64)) {
        if (typeof option?.logistic_type === "string" && option.logistic_type) hasType = true
        if (option?.logistic_type !== "self_service") continue
        seen = true
        const issues = new Set()
        check(option, issues)
        if (present(option.origins)) {
          if (!Array.isArray(option.origins)) issues.add("promise_origin_format")
          else if (option.origins.length > 1) issues.add("promise_origin_multiple")
          else if (option.origins.length === 1) {
            const originIssues = new Set()
            check(option.origins[0], originIssues)
            if (originIssues.size) issues.add("promise_origin")
            for (const reason of originIssues) issues.add(reason)
          }
        }
        if (!issues.size) valid = true
        for (const reason of issues) rejected.add(reason)
      }
      if (!seen && options.length <= 64) reasons.add(hasType ? "promise_other" : "promise_no_type")
      if (!valid) for (const reason of rejected) reasons.add(reason)
    }
    if (seen) {
      trace("promise_flex_seen")
      if (conflict) reasons.add("promise_conflict")
    }
    for (const reason of reasons) trace(reason)
    if (!seen) return false
    const accepted = valid && reasons.size === 0
    trace(accepted ? "promise_flex" : "promise_flex_blocked")
    return accepted
  }
  // The public rendering block may be followed by asset initialization.
  // Read only the literal value of the named assignment. Delimiters inside
  // strings cannot terminate it. Nothing from the page is evaluated.
  function primaryState(script) {
    const text = script.textContent || ""
    if (!text.length || text.length > 4_000_000) return null
    const nordic = script.getAttribute("id") === "__NORDIC_RENDERING_CTX__"
    const start = (
      nordic
        ? /^\s*(?:(?:window\.)?_n\.ctx\.r\s*=\s*)?(?=\{)/
        : /^\s*(?:(?:window\.)?__PRELOADED_STATE__\s*=\s*)?(?=\{)/
    ).exec(text)
    if (!start) return null
    let depth = 0,
      quoted = false
    for (let i = start[0].length; i < text.length; i++) {
      const c = text[i]
      if (quoted && c === "\\") {
        i++
        continue
      }
      if (c === '"') quoted = !quoted
      if (quoted) continue
      if (c === "{" || c === "[") {
        if (++depth > 180) return null
      } else if ((c === "}" || c === "]") && --depth === 0) {
        const rest = text.slice(i + 1).trim()
        if (
          rest &&
          rest !== ";" &&
          (!nordic || !/^;\s*(?:window\.)?_n\.ctx\.r\.assets\b/.test(rest))
        )
          return null
        if (/(?:^|;)\s*(?:window\.)?_n\.ctx\.r\s*=/.test(rest)) return null
        const payload = JSON.parse(text.slice(start[0].length, i + 1))
        return nordic ? payload?.appProps?.pageProps?.initialState : payload?.initialState
      }
    }
    return null
  }

  function read(doc, product, row, sellerId, trace) {
    const finish = (status, codes = []) => {
      try {
        trace?.(row.itemId, status, codes.slice())
      } catch {
        // An optional local report must never affect rendering.
      }
      return codes
    }
    try {
      const scripts = [
        ...doc.querySelectorAll(
          'script[id="__NORDIC_RENDERING_CTX__"],script[id="__PRELOADED_STATE__"]',
        ),
      ]
      if (!scripts.length) {
        const others = doc.querySelectorAll("script:not([src])")
        if (others.length > 450) return finish("selected_format")
        for (const el of others) {
          if (
            el.getAttribute("id") ||
            !/^(?:text\/javascript|application\/javascript)?$/i.test(el.getAttribute("type") || "")
          )
            continue
          if (/^\s*(?:window\.)?__PRELOADED_STATE__\s*=/.test((el.textContent || "").slice(0, 128)))
            scripts.push(el)
        }
      }
      if (!scripts.length) return finish("selected_absent")
      const script = scripts[0]
      if (
        scripts.length !== 1 ||
        script.getAttribute("src") != null ||
        script.closest(
          '[hidden], [aria-hidden="true"], [inert], [class*="recommend" i], [data-testid*="recommend" i], .ui-pdp-other-sellers, .ui-pdp-s-table__row',
        )
      )
        return finish("selected_format")
      const state = primaryState(script)
      if (!object(state)) return finish("selected_format")
      const components = state.components
      const events = [components?.track, state.track]
        .map((t) => t?.melidata_event?.event_data)
        .filter(present)
      if (!events.length) return finish("selected_no_record")
      if (components?.no_stock_status?.state === "VISIBLE") return finish("selected_mismatch")
      const owners = new Set()
      let hasShippingTags = false
      const types = new Set(),
        modes = new Set(),
        tags = new Set()
      for (const data of events) {
        if (
          !object(data) ||
          !/^MLB[1-9]\d{0,17}$/.test(row.itemId) ||
          data.item_id !== row.itemId ||
          data.item_id === product ||
          (state.catalog_product_id != null && state.catalog_product_id !== product) ||
          (state.item_id != null && state.item_id !== row.itemId) ||
          (state.site_id != null && state.site_id !== "MLB") ||
          state.variation_id != null ||
          state.variationId != null ||
          (data.catalog_product_id != null && data.catalog_product_id !== product) ||
          (data.site_id != null && data.site_id !== "MLB") ||
          (data.shipping?.item_id != null && data.shipping.item_id !== row.itemId) ||
          (data.shipping?.catalog_product_id != null &&
            data.shipping.catalog_product_id !== product) ||
          (data.shipping?.site_id != null && data.shipping.site_id !== "MLB") ||
          data.shipping?.variation_id != null ||
          data.shipping?.variationId != null ||
          data.shipping?.enabled === false ||
          data.shipping?.available === false ||
          data.catalog_listing === false ||
          data.has_stock === false ||
          (data.status != null && data.status !== "active") ||
          data.variation_id != null ||
          data.variationId != null ||
          (data.currency_id != null && data.currency_id !== "BRL")
        )
          return finish("selected_mismatch")
        for (const id of [
          sellerId,
          row.sellerId,
          data.seller_id,
          data.shipping?.seller_id,
          components?.seller_summary?.seller?.id,
        ].filter(present)) {
          if (!(typeof id === "string" || Number.isSafeInteger(id)) || !/^[1-9]\d{0,17}$/.test(id))
            return finish("selected_mismatch")
          owners.add(String(id))
        }
        if (owners.size > 1) return finish("selected_seller")
        // The event can report the Pix total while the table lists the
        // regular total. Require both totals to be visible on this very page.
        if (data.price != null) {
          const price =
            typeof data.price === "string" && /^\d+(?:\.\d{1,2})?$/.test(data.price)
              ? Number(data.price)
              : data.price
          if (
            !Number.isFinite(price) ||
            price <= 0 ||
            Math.round(price * 100) / 100 !== price ||
            (price !== row.price && !globalThis.BranchOfferPage?.hasDisplayedTotal(doc, price))
          )
            return finish("selected_price")
        }
        for (const type of [
          data.logistic_type,
          data.shipping_logistic_type,
          data.shipping?.logistic_type,
        ].filter(present))
          types.add(type)
        for (const mode of [data.shipping_mode, data.shipping?.mode].filter(present))
          modes.add(mode)
        for (const values of [data.shipping_tags, data.shippingTags, data.shipping?.tags].filter(
          present,
        )) {
          if (
            !Array.isArray(values) ||
            values.length > 64 ||
            values.some((v) => typeof v !== "string")
          )
            return finish("selected_format")
          hasShippingTags = true
          for (const tag of values) tags.add(tag)
        }
      }
      // A confirmed listing can expose a dispatch channel and Flex separately.
      // Keep rejecting conflicting base carriers, multiple modes or a negative tag.
      const combined =
        types.size === 2 &&
        types.has("self_service") &&
        (types.has("xd_drop_off") || types.has("cross_docking"))
      if (combined) {
        if (
          events.some(
            (data) =>
              !single(data.quantity) ||
              !single(data.item_quantity) ||
              !single(data.shipping?.quantity) ||
              !single(data.shipping?.item_quantity),
          )
        )
          return finish("selected_conflict")
        types.delete("self_service")
      }
      const [type] = types,
        [mode] = modes
      const yes = combined || type === "self_service" || tags.has("self_service_in")
      const no = tags.has("self_service_out") || tags.has("self_service_available")
      if (
        types.size > 1 ||
        modes.size > 1 ||
        (mode != null && !["me1", "me2", "custom"].includes(mode)) ||
        (yes && no) ||
        (mode != null && mode !== "me2" && yes) ||
        (mode === "me2" && (type === "me1" || type === "custom")) ||
        ((mode === "me1" || mode === "custom") && baseTypes.has(type) && type !== mode) ||
        (yes && (type === "me1" || type === "custom"))
      )
        return finish("selected_conflict")
      const codes = new Set()
      if (baseTypes.has(type)) codes.add(type)
      if (mode === "me1" || mode === "custom") codes.add(mode)
      if (yes) codes.add("self_service")
      if (no) codes.add("no_flex")
      if (tags.has("self_service_in")) finish("tags_flex")
      else if (no) finish("tags_inactive")
      else if (!hasShippingTags) finish("tags_absent")
      else finish(tags.size ? "tags_other" : "tags_empty")
      const promises = events.filter((data) => present(data.shipping_promise))
      if (!promises.length) finish("promise_absent")
      const conflict = no || (mode && mode !== "me2") || type === "me1" || type === "custom"
      for (const data of promises) {
        if (addressSignal(data, row, product, owners, conflict, finish)) codes.add("self_service")
      }
      if (codes.size === 1 && no) return finish("selected_no_flex", [...codes])
      if (codes.size) return finish("selected_ok", [...codes])
      return finish(types.size ? "selected_unknown" : "selected_empty")
    } catch {
      return finish("selected_format")
    }
  }
  globalThis.BranchSelectedShipping = Object.freeze({ read })
})()
