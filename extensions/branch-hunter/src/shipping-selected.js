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
  // Only consider delivery to the already verified destination. Pickup points,
  // time windows and promotional promises cannot establish Flex.
  function addressSignal(promise, row, product, owners) {
    const matches = (entry) =>
      object(entry) &&
      (entry.item_id == null || entry.item_id === row.itemId) &&
      (entry.catalog_product_id == null || entry.catalog_product_id === product) &&
      (entry.seller_id == null ||
        ((typeof entry.seller_id === "string" || Number.isSafeInteger(entry.seller_id)) &&
          owners.has(String(entry.seller_id)))) &&
      entry.variation_id == null &&
      entry.variationId == null &&
      (entry.site_id == null || entry.site_id === "MLB") &&
      (entry.currency_id == null || entry.currency_id === "BRL") &&
      (entry.price?.currency_id == null || entry.price.currency_id === "BRL") &&
      (entry.shipping_mode == null || entry.shipping_mode === "me2") &&
      (entry.quantity == null || entry.quantity === 1) &&
      (entry.item_quantity == null || entry.item_quantity === 1) &&
      (entry.available == null || entry.available === true) &&
      (entry.enabled == null || entry.enabled === true) &&
      (entry.status == null || ["available", "active"].includes(entry.status))
    if (
      !matches(promise) ||
      (promise.showing_cart_promise != null && promise.showing_cart_promise !== false) ||
      (promise.showing_upselling != null && promise.showing_upselling !== false) ||
      (promise.destination_data?.country?.id != null &&
        promise.destination_data.country.id !== "BR") ||
      !Array.isArray(promise.address_options) ||
      promise.address_options.length > 64
    )
      return "promise_skip"
    if (!promise.address_options.length) return "promise_empty"
    for (const option of promise.address_options) {
      if (option?.logistic_type !== "self_service" || !matches(option)) continue
      if (
        option.origins != null &&
        (!Array.isArray(option.origins) ||
          option.origins.length > 1 ||
          !option.origins.every(matches))
      )
        continue
      return "promise_flex"
    }
    return "promise_other"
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
      const [type] = types,
        [mode] = modes
      const yes = type === "self_service" || tags.has("self_service_in")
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
      for (const data of events) {
        if (!present(data.shipping_promise)) continue
        let signal =
          (data.quantity != null && data.quantity !== 1) ||
          (data.item_quantity != null && data.item_quantity !== 1)
            ? "promise_skip"
            : addressSignal(data.shipping_promise, row, product, owners)
        if (signal === "promise_flex") {
          if (no || (mode && mode !== "me2") || type === "me1" || type === "custom")
            signal = "promise_conflict"
          else codes.add("self_service")
        }
        // Report only fixed messages. Never pass through destination, cost or times.
        finish(signal)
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
