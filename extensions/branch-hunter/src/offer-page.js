// Read a single selected offer, never widgets for other sellers or related products.
// Keep these checks independent of the quantity comparison and of the calculator.
;(() => {
  const origin = "https://www.mercadolivre.com.br"
  const excluded =
    '[hidden], [inert], [aria-hidden="true"], [style*="display:none" i], [style*="display: none" i], .ui-pdp-other-sellers-item__buybox, .ui-pdp-other-sellers, .ui-pdp-s-table__row, .ui-recommendations'
  let nextRun = 0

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
  function matchesPrice(doc, price) {
    // The Mercado Pago discount may precede the regular price in the same block.
    const section = doc.querySelector(".ui-pdp-price")
    if (!section || section.closest(excluded)) return false
    for (const amount of section.querySelectorAll(".andes-money-amount.ui-pdp-price__part")) {
      if (
        amount.closest(
          excluded +
            ",del,s,.andes-money-amount--previous,.ui-pdp-price__subtitles,.ui-pdp-price__installments",
        )
      )
        continue
      if (amount.querySelector(".andes-money-amount__currency-symbol")?.textContent.trim() !== "R$")
        continue
      const whole = amount.querySelector(".andes-money-amount__fraction")?.textContent.trim()
      const cents = amount.querySelector(".andes-money-amount__cents")?.textContent.trim() ?? "00"
      if (
        whole &&
        /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(whole) &&
        /^\d{2}$/.test(cents) &&
        Number(whole.replaceAll(".", "") + cents) === Math.round(price * 100)
      )
        return true
    }
    return false
  }
  function matchBox(doc, row, base) {
    const destination =
      doc
        .querySelector("#nav-global-location-popover-link")
        ?.textContent.replace(/\s+/g, " ")
        .trim() || ""
    if (destination !== base.destination) return null
    const visibleBoxes = (selector) =>
      [...doc.querySelectorAll(selector)].filter((b) => !b.closest(excluded))
    let boxes = visibleBoxes(".ui-pdp-buybox")
    if (!boxes.length) boxes = visibleBoxes('[data-testid="buy-box-container"]')
    if (boxes.length !== 1 || !matchesPrice(doc, row.price)) return null
    const box = boxes[0]
    if (!globalThis.BranchOfferStock.buyable(box, doc === document, 1)) return null
    let sellers = [...box.querySelectorAll("a.ui-pdp-seller-summary__link")].filter(
      (n) => !n.closest(excluded),
    )
    if (!sellers.length)
      sellers = [...box.querySelectorAll('a[href*="item_id="]')].filter((n) => {
        if (n.closest(excluded)) return false
        const u = new URL(n.getAttribute("href"), origin)
        return u.origin + u.pathname.replace(/\/$/, "") === row.store
      })
    if (sellers.length !== 1 || !sellers[0].getAttribute("href")) return null
    const seller = new URL(sellers[0].getAttribute("href"), origin)
    if (
      seller.username ||
      seller.password ||
      seller.origin + seller.pathname.replace(/\/$/, "") !== row.store ||
      seller.searchParams.has("variation_id") ||
      seller.searchParams.has("pdp_filters")
    )
      return null
    if (row.sellerId && seller.searchParams.getAll("seller_id").some((id) => id !== row.sellerId))
      return null
    const ids = new Set(seller.searchParams.getAll("item_id"))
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
    return ids.size === 1 && ids.has(row.itemId) ? box : null
  }
  // Reuse the page already open if the selected seller, listing and price
  // can be identified independently of the requested item filter.
  function currentOffer(base, selected) {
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
      const box = matchBox(document, row, base)
      if (box) return { row, box }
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
  async function scan({ base, rows, signal, valid, read, apply, busy, needed, checked }) {
    const limits = globalThis.BranchPurchaseLimits
    if (
      !limits ||
      limits.blocked() ||
      !base?.link ||
      base.quantity !== 1 ||
      document.hidden ||
      !valid() ||
      nextRun > Date.now()
    )
      return
    const todo = rows
      .filter((r) => {
        const original = base.cards.get(r.itemId)
        return (
          original?.canBuy &&
          !original.ignoreShipping &&
          !r.ignoreMain &&
          !original.deliveryBlocked &&
          !r.logistics &&
          r.flexActive !== true &&
          r.price === original.price &&
          r.store === original.store
        )
      })
      .slice(0, 10)
    if (!todo.length) return
    const stop = new AbortController()
    const cancel = () => stop.abort()
    const inactive = () => {
      if (document.hidden) cancel()
    }
    const start = location.href
    const active = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(30000)])
    const current = () =>
      !active.aborted && !document.hidden && !limits.blocked() && location.href === start && valid()
    let left = 12000000
    document.addEventListener?.("visibilitychange", inactive)
    globalThis.addEventListener?.("pagehide", cancel)
    busy(true)
    try {
      let next = Date.now() + 1350
      for (const row of todo) {
        if (!current() || left < 1) break
        if (!needed(row)) continue
        await wait(active, Math.max(0, next - Date.now()))
        if (!current()) break
        if (!needed(row)) continue
        const url = new URL(base.link)
        if (url.origin !== origin || !/^MLB\d{1,18}$/.test(row.itemId)) break
        url.searchParams.set("pdp_filters", "item_id:" + row.itemId)
        nextRun = Date.now() + 30000
        next = Date.now() + 1350
        const deadline = AbortSignal.timeout(5000)
        let result
        let html
        try {
          result = await fetch(url.href, {
            method: "GET",
            mode: "same-origin",
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.any([active, deadline]),
          })
          if (
            limits.pauseOnDenial(result) ||
            !current() ||
            result.redirected ||
            result.url !== url.href
          )
            break
          if (result.status === 404 || result.status === 410) continue
          if (
            !result.ok ||
            !result.headers.get("content-type")?.includes("text/html") ||
            Number(result.headers.get("content-length")) > left
          )
            break
          html = await result.text()
        } catch (error) {
          if (current() && (deadline.aborted || error?.name === "TimeoutError")) continue
          break
        }
        left -= html.length
        if (!current() || left < 0 || html.length > 4000000) break
        const template = document.createElement("template")
        template.innerHTML = html
        const doc = template.content
        if (limits.challenge(doc)) break
        let service
        try {
          const box = matchBox(doc, row, base)
          if (!box) {
            checked(row, false)
            continue
          }
          service = read(doc, box, row)
        } catch {
          continue
        }
        if (current()) checked(row, true)
        if (
          current() &&
          (service?.logistics ||
            service?.me2 ||
            service?.flexActive != null ||
            service?.unclearMode)
        )
          apply([{ ...row, ...service, individual: true }])
      }
    } finally {
      document.removeEventListener?.("visibilitychange", inactive)
      globalThis.removeEventListener?.("pagehide", cancel)
      busy(false)
    }
  }
  globalThis.BranchOfferPage = { listingLink, scan, currentOffer }
})()
