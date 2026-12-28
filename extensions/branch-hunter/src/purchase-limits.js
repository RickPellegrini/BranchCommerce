// Owner pilot. Compare buyer-facing availability in one open dialog.
// An observed ceiling is neither seller inventory nor a reservation.
;(() => {
  const origin = "https://www.mercadolivre.com.br"
  const maxQuantity = 100
  const maxDuration = 180_000
  const spacing = 1250
  const closed = (s) => !s.conflict && s.low + 1 === s.high
  const confirmedRefusal = (s) =>
    !s.conflict &&
    s.refusal === "stock" &&
    s.low + 1 === s.stoppedAt &&
    s.low >= s.min &&
    s.low <= s.max
  const stock = globalThis.BranchOfferStock
  let nextProbeAt = 0
  let blockedUntil = 0
  const blocked = () => Date.now() < blockedUntil
  function pauseOnDenial(res) {
    const retry = res.headers.get("retry-after")
    if (![401, 403, 429].includes(res.status) && !(retry && !res.ok)) return false
    const until =
      retry && /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry || "")
    blockedUntil = Math.max(blockedUntil, Date.now() + 300000, Number.isFinite(until) ? until : 0)
    return true
  }
  function challenge(doc) {
    if (
      !doc.querySelector(
        'form[action*="captcha" i], iframe[src*="captcha" i], input[name="captcha"], [data-testid="challenge"], form[action*="/login" i] input[type="password"]',
      )
    )
      return false
    blockedUntil = Date.now() + 300000
    return true
  }

  function attributes(url) {
    const params = url.searchParams
    const values = params.getAll("attributes")
    if (values.length > 1 || params.has("variation_id")) return null
    return (values[0] || "")
      .split(",")
      .map((v) => v.trim())
      .sort()
      .join(",")
  }

  // ML can put the selected catalog ID in the picker URL instead of the
  // displayed voltage. Never read a neighbour option, recommendation or title.
  function voltageIn(doc) {
    const values = new Set()
    for (const title of doc.querySelectorAll(
      ".ui-pdp-outside_variations__picker .ui-pdp-outside_variations__title",
    )) {
      if (title.closest("[hidden],[aria-hidden=true],.ui-recommendations,.ui-pdp-s-table__row"))
        continue
      const label = title.querySelector(".ui-pdp-outside_variations__title__label")
      if (!/^(voltagem|tensão)\s*:?$/iu.test(label?.textContent.trim() || "")) continue
      const value = title.querySelector(".ui-pdp-outside_variations__title__value")
      const text = value?.textContent.trim() || ""
      if (text) values.add(normalizeVoltage(text))
    }
    return values.size > 1 ? null : [...values][0] || ""
  }
  function normalizeVoltage(value) {
    return value.replace(/^(\d{2,3})\s*v$/iu, "$1V")
  }
  const byCatalog = /^MLB\d+$/i
  function options(value) {
    const pairs = new Map()
    if (!value) return pairs
    if (value.length > 400) return null
    for (const pair of value.split(",")) {
      const match = pair.trim().match(/^([A-Z][A-Z_0-9]{0,55}):([\p{L}\p{N} .+/()_-]{1,100})$/u)
      if (!match || pairs.has(match[1]) || !match[2].trim()) return null
      const literal = match[2].trim()
      pairs.set(match[1], match[1] === "VOLTAGE" ? normalizeVoltage(literal) : literal)
    }
    return pairs
  }
  function serialize(pairs) {
    return [...pairs].map(([key, value]) => key + ":" + value).join(",")
  }
  // The initial request may not yet have a literal. In that case omit the
  // unresolved picker parameters, then require a same-catalog product link.
  // null rejects a comparison; "" is a valid selection without attributes.
  function selectionFor(product, variant) {
    const current = new URL(location.href)
    if (
      current.origin !== origin ||
      !current.pathname.replace(/\/$/, "").endsWith("/p/" + product) ||
      current.searchParams.has("variation_id") ||
      current.searchParams.getAll("attributes").length > 1
    )
      return null
    const selected = options(current.searchParams.get("attributes"))
    const confirmed = options(variant)
    if (!selected || !confirmed) return null
    if ([...confirmed.values()].some((value) => byCatalog.test(value))) return null
    for (const [key, value] of selected) {
      if (byCatalog.test(value)) {
        if (
          key !== "VOLTAGE" ||
          value !== product ||
          current.searchParams.getAll("picker").length !== 1 ||
          current.searchParams.get("picker") !== "true"
        )
          return null
        const displayed = voltageIn(document)
        if (displayed === null) return null
        const literal = displayed || confirmed.get(key)
        if (!literal || !/^(?:\d{2,3}V|bivolt)$/iu.test(literal)) return null
        selected.set(key, literal)
      }
      if (variant !== undefined && confirmed.get(key) !== selected.get(key)) return null
    }
    return serialize(selected)
  }

  // Desktop ML renders both the compact and wide navigation. Compare
  // the destination label locally. Never copy this value into a report.
  function destinationOf(doc) {
    const label = (node) => node?.textContent?.replace(/\s+/g, " ").trim() || ""
    const addresses = new Set(
      [
        ...doc.querySelectorAll(
          "header a.nav-menu-cp .nav-menu-link-cp, header a.nav-header-cp-anchor .nav-menu-link-cp",
        ),
      ]
        .map(label)
        .filter(Boolean),
    )
    if (addresses.size > 1) return null
    return [...addresses][0] || label(doc.querySelector("#nav-global-location-popover-link"))
  }
  function snapshot(doc, page, product, cards) {
    const quantity = stock.selection(doc, page)
    if (
      !quantity ||
      quantity > maxQuantity ||
      page.origin !== origin ||
      !page.pathname.replace(/\/$/, "").endsWith("/p/" + product + "/s")
    )
      return null
    if (doc.querySelector("[aria-busy=true].ui-pdp-s-table")) return null
    const heads = doc.querySelectorAll("a[href]:has(h1.ui-pdp-title)")
    if (heads.length > 1) return null
    let variant = ""
    if (heads.length) {
      const url = new URL(heads[0].getAttribute("href"), origin)
      if (
        url.origin !== origin ||
        url.username ||
        url.password ||
        !url.pathname.replace(/\/$/, "").endsWith("/p/" + product)
      )
        return null
      variant = attributes(url)
      if (variant === null) return null
    }
    const destination = destinationOf(doc)
    if (destination === null) return null
    const count = doc.querySelectorAll(".ui-pdp-s-table__row").length
    // An empty shell, login, truncated response or different UI isn't a negative.
    const empty =
      !count &&
      [
        ...doc.querySelectorAll(
          ".ui-pdp-s-empty, .ui-pdp-s-no-results, .andes-message__text, [role='alert']",
        ),
      ].some(
        (el) =>
          !el.closest(
            '[hidden],[aria-hidden="true"],[inert],[style*="display:none" i],[style*="display: none" i]',
          ) &&
          /(?:no hay|não (?:há|encontramos|temos|existem)).{0,60}(?:ofertas|vendedores|opções de compra|anúncios).{0,80}quantidade/iu.test(
            el.textContent.replace(/\s+/g, " "),
          ),
      )
    if (!cards.size && !empty) return null
    // A missing row is never an upper bound if the result may be capped.
    const limited =
      count >= 10 ||
      count !== cards.size ||
      !!doc.querySelector(
        ".andes-pagination, [rel='next'], [aria-label='Próxima página'], .ui-pdp-s-table__show-more, [data-testid='load-more']",
      ) ||
      [...doc.querySelectorAll("button, a")].some(
        (el) =>
          /^(?:ver|mostrar|carregar) mais (?:ofertas|anúncios|vendedores|opções de compra)$/iu.test(
            el.textContent.trim(),
          ) ||
          (el.closest(".ui-pdp-s-table") &&
            /^(?:ver|mostrar|carregar) mais$/iu.test(el.textContent.trim())),
      )
    return { quantity, variant, destination, empty, limited, cards, path: page.pathname }
  }

  function pause(signal, duration = spacing) {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve()
      const timer = setTimeout(finish, duration)
      function finish() {
        clearTimeout(timer)
        signal.removeEventListener("abort", finish)
        resolve()
      }
      signal.addEventListener("abort", finish, { once: true })
    })
  }

  function create({
    base,
    product,
    rows,
    main,
    readPublic,
    valid,
    signal,
    update,
    observeShipping,
  }) {
    if (
      !base ||
      base.quantity !== 1 ||
      location.origin !== origin ||
      !/^MLB\d{1,18}$/.test(product)
    )
      return null
    const here = new URL(location.href)
    const path = here.pathname.replace(/\/$/, "")
    const root = "/p/" + product
    const selected = selectionFor(product, base.variant)
    if (selected === null) return null
    const states = new Map()
    for (const row of rows) {
      const card = base.cards.get(row.itemId)
      const original = stock.describe(row, main)
      if (
        !card?.canBuy ||
        card.store !== row.store ||
        card.price !== row.price ||
        (card.sellerId && row.sellerId && card.sellerId !== row.sellerId) ||
        row.ignoreMain ||
        !row.store ||
        !row.publicUnits ||
        ["stockExact", "stockReported"].includes(original.style)
      )
        continue
      const range =
        original.style === "stockRange"
          ? original.value.split("–").map((n) => Number(n.replaceAll(".", "")))
          : null
      const primary =
        main?.id === row.itemId && (!main.store || main.store === row.store) ? main.value : null
      const min = Math.max(row.publicUnits.low, primary?.low ?? 1, range?.[0] ?? 1)
      const max = Math.min(
        row.publicUnits.high ?? Infinity,
        primary?.high ?? Infinity,
        range?.[1] ?? Infinity,
      )
      if (min > max) continue
      states.set(row.itemId, {
        min,
        max,
        store: row.store,
        sellerId: row.sellerId,
        price: row.price,
        low: 1,
        high: Infinity,
        stoppedAt: null,
        refusal: null,
        conflict: false,
      })
    }
    if (!states.size) return null

    function describe(row, original) {
      const s = states.get(row.itemId)
      if (
        !s ||
        s.conflict ||
        row.ignoreMain ||
        row.price !== s.price ||
        row.store !== s.store ||
        (s.sellerId && row.sellerId && row.sellerId !== s.sellerId) ||
        ["stockExact", "stockReported"].includes(original.style)
      )
        return original
      // Only neighboring, comparable observations can close a purchase limit.
      if (closed(s))
        return {
          style: "stockChecked",
          units: s.low,
          value: String(s.low),
          hint:
            "Oferta disponível com " +
            s.low +
            " e ausente com " +
            s.high +
            ". Limite de compra observado para este destino. O estoque físico pode ser diferente.",
        }
      if (
        s.reported != null &&
        s.reported >= s.min &&
        s.reported <= s.max &&
        s.reported >= s.low &&
        s.reported < s.high
      )
        return stock.describe({ ...row, publicUnits: { low: s.reported, high: s.reported } }, main)
      if (s.stoppedAt) {
        const why =
          s.refusal === "delivery"
            ? "Entrega indisponível neste destino"
            : s.refusal === "stock"
              ? "Estoque indisponível"
              : "Compra desativada"
        const hint = why + " com " + s.stoppedAt + " un. Isso não confirma o estoque físico."
        if (s.low + 1 !== s.stoppedAt) return { ...original, hint }
        if (confirmedRefusal(s))
          return {
            value: String(s.low),
            style: "stockChecked",
            units: s.low,
            hint: "Limite de compra observado. " + hint,
          }
        return {
          style: "purchaseCeiling",
          value: String(s.low),
          hint: "Compra disponível até " + s.low + " un. " + hint,
        }
      }
      // The selector belongs to the page. Its value can change even when ML
      // returns the same unfiltered rows. Never publish a probe as a per-item
      // minimum, including an interrupted check or an unchanged list at 100.
      return original
    }
    function apply(batch) {
      const q = batch.quantity
      const matched = new Set()
      let changed = false
      let comparable = !batch.limited
      for (const card of batch.cards.values()) {
        const former = base.cards.get(card.itemId)
        if (!former) continue
        const s = states.get(card.itemId)
        const seller = s?.sellerId || former.sellerId
        if (
          former.price !== card.price ||
          former.store !== card.store ||
          card.ignoreMain ||
          (seller && card.sellerId && seller !== card.sellerId)
        ) {
          // Never use another seller, price or variation as a match.
          changed = true
          comparable = false
          continue
        }
        // A stock refusal belongs to this offer. A delivery warning or
        // disabled button may disappear at a later quantity on the same page.
        if (s?.refusal === "stock") continue
        const refusal = card.refusal || (card.deliveryBlocked ? "delivery" : null)
        if (refusal || !card.canBuy || !card.publicUnits) {
          if (s && refusal && !s.stoppedAt && q > s.low && !closed(s)) {
            s.stoppedAt = q
            s.refusal = refusal
          }
          if (!refusal) comparable = false
          continue
        }
        if (s?.stoppedAt) {
          s.stoppedAt = null
          s.refusal = null
        }
        matched.add(card.itemId)
      }
      if (!matched.size && !batch.empty) comparable = false
      // An empty page shared by multiple live offers cannot attribute a limit to each seller.
      if (
        batch.empty &&
        [...states.values()].filter(
          (s) => !s.conflict && !s.stoppedAt && !closed(s) && s.low === q - 1,
        ).length > 1
      )
        comparable = false
      for (const [id, s] of states) {
        if (s.conflict || s.stoppedAt) continue
        if (matched.has(id)) {
          // A later card can include an explicit count absent from the
          // initial page. Require more than the selected quantity because
          // the selector can intersect a reported range at its upper edge.
          const units = batch.cards.get(id).publicUnits
          if (Number.isSafeInteger(units.low) && units.low > q && units.low === units.high)
            s.reported = s.reported === undefined || s.reported === units.low ? units.low : null
          s.low = Math.max(s.low, q)
        } else if (comparable && !batch.cards.has(id) && q < s.high) {
          s.high = q
        }
        if (s.low >= s.high || s.high <= s.min || s.low > s.max) s.conflict = true
      }
      // Reuse only confirmed matches. Optional enrichment cannot cancel a
      // quantity check, change its bounds or cause another marketplace request.
      if (observeShipping && matched.size) {
        try {
          observeShipping([...matched].map((id) => batch.cards.get(id)))
        } catch {
          /* Stock results remain independent of shipping labels. */
        }
      }
      return changed
    }

    async function run() {
      if (blocked()) {
        update("Consulta pausada pelo Mercado Livre")
        return
      }
      const stop = new AbortController()
      const abort = () => stop.abort()
      let timeout
      let note = "Conferência parcial"
      let changedOffers = false
      const active = AbortSignal.any([stop.signal, signal])
      const current = () => !active.aborted && location.href === here.href && valid()
      // Keep the same dialog, observations, request count and deadline. A
      // backgrounded tab may finish its one in-flight response but must not
      // issue another request or apply that response before revalidation.
      function waitForTab() {
        if (active.aborted || !document.addEventListener) return
        update("Conferência pausada · volte para esta aba")
        return new Promise((resolve) => {
          function resume() {
            if (document.hidden && !active.aborted) return
            document.removeEventListener("visibilitychange", resume)
            active.removeEventListener("abort", resume)
            resolve()
          }
          document.addEventListener("visibilitychange", resume)
          active.addEventListener("abort", resume, { once: true })
          resume()
        })
      }
      globalThis.addEventListener?.("pagehide", abort, { once: true })
      try {
        if (!current()) return
        if (blocked()) {
          note = "Consulta pausada pelo Mercado Livre"
          return
        }
        const deadline = Date.now() + maxDuration
        const expire = () => {
          note = "Tempo esgotado · conferência parcial"
          abort()
        }
        timeout = setTimeout(expire, maxDuration)
        function ready() {
          if (Date.now() >= deadline) expire()
          return !document.hidden && current()
        }
        // Include network and parsing time in the gap between request starts.
        // A slow response never creates a backlog or overlaps another check.
        let earliestStart = Date.now() + spacing
        // The first list already verified one unit. Share every subsequent
        // quantity across offers, even if one of them advertises a high minimum.
        for (let quantity = 2; quantity <= maxQuantity && current(); quantity++) {
          const progress = "Conferindo estoque · " + quantity + " un."
          update(progress, quantity)
          const wait = earliestStart - Date.now()
          if (wait > 0) await pause(active, wait)
          if (document.hidden) {
            await waitForTab()
            if (ready()) update(progress, quantity)
          }
          if (!ready()) break
          if (blocked()) {
            note = "Consulta pausada pelo Mercado Livre"
            break
          }
          const url = new URL(base.path === root + "/s" ? path + "/s" : base.path, origin)
          if (url.origin !== origin || !url.pathname.replace(/\/$/, "").endsWith(root + "/s")) break
          url.searchParams.set("quantity", String(quantity))
          if (selected) url.searchParams.set("attributes", selected)
          earliestStart = Date.now() + spacing
          nextProbeAt = earliestStart
          const res = await fetch(url.href, {
            method: "GET",
            mode: "same-origin",
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.any([active, AbortSignal.timeout(5500)]),
          })
          if (pauseOnDenial(res) || blocked()) {
            note = "Consulta pausada pelo Mercado Livre"
            break
          }
          if (!current()) break
          if (
            !res.ok ||
            res.redirected ||
            !res.headers.get("content-type")?.includes("text/html")
          ) {
            note = res.ok
              ? "Resposta do ML fora do formato esperado"
              : "Consulta interrompida · HTTP " + res.status
            break
          }
          const target = new URL(res.url)
          if (target.href !== url.href) {
            note = "O ML retornou outra página de ofertas"
            break
          }
          const html = await res.text()
          if (document.hidden) await waitForTab()
          if (!ready()) break
          if (!html || html.length > 5000000) {
            note = "Não foi possível ler a lista de ofertas"
            break
          }
          const template = document.createElement("template")
          template.innerHTML = html
          const doc = template.content
          if (challenge(doc)) {
            note = "Consulta pausada pelo Mercado Livre"
            break
          }
          if (stock.selection(doc, target) !== quantity) {
            note = "Quantidade não confirmada pelo ML"
            break
          }
          const cards = readPublic(doc, product, target)
          const batch = snapshot(doc, target, product, cards)
          if (!batch) {
            note = "O ML não confirmou a lista para " + quantity + " un."
            break
          }
          if (batch.variant !== base.variant || batch.destination !== base.destination) {
            states.clear()
            note = "Variação ou destino mudou"
            observeShipping?.(
              null,
              batch.variant !== base.variant ? "batch_variant" : "batch_destination",
            )
            break
          }
          if (apply(batch)) changedOffers = true
          // The scan belongs to the catalog, never to the last accepting
          // seller. Even a fully blocked or partial page can be followed by
          // usable offers. Only report completion after validating page 100.
          if (quantity === maxQuantity) {
            const offers = [...states.values()]
            const complete = offers.every((s) => closed(s) || confirmedRefusal(s))
            const limited = offers.some((s) => s.refusal === "delivery")
            note = "Conferência de 1 a " + maxQuantity + " concluída"
            if (complete) note += " · Limites de compra conferidos"
            else if (limited) note += " · entrega limitada para algumas quantidades"
            else if (changedOffers) note += " · Ofertas ou preços mudaram · dados parciais"
            else note += " · nem todos os limites foram confirmados"
          }
        }
      } catch (error) {
        if (!active.aborted) {
          note =
            error?.name === "TimeoutError"
              ? "O ML demorou para responder"
              : "Falha ao consultar a lista de ofertas"
        }
      } finally {
        clearTimeout(timeout)
        globalThis.removeEventListener?.("pagehide", abort)
        if (!signal.aborted && valid()) update(note)
      }
    }
    return { run, describe }
  }
  globalThis.BranchPurchaseLimits = {
    snapshot,
    selectionFor,
    // Only the minimum gap after a request survives a normal close. No observations do.
    async waitForFirst(signal) {
      const remaining = nextProbeAt - Date.now()
      if (remaining > 0) await pause(signal, remaining)
      if (!signal.aborted && !blocked()) nextProbeAt = Date.now() + spacing
    },
    create,
    blocked,
    pauseOnDenial,
    challenge,
    destinationOf,
  }
})()
