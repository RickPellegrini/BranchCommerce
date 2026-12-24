;(() => {
  // Classify only a complete product permalink. A product ID can also occur
  // in the seller comparison, reviews, search links and tracking parameters.
  function productType(url) {
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      !/^(?:(?:www|produto|m)\.)?mercadolivre\.com\.br$/.test(url.hostname)
    )
      return null
    const path = url.pathname
    if (/%(?:2f|5c)/i.test(path)) return null
    if (/^\/(?:[\w.%-]+\/)?p\/MLB[1-9]\d{0,17}\/?$/i.test(path)) return "catalog"
    if (/^\/(?:[\w.%-]+\/)?up\/MLBU[1-9]\d{0,17}\/?$/i.test(path)) return "traditional"
    if (/^\/MLB-?[1-9]\d{0,17}(?:-[\w.%-]+)?\/?$/i.test(path)) return "traditional"
    return null
  }

  // Never follow a sponsored link or inspect its opaque tracking token.
  // For a paid result require a consistent offer ID and variation reference.
  // "type=product" also appears on /up/ and isn't a catalog signal.
  function searchType(url) {
    const kind = productType(url)
    if (kind) return kind
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      !/^click\d*\.mercadolivre\.com\.br$/.test(url.hostname) ||
      !/^\/mclics\/clicks\/external\/MLB\/count\/?$/.test(url.pathname)
    )
      return null
    const query = url.searchParams
    const hash = new URLSearchParams(url.hash.slice(1))
    const single = (params, key) => (params.getAll(key).length === 1 ? params.get(key) : null)
    const item = single(query, "pdp_filters")?.match(/^item_id:(MLB[1-9]\d{0,17})$/)?.[1]
    const ref = single(hash, "searchVariation")
    if (!item || !ref || single(hash, "type") !== "pad") return null
    if (query.has("searchVariation") && single(query, "searchVariation") !== ref) return null
    // A numeric variation on an individual listing is repeated in both
    // parts of the URL. An unqualified number alone is ambiguous.
    if (/^[1-9]\d{0,17}$/.test(ref))
      return !hash.has("wid") && query.has("searchVariation") ? "traditional" : null
    if (single(hash, "wid") !== item || ref === item) return null
    if (/^MLBU[1-9]\d{0,17}$/.test(ref)) return "traditional"
    return /^MLB[1-9]\d{0,17}$/.test(ref) ? "catalog" : null
  }

  const typeBadgeCss = `
    .bh-kind {
      display:inline-grid; grid-auto-flow:column; align-items:center; gap:5px; white-space:nowrap; flex:none;
      padding:4px 8px; border-radius:7px; border:1px solid #cdd2fa;
      background:#eef2ff; color:#3730a3; font:600 11px/14px "Segoe UI",Arial,sans-serif;
      text-transform:none; letter-spacing:normal; box-sizing:border-box;
    }
    .bh-kind[data-kind="traditional"] { color:#115e59; background:#e6f8f4; border-color:#b6e4da }
    .bh-kind svg { width:13px; height:13px; flex:none }
  `
  function typeBadge(type) {
    if (type !== "catalog" && type !== "traditional") return ""
    const catalog = type === "catalog"
    const shape = catalog
      ? '<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>'
      : '<path d="M3 4v7l10 10 8-8L11 3H4a1 1 0 0 0-1 1Z"/><circle cx="8" cy="8" r="1.25"/>'
    return `<span class="bh-kind" data-kind="${type}"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${shape}</svg>${catalog ? "Catálogo" : "Tradicional"}</span>`
  }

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
          .match(/^(?:Anúncio\s*(?:(?:n[º°.]?|n[uú]mero)\s*:?\s*)?#?\s*)?((?:MLB-?)?\d{7,18})$/i)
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
    if (!offers.size) embeddedOffer(product, add)
    return offers.size === 1 ? [...offers][0] : undefined
  }

  // Only purchase controls, links for this product, and unique Product offers
  // identify a listing. Never scrape arbitrary seller links from recommendations.
  function embeddedOffer(product, add) {
    for (const node of document.querySelectorAll(
      "meta[property='al:android:url'],meta[property='al:ios:url'],meta[property='og:url'],link[rel='canonical']",
    )) {
      try {
        const link = new URL(node.content || node.href)
        if (link.protocol === "meli:" && link.hostname === "item") add(link.searchParams.get("id"))
        else if (/(^|\.)mercadolivre\.com\.br$/i.test(link.hostname)) {
          const linkedProduct = mlb(link.pathname.match(/\/p\/(MLB\d+)/i)?.[1])
          if (product && linkedProduct !== product) continue
          add(link.searchParams.get("item_id"))
          add(link.searchParams.get("wid"))
          add(link.searchParams.get("pdp_filters")?.match(/\bitem_id:(MLB-?\d+)/i)?.[1])
        }
      } catch {
        /* Optional metadata. */
      }
    }
    for (const obj of structuredProducts()) {
      for (const offer of [].concat(obj.offers || [])) {
        if (!offer || (offer["@type"] && offer["@type"] !== "Offer")) continue
        add(offer.sku)
        if (!offer.url) continue
        try {
          const link = new URL(offer.url)
          if (!/(^|\.)mercadolivre\.com\.br$/i.test(link.hostname)) continue
          const linkedProduct = mlb(link.pathname.match(/\/p\/(MLB\d+)/i)?.[1])
          if (product && linkedProduct && linkedProduct !== product) continue
          add(link.pathname.match(/^\/(MLB-?\d+)(?:-|\/|$)/i)?.[1])
          add(link.searchParams.get("item_id"))
          add(link.searchParams.get("wid"))
          add(link.searchParams.get("pdp_filters")?.match(/\bitem_id:(MLB-?\d+)/i)?.[1])
        } catch {
          /* Not an offer URL. */
        }
      }
    }
  }
  function selectedVariation(url) {
    const ids = new Set()
    const add = (v) => {
      if (/^\d{1,18}$/.test(v || "")) ids.add(v)
    }
    for (const node of document.querySelectorAll(
      ".ui-pdp-buybox input[name='variation_id'], .ui-pdp-actions input[name='variation_id'], form[action*='/checkout'] input[name='variation_id']",
    ))
      add(node.value)
    if (!ids.size)
      for (const params of [url.searchParams, new URLSearchParams(url.hash.slice(1))]) {
        add(params.get("variation_id"))
        add(params.get("variation"))
        add(params.get("pdp_filters")?.match(/\bvariation_id:(\d+)/i)?.[1])
      }
    return ids.size === 1 ? [...ids][0] : undefined
  }
  function structuredProducts() {
    const products = []
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        if (!script.textContent || script.textContent.length > 200000) continue
        const root = JSON.parse(script.textContent)
        const objects = Array.isArray(root)
          ? root
          : [root, ...(Array.isArray(root?.["@graph"]) ? root["@graph"] : [])]
        for (const obj of objects)
          if ([].concat(obj?.["@type"] || []).includes("Product")) products.push(obj)
      } catch {
        /* Ignore unrelated structured data. */
      }
    }
    // Multiple Product nodes may refer to other cards on this page.
    return products.length === 1 ? products : []
  }

  function pageMeasurements() {
    const groups = { package: {}, product: {} }
    const normalize = (s) =>
      String(s || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ")
        .replace(/:$/, "")
    const keys = {
      altura: "height",
      largura: "width",
      comprimento: "length",
      profundidade: "length",
      peso: "weight",
      "peso bruto": "weight",
      "peso liquido": "weight",
    }
    function add(label, raw) {
      const name = normalize(label)
      const value = normalize(raw)
      if (!name || !value || value.length > 100) return
      const packed =
        /\b(?:embalagem|pacote|peso bruto|caixa)\b/.test(name) &&
        !/\bsem (?:a )?embalagem\b/.test(name)
      const dest = packed ? groups.package : groups.product
      const unit = name.match(/\((kg|g|cm|mm|m)\)$/)?.[1]
      const clean = name
        .replace(/\s*\((kg|g|cm|mm|m)\)$/, "")
        .replace(
          /\s+(?:do produto|produto|com a embalagem|com embalagem|sem embalagem|da embalagem|do pacote|da caixa|do produto com embalagem|do produto sem embalagem)$/,
          "",
        )
      const fields = clean.split(/\s*[x×]\s*/).map((x) => keys[x])
      if (fields.some((x) => !x) || fields.length > 3) return
      const values = value.split(/\s*[x×]\s*/)
      if (fields.length !== values.length) return
      const finalUnit = values.at(-1)?.match(/(kg|g|cm|mm|m)$/)?.[1] || unit
      for (let i = 0; i < fields.length; i++) {
        const key = fields[i]
        const match = values[i].match(/^(\d+(?:[.,]\d+)?)\s*(kg|g|cm|mm|m)?$/)
        if (!match) continue
        const units = key === "weight" ? { kg: 1000, g: 1 } : { cm: 1, mm: 0.1, m: 100 }
        const nameOfUnit = match[2] || finalUnit
        const amount =
          nameOfUnit === "g" && /^\d{1,3}\.\d{3}$/.test(match[1])
            ? Number(match[1].replace(".", ""))
            : Number(match[1].replace(",", "."))
        const n = Math.ceil(amount * units[nameOfUnit] - 1e-9)
        if (Number.isSafeInteger(n) && n > 0 && n <= (key === "weight" ? 9999999 : 9999))
          dest[key] ??= n
      }
    }
    for (const row of document.querySelectorAll(
      "tr, .ui-vpp-striped-specs__row, .ui-pdp-specs__table-row",
    )) {
      if (row.closest?.("aside, [aria-hidden='true'], .ui-pdp-recommendations")) continue
      const cells = row.children
      if (cells?.length >= 2) add(cells[0].textContent, cells[1].textContent)
    }
    for (const obj of structuredProducts()) {
      for (const [key, label] of Object.entries({
        height: "altura",
        width: "largura",
        depth: "profundidade",
        weight: "peso",
      })) {
        const m = obj[key]
        const units = { CMT: "cm", MMT: "mm", MTR: "m", GRM: "g", KGM: "kg" }
        if (typeof m === "string") add(label, m)
        else if (m?.value != null)
          add(label, String(m.value) + " " + (units[m.unitCode] || m.unitText || ""))
      }
      for (const prop of [].concat(obj.additionalProperty || []))
        if (prop?.name && prop.value != null) add(prop.name, prop.value)
    }
    const out = {}
    for (const [type, group] of Object.entries(groups)) {
      const { height, width, length, weight } = group
      if (weight && !out.page_weight) {
        out.page_weight = weight
        out.page_weight_source = type
      }
      if (height && width && length) {
        const volume = Math.ceil((height * width * length) / 6)
        if (volume > 9999999) continue
        if (!out.page_volume) {
          out.page_volume = volume
          out.page_volume_source = type
        }
        if (weight && !out.page_dimensions) {
          out.page_dimensions = height + "x" + width + "x" + length + "," + weight
          out.page_dimensions_source = type === "package" ? "product" : "specification"
        }
      }
    }
    return out
  }
  function readOffer() {
    const url = new URL(location.href)
    const item_id = selectedItemId(url)
    const variation_id = item_id && selectedVariation(url)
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
      ...(variation_id ? { variation_id } : {}),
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

  globalThis.BranchHunterPageUtils = {
    productType,
    searchType,
    typeBadge,
    typeBadgeCss,
    readOffer,
    extractPriceFromPage,
  }
})()
