// Resolve only evidence belonging to the same listing. This module does no I/O.
// The delivery date, destination, stock, ranking and seller name are never inputs.
;(() => {
  const modes = Object.freeze({
    fulfillment: "FULL",
    self_service: "Flex",
    cross_docking: "Coleta",
    xd_drop_off: "Agência",
    drop_off: "Postagem",
    custom: "Próprio",
    turbo: "Turbo",
    me1: "ME1",
    me2: "ME2",
    no_flex: "Sem Flex",
  })
  const hidden =
    '[hidden], [aria-hidden=true], [inert], [style*="display:none" i], [style*="display: none" i], [style*="visibility:hidden" i], [style*="visibility: hidden" i], del, s, .ui-pdp-other-sellers-item__buybox, .ui-pdp-other-sellers, .ui-recommendations, [class*="recommendation" i], [data-testid*="recommend" i]'
  const scopes =
    ".ui-pdp-shipping, .ui-pdp-s-shipping-summary, .xprod-lib-shipping-section, .xprod-lib-shipping-promises, .ui-pdp-shipping-summary, [data-testid='shipping-summary'], [data-testid='shipping-method']"
  const sellerInfo =
    ".ui-pdp-s-table__seller, .ui-pdp-seller__link, .ui-pdp-seller-summary, .ui-pdp-seller-summary__link, .ui-seller-data, [data-testid='seller']"
  const attributes =
    "[data-logistic-type], [data-logistics-type], [data-shipping-logistic-type], [data-shipping-mode], [data-shipping-tags], [data-shipping-service], .ui-pdp-icon--full, .ui-pdp-icon--flex, .ui-pdp-icon--turbo"
  const codes = new Set(Object.keys(modes).filter((x) => x !== "no_flex"))
  const normalize = (s) =>
    s
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
  const named = [
    [
      "self_service",
      /^(?:(?:enviado|entregue) (?:por|pelo|via) )?(?:mercado )?(?:envios? )?flex(?: do mercado livre)?$/,
    ],
    [
      "fulfillment",
      /^(?:(?:armazenado e )?enviado pelo )?(?:mercado )?(?:envios? )?full(?: do mercado livre)?$/,
    ],
    [
      "cross_docking",
      /^(?:(?:mercado )?envios? (?:com )?coletas?(?: do mercado livre)?|coletado pelo mercado livre|(?:enviado por )?coleta do mercado livre)$/,
    ],
    ["xd_drop_off", /^(?:postagem|despacho) (?:em|na) agencia(?: do mercado livre)?$/],
    ["turbo", /^(?:mercado )?envios? turbo(?: do mercado livre)?$/],
    ["me1", /^(?:me1|(?:mercado )?envios? (?:1|me1))$/],
    ["me2", /^(?:me2|mercado envios? (?:2|me2))$/],
  ]
  function serviceLabel(value) {
    if (typeof value !== "string" || value.length > 110) return null
    const label = normalize(value)
    return named.find(([, pattern]) => pattern.test(label))?.[0] ?? null
  }
  // The service attribute can be on the offer row itself. Only this field
  // accepts machine codes. Never search a row's text or title for a service.
  function declaredService(value) {
    if (typeof value !== "string" || value.length > 110) return null
    const name = normalize(value).replace(/^(?:modalidade|tipo) de envio\s*:\s*/, "")
    if (codes.has(name)) return name
    if (name === "coleta") return "cross_docking"
    return serviceLabel(name)
  }
  const conditional =
    /\b(?:sem(?! juros| custo| frete)|nao|indisponivel|inativ[oa]|desativad[oa]|desabilitad[oa]|ativar|ative|habilitar|habilite|elegivel|possivel|simule|experimente|se disponivel|sujeit[oa] a|ou (?:mercado )?(?:envios? )?(?:full|flex|turbo|coleta|agencia))\b|\?/
  const nestedScope = ":is(" + scopes + ") :is(" + scopes + ")"
  const disabled =
    '[disabled], [aria-disabled="true" i], [data-disabled="true" i], [data-enabled="false" i], [data-available="false" i], [data-status="inactive" i], [data-status="disabled" i]'
  function labels(card, rendered, trace, id, sellerId) {
    const found = new Set()
    const foreignItem =
      typeof id === "string" && /^MLB[1-9]\d{0,17}$/.test(id)
        ? '[data-item-id]:not([data-item-id="' + id + '"])'
        : "[data-item-id]"
    const owner = sellerId ?? card.getAttribute("data-seller-id")
    const foreignSeller =
      (typeof owner === "string" || Number.isSafeInteger(owner)) && /^[1-9]\d{0,17}$/.test(owner)
        ? '[data-seller-id]:not([data-seller-id="' + owner + '"])'
        : "[data-seller-id]"
    // The parent textContent also contains disabled or unrelated descendants.
    // Apply the same exclusions to ancestors and to text collected from a subtree.
    const excluded = [hidden, disabled, sellerInfo, foreignItem, foreignSeller].join(", ")
    const blocks = card.querySelectorAll(scopes)
    if (!blocks.length) trace?.(id, "no_section")
    const skipped = (node) =>
      node.closest(excluded) || (rendered && !node.getClientRects?.().length)
    function inspect(node, text, inScope = false) {
      if (skipped(node)) return
      const attribute = node.getAttribute("data-shipping-service")
      const values = [
        node.getAttribute("aria-label"),
        node.getAttribute("title"),
        node.getAttribute("alt"),
      ]
      if (text && !node.querySelector(excluded)) values.push(node.textContent)
      if (text && [...values, attribute].some((v) => v && conditional.test(normalize(v)))) return
      if (attribute) {
        const label = declaredService(attribute)
        const context = inScope ? [] : [node.textContent, ...values]
        if (label && !context.some((v) => v && conditional.test(normalize(v)))) found.add(label)
      }
      for (const key of [
        "data-logistic-type",
        "data-logistics-type",
        "data-shipping-logistic-type",
        "data-shipping-mode",
      ]) {
        const code = node.getAttribute(key)
        if (!code) continue
        if (
          codes.has(code) &&
          (key !== "data-shipping-mode" || ["me1", "me2", "custom"].includes(code))
        )
          found.add(code)
        else trace?.(id, "unrecognized")
      }
      const tags = node.getAttribute("data-shipping-tags")
      if (tags && tags.length <= 2048) {
        let list
        try {
          const value = tags.trim()
          list = value.startsWith("[") ? JSON.parse(value) : value.split(/[\s,]+/)
        } catch {
          list = []
        }
        if (Array.isArray(list) && list.every((t) => typeof t === "string")) {
          if (list.includes("self_service_in")) found.add("self_service")
          if (list.includes("self_service_out") || list.includes("self_service_available"))
            found.add("no_flex")
        }
      }
      if (!text) return
      const classes = (node.getAttribute("class") || "").split(/\s+/)
      const icon = node.getAttribute("href") || node.getAttribute("xlink:href")
      for (const [name, code] of [
        ["full", "fulfillment"],
        ["flex", "self_service"],
        ["turbo", "turbo"],
      ]) {
        if (classes.includes("ui-pdp-icon--" + name) || icon === "#" + name + "_icon")
          found.add(code)
      }
      if (!inScope) return
      for (const value of values) {
        const label = serviceLabel(value)
        if (label) found.add(label)
      }
    }
    inspect(card, false)
    for (const block of blocks) {
      if (skipped(block) || block.closest(nestedScope)) continue
      // Check the enclosing sentence, including text outside the service span.
      if (
        [block.textContent, block.getAttribute("aria-label"), block.getAttribute("title")].some(
          (v) => v && conditional.test(normalize(v)),
        )
      ) {
        trace?.(id, "conditional_service")
        continue
      }
      inspect(block, true, true)
      for (const node of block.querySelectorAll(
        attributes +
          ", [aria-label], [title], img[alt], svg, svg title, svg use, span, strong, b, small",
      ))
        inspect(node, true, true)
    }
    for (const node of card.querySelectorAll(attributes)) {
      if (!node.closest(scopes)) inspect(node, true)
    }
    return found
  }
  function resolve(labels, services, record) {
    const set = new Set(labels)
    for (const name of services) {
      const code = serviceLabel(name)
      if (code) set.add(code)
    }
    if (codes.has(record?.logistics)) set.add(record.logistics)
    const me2 = set.delete("me2") || !!record?.me2
    const yes = set.delete("self_service") || record?.flexActive === true
    const no = set.delete("no_flex") || record?.flexActive === false
    const unclearMode =
      !!record?.unclearMode || set.size > 1 || (me2 && (set.has("me1") || set.has("custom")))
    return {
      me2: me2 && !unclearMode,
      logistics: !unclearMode && set.size === 1 ? [...set][0] : null,
      flexActive: no ? false : yes ? true : null,
      unclearMode,
      ...(record?.flexConflict || (yes && no) ? { flexConflict: true } : {}),
    }
  }

  // Fold observations into two independent channels: base service and Flex.
  // A conflicting channel stays unresolved until the next independent lookup.
  function decide(api, card, main, extra, model, directFlex) {
    const official = "API de anúncios",
      publicSource = "Página da oferta"
    const names = new Map()
    let me2Source = null,
      yesSource = null,
      no = false,
      conflict = false,
      contradictoryFlex = false
    function include(data, source) {
      if (!data) return
      if (data.me2) me2Source ||= data.me2Source || source
      conflict ||= !!data.unclearMode
      contradictoryFlex ||= !!data.flexConflict
      no ||= data.flexActive === false
      if (data.flexActive === true || data.logistics === "self_service")
        yesSource ||= data.flexSource || source
      if (
        codes.has(data.logistics) &&
        !["self_service", "me2"].includes(data.logistics) &&
        !names.has(data.logistics)
      )
        names.set(data.logistics, source)
    }
    include(card, publicSource)
    include(main, publicSource)
    include(model, "Dados da página aberta")
    // A higher quantity can change the fulfillment route. Never override
    // a service explicitly offered at quantity one with a quantity probe.
    if (extra) {
      const secondary =
        extra.modeSource === "Página da oferta durante a conferência de estoque" ||
        !extra.modeSource
      const keepBase = secondary && names.size > 0
      const keepFlex = extra.directFlex === false && (no || yesSource || contradictoryFlex)
      include(
        {
          logistics: keepBase ? null : extra.mode,
          me2: !keepBase && extra.me2,
          me2Source: extra.me2Source,
          flexActive: keepFlex ? null : extra.flexDenied ? false : extra.flex ? true : null,
          flexSource: extra.flexSource,
          unclearMode: !keepBase && extra.conflict,
          flexConflict: !keepFlex && (extra.flexConflict || (extra.flexDenied && extra.flex)),
        },
        extra.modeSource,
      )
    }
    const officialBase =
      codes.has(api?.logistics) && !["self_service", "me2"].includes(api.logistics)
        ? api.logistics
        : null
    const listingFlex = api?.flexActive ?? (api?.logistics === "self_service" ? true : null)
    const checked = typeof directFlex === "boolean"
    const officialFlex = checked ? directFlex : listingFlex
    const me2 = !!(api?.me2 || api?.logistics === "me2" || me2Source)
    const unclearMode =
      !!api?.logisticsConflict ||
      (!officialBase &&
        (conflict || names.size > 1 || (me2 && (names.has("me1") || names.has("custom")))))
    const flexConflict =
      !!api?.flexConflict ||
      (checked && listingFlex != null && directFlex !== listingFlex) ||
      (checked && directFlex && (no || contradictoryFlex)) ||
      (officialFlex == null && (contradictoryFlex || !!(yesSource && no)))
    let logistics = unclearMode ? null : (officialBase ?? [...names.keys()][0] ?? null)
    let flexActive = flexConflict ? null : (officialFlex ?? (no ? false : yesSource ? true : null))
    if (logistics === "me1" || logistics === "custom") flexActive = null
    if (logistics === "turbo" && (flexActive === false || flexConflict)) logistics = null
    const modes = []
    if (logistics) modes.push(logistics)
    if (flexActive === true) modes.push("self_service")
    if (!modes.length && me2 && !unclearMode) modes.push("me2")
    if (!modes.length && officialFlex === false && !flexConflict) modes.push("no_flex")
    return {
      modes,
      logistics,
      me2: me2 && !unclearMode,
      flexActive,
      unclearMode,
      flexConflict,
      productFlexAvailable:
        api?.productFlex === "available" &&
        flexActive == null &&
        !flexConflict &&
        !unclearMode &&
        !["custom", "me1", "turbo"].includes(logistics),
      flexViaTurbo: logistics === "turbo" && flexActive == null && !flexConflict,
      modeSource:
        officialBase || (api?.me2 && !logistics)
          ? official
          : (names.get(logistics) ?? me2Source ?? publicSource),
      flexSource: checked
        ? "Flex por anúncio"
        : officialFlex != null
          ? official
          : (yesSource ?? publicSource),
    }
  }
  globalThis.BranchOfferLogistics = Object.freeze({ modes, serviceLabel, labels, resolve, decide })
})()
