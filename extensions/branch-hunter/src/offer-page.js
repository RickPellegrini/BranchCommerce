// Read a single selected offer, never widgets for other sellers or related products.
// Keep these checks independent of the quantity comparison and of the calculator.
;(() => {
  const origin = "https://www.mercadolivre.com.br"
  // At 1.35 s between starts, 50 sequential checks need at least 67.5 s.
  // Keep the re-open cooldown separate from the lifetime of an active scan.
  const maxRequests = 50
  const scanTimeoutMs = 180_000
  const spacingMs = 1_350
  const cooldownMs = 30_000
  const pageLimit = 4_000_000
  const totalLimit = 120_000_000
  const excluded =
    '[hidden], [inert], [aria-hidden="true"], [style*="display:none" i], [style*="display: none" i], .ui-pdp-other-sellers-item__buybox, .ui-pdp-other-sellers, .ui-pdp-other-sellers-item, .ui-pdp-s-table__row, .ui-recommendations, .ui-pdp-recommendations-row'
  let nextRun = 0

  // Diagnostics must never change the outcome of a check, leak the original
  // markup, or pass along an unvalidated identifier from a seller link.
  function note(trace, itemId, code) {
    if (
      !trace ||
      (itemId !== null && (typeof itemId !== "string" || !/^MLB\d{1,18}$/.test(itemId)))
    )
      return
    try {
      trace(itemId, code)
    } catch {
      // The observer is optional.
    }
  }

  function listingLink(doc, product, variant) {
    const current = new URL(location.href)
    if (current.origin !== origin || !current.pathname.replace(/\/$/, "").endsWith("/p/" + product))
      return null
    if (
      current.searchParams.has("variation_id") ||
      current.searchParams.getAll("attributes").length > 1
    )
      return null
    const targets = new Map()
    for (const a of doc.querySelectorAll("a[href]")) {
      if (
        (!a.querySelector("h1.ui-pdp-title") && !/^ver\s+produto$/iu.test(a.textContent.trim())) ||
        a.closest(excluded)
      )
        continue
      const url = new URL(a.getAttribute("href"), origin)
      if (
        url.origin !== origin ||
        url.username ||
        url.password ||
        !url.pathname.replace(/\/$/, "").endsWith("/p/" + product)
      )
        continue
      if (url.searchParams.has("variation_id") || url.searchParams.getAll("attributes").length > 1)
        continue
      const option = url.searchParams.get("attributes") || ""
      const selected = current.searchParams.get("attributes")
      if (variant && option.split(",").sort().join(",") !== variant) continue
      if (selected && option.split(",").sort().join(",") !== selected.split(",").sort().join(","))
        continue
      // Do not propagate referral, session or navigation parameters.
      const dest = new URL(url.pathname, origin)
      if (dest.origin !== origin) continue
      if (option) dest.searchParams.set("attributes", option)
      const key = option.split(",").sort().join(",")
      if (!targets.has(key) || dest.pathname === current.pathname) targets.set(key, dest.href)
    }
    return targets.size === 1 ? [...targets.values()][0] : null
  }
  const normalized = (node) => node.textContent.replace(/\s+/g, " ").trim().toLowerCase()
  function priceEvidence(doc, price) {
    const sections = [...doc.querySelectorAll(".ui-pdp-price")].filter((n) => !n.closest(excluded))
    if (sections.length !== 1) return { reason: "page_price_section" }
    const section = sections[0]
    const amounts =
      ".andes-money-amount.ui-pdp-price__part, .ui-pdp-price__second-line .andes-money-amount"
    const skipped =
      excluded +
      ",del,s,.andes-money-amount--previous,.ui-pdp-price__original-value,.ui-pdp-price__installments"
    const read = (amount) => {
      // ML uses aria-hidden on the digits inside a labelled, visible amount.
      if (
        amount.closest(skipped) ||
        amount.querySelector(
          '[hidden],[inert],[style*="display:none" i],[style*="display: none" i]',
        )
      )
        return null
      const currency = amount.querySelectorAll(".andes-money-amount__currency-symbol")
      const fraction = amount.querySelectorAll(".andes-money-amount__fraction")
      const decimals = amount.querySelectorAll(".andes-money-amount__cents")
      if (
        currency.length !== 1 ||
        currency[0].textContent.trim() !== "R$" ||
        fraction.length !== 1 ||
        decimals.length > 1
      )
        return null
      const whole = fraction[0].textContent.trim()
      const cents = decimals[0]?.textContent.trim() ?? "00"
      if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(whole) || !/^\d{2}$/.test(cents)) return null
      const value = Number(whole.replaceAll(".", "") + cents)
      return Number.isSafeInteger(value) && value > 0 ? value : null
    }
    const target = Math.round(price * 100)
    let hasTotal = false
    for (const amount of section.querySelectorAll(amounts)) {
      if (amount.closest(".ui-pdp-price__subtitles")) continue
      const value = read(amount)
      if (value === target) return { source: "page_primary" }
      if (value !== null) hasTotal = true
    }
    // Only an explicitly priced alternative. The second amount of a payment
    // plan is the installment. Never include it in the totals we compare.
    for (const block of section.querySelectorAll(".ui-pdp-price__subtitles")) {
      const prices = block.querySelectorAll(".andes-money-amount")
      if (!prices.length || prices.length > 2 || block.closest(skipped)) continue
      const value = read(prices[0])
      if (value === null) continue
      const text = normalized(block)
      const prefix = "ou " + normalized(prices[0]) + " em "
      if (!text.startsWith(prefix)) continue
      const tail = text.slice(prefix.length)
      let source
      if (prices.length === 1 && /^outros meios(?: de pagamento)?$/.test(tail)) {
        source = "page_alternate"
      } else if (prices.length === 2 && read(prices[1]) !== null) {
        const plan = tail.match(/^[1-9]\d?\s*x\s+(.+)$/)
        const part = normalized(prices[1])
        if (
          plan &&
          plan[1].startsWith(part) &&
          /^(?: (?:sem|com) juros)?(?: com cartão(?: de crédito)?(?: mercado pago)?)?$/.test(
            plan[1].slice(part.length),
          )
        )
          source = "page_plan"
      }
      if (!source) continue
      if (value === target) return { source }
      hasTotal = true
    }
    return { reason: hasTotal ? "page_price_different" : "page_price_missing" }
  }
  // The buy box may link to a seller profile while the seller card links
  // to a shared brand storefront. matchBox also requires an independent
  // item reference, matching price and destination for either profile.
  function profileName(link, profile) {
    // Check the original path as well. URL normalizes away dot segments.
    if (!/^(?:https:)?\/\/[^/?#\\\s]+\/[^/?#\\\s]+\/?$/i.test(link.getAttribute("href")))
      return null
    try {
      const slug = decodeURIComponent(
        profile.pathname.slice(1).replace(/\/$/, "").replaceAll("+", " "),
      ).toLowerCase()
      return /^[\p{L}\p{N}._ -]{1,96}$/u.test(slug) && slug === normalized(link) ? slug : null
    } catch {
      return null
    }
  }
  function accountLink(doc, row, link, profile, trace) {
    if (profile.username || profile.password || profile.search || profile.hash) return null
    const headers = [
      ...doc.querySelectorAll(".ui-seller-data .ui-seller-data-header__main-info a[href]"),
    ].filter((n) => !n.closest(excluded))
    if (headers.length !== 1 || !normalized(link)) return null
    const url = new URL(headers[0].getAttribute("href"), origin)
    const fragment = new URLSearchParams(url.hash.slice(1))
    if (
      url.origin + url.pathname.replace(/\/$/, "") !== row.store ||
      url.searchParams.get("item_id") !== row.itemId ||
      url.searchParams.getAll("item_id").length !== 1 ||
      fragment.has("item_id") ||
      fragment.has("seller_id") ||
      fragment.has("official_store_id")
    )
      return null
    const storefront = row.officialStoreId && row.store.startsWith(origin + "/loja/")
    const sellerPage =
      row.store.startsWith(origin + "/pagina/") && /^[1-9]\d{0,17}$/.test(row.sellerId)
    const name = profileName(link, profile)
    if (
      !name ||
      (storefront || sellerPage
        ? name !== row.nickname?.trim().replace(/\s+/g, " ").toLowerCase()
        : normalized(headers[0]) !== "vendido por " + name)
    ) {
      note(trace, row.itemId, "page_profile_name")
      return null
    }
    if (storefront || sellerPage) {
      const key = storefront ? "official_store_id" : "seller_id"
      if (
        url.searchParams.getAll(key).length !== 1 ||
        url.searchParams.get(key) !== (storefront ? row.officialStoreId : row.sellerId)
      )
        return null
    } else if (
      !/^[1-9]\d{0,17}$/.test(row.sellerId) ||
      row.store !== "https://lista.mercadolivre.com.br/_CustId_" + row.sellerId ||
      url.searchParams.get("seller_id") !== row.sellerId ||
      url.searchParams.getAll("seller_id").length !== 1
    )
      return null
    return url
  }
  function matchBox(doc, row, base, trace) {
    const reject = (code) => {
      note(trace, row.itemId, code)
      return null
    }
    const destination = globalThis.BranchPurchaseLimits.destinationOf(doc)
    if (destination !== base.destination) return reject("page_destination")
    const visibleBoxes = (selector) =>
      [...doc.querySelectorAll(selector)].filter((b) => !b.closest(excluded))
    let boxes = visibleBoxes(".ui-pdp-buybox")
    if (!boxes.length) boxes = visibleBoxes('[data-testid="buy-box-container"]')
    if (boxes.length !== 1) return reject("page_box")
    const box = boxes[0]
    if (!globalThis.BranchOfferStock.buyable(box, doc === document, 1)) return reject("page_buy")
    let sellers = [...box.querySelectorAll("a.ui-pdp-seller-summary__link")].filter(
      (n) => !n.closest(excluded),
    )
    if (!sellers.length)
      sellers = [...box.querySelectorAll('a[href*="item_id="]')].filter((n) => {
        if (n.closest(excluded)) return false
        const u = new URL(n.getAttribute("href"), origin)
        return u.origin + u.pathname.replace(/\/$/, "") === row.store
      })
    if (sellers.length !== 1 || !sellers[0].getAttribute("href")) return reject("page_store_link")
    let seller = new URL(sellers[0].getAttribute("href"), origin)
    const viaProfile = seller.origin === "https://perfil.mercadolivre.com.br"
    if (viaProfile) {
      const card = base.cards.get(row.itemId)
      seller =
        card &&
        card.store === row.store &&
        accountLink(
          doc,
          { ...card, sellerId: row.sellerId ?? card.sellerId },
          sellers[0],
          seller,
          trace,
        )
      if (!seller) return reject("page_profile_missing")
      note(trace, row.itemId, "page_profile")
    }
    if (
      seller.username ||
      seller.password ||
      seller.origin + seller.pathname.replace(/\/$/, "") !== row.store
    )
      return reject("page_store")
    const fragment = new URLSearchParams(seller.hash.slice(1))
    if (
      seller.searchParams.has("variation_id") ||
      seller.searchParams.has("pdp_filters") ||
      fragment.has("variation_id") ||
      fragment.has("pdp_filters")
    )
      return reject("page_variant")
    const sellerIds = [...seller.searchParams.getAll("seller_id"), ...fragment.getAll("seller_id")]
    if (
      sellerIds.length > 1 ||
      (sellerIds.length &&
        (!/^[1-9]\d{0,17}$/.test(sellerIds[0]) || (row.sellerId && sellerIds[0] !== row.sellerId)))
    )
      return reject("page_seller")
    // When the link comes from outside the buy box, also require an
    // independent item reference on the selected product or payment link.
    const ids = new Set(
      viaProfile ? [] : [...seller.searchParams.getAll("item_id"), ...fragment.getAll("item_id")],
    )
    for (const input of box.querySelectorAll('input[name="item_id"]')) {
      if (!input.closest(excluded)) ids.add(input.getAttribute("value"))
    }
    // A requested filter alone is not evidence. Check links rendered by the
    // marketplace for the selected listing, including stores with two equal prices.
    for (const a of doc.querySelectorAll('a[href*="/noindex/services/"]')) {
      if (a.closest(excluded)) continue
      const url = new URL(a.getAttribute("href"), origin)
      const item = url.pathname.match(/^\/noindex\/services\/(MLB\d{1,18})\/payments\/?$/)
      if (url.origin === "https://produto.mercadolivre.com.br" && item) ids.add(item[1])
    }
    for (const a of box.querySelectorAll('a[href*="/noindex/freeReturn/"]')) {
      if (a.closest(excluded)) continue
      const url = new URL(a.getAttribute("href"), origin)
      if (
        url.origin === "https://produto.mercadolivre.com.br" &&
        url.pathname.startsWith("/noindex/freeReturn/")
      )
        for (const id of url.searchParams.getAll("itemId")) ids.add(id)
    }
    if (ids.size !== 1 || !ids.has(row.itemId))
      return reject(ids.size ? "page_item" : "page_item_missing")
    note(trace, row.itemId, "page_identity")
    const evidence = priceEvidence(doc, row.price)
    if (!evidence.source) {
      note(trace, row.itemId, evidence.reason)
      return reject("page_price")
    }
    note(trace, row.itemId, evidence.source)
    return {
      box,
      row: sellerIds.length && !row.sellerId ? { ...row, sellerId: sellerIds[0] } : row,
    }
  }
  // Reuse the page already open if the selected seller, listing and price
  // can be identified independently of the requested item filter.
  function currentOffer(base, selected, apiRows, trace) {
    if (!base?.link || !document.querySelector(".ui-pdp-buybox, [data-testid='buy-box-container']"))
      return null
    for (const row of base.cards.values()) {
      if (
        (selected && selected !== row.itemId) ||
        row.ignoreShipping ||
        !row.canBuy ||
        row.deliveryBlocked
      )
        continue
      const api = apiRows?.get(row.itemId)
      if (api && (api.price !== row.price || (row.sellerId && row.sellerId !== api.sellerId)))
        continue
      const match = matchBox(document, api ? { ...row, sellerId: api.sellerId } : row, base)
      if (match) {
        note(trace, row.itemId, "page_current")
        return match
      }
    }
    return null
  }
  function wait(signal, delay) {
    return new Promise((resolve) => {
      function done() {
        clearTimeout(timer)
        signal.removeEventListener("abort", done)
        resolve()
      }
      const timer = setTimeout(done, delay)
      signal.addEventListener("abort", done, { once: true })
    })
  }
  async function scan({
    base,
    rows,
    signal,
    valid,
    read,
    apply,
    busy,
    needed,
    checked,
    trace,
    reuse,
    product,
    organizationId,
    progress,
  }) {
    const limits = globalThis.BranchPurchaseLimits
    if (!limits) return note(trace, null, "page_unavailable")
    if (limits.blocked()) return note(trace, null, "page_denied")
    if (!base?.link || base.quantity !== 1) return note(trace, null, "page_unavailable")
    if (!valid()) return note(trace, null, "page_cancel")
    const todo = []
    const reused = []
    const context = {
      product,
      organizationId,
      link: base.link,
      variant: base.variant,
      destination: base.destination,
    }
    // A carrier badge alone doesn't answer whether Flex is also active.
    // Unknown services still take priority within the existing request budget.
    const priority = (row) => (row.logistics ? 1 : 0)
    for (const row of [...rows].sort((a, b) => priority(a) - priority(b))) {
      const original = base.cards.get(row.itemId)
      // Validate even when the new listing already has a service. A newer
      // conflicting signal must evict a prior result for subsequent opens.
      const recent = reuse?.get(context, row)
      if (
        !original?.canBuy ||
        original.ignoreShipping ||
        row.ignoreMain ||
        original.deliveryBlocked
      ) {
        note(trace, row.itemId, "page_skip")
      } else if (
        row.logistics &&
        row.logistics !== "self_service" &&
        row.logistics !== "me2" &&
        (row.flexActive != null || row.logistics === "me1" || row.logistics === "custom")
      ) {
        note(trace, row.itemId, "page_known")
      } else if (row.price !== original.price) {
        note(trace, row.itemId, "page_price")
      } else if (row.store !== original.store) {
        note(trace, row.itemId, "page_store")
      } else if (!needed(row)) {
        note(trace, row.itemId, "page_known")
      } else {
        // Cached shipping must not replace a fresher, conflicting signal.
        if (
          recent &&
          !row.unclearMode &&
          !row.flexConflict &&
          !(row.logistics && recent.logistics && row.logistics !== recent.logistics) &&
          !(row.flexActive === false && recent.flexActive === true)
        ) {
          note(trace, row.itemId, "page_reused")
          reused.push({ ...row, ...recent, individual: true, reused: true })
        } else todo.push(row)
      }
    }
    if (reused.length && valid()) apply(reused)
    if (!valid()) return
    let requests = 0,
      skipped = 0,
      interrupted = false
    function notify(state) {
      progress?.({
        state,
        requests,
        total: Math.min(maxRequests, todo.length - skipped),
        reused: reused.length,
      })
    }
    if (!todo.length) return notify("done")
    const stop = new AbortController()
    const cancel = () => stop.abort()
    const start = location.href
    const end = Date.now() + scanTimeoutMs
    const budget = AbortSignal.timeout(scanTimeoutMs)
    const active = AbortSignal.any([signal, stop.signal, budget])
    let reason = "page_cancel"
    function waitVisible() {
      if (!document.addEventListener || active.aborted || !document.hidden) return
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
    const current = () => {
      if (Date.now() >= end) {
        reason = "page_limit"
        return false
      }
      if (active.aborted || document.hidden) {
        if (document.hidden || stop.signal.aborted) reason = "page_hidden"
        else if (budget.aborted) reason = "page_limit"
        return false
      }
      if (limits.blocked()) {
        reason = "page_denied"
        return false
      }
      return location.href === start && valid()
    }
    const interrupt = (index, code = reason) => {
      interrupted = true
      note(trace, null, code)
      note(trace, todo[index].itemId, code)
      // Unvisited listings did not individually produce this response.
      for (let i = index + 1; i < todo.length; i++) note(trace, todo[i].itemId, "page_skip")
    }
    // Count decompressed UTF-8 bytes, including chunks from skipped or timed-out pages.
    let left = totalLimit
    async function readBody(response, requestSignal) {
      const reader = response.body?.getReader()
      if (!reader) return { reason: "page_response" }
      const cancelRead = () => {
        void reader.cancel().catch(() => {})
      }
      let complete = false
      requestSignal.addEventListener("abort", cancelRead, { once: true })
      try {
        // Content-Length may describe compressed data or be absent. Always bound the stream.
        const declared = Number(response.headers.get("content-length"))
        if (!response.headers.get("content-encoding")) {
          if (declared > pageLimit) return { reason: "page_size_single" }
          if (declared > left) return { reason: "page_size_total" }
        }
        const decoder = new TextDecoder()
        let bytes = 0
        let html = ""
        for (;;) {
          requestSignal.throwIfAborted()
          const { done, value } = await reader.read()
          requestSignal.throwIfAborted()
          if (done) {
            complete = true
            return { html: html + decoder.decode() }
          }
          bytes += value.byteLength
          left -= value.byteLength
          if (left < 0) return { reason: "page_size_total" }
          if (bytes > pageLimit) return { reason: "page_size_single" }
          html += decoder.decode(value, { stream: true })
        }
      } finally {
        requestSignal.removeEventListener("abort", cancelRead)
        if (!complete && !requestSignal.aborted) cancelRead()
        reader.releaseLock()
      }
    }
    globalThis.addEventListener?.("pagehide", cancel)
    busy(true)
    try {
      // A reopened dialog may use fresh results immediately. Only missing
      // pages need to wait for the original cooldown before resuming.
      let next = Math.max(Date.now() + spacingMs, nextRun)
      if (nextRun > Date.now()) note(trace, null, "page_cooldown")
      for (const [index, row] of todo.entries()) {
        if (document.hidden) await waitVisible()
        if (!current()) return interrupt(index)
        if (left < 1) return interrupt(index, "page_size_total")
        if (!needed(row)) {
          note(trace, row.itemId, "page_known")
          skipped++
          continue
        }
        // An already checked tab or a result arriving during the wait costs
        // no HTTP request. Even failed requests count against this budget.
        if (requests >= maxRequests) {
          note(trace, row.itemId, "page_cap")
          continue
        }
        notify(!requests && nextRun > Date.now() ? "cooldown" : "running")
        await wait(active, Math.max(0, next - Date.now()))
        if (document.hidden) await waitVisible()
        if (!current()) return interrupt(index)
        if (!needed(row)) {
          note(trace, row.itemId, "page_known")
          skipped++
          continue
        }
        const url = new URL(base.link)
        if (url.origin !== origin || !/^MLB\d{1,18}$/.test(row.itemId))
          return interrupt(index, "page_unavailable")
        url.searchParams.set("pdp_filters", "item_id:" + row.itemId)
        nextRun = Date.now() + cooldownMs
        next = Date.now() + spacingMs
        const deadline = AbortSignal.timeout(5000)
        const requestSignal = AbortSignal.any([active, deadline])
        if (!requests) notify("running")
        let result
        let html
        try {
          note(trace, row.itemId, "page_request")
          requests++
          result = await fetch(url.href, {
            method: "GET",
            mode: "same-origin",
            cache: "no-store",
            redirect: "error",
            signal: requestSignal,
          })
          if (limits.pauseOnDenial(result)) return interrupt(index, "page_denied")
          if (!document.hidden && !current()) return interrupt(index)
          if (result.redirected || result.url !== url.href) return interrupt(index, "page_redirect")
          if (result.status === 404 || result.status === 410) {
            note(trace, row.itemId, "page_missing")
            continue
          }
          if (!result.ok || !result.headers.get("content-type")?.includes("text/html"))
            return interrupt(index, "page_response")
          const body = await readBody(result, requestSignal)
          if (document.hidden) await waitVisible()
          if (!current()) return interrupt(index)
          if (body.reason === "page_size_single") {
            note(trace, row.itemId, body.reason)
            continue
          }
          if (body.reason) return interrupt(index, body.reason)
          html = body.html
        } catch (error) {
          if (document.hidden) await waitVisible()
          if (!current()) return interrupt(index)
          if (deadline.aborted || error?.name === "TimeoutError") {
            note(trace, row.itemId, "page_timeout")
            continue
          }
          return interrupt(index, "page_network")
        }
        if (!current()) return interrupt(index)
        note(trace, row.itemId, "page_read")
        const template = document.createElement("template")
        template.innerHTML = html
        const doc = template.content
        if (limits.challenge(doc)) return interrupt(index, "page_challenge")
        let service, match
        try {
          match = matchBox(doc, row, base, trace)
          if (!match) {
            checked(row, false)
            continue
          }
          note(trace, row.itemId, "page_match")
          service = read(doc, match.box, match.row)
        } catch {
          note(trace, row.itemId, "page_parse")
          continue
        }
        if (current()) checked(match.row, true)
        if (!current()) return interrupt(index)
        const hasSignal = service?.logistics || service?.me2 || service?.flexActive != null
        if (service?.unclearMode) note(trace, row.itemId, "page_conflict")
        if (hasSignal) note(trace, row.itemId, "page_signal")
        if (hasSignal || service?.unclearMode || service?.flexConflict) {
          if (
            hasSignal &&
            !row.unclearMode &&
            !row.flexConflict &&
            !(row.logistics && service.logistics && row.logistics !== service.logistics) &&
            !(row.flexActive === false && service.flexActive === true)
          )
            reuse?.set(context, row, service)
          apply([{ ...match.row, ...service, individual: true }])
        } else note(trace, row.itemId, "page_no_signal")
      }
    } finally {
      globalThis.removeEventListener?.("pagehide", cancel)
      busy(false)
      if (!signal.aborted && valid()) notify(interrupted ? "interrupted" : "done")
    }
  }
  globalThis.BranchOfferPage = {
    listingLink,
    scan,
    currentOffer,
    hasDisplayedTotal: (doc, value) => Boolean(priceEvidence(doc, value).source),
  }
})()
