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
  // Alternate spellings describe the same field, never a second service.
  // Validate every supplied identifier before accepting either spelling.
  const mismatch = (expected, ...values) => values.some((v) => present(v) && v !== expected)
  const disagree = (a, b) => present(a) && present(b) && a !== b
  const ownerIds = (v) => [v.seller_id, v.sellerId, v.seller?.id].filter(present)
  const validOwner = (id) =>
    (typeof id === "string" || Number.isSafeInteger(id)) && /^[1-9]\d{0,17}$/.test(id)
  const variant = (v) =>
    present(v.variation_id) ||
    present(v.variationId) ||
    (present(v.variations) && (!Array.isArray(v.variations) || v.variations.length > 0))
  const single = (v) =>
    [v.quantity, v.item_quantity, v.itemQuantity].every(
      (value) => !present(value) || value === 1 || value === "1",
    )
  const available = (v) =>
    !mismatch(
      true,
      v.available,
      v.enabled,
      v.active,
      v.isAvailable,
      v.is_available,
      v.isEnabled,
      v.is_enabled,
      v.isActive,
      v.is_active,
    ) &&
    (!present(v.status) || ["available", "active"].includes(v.status))
  // Boolean flags are vetoes only. A positive badge still needs an explicit
  // service declaration, active shipping tag or validated address option.
  const flexDenied = (v) => mismatch(true, v.has_flex, v.hasFlex, v.flex_active, v.flexActive)
  const matchesScope = (v, row, product) =>
    !mismatch(row.itemId, v.item_id, v.itemId) &&
    !mismatch(product, v.catalog_product_id, v.catalogProductId) &&
    !mismatch("MLB", v.site_id, v.siteId) &&
    !mismatch("BRL", v.currency_id, v.currencyId) &&
    !variant(v)

  // Accumulate only fixed reasons, never option data or destination values.
  // The enclosing page already matched the exact product, store, total and destination.
  function addressSignal(data, row, product, owners, conflict, trace) {
    const reasons = new Set()
    const check = (entry, issues) => {
      if (!object(entry)) {
        issues.add("promise_format")
        return
      }
      if (mismatch(row.itemId, entry.item_id, entry.itemId)) issues.add("promise_item")
      if (mismatch(product, entry.catalog_product_id, entry.catalogProductId))
        issues.add("promise_catalog")
      if (ownerIds(entry).some((id) => !validOwner(id) || !owners.has(String(id))))
        issues.add("promise_seller")
      if (variant(entry)) issues.add("promise_variant")
      if (mismatch("MLB", entry.site_id, entry.siteId)) issues.add("promise_site")
      if (
        mismatch(
          "BRL",
          entry.currency_id,
          entry.currencyId,
          entry.price?.currency_id,
          entry.price?.currencyId,
        )
      )
        issues.add("promise_currency")
      if (mismatch("me2", entry.shipping_mode, entry.shippingMode)) issues.add("promise_mode")
      if (!single(entry)) issues.add("promise_quantity")
      if (!available(entry) || flexDenied(entry)) issues.add("promise_unavailable")
      if (mismatch(false, entry.showing_cart_promise, entry.showingCartPromise))
        issues.add("promise_cart")
      if (mismatch(false, entry.showing_upselling, entry.showingUpselling))
        issues.add("promise_upsell")
      if (mismatch("BR", entry.destination_data?.country?.id, entry.destinationData?.country?.id))
        issues.add("promise_country")
    }
    const promise = data.shipping_promise ?? data.shippingPromise
    if (!single(data) || (data.shipping && !single(data.shipping))) reasons.add("promise_quantity")
    check(promise, reasons)
    // Never merge two distinct payloads into a new positive signal.
    if (present(data.shipping_promise) && present(data.shippingPromise))
      reasons.add("promise_format")
    if (present(promise.address_options) && present(promise.addressOptions))
      reasons.add("promise_options_format")
    const options = promise.address_options ?? promise.addressOptions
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
        const types = [option?.logistic_type, option?.logisticType].filter(present)
        if (types.some((v) => typeof v === "string" && v.length)) hasType = true
        if (!types.includes("self_service")) continue
        seen = true
        const issues = new Set()
        if (mismatch("self_service", ...types)) issues.add("promise_conflict")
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
      if (
        !/^MLB[1-9]\d{0,17}$/.test(row.itemId) ||
        row.itemId === product ||
        !matchesScope(state, row, product)
      )
        return finish("selected_mismatch")
      let flexBlocked = false
      for (const data of events) {
        if (
          !object(data) ||
          (data.item_id ?? data.itemId) !== row.itemId ||
          !matchesScope(data, row, product) ||
          mismatch(
            true,
            data.catalog_listing,
            data.catalogListing,
            data.has_stock,
            data.hasStock,
          ) ||
          !available(data) ||
          (data.status != null && data.status !== "active") ||
          (present(data.shipping) &&
            (!object(data.shipping) ||
              !matchesScope(data.shipping, row, product) ||
              !available(data.shipping)))
        )
          return finish("selected_mismatch")
        flexBlocked ||= flexDenied(data) || (!!data.shipping && flexDenied(data.shipping))
        for (const id of [
          sellerId,
          row.sellerId,
          state.seller_id,
          state.sellerId,
          ...ownerIds(data),
          ...(data.shipping ? ownerIds(data.shipping) : []),
          components?.seller_summary?.seller?.id,
          components?.sellerSummary?.seller?.id,
        ].filter(present)) {
          if (!validOwner(id)) return finish("selected_mismatch")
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
        if (
          disagree(data.logistic_type, data.logisticType) ||
          disagree(data.shipping_logistic_type, data.shippingLogisticType) ||
          disagree(data.shipping?.logistic_type, data.shipping?.logisticType)
        )
          return finish("selected_conflict")
        for (const type of [
          data.logistic_type ?? data.logisticType,
          data.shipping_logistic_type ?? data.shippingLogisticType,
          data.shipping?.logistic_type ?? data.shipping?.logisticType,
        ].filter(present))
          types.add(type)
        for (const mode of [
          data.shipping_mode,
          data.shippingMode,
          data.shipping?.mode,
          data.shipping?.shipping_mode,
          data.shipping?.shippingMode,
        ].filter(present))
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
        (types.has("xd_drop_off") || types.has("cross_docking") || types.has("fulfillment"))
      if (combined) types.delete("self_service")
      const [type] = types,
        [mode] = modes
      const yes = combined || type === "self_service" || tags.has("self_service_in")
      const no = tags.has("self_service_out") || tags.has("self_service_available")
      if (
        types.size > 1 ||
        modes.size > 1 ||
        (mode != null && !["me1", "me2", "custom"].includes(mode)) ||
        (yes &&
          (no ||
            flexBlocked ||
            events.some((data) => !single(data) || (data.shipping && !single(data.shipping))))) ||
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
      const promises = events.filter(
        (data) => present(data.shipping_promise) || present(data.shippingPromise),
      )
      if (!promises.length) finish("promise_absent")
      const conflict =
        flexBlocked || no || (mode && mode !== "me2") || type === "me1" || type === "custom"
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
