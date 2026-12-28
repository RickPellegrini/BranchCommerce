// Search results only. Everything is derived locally from the displayed cards.
;(() => {
  const demo = globalThis.BranchHunterDemo
  if (!demo && !/^(?:(?:lista|www|m)\.)?mercadolivre\.com\.br$/.test(location.hostname)) return
  let allowed = !!demo
  const page = globalThis.BranchHunterPageUtils
  const gridSelector = ".ui-search-layout"
  const itemSelector = ".ui-search-layout__item"
  const hiddenAttr = "data-branch-hunter-hidden"
  const relativeAttr = "data-branch-hunter-relative"
  const labels = { all: "Todos", catalog: "Catálogo", traditional: "Tradicional" }
  const entries = new Map()
  let toolbar,
    style,
    active = "all",
    lastURL = "",
    queued = false

  function classify(card) {
    const links = card.querySelectorAll(
      "a.poly-component__title[href], .poly-component__title a[href]",
    )
    const choices = links.length
      ? links
      : card.querySelectorAll(
          "a.ui-search-link[href], a.ui-search-item__group__element[href], h2 a[href], h3 a[href]",
        )
    let kind = null
    for (const a of choices) {
      try {
        const url = new URL(demo ? a.dataset.sampleUrl : a.href, location.href)
        const next = page.searchType(url)
        if (next && kind && kind !== next) return null
        if (next) kind = next
      } catch {
        /* A card can start without a usable URL. */
      }
    }
    return kind
  }

  function removeEntry(row) {
    const entry = entries.get(row)
    if (!entry) return
    entry.badge?.remove()
    if (entry.positioned) entry.frame.removeAttribute(relativeAttr)
    row.removeAttribute(hiddenAttr)
    entries.delete(row)
  }

  function updateCard(row, card) {
    const kind = classify(card)
    const picture = card.querySelector(
      ".poly-card__portada, .ui-search-result__image, .ui-search-result__image-container",
    )
    const frame = picture?.tagName === "IMG" ? picture.parentElement : picture || card
    const old = entries.get(row)
    if (
      old &&
      old.kind === kind &&
      old.frame === frame &&
      (!kind || old.badge?.parentNode === frame)
    )
      return
    removeEntry(row)
    const entry = { kind, frame }
    entries.set(row, entry)
    if (!kind) return
    const badge = document.createElement("span")
    badge.dataset.branchHunterType = kind
    const root = badge.attachShadow({ mode: "open" })
    root.innerHTML = `<style>
      :host{all:initial; position:absolute; top:9px; left:9px; z-index:2; pointer-events:none; user-select:none}
      ${page.typeBadgeCss}
      .bh-kind {box-shadow:0 1px 4px #0f172a16;vertical-align:top}
      @media(max-width:640px){:host{top:6px;left:6px}.bh-kind{font-size:10px;padding:3px 6px;gap:3px}}
    </style>${page.typeBadge(kind)}`
    // Anchor on the picture, leaving the favorite and variation controls usable.
    entry.positioned =
      !frame.classList.contains("poly-card__portada") &&
      getComputedStyle(frame).position === "static"
    if (entry.positioned) frame.setAttribute(relativeAttr, "")
    frame.appendChild(badge)
    entry.badge = badge
  }

  function buildToolbar() {
    const host = document.createElement("div")
    host.id = "branch-hunter-search"
    const root = host.attachShadow({ mode: "open" })
    root.innerHTML = `<style>
      :host{all:initial;display:block;min-width:0;max-width:100%;margin:0 0 14px;grid-column:1/-1;color-scheme:light}
      *{box-sizing:border-box}
      .bar,.choices{display:flex;align-items:center}
      .label,button{display:inline-grid;grid-auto-flow:column;align-items:center}
      .bar{flex-wrap:wrap;gap:10px 16px;background:#fff;border:1px solid #e2e6ef;border-radius:12px;padding:10px 14px;
        box-shadow:0 1px 3px #0f172a08;color:#24324a;font:13px/1.4 -apple-system,"Segoe UI",Arial,sans-serif}
      .label{font-weight:600;gap:8px}
      .brand{display:grid;place-items:center;border-radius:6px;background:#b3ee89;color:#163923;
        font:700 15px/1 "Segoe UI",Arial,sans-serif;width:21px;height:21px;letter-spacing:-1px}
      .choices{flex-wrap:wrap;gap:6px}
      button{--ink:#334155;--wash:#f1f5f9;--edge:#b1bfd1;font:inherit;font-size:12px;font-weight:600;
        border:1px solid #dce2eb;border-radius:9px;gap:7px;padding:6px 10px;color:#42536b;background:#fff;cursor:pointer}
      button[data-filter="catalog"]{--ink:#3730a3;--wash:#eef2ff;--edge:#a5b4fc}
      button[data-filter="traditional"]{--ink:#115e59;--wash:#e6f8f4;--edge:#79c8b9}
      button[aria-pressed="true"],button:enabled:hover{background:var(--wash);color:var(--ink);border-color:var(--edge)}
      button[aria-pressed="true"]{box-shadow:inset 0 0 0 1px var(--edge)}
      button:focus-visible{outline:2px solid #4f46e5;outline-offset:2px}
      button:disabled{opacity:.55;cursor:default}
      .count{font-size:11px;font-weight:600;line-height:18px;min-width:18px;padding:0 5px;
        border-radius:6px;color:var(--ink);background:var(--wash);font-variant-numeric:tabular-nums}
      button[aria-pressed="true"] .count{background:var(--ink);color:white}
      .note{font-size:11px;color:#58687c;margin-left:auto}
      .note:empty{display:none}
      @supports not (container-type:inline-size) {
        .label{margin-right:14px}.choices{margin:3px 0}.choices button+button{margin-left:5px}
      }
      @media(max-width:640px){.bar{padding:9px 10px;gap:8px}.choices{gap:4px}button{padding:5px 6px;gap:4px;font-size:11px}}
    </style>
    <div class="bar"><div class="label" title="Identificação pelo link do anúncio no Mercado Livre"><span class="brand" aria-label="Branch Hunter">b.</span>Tipo de anúncio</div>
      <div class="choices" role="group" aria-label="Filtrar os anúncios carregados nesta página">
        ${Object.entries(labels)
          .map(
            ([id, label]) =>
              `<button type="button" data-filter="${id}">${label}<span class="count"></span></button>`,
          )
          .join("")}
      </div>
      <span class="note" role="status"></span>
    </div>`
    for (const button of root.querySelectorAll("button")) {
      button.addEventListener("click", () => {
        active = button.dataset.filter
        applyFilter()
      })
    }
    return host
  }

  function applyFilter() {
    const counts = { all: entries.size, catalog: 0, traditional: 0 }
    for (const { kind } of entries.values()) if (kind) counts[kind]++
    if (!counts[active]) active = "all"
    for (const [row, { kind }] of entries)
      row.toggleAttribute(hiddenAttr, active !== "all" && active !== kind)
    const root = toolbar.shadowRoot
    for (const button of root.querySelectorAll("button")) {
      const id = button.dataset.filter
      button.setAttribute("aria-pressed", String(active === id))
      button.disabled = !counts[id]
      button.querySelector(".count").textContent = counts[id]
    }
    const untyped = counts.all - counts.catalog - counts.traditional
    root.querySelector(".note").textContent = untyped
      ? `${untyped} sem identificação · ver em Todos`
      : "Nesta página"
  }

  function sync() {
    queued = false
    const url = new URL(location.href)
    const key = url.origin + url.pathname + url.search
    if (key !== lastURL) active = "all"
    lastURL = key
    const onSearch = !page.productType(url) && !/\/(?:p|up)\/MLBU?\d+(?:\/|$)/i.test(url.pathname)
    const grid = allowed && onSearch && document.querySelector(gridSelector)
    const visible = new Set()
    if (grid) {
      for (const row of grid.children) {
        if (!row.matches(itemSelector)) continue
        const card = row.querySelector(".poly-card, .ui-search-result") || row
        if (
          !card.querySelector(
            "a.poly-component__title, .poly-component__title a, a.ui-search-link, h2 a, h3 a",
          )
        )
          continue
        visible.add(row)
        updateCard(row, card)
      }
    }
    for (const row of entries.keys()) if (!visible.has(row)) removeEntry(row)
    if (!entries.size) {
      toolbar?.remove()
      style?.remove()
      return
    }
    if (!style) {
      style = document.createElement("style")
      style.textContent = `${itemSelector}[${hiddenAttr}]{display:none!important} [${relativeAttr}]{position:relative}`
    }
    if (!style.isConnected) document.head.appendChild(style)
    if (!toolbar) toolbar = buildToolbar()
    if (grid.previousElementSibling !== toolbar) grid.before(toolbar)
    applyFilter()
  }
  function schedule() {
    if (queued) return
    queued = true
    setTimeout(sync, 90)
  }
  // Only observe result lists and their replacements. No per-card timers.
  function observe() {
    if (location.hostname !== "lista.mercadolivre.com.br" && !document.querySelector(gridSelector))
      return
    if (demo) sync()
    else
      globalThis.watchBranchAccess((org) => {
        allowed = !!org
        active = "all"
        sync()
      })
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (
          record.target.closest?.(gridSelector) ||
          [...record.addedNodes, ...record.removedNodes].some(
            (n) => n === toolbar || n.matches?.(gridSelector) || n.querySelector?.(gridSelector),
          )
        ) {
          schedule()
          return
        }
      }
    })
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["href"],
    })
    globalThis.addEventListener?.("popstate", schedule)
    globalThis.addEventListener?.("pageshow", schedule)
    globalThis.navigation?.addEventListener?.("currententrychange", schedule)
  }
  observe()
})()
