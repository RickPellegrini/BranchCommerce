// Owner pilot. Compare buyer-facing availability in one open dialog.
// An observed ceiling is neither seller inventory nor a reservation.
;(() => {
  const origin = "https://www.mercadolivre.com.br"
  const maxQuantity = 100
  const lastDoubling = 32
  const maxChecks = 18
  const spacing = 1250
  const stock = globalThis.BranchOfferStock
  let cooldown = 0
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
      if (url.origin !== origin || !url.pathname.replace(/\/$/, "").endsWith("/p/" + product))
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

  // All offers benefit from the same page. Split a bounded interval, or
  // expand the unbounded group. Finish tightly bracketed groups first.
  function next(states, done) {
    // When we tried the ceiling first, restore the shared step if any
    // other seller can still benefit from it. Only skip that step for a
    // single unresolved listing whose published minimum already exceeds it.
    if (done.has(maxQuantity) && !done.has(lastDoubling) && done.has(lastDoubling / 2)) {
      const pending = [...states.values()].filter(
        (s) => !s.conflict && s.low < lastDoubling && Math.min(s.high, s.searchEnd) > lastDoubling,
      )
      const [row] = pending
      if (row) {
        if (pending.length > 1 || row.min <= lastDoubling) return lastDoubling
        if (Math.min(row.high, row.searchEnd) === maxQuantity) {
          const step = maxQuantity / 10
          const probe = Math.round((row.min + maxQuantity) / (2 * step)) * step
          if (probe < maxQuantity && !done.has(probe)) return probe
        }
      }
    }
    const groups = new Map()
    let largeFloor = false
    let unbounded = 0
    for (const s of states.values()) {
      if (s.conflict || s.low >= maxQuantity || s.high - s.low <= 1) continue
      // A disabled purchase button is not an upper bound on stock. Only
      // narrow the search below that quantity, after checking other rows.
      const end = Math.min(s.high, s.searchEnd)
      if (end - s.low <= 1) continue
      if (!Number.isFinite(end)) {
        unbounded++
        if (s.min > lastDoubling && s.low < s.min) largeFloor = true
      }
      const useFloor =
        !done.has(lastDoubling) && s.min > lastDoubling && !s.deliveryAt && s.min < end
      const start = useFloor ? Math.max(s.low, s.min) : s.low
      // A published minimum is a good starting probe, not a purchase result.
      // When delivery is denied, check the next unit above the last success
      // once before spending several calls bisecting a potentially blocked gap.
      let q =
        s.edge > s.low && s.edge < end && !done.has(s.edge)
          ? s.edge
          : Number.isFinite(end)
            ? Math.floor((start + end) / 2)
            : s.low >= lastDoubling
              ? maxQuantity
              : Math.max(s.min, 2 ** Math.ceil(Math.log2(s.low + 1)))
      if (done.has(q)) {
        // This group had an inconclusive response. Never retry that page.
        if (!Number.isFinite(end)) continue
        q = s.low + 1
        while (q < end && done.has(q)) q++
        if (q >= end) continue
      }
      let priority = s.high - s.low <= 2 ? 40 : !Number.isFinite(s.high) ? 20 : 10
      if (s.searchEnd < s.high) {
        // Check a skipped step before refining a large offer. A delivery
        // restriction is still never treated as a confirmed absence.
        const refining = s.min > lastDoubling && s.low >= s.min && !s.deliveryAt
        priority = q === lastDoubling || refining ? 5 : 1
      }
      groups.set(q, (groups.get(q) || 0) + priority)
    }
    const choice = [...groups].sort(([a, x], [b, y]) => y - x || a - b)[0]?.[0]
    // Only shift the last doubling step if two thirds of the rows already
    // have a search ceiling. Otherwise the usual step still benefits many
    // sellers. This shared probe changes no proven bounds.
    if (
      choice === lastDoubling &&
      largeFloor &&
      unbounded * 3 <= states.size &&
      !done.has(maxQuantity) &&
      done.size < maxChecks
    )
      return maxQuantity
    return choice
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
    if (!path.endsWith(root) || attributes(here) === null) return null
    if (attributes(here) && base.variant !== attributes(here)) return null
    const states = new Map()
    for (const row of rows) {
      const card = base.cards.get(row.itemId)
      const original = stock.describe(row, main)
      if (
        !card?.canBuy ||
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
      if (min > max || min >= maxQuantity) continue
      states.set(row.itemId, {
        min,
        max,
        store: row.store,
        sellerId: row.sellerId,
        price: row.price,
        low: 1,
        high: Infinity,
        searchEnd: Infinity,
        edge: null,
        deliveryAt: null,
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
      if (
        s.reported != null &&
        s.reported >= s.min &&
        s.reported <= s.max &&
        s.reported >= s.low &&
        s.reported < s.high
      )
        return stock.describe({ ...row, publicUnits: { low: s.reported, high: s.reported } }, main)
      const cutoff = s.low + 1 === s.high
      if (cutoff)
        return {
          style: "stockChecked",
          value: "≈ " + s.low,
          hint:
            "Oferta disponível com " +
            s.low +
            " e ausente com " +
            s.high +
            ". Limite de compra observado para este destino. O estoque físico pode ser diferente.",
        }
      const deliveryHint = s.deliveryAt
        ? " O Mercado Livre não oferece entrega de " +
          s.deliveryAt +
          " un. neste destino. Isso não determina o estoque físico."
        : ""
      if (s.low <= s.min)
        return deliveryHint ? { ...original, hint: (original.hint || "") + deliveryHint } : original
      const range =
        original.style === "stockRange" &&
        original.value.split("–").map((n) => Number(n.replaceAll(".", "")))
      if (range && s.low <= range[1]) {
        if (s.low <= range[0]) return original
        if (s.low < range[1])
          return {
            ...original,
            value: s.low + "–" + range[1].toLocaleString("pt-BR"),
            hint: "Mínimo observado na compra dentro da faixa informada." + deliveryHint,
          }
      }
      return {
        value: "≥ " + s.low,
        style: "stockLower",
        hint:
          "Oferta disponível com " + s.low + " unidades. O total pode ser maior." + deliveryHint,
      }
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
        if (!card.canBuy || !card.publicUnits) {
          if (s && card.deliveryBlocked && q > s.low)
            s.deliveryAt = Math.min(s.deliveryAt ?? Infinity, q)
          if (!card.deliveryBlocked) comparable = false
          continue
        }
        matched.add(card.itemId)
      }
      if (!matched.size && !batch.empty) comparable = false
      for (const [id, s] of states) {
        if (s.conflict) continue
        if (matched.has(id)) {
          // A later card can include an explicit count absent from the
          // initial page. Require more than the selected quantity because
          // the selector can intersect a reported range at its upper edge.
          const units = batch.cards.get(id).publicUnits
          if (Number.isSafeInteger(units.low) && units.low > q && units.low === units.high)
            s.reported = s.reported === undefined || s.reported === units.low ? units.low : null
          s.low = Math.max(s.low, q)
          if (s.low >= s.searchEnd) {
            s.searchEnd = Infinity
            s.edge = null
          }
          if (s.deliveryAt && s.low >= s.deliveryAt) s.deliveryAt = null
        } else if (comparable && !batch.cards.has(id) && q < s.high) {
          s.high = q
        } else if (q > s.low && q < s.high && (batch.cards.has(id) || !matched.size)) {
          // Inconclusive responses only affect scheduling. Neither mark
          // the offer absent nor discard its previously verified minimum.
          if (!Number.isFinite(s.searchEnd) && batch.cards.has(id)) {
            const skipped = s.low * 2 === lastDoubling && q > lastDoubling
            s.edge = s.deliveryAt === q ? (skipped ? lastDoubling : s.low + 1) : q - 1
          }
          s.searchEnd = Math.min(s.searchEnd, q)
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
      const completed = new Set([1])
      globalThis.addEventListener?.("pagehide", abort, { once: true })
      try {
        // Only the dialog the user just opened can resume. Never retry a
        // denied request or carry a past observation to a new dialog.
        while (current() && Date.now() < cooldown && !blocked()) {
          const remaining = cooldown - Date.now()
          update("Nova conferência em " + Math.ceil(remaining / 1000) + " s")
          await pause(active, Math.min(remaining, 1000))
        }
        if (!current()) return
        if (blocked()) {
          note = "Consulta pausada pelo Mercado Livre"
          return
        }
        const deadline = Date.now() + 45000
        const expire = () => {
          note = "Tempo esgotado · conferência parcial"
          abort()
        }
        timeout = setTimeout(expire, 45000)
        function ready() {
          if (Date.now() >= deadline) expire()
          return !document.hidden && current()
        }
        // Include network and parsing time in the gap between request starts.
        // A slow response never creates a backlog or overlaps another check.
        let earliestStart = Date.now() + spacing
        for (let i = 0; i < maxChecks && current(); i++) {
          const quantity = next(states, completed)
          if (!quantity) break
          const progress = "Conferindo estoque · " + quantity + " un."
          update(progress)
          await pause(active, Math.max(0, earliestStart - Date.now()))
          if (document.hidden) {
            await waitForTab()
            if (ready()) update(progress)
          }
          if (!ready()) break
          if (blocked()) {
            note = "Consulta pausada pelo Mercado Livre"
            break
          }
          const url = new URL(base.path === root + "/s" ? path + "/s" : base.path, origin)
          if (url.origin !== origin || !url.pathname.replace(/\/$/, "").endsWith(root + "/s")) break
          url.searchParams.set("quantity", String(quantity))
          completed.add(quantity)
          earliestStart = Date.now() + spacing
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
          note = [...states.values()].some((s) => s.deliveryAt && s.high !== s.low + 1)
            ? "Conferência parcial · entrega limitada para algumas quantidades"
            : changedOffers
              ? "Ofertas ou preços mudaram · dados parciais"
              : "Conferência parcial"
          if (
            [...states.values()].every(
              (s) => !s.conflict && (s.low === maxQuantity || s.low + 1 === s.high),
            )
          ) {
            note = "Limites de compra conferidos"
            break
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
        if (completed.size > 1) cooldown = Math.max(cooldown, Date.now() + 30000)
        if (!signal.aborted && valid()) update(note)
      }
    }
    return { run, describe }
  }
  globalThis.BranchPurchaseLimits = {
    snapshot,
    create,
    blocked,
    pauseOnDenial,
    challenge,
    destinationOf,
  }
})()
