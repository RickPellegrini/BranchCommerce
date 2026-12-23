;(() => {
  function parseBrazilianCurrency(text) {
    if (!text) return null
    const onlyCurrencyChars = text.replace(/[^\d.,-]/g, "").trim()
    if (!onlyCurrencyChars) return null
    const normalized = onlyCurrencyChars.replace(/\./g, "").replace(",", ".")
    const value = Number(normalized)
    return Number.isFinite(value) ? value : null
  }

  function mlb(value, allowNumber = false) {
    const raw = String(value || "")
      .trim()
      .toUpperCase()
    const match = /^(MLB-?)?(\d{1,18})$/.exec(raw)
    return match && (match[1] || allowNumber) ? "MLB" + match[2] : undefined
  }

  function selectedItemId(url) {
    // An offer permalink starts with MLB. A /p/... path identifies a product,
    // so its path ID must never be passed to shipping_options as an offer.
    const permalink = url.pathname.match(/^\/(MLB-?\d+)(?:-|\/|$)/i)
    if (permalink) return mlb(permalink[1])
    const product = mlb(url.pathname.match(/\/p\/(MLB\d+)/i)?.[1])
    const offers = new Set()
    function add(value, numeric = false) {
      const key = mlb(value, numeric)
      if (key && key !== product) offers.add(key)
    }
    for (const node of document.querySelectorAll(
      ".ui-pdp-buybox input[name='item_id'], [data-testid='buy-box-container'] input[name='item_id'], .ui-pdp-actions input[name='item_id'], form[action*='/checkout'] input[name='item_id']",
    ))
      add(node.value, true)
    if (!offers.size) {
      for (const node of document.querySelectorAll(
        ".ui-pdp-actions__item, [data-testid='item-id'], .ui-pdp-action-modal__subtitle",
      )) {
        const code = node.textContent
          ?.trim()
          .match(/^(?:Anúncio\s*(?:n[º°.]?\s*)?#?\s*)?((?:MLB-?)?\d{7,18})$/i)
        if (code) add(code[1], true)
      }
    }
    if (!offers.size) {
      for (const params of [url.searchParams, new URLSearchParams(url.hash.slice(1))]) {
        for (const key of ["item_id", "itemId", "wid"]) add(params.get(key), true)
        const filters = params.get("pdp_filters")
        add(filters?.match(/(?:^|[|,;])item_id:(MLB-?\d+)(?:$|[|,;])/i)?.[1])
      }
    }
    return offers.size === 1 ? [...offers][0] : undefined
  }

  // Read only visible technical tables or structured Product data. Dimensions
  // from the product are a simulation, never a confirmed shipping package.
  function pageMeasurements() {
    const attrs = []
    const labels = {
      altura: "HEIGHT",
      "altura do produto": "HEIGHT",
      largura: "WIDTH",
      "largura do produto": "WIDTH",
      comprimento: "LENGTH",
      profundidade: "LENGTH",
      "comprimento do produto": "LENGTH",
      peso: "WEIGHT",
      "peso do produto": "WEIGHT",
      "altura da embalagem": "PACKAGE_HEIGHT",
      "largura da embalagem": "PACKAGE_WIDTH",
      "comprimento da embalagem": "PACKAGE_LENGTH",
      "peso da embalagem": "PACKAGE_WEIGHT",
    }
    const normalize = (s) =>
      String(s || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim()
        .toLowerCase()
        .replace(/:$/, "")
    for (const row of document.querySelectorAll(
      "tr, .ui-vpp-striped-specs__row, .ui-pdp-specs__table-row",
    )) {
      const cells = row.children
      if (cells.length < 2) continue
      const id = labels[normalize(cells[0].textContent)]
      const value = cells[1].textContent?.trim()
      if (id && value && value.length < 40) attrs.push({ id, value })
    }
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        if ((script.textContent?.length || 0) > 100000) continue
        const root = JSON.parse(script.textContent || "{}")
        const objects = Array.isArray(root)
          ? root
          : [root, ...(Array.isArray(root["@graph"]) ? root["@graph"] : [])]
        for (const obj of objects) {
          if (!obj || ![].concat(obj["@type"] || []).includes("Product")) continue
          for (const [key, id] of Object.entries({
            height: "HEIGHT",
            width: "WIDTH",
            depth: "LENGTH",
            weight: "WEIGHT",
          })) {
            const measure = obj[key]
            const units = { CMT: "cm", MMT: "mm", MTR: "m", GRM: "g", KGM: "kg" }
            const value =
              typeof measure === "string"
                ? measure
                : measure && typeof measure === "object" && units[measure.unitCode]
                  ? String(measure.value) + " " + units[measure.unitCode]
                  : null
            if (value) attrs.push({ id, value })
          }
        }
      } catch {
        /* Ignore unrelated structured data. */
      }
    }
    function measure(id, weight) {
      for (const attr of attrs.filter((a) => a.id === id)) {
        const match = attr.value.match(/^(\d+(?:[.,]\d+)?)\s*(cm|mm|m|kg|g)$/i)
        if (!match) continue
        const units = weight ? { g: 1, kg: 1000 } : { cm: 1, mm: 0.1, m: 100 }
        const n = Number(match[1].replace(",", ".")) * units[match[2].toLowerCase()]
        if (Number.isFinite(n) && n > 0 && n <= 1000000) return Math.ceil(n)
      }
      return null
    }
    for (const prefix of ["PACKAGE_", ""]) {
      const values = ["HEIGHT", "WIDTH", "LENGTH", "WEIGHT"].map((key, i) =>
        measure(prefix + key, i === 3),
      )
      if (values.every(Number.isFinite))
        return {
          page_dimensions: values.slice(0, 3).join("x") + "," + values[3],
          page_dimensions_source: prefix ? "product" : "specification",
        }
    }
    return {}
  }

  function readOffer() {
    const item_id = selectedItemId(new URL(location.href))
    const category_id = mlb(
      document.querySelector(
        "meta[name='category_id'],meta[property='product:category_id'],meta[itemprop='category']",
      )?.content,
    )
    const title = document
      .querySelector("h1.ui-pdp-title, [data-testid='product-title'], main h1")
      ?.textContent?.replace(/\s+/g, " ")
      .trim()
      .slice(0, 200)
    const product_id = mlb(new URL(location.href).pathname.match(/\/p\/(MLB\d+)(?:\/|$)/i)?.[1])
    return {
      item_id,
      category_id,
      title: title?.length >= 3 ? title : undefined,
      ...(product_id ? { product_id } : {}),
      ...pageMeasurements(),
    }
  }

  function extractPriceFromPage() {
    const metaPrice = document.querySelector('meta[itemprop="price"]')
    if (metaPrice) {
      const value = Number(metaPrice.getAttribute("content"))
      if (Number.isFinite(value) && value > 0) return value
    }

    // The visible price can have separate integer and cents nodes, followed
    // by a discount in the same line. Never concatenate those three values.
    const fraction = document.querySelector(
      ".ui-pdp-price__second-line .andes-money-amount__fraction, .ui-pdp-price__second-line .price-tag-fraction",
    )
    if (fraction) {
      const whole = parseBrazilianCurrency(fraction.textContent)
      const amount = fraction.closest(".andes-money-amount, .price-tag") || fraction.parentElement
      const decimals = amount
        ?.querySelector(".andes-money-amount__cents, .price-tag-cents")
        ?.textContent?.trim()
      if (Number.isSafeInteger(whole) && whole >= 0 && (!decimals || /^\d{1,2}$/.test(decimals))) {
        const value = whole + Number("0." + (decimals || "0"))
        if (value > 0) return value
      }
    }

    const candidates = [
      "[data-testid='price-part']",
      ".ui-pdp-price__second-line",
      ".andes-money-amount__fraction",
      ".price-tag-fraction",
      "[data-testid='price']",
      ".ui-pdp-price__part",
    ]

    for (const selector of candidates) {
      const element = document.querySelector(selector)
      const price = element?.textContent?.match(/\d[\d.]*(?:,\d{1,2})?/)?.[0]
      const value = parseBrazilianCurrency(price)
      if (value !== null && value > 0) return value
    }
    return null
  }

  globalThis.BranchHunterPageUtils = { readOffer, extractPriceFromPage }
})()
