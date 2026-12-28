// Per-offer only. Explicit quantities take priority over purchase tests.
;(() => {
  const origin = "https://www.mercadolivre.com.br"
  const usable = (n) => Number.isSafeInteger(n) && n > 0 && n < 1000000
  const integer = (v) => {
    const n = typeof v === "string" && /^[1-9]\d{0,5}$/.test(v) ? Number(v) : v
    return usable(n) ? n : null
  }
  const blocked =
    '[hidden],[aria-hidden="true"],[inert],del,s,[style*="display:none" i],[style*="display: none" i],[style*="visibility:hidden" i],[style*="visibility: hidden" i]'
  const disabled =
    '[disabled],[aria-disabled="true" i],.andes-button--disabled,.ui-pdp-action--disabled,[data-disabled="true" i],[aria-busy="true"]'
  const visible = (node) => !node.closest(blocked) && !!node.getClientRects?.().length
  const exposed = (node, rendered) => (rendered ? visible(node) : !node.closest(blocked))
  function visibleText(node) {
    if (node.nodeType === 3) return node.textContent
    if (node.nodeType !== 1 || node.matches(blocked + ",script,style,template,noscript")) return ""
    return Array.from(node.childNodes, visibleText).join(" ")
  }
  function controlText(node) {
    return (node.childElementCount ? visibleText(node) : node.textContent)
      .replace(/\s+/g, " ")
      .trim()
  }

  function stockLabel(value) {
    const label = value
      .trim()
      .replace(/\s+/g, " ")
      .replace(/^\((.*)\)$/, "$1")
      .trim()
    if (/^(?:última unidade|resta (?:só )?1 unidade)!?$/iu.test(label)) return { low: 1, high: 1 }
    const m =
      label.match(
        /^(?:(?:estoque disponível|estoque|disponíve(?:l|is))\s*:\s*)?(\+|mais de )?([1-9]\d{0,5})(\+)?\s*(?:(?:unidades?|un\.)\s*)?disponíve(?:l|is)\.?$/iu,
      ) ||
      label.match(
        /^(?:restam|resta|últimas|estoque disponível:?|em estoque:?)\s+(\+)?([1-9]\d{0,5})(\+)?\s*unidades?[!.]?$/iu,
      )
    if (!m) return null
    const n = Number(m[2])
    return { low: n, high: m[1] || m[3] ? null : n }
  }

  // A filter or a purchase input expresses a requested quantity, not inventory.
  // Read only the explicit availability label. An inert <template> has no layout;
  // do not treat hidden controls, generic numbers or a detached last-unit
  // placeholder as evidence.
  function labels(container, selectors, rendered) {
    const values = []
    for (const node of container.querySelectorAll(selectors)) {
      if (node.closest(blocked) || (rendered && !visible(node))) continue
      const text = (rendered ? node.innerText : node.textContent)?.trim() || ""
      if (!rendered && !/\d/.test(text)) continue
      const parsed = stockLabel(text)
      if (parsed) values.push(parsed)
    }
    return values
  }

  // The item's actual inventory is independent of eligibleQuantity, max order
  // size, soldQuantity, or totals for a Product / AggregateOffer.
  function inventory(level) {
    if (!level || level["@type"] !== "QuantitativeValue") return null
    if (level.unitCode != null && !/^(?:C62|H87|EA|PCE)$/i.test(level.unitCode)) return null
    if (
      level.unitText != null &&
      !/^(?:un\.?|unidades?|units?|peças?|pieces?)$/iu.test(level.unitText)
    )
      return null
    const lower = integer(level.minValue),
      upper = integer(level.maxValue),
      n = integer(level.value)
    if ((level.minValue != null && !lower) || (level.maxValue != null && !upper)) return null
    if (level.value != null) {
      if (!n || (lower && lower > n) || (upper && upper < n)) return null
      return { low: n, high: n }
    }
    if (!lower || (upper && upper < lower)) return null
    return { low: lower, high: upper }
  }

  function intersection(values) {
    let low = 0,
      high = Infinity
    for (const entry of values) {
      if (!entry) continue
      low = Math.max(low, entry.low)
      high = Math.min(high, entry.high ?? Infinity)
    }
    if (!low || high < low) return null
    return { low, high: high === Infinity ? null : high }
  }
  // A native quantity filter identifies the page being checked. The
  // marketplace actually offers the purchase. An enabled action does not establish physical stock.
  function selection(doc, page) {
    // The desktop and compact layouts can both be present. Never choose
    // between two visible controls, or trust the requested URL on its own.
    const triggers = [
      ...doc.querySelectorAll(
        '.ui-pdp-buybox__quantity__trigger, .ui-pdp-buybox__quantity [role="combobox"], button[data-testid="quantity-selector"], [role="combobox"][aria-label^="Quantidade" i]',
      ),
    ].filter((node) => exposed(node, doc === document))
    if (triggers.length !== 1) return null
    const trigger = triggers[0]
    if (!trigger.matches('button,[role="combobox"],[role="button"]') || trigger.closest(disabled))
      return null
    const quantities = new Set()
    for (const text of [trigger.getAttribute("aria-label")?.trim(), controlText(trigger)]) {
      if (!text || !/\d/.test(text)) continue
      const match = text.match(/^(?:Quantidade\s*:?\s*)?([1-9]\d{0,2})\s*unidades?$/iu)
      if (!match) return null
      quantities.add(match[1])
    }
    if (quantities.size !== 1) return null
    const [selected] = quantities
    const levels = page.searchParams.getAll("quantity")
    if (levels.length > 1 || (levels.length ? levels[0] !== selected : selected !== "1"))
      return null
    return Number(selected)
  }
  // ML can keep the seller in the list after the selected quantity is refused.
  // Inspect this row only. A location warning does not establish physical stock.
  function refusal(card, rendered) {
    // Active rows are by far the most frequent. Do not rescan every title,
    // price and seller node on each quantity change.
    let text = ""
    if (/indisponível|não|insuficiente|sem\s+estoque|esgotado/iu.test(card.textContent)) {
      text = (rendered ? card.innerText || "" : visibleText(card)).replace(/\s+/g, " ")
    }
    if (
      /não (?:podemos|é possível|conseguimos) (?:te )?(?:enviar|entregar).{0,100}(?:localização|endereço|região|destino|cep)|(?:envio|entrega) indisponível (?:para|no|na)/iu.test(
        text,
      )
    )
      return "delivery"
    if (
      /(?:estoque (?:indisponível|insuficiente)|sem estoque|quantidade (?:selecionada )?indisponível|não (?:há|temos) (?:estoque|unidades) (?:suficiente|disponíve)|não (?:temos|há) (?:essa|esta) quantidade|produto esgotado)/iu.test(
        text,
      )
    )
      return "stock"
    if (!card.querySelector(disabled)) return null
    const buttons = card.querySelectorAll('button,[role="button"],a.ui-pdp-action--primary[href]')
    for (const button of buttons) {
      if (!exposed(button, rendered) || !buyLabel(button)) continue
      if (button.closest(disabled)) return "button"
    }
    return null
  }
  function buyLabel(node) {
    const text = controlText(node)
    const label = node.getAttribute("aria-label")?.trim().replace(/\s+/g, " ")
    const buy = /^comprar agora$/iu
    // The accessible name can include the seller or the product. Prefer the
    // visible action, but reject a conflicting action or a refusal.
    if (!text) return !!label && buy.test(label)
    return (
      buy.test(text) &&
      !/^(?:adicionar ao carrinho|avisar|indisponível|compra indisponível|sem estoque|estoque indisponível)\b/iu.test(
        label || "",
      )
    )
  }
  function buyable(card, rendered, count) {
    if (!count) return null
    let found = false
    for (const button of card.querySelectorAll(
      'button,[role="button"],a.ui-pdp-action--primary[href]',
    )) {
      if (!buyLabel(button) || !exposed(button, rendered)) continue
      if (found || button.closest(disabled)) return null
      if (
        !button.matches('.ui-pdp-action--primary, .andes-button--loud, [data-testid="buy-now"]')
      ) {
        // Only a real, uniquely scoped button with explicit visible wording
        // can replace the primary styling on a seller row.
        if (
          button.tagName !== "BUTTON" ||
          !card.matches?.(".ui-pdp-s-table__row") ||
          button.closest(".ui-pdp-s-table__row") !== card ||
          !controlText(button) ||
          refusal(card, rendered)
        )
          return null
      }
      if (button.tagName === "A") {
        try {
          const href = button.getAttribute("href")?.trim()
          if (!href || href.startsWith("#")) return null
          const link = new URL(href, origin)
          if (link.origin !== origin || link.username || link.password) return null
        } catch {
          return null
        }
      }
      found = true
    }
    if (!found) return null
    // The shared selector can echo any quantity. This button only establishes availability.
    return { low: 1, high: null }
  }
  function fromCard(card, rendered, metadata, selected) {
    const evidence = labels(
      card,
      ".ui-pdp-s-available-quantity__title, .ui-pdp-s-available-quantity__subtitle, .ui-pdp-buybox__quantity__available, .ui-pdp-buybox__quantity__available-quantity, [data-testid='available-quantity']",
      rendered,
    )
    if (metadata?.inventory) evidence.push(metadata.inventory)
    evidence.push(buyable(card, rendered, selected))
    return intersection(evidence)
  }
  // Limit the measurement to the main purchase form. Resolve the listing by
  // its unique seller link or the selected item when that link is absent.
  function primary(product, selectedId) {
    if (
      location.origin !== origin ||
      !location.pathname.replace(/\/$/, "").endsWith("/p/" + product)
    )
      return null
    const results = []
    for (const box of document.querySelectorAll(
      '.ui-pdp-buybox, [data-testid="buy-box-container"]',
    )) {
      if (!visible(box)) continue
      if (box.closest(".ui-pdp-s-table__row")) continue
      const links = new Map()
      let conflict = false
      for (const a of box.querySelectorAll('a[href*="item_id="]')) {
        if (!visible(a)) continue
        try {
          const u = new URL(a.getAttribute("href"), origin)
          if (u.username || u.password) continue
          const path = u.pathname.replace(/\/$/, "")
          if (
            !(u.origin === origin && /^\/(?:loja|pagina)\/[\w-]+$/.test(path)) &&
            !(u.origin === "https://lista.mercadolivre.com.br" && /^\/_CustId_\d+$/.test(path))
          )
            continue
          const ids = u.searchParams.getAll("item_id")
          const store = u.origin + path
          if (
            ids.length !== 1 ||
            !/^MLB\d{1,18}$/.test(ids[0]) ||
            ids[0] === product ||
            u.searchParams.has("variation_id") ||
            (links.has(ids[0]) && links.get(ids[0]) !== store)
          ) {
            conflict = true
            break
          }
          links.set(ids[0], store)
        } catch {
          /* Not a listing link */
        }
      }
      const [id, store] = links.entries().next().value || [selectedId, null]
      if (conflict || !id || links.size > 1 || (selectedId && selectedId !== id)) continue
      const values = labels(
        box,
        '.ui-pdp-buybox__quantity__available, .ui-pdp-buybox__quantity__available-quantity, .ui-pdp-stock-information, [data-testid="available-quantity"], [role="combobox"] span',
        true,
      )
      const value = intersection(values)
      // Even without a quantity label, a visible seller link and a working
      // buy button identify the offer currently featured on the page.
      const buybox = store && buyable(box, true, 1) ? box : null
      if (value || buybox) results.push({ id, store, value, buybox })
    }
    const first = results[0]
    if (!first || results.some((r) => r.id !== first.id || r.store !== first.store)) return null
    const value = intersection(results.map((r) => r.value))
    const buybox = results.find((entry) => entry.buybox)?.buybox || null
    return value || buybox ? { ...first, value, buybox } : null
  }
  function describe(row, main) {
    const exact = typeof row.stock === "string" && /^\d+$/.test(row.stock)
    if (exact)
      return {
        value: row.stock,
        units: Number(row.stock),
        hint: "Estoque confirmado da conta conectada.",
        style: "stockExact",
      }
    const reported =
      integer(row.catalogQuantity) ?? (row.winner ? integer(row.reportedQuantity) : null)
    const active =
      main &&
      !row.ignoreMain &&
      main.id === row.itemId &&
      (!main.store || !row.store || main.store === row.store)
        ? main.value
        : null
    const range = typeof row.stock === "string" && row.stock.match(/^([\d.]+)–([\d.]+)$/)
    const limits = range && {
      low: Number(range[1].replaceAll(".", "")),
      high: Number(range[2].replaceAll(".", "")),
    }
    const evidence = intersection([
      limits,
      reported && { low: reported, high: reported },
      row.publicUnits,
      active,
    ])
    const fallback = {
      value: range ? row.stock : row.inStock ? "≥ 1" : null,
      style: range ? "stockRange" : "stockMuted",
      hint: range
        ? "Faixa de unidades informada pelo Mercado Livre."
        : row.inStock
          ? "Oferta disponível, sem contagem confirmada."
          : "",
    }
    if (!evidence || (!reported && !row.publicUnits && !active)) return fallback
    const { low, high } = evidence
    if (
      low === high &&
      !reported &&
      ![row.publicUnits, active].some((v) => v?.low === v?.high && v?.low === low)
    )
      return fallback
    const fmt = (n) => n.toLocaleString("pt-BR")
    if (high === null)
      return {
        value: "≥ " + fmt(low),
        hint:
          "A oferta indica pelo menos " +
          fmt(low) +
          (low === 1 ? " unidade." : " unidades.") +
          " O total pode ser maior.",
        style: low === 1 ? "stockMuted" : "stockLower",
      }
    if (low !== high)
      return {
        value: fmt(low) + "–" + fmt(high),
        hint: "Faixa disponível para esta oferta.",
        style: "stockRange",
      }
    return {
      value: String(low),
      units: low,
      hint: "Quantidade indicada para esta oferta. Pode variar por destino e horário.",
      style: "stockReported",
    }
  }
  globalThis.BranchOfferStock = {
    primary,
    fromCard,
    inventory,
    describe,
    selection,
    buyable,
    refusal,
  }
})()
