;(() => {
  const hostId = "branch-hunter-v2"
  const page = globalThis.BranchHunterPageUtils
  // Only the extension's bundled tutorial defines this adapter.
  const demo = globalThis.BranchHunterDemo
  const readOffer = () => (demo ? demo.offer : page.readOffer())
  const listing = ".ui-pdp-s-table, .ui-pdp-s-table__row, .ui-search-layout__item, .poly-card"
  let currentHref, currentType
  function productType() {
    if (demo) return demo.type
    if (currentHref !== location.href) {
      currentHref = location.href
      currentType = page.productType(new URL(currentHref))
    }
    return currentType
  }
  const money = (n) =>
    Number.isFinite(n) ? n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—"
  const pct = (n) =>
    Number.isFinite(n) ? n.toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "%" : "—"
  const request = async (type, params) => {
    try {
      if (demo) return await demo.request(type, params)
      return await chrome.runtime.sendMessage({ type, params })
    } catch {
      return { ok: false, error: "Recarregue a página do anúncio para reconectar a extensão." }
    }
  }
  let activeUrl = "",
    dispose = () => {},
    checkOffer = () => {}
  function unmount() {
    if (!activeUrl) return
    activeUrl = ""
    dispose()
    document.getElementById(hostId)?.remove()
    dispose = () => {}
  }
  function mount() {
    const type = productType()
    if (!type) return unmount()
    const title = document.querySelector("h1.ui-pdp-title, [data-testid='product-title']")
    if (!title || title.closest?.(listing)) return unmount()
    const price = document.querySelector(".ui-pdp-price")
    if (price?.closest?.(listing)) return unmount()
    const anchor = price || title
    const existing = document.getElementById(hostId)
    if (activeUrl === location.href && existing && !existing.closest?.(listing)) return checkOffer()
    if (activeUrl) unmount()
    else existing?.remove()
    const url = (activeUrl = location.href)
    const manifest = chrome.runtime.getManifest()
    const release = manifest.version_name || manifest.version
    const host = document.createElement("section")
    host.id = hostId
    const shadow = host.attachShadow({ mode: "closed" })
    let company = null
    let profile, updatePreferences
    let stopWatching = () => {}
    const lock = (text) => {
      shadow.innerHTML =
        '<aside style="margin:14px 0;border:1px solid #dae5dd;border-radius:12px;padding:14px;color:#1f392b;font:14px/1.5 system-ui"><strong>Branch Hunter</strong><div id="accessHint"></div></aside>'
      shadow.getElementById("accessHint").textContent = text
      anchor.insertAdjacentElement("afterend", host)
    }
    const start = (preferences) =>
      showCalculator({
        type,
        anchor,
        url,
        release,
        host,
        shadow,
        company,
        preferences,
        stopWatching: () => stopWatching(),
      })
    if (demo) return start()
    lock("Verificando acesso…")
    dispose = () => stopWatching()
    stopWatching = globalThis.watchBranchAccess(
      (org, hunterProfile, preferences) => {
        if (activeUrl !== url || location.href !== url) return
        if (company) {
          if (company === org && profile === hunterProfile) {
            updatePreferences(preferences)
            return
          }
          // Never share the previous user's form, pending responses or catalog.
          unmount()
          mount()
          return
        }
        if (!org) {
          shadow.getElementById("accessHint").textContent =
            "Abra uma única aba da BranchCommerce, entre na sua empresa e confira o acesso ao Hunter."
          return
        }
        company = org
        profile = hunterProfile
        updatePreferences = start(preferences)
      },
      { includePreferences: true },
    )
  }
  function showCalculator({
    type,
    anchor,
    url,
    release,
    host,
    shadow,
    company,
    preferences,
    stopWatching,
  }) {
    const icon = (name) => {
      const paths = {
        calculator:
          '<rect x="4" y="2" width="16" height="20" rx="3"/><path d="M7 6h10v4H7zM8 14h1m5 0h1m-7 4h1m5 0h1"/>',
        truck:
          '<path d="M2 6h12v11H2zM14 10h4l4 4v3h-8z"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
        tag: '<path d="M3 3h9l9 9-9 9-9-9z"/><circle cx="8" cy="8" r="1.5"/>',
        percent:
          '<path d="M5 19 19 5"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
        chart: '<path d="M3 19h18M5 15l5-5 4 3 6-8m-5 0h5v5"/>',
        target:
          '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
        box: '<path d="m12 3 9 5-9 5-9-5 9-5zM3 8v9l9 5 9-5V8m-9 5v9"/>',
      }
      return `<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`
    }
    const field = (key, label, unit = "R$", value = "") =>
      `<label class="field" for="${key}">${label}
        <span class="input${unit === "%" ? " percent" : ""}">
          <span class="unit" aria-hidden="true">${unit}</span>
          <input inputmode="decimal" id="${key}" value="${value}" placeholder="0,00" autocomplete="off">
        </span>
      </label>`
    const hint = (label, description) =>
      `<details class="hint"><summary aria-label="Ajuda: ${label}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1.5 1-1.5 1.5-1.5 3m0 2v1"/></svg></summary><span class="hint-text">${description}</span></details>`
    const modeCard = (id, title, label, checked = false) =>
      `<label class="mode-card"><input type="radio" name="freight" id="${id}" aria-label="${label}" ${checked ? "checked" : ""}><span>${title}</span></label>`
    const types = { gold_special: "Clássico", gold_pro: "Premium" }
    shadow.innerHTML = `<style>
      :host {
        --ink:#162d29;--muted:#566b65;--stroke:#dce5e1;--light:#f2f6f4;--primary:#10694f;--tint:#eaf8f0;
        display:block;width:100%;max-width:490px;min-width:0;margin:14px 0;
        font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;
        color:var(--ink);text-align:left;letter-spacing:normal;font-variant-numeric:tabular-nums;
        container-type:inline-size;color-scheme:light
      }
      * {box-sizing:border-box}
      [hidden],#inlineError:empty,#freightSource:empty,.amount small:empty,.fees small:empty {display:none!important}
      article {
        display:grid;grid-template-columns:minmax(0,1fr);gap:12px;
        background:#fff;border:1px solid var(--stroke);border-radius:15px;
        box-shadow:0 4px 18px #163b290b,0 1px 3px #163b2905;padding:15px
      }
      header,.brand,.input,.line,.line-label,.amount,.caption,.plan-title,.fees,.metric-label {
        display:flex;align-items:center;gap:6px;min-width:0
      }
      header,.line,.plan-title,.fees {justify-content:space-between}
      header {font-size:16px;font-weight:700;letter-spacing:-.4px;gap:8px;flex-wrap:wrap}
      header>.ico {color:var(--primary);background:#e1f6e9;width:28px;height:28px;padding:5px;border-radius:8px}
      .ico {width:15px;height:15px;flex:none}
      ${page.typeBadgeCss}
      #pageKind {display:flex;letter-spacing:normal}
      .brand {margin-left:auto;gap:4px;font-size:11px;letter-spacing:-.2px;color:#3e574d;font-weight:600;white-space:nowrap}
      .brand b {display:grid;place-items:center;background:#b3ee89;color:#163923;width:17px;height:17px;border-radius:5px;font-size:13px;letter-spacing:-.5px}
      .brand small {font-size:10px;font-weight:500;color:var(--muted)}
      label,.caption {font-size:12px;font-weight:600;color:#30453c;min-width:0}
      .caption {position:relative;min-height:19px}
      .caption>.ico {color:#9e6719}
      .caption.freight>.ico,.freight-line .ico {color:#0c7c8c}
      .field {display:grid;gap:4px;grid-template-columns:minmax(0,1fr)}
      .pair,.plans,.modes,.stats {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
      .pair {grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);row-gap:9px}
      .pair>.field:first-child {grid-column:1/-1}
      input,button {margin:0;color:inherit;font:inherit;min-width:0}
      .input {border:1px solid #cfdad5;border-radius:8px;padding:0 10px;height:37px;background:white;gap:7px}
      .unit {white-space:nowrap;word-break:normal;overflow-wrap:normal;flex:none;font-size:12px;color:#63766e;font-weight:500}
      .percent .unit {order:1}
      .input input {flex:1 1 0;width:0;line-height:1.3;font-size:15px;font-weight:600;color:var(--ink);outline:none;border:0;background:none;padding:0}
      .pair>.field:first-child input {font-size:17px;font-weight:650}
      .input input::placeholder {color:#778980;font-weight:400}
      .input:focus-within,.plans button:focus-visible,.mode-card:has(:focus-visible),.hint summary:focus-visible {outline:2px solid #27856c;outline-offset:2px}
      .plans,.modes {margin-top:5px}
      .plans button {--accent:#147553;--selected:#edfaf2;display:grid;grid-template-columns:minmax(0,1fr);gap:4px;text-align:left;border:1px solid var(--stroke);border-radius:10px;padding:8px 9px;cursor:pointer;background:#fff}
      .plans button:last-child {--accent:#7251a9;--selected:#f5f0fc}
      .plans button:hover {border-color:var(--accent)}
      .plans button[aria-pressed=true] {color:var(--accent);background:var(--selected);border-color:var(--accent);box-shadow:inset 0 0 0 .5px var(--accent)}
      .plan-title {font-size:12px;font-weight:650}
      .plan-title:after {content:"";width:13px;height:13px;flex:none;box-sizing:border-box;border:1px solid #b6c5bf;border-radius:50%;background:white}
      [aria-pressed=true] .plan-title:after {border:4px solid var(--accent)}
      .fees {gap:3px 5px;flex-wrap:wrap}
      .fees b {font-size:14px;font-weight:650;white-space:nowrap;letter-spacing:-.2px}
      .fees small,.amount small {font-size:11px;font-weight:500;color:var(--muted);white-space:nowrap}
      .badge {margin-left:auto;font-size:10.5px;font-weight:600;line-height:18px;padding:0 7px;border-radius:6px;color:#13684d;background:var(--tint)}
      .modes {grid-template-columns:minmax(0,1fr) minmax(0,1.18fr);gap:4px;padding:3px;border-radius:10px;background:#eef3f1}
      .mode-card {display:flex;align-items:center;justify-content:center;position:relative;min-height:33px;gap:5px;cursor:pointer;border:1px solid transparent;border-radius:8px;font-size:12px;color:var(--muted);font-weight:550;padding:4px}
      .mode-card input {position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
      .mode-card:has(:checked) {background:white;border-color:#d8e6de;color:var(--primary);box-shadow:0 1px 3px #173d2b12;font-weight:650}
      .mode-card:has(:checked):before {content:"";width:8px;height:4px;border-left:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(-45deg) translateY(-1px)}
      #manual {margin-top:8px}
      #inlineError {font-size:11px;line-height:1.4;color:#864604;margin-bottom:6px;overflow-wrap:anywhere}
      .hint {display:inline-block;font-size:12px;font-weight:400;color:#6e8179;flex:none}
      .hint summary {list-style:none;display:grid;place-items:center;width:19px;height:20px;cursor:pointer;border-radius:5px}
      .hint summary::-webkit-details-marker {display:none}
      .hint summary:hover,.hint[open] summary {background:var(--light);color:var(--primary)}
      .hint svg {width:14px;height:14px}
      .hint-text {position:absolute;left:0;top:100%;z-index:5;max-width:100%;width:245px;text-align:left;
        padding:9px 11px;border-radius:8px;background:#18372e;color:white;box-shadow:0 4px 12px #10271c26;line-height:1.45}
      .summary {display:grid;grid-template-columns:minmax(0,1fr);border-top:1px solid var(--stroke);padding-top:3px}
      .line,.stats {position:relative}
      .line {gap:8px;min-height:33px}
      .line+.line,.fee-line {border-top:1px solid #edf2ef}
      .line-label,.metric-label {font-size:12.5px;color:#435951;gap:5px}
      .line-label .hint,.metric-label .hint {margin-left:-3px}
      .amount {flex-wrap:wrap;justify-content:flex-end;gap:2px 5px}
      .line b {font-weight:650;white-space:nowrap;letter-spacing:-.1px}
      .line,.profit-line {flex-wrap:wrap;row-gap:1px}
      .line>.amount,.line>b {margin-left:auto}
      .fees b,.line b {max-width:100%;overflow-wrap:anywhere;white-space:normal}
      .profit-line b {line-height:1.35}
      .fee-line .ico {color:#ac701b}
      .tax-line .ico {color:#b05469}
      .cost-line .ico {color:#8055a3}
      #freightSource {font-size:11px;line-height:1.4;color:var(--primary);margin:-2px 0 5px 20px;overflow-wrap:anywhere}
      #freightSource.warning {color:#92570e}
      .results {--result:#117355;border-top:1px solid #cfded6;margin-top:1px;padding-top:5px}
      .results.loss {--result:#b33836}
      .profit-line .line-label {color:var(--result);font-weight:650;font-size:13px}
      .profit-line b {font-size:19px;font-weight:700;letter-spacing:-.45px;color:var(--result)}
      .stats {margin-top:7px;gap:0}
      .stat {display:grid;gap:1px;min-width:0}
      .stat+.stat {border-left:1px solid var(--stroke);padding-left:16px}
      .metric-label {font-size:12px}
      .metric-label .ico {color:#386fb3}
      .stat:last-child .ico {color:#7852aa}
      .stat b {font-size:16px;font-weight:650;overflow-wrap:anywhere}
      .loss .stat b {color:var(--result)}
      .summary .hint-text,.stats .hint-text {top:auto;bottom:100%}
      .stat:last-child .hint-text {right:0;left:auto}
      @container (max-width:410px) {
        header {font-size:15px;gap:6px}
        header>.ico {width:24px;height:24px;padding:4px}
        .brand-name {display:none}
      }
      @container (max-width:330px) {
        header {font-size:14px;gap:5px}
        #pageKind .bh-kind {padding:3px 6px;font-size:10px;gap:3px}
      }
      @container (max-width:310px) {
        article{padding:12px;gap:10px}
        .plans button{padding:7px}
        .input{padding:0 8px}
        .fees b{font-size:13px}
        .brand small{font-size:9px}
        .mode-card{font-size:11.5px}
      }
      @container (max-width:290px) {
        .brand b{display:none}
      }
      @container (max-width:275px) {
        .fees small{width:100%}
        .line{flex-wrap:wrap;gap:1px 5px;padding:4px 0}
        .line>.amount,.line>b{margin-left:auto}
        .mode-card{font-size:11px}
        .mode-card:has(:checked):before{display:none}
        .pair {grid-template-columns:minmax(0,1.3fr) minmax(0,1fr)}
      }
      @container (max-width:265px) {
        header>.ico{display:none}
      }
      @container (max-width:230px) {
        .brand{display:none}
        .pair,.plans,.modes,.stats{grid-template-columns:minmax(0,1fr)}
        .fees small{width:auto}
        .stat+.stat{border:0;padding:6px 0 0}
      }
    </style>
    <article aria-label="Calculadora Branch Hunter" lang="pt-BR">
      <header>${icon("calculator")}Calculadora<span id="pageKind">${page.typeBadge(type)}</span><span class="brand" aria-label="Branch Hunter ${release}"><b aria-hidden="true">b.</b><span class="brand-name">Branch Hunter</span><small>${release}</small></span></header>
      <div class="pair">
        ${field("price", "Preço de venda")}
        ${field("cost", "Custo do produto")}
        ${field("tax", "Imposto", "%", "0")}
      </div>
      <div>
        <div class="caption">${icon("tag")}Tipo de anúncio ${hint("Tipo de anúncio", "Escolha Clássico ou Premium para comparar os custos. O símbolo ≈ indica uma estimativa.")}</div>
        <div class="plans" role="group" aria-label="Tipo de anúncio">
        ${Object.entries(types)
          .map(
            ([key, title]) =>
              `<button id="${key}" type="button">
            <span class="plan-title">${title}</span>
            <span class="fees"><b id="rate_${key}">—</b><small id="pct_${key}"></small></span>
          </button>`,
          )
          .join("")}
        </div>
      </div>
      <div id="manualFee" hidden>
        <div id="inlineError" role="status"></div>
        ${field("manualFeeValue", "Tarifa manual do anúncio")}
      </div>
      <div>
        <div class="caption freight">${icon("truck")}Frete ${hint("Frete", "Em Frete grátis, estimamos quanto você paga pelo envio. Em Personalizado, usamos apenas o custo que você informar.")}<span id="freeBadge" class="badge" hidden>Grátis para o comprador</span></div>
        <div class="modes" role="radiogroup" aria-label="Frete">
          ${modeCard("free", "Frete grátis", "Frete grátis", true)}
          ${modeCard("custom", "Personalizado", "Frete personalizado")}
        </div>
        <div id="manual" hidden>${field("shipping", "Seu custo de envio")}</div>
      </div>
      <div class="summary" aria-label="Custos da venda">
        <div class="freight-block">
          <div class="line freight-line"><span class="line-label">${icon("truck")}<span id="freightLabel">Frete estimado</span>${hint("Frete estimado", "O custo do vendedor pode variar até o envio. Se faltar uma cotação, a simulação usa medidas, amostras ou peso suposto.")}</span><span class="amount"><b id="freight">—</b></span></div>
          <div id="freightSource" aria-live="polite"></div>
        </div>
        <div class="line fee-line"><span class="line-label">${icon("tag")}Taxa ML ${hint("Taxa ML", "Tarifa do plano selecionado. A parcela fixa, quando houver, já está incluída. O símbolo ≈ indica uma estimativa.")}</span><span class="amount"><b id="fee">—</b><small id="feePct"></small></span></div>
        <div class="line tax-line"><span class="line-label">${icon("percent")}Imposto ${hint("Imposto", "Alíquota aplicada ao preço de venda.")}</span><span class="amount"><b id="taxValue">—</b><small id="taxPct"></small></span></div>
        <div class="line cost-line"><span class="line-label">${icon("box")}Custo do produto ${hint("Custo do produto", "Quanto você paga por unidade. Sem esse custo, o lucro é parcial.")}</span><b id="productCost">—</b></div>
        <div class="line cost-line" id="packagingLine" hidden><span class="line-label">${icon("box")}Embalagem ${hint("Embalagem", "Custo por unidade definido no menu da extensão. Se já incluiu esse valor no custo do produto, zere a embalagem no menu.")}</span><b id="packaging"></b></div>
        <div class="results" id="profitRow" aria-live="polite" aria-atomic="true">
          <div class="line profit-line"><span class="line-label">${icon("chart")}<span id="profitLabel">Lucro estimado</span>${hint("Lucro", "Preço de venda menos taxa, imposto, frete, custo do produto e embalagem, quando informada. Quando falta um custo, o resultado é parcial.")}</span><b id="profit">—</b></div>
          <div class="stats">
            <div class="stat"><span class="metric-label">${icon("percent")}Margem ${hint("Margem", "Lucro dividido pelo preço de venda.")}</span><b id="margin">—</b></div>
            <div class="stat"><span class="metric-label">${icon("target")}ROI ${hint("ROI", "Lucro dividido pelo custo do produto. Requer custo acima de zero.")}</span><b id="roi">—</b></div>
          </div>
        </div>
      </div>
      ${globalThis.BranchCatalog.button}
    </article>
    ${globalThis.BranchCatalog.dialog}`
    shadow.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        const hint = event.target.closest?.(".hint[open]")
        if (hint) {
          hint.open = false
          hint.querySelector("summary")?.focus()
        }
      }
    })
    shadow.addEventListener("focusout", (event) => {
      const hint = event.target.closest?.(".hint[open]")
      if (hint && !hint.contains(event.relatedTarget)) hint.open = false
    })
    shadow.addEventListener("click", (event) => {
      shadow.querySelectorAll(".hint[open]").forEach((hint) => {
        if (!hint.contains(event.target)) hint.open = false
      })
    })
    if (demo) anchor.insertAdjacentElement("afterend", host)
    const $ = (key) => shadow.getElementById(key)
    if (demo) {
      $("cost").value = demo.cost
      $("tax").value = "4"
    }
    const written = new Set()
    let plan = "gold_special",
      preferredPlan,
      packaging = 0,
      quotes = {},
      errors = {},
      offerKey,
      timer,
      revision = 0,
      busy = true,
      item
    // Reconnect when returning from the Branch tab. Never schedule a retry loop
    // or reset a custom amount the seller has already entered.
    let lastFocusAttempt = 0
    const resume = () => {
      if (
        !alive() ||
        $("offers").open ||
        busy ||
        Number.isFinite(quotes[plan]?.fee) ||
        Number.isFinite(value("manualFeeValue")) ||
        Date.now() - lastFocusAttempt < 5000
      )
        return
      lastFocusAttempt = Date.now()
      void loadItem()
    }
    dispose = () => {
      stopWatching()
      catalog.reset()
      globalThis.removeEventListener?.("focus", resume)
      clearTimeout(timer)
      checkOffer = () => {}
      revision++
    }
    const alive = () => host.isConnected && url === location.href
    const value = (key) => {
      const raw = $(key).value.trim()
      return /^\d+(?:,\d{0,2})?$/.test(raw) ? Number(raw.replace(",", ".")) : NaN
    }
    const cents = (n) => Math.round(n * 100)
    const selectPlan = (fallback = plan) => {
      // A manual fee belongs to the listing type for which it was entered.
      if (written.has("plan") || $("manualFeeValue").value) return
      plan =
        preferredPlan || (Object.hasOwn(types, item?.listingType) ? item.listingType : fallback)
    }
    const applyPreferences = (next) => {
      if (!written.has("tax")) {
        const rate = next?.taxRate
        $("tax").value =
          Number.isFinite(rate) && rate >= 0 && rate <= 100
            ? String(cents(rate) / 100).replace(".", ",")
            : "0"
      }
      packaging =
        Number.isFinite(next?.packaging) && next.packaging > 0 ? cents(next.packaging) / 100 : 0
      preferredPlan = Object.hasOwn(types, next?.listing) ? next.listing : undefined
      selectPlan("gold_special")
    }
    const setPrice = (n) => {
      if (Number.isFinite(n) && n > 0 && !written.has("price")) {
        $("price").value = n.toFixed(2).replace(".", ",")
      }
    }
    const engine = globalThis.BranchShippingReference
    let reading = {},
      lastPagePrice = null
    // Standard shipping below R$ 79 may be free to the buyer without the seller opting into fast delivery.
    const sellerFree = () =>
      value("price") >= 79 || !!item?.freeShipping || !!item?.mandatoryFreeShipping
    const freeForBuyer = () => sellerFree() || (value("price") >= 19 && item?.condition !== "used")
    function resolveFreight(price, quote) {
      if ($("custom").checked) return { cost: value("shipping"), source: "manual" }
      if (!(price > 0)) return null
      const valid = (amount) => Number.isFinite(amount) && amount >= 0
      if (valid(quote?.shippingEstimate?.cost)) return quote.shippingEstimate
      // During a rolling release the app may still return the old format.
      if (valid(quote?.shippingCost))
        return {
          cost: quote.shippingCost,
          source: quote.shippingSource || "item",
          grams: quote.billableWeight,
        }
      if (valid(quote?.automaticReference))
        return { cost: quote.automaticReference, source: "billable", grams: quote.billableWeight }
      if (valid(quote?.weightReference?.cost))
        return { ...quote.weightReference, source: "physical" }
      if (valid(quote?.categoryEstimate?.cost))
        return {
          cost: quote.categoryEstimate.cost,
          source: "category",
          sampleCount: quote.categoryEstimate.count,
        }
      return engine.standardScenario({
        price,
        title: reading.title,
        dimensions: item?.dimensions || reading.page_dimensions,
        specification:
          (item?.dimensionsSource ?? reading.page_dimensions_source) === "specification",
        physicalGrams: item?.physicalWeight?.grams || reading.page_weight,
        volumeGrams: item?.volumeWeight?.grams || reading.page_volume,
      })
    }
    function describeFreight(estimate) {
      if (!estimate || estimate.source === "manual") return ""
      const kg =
        estimate.grams > 0
          ? (estimate.grams / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 }) + " kg"
          : ""
      const title =
        {
          item: item?.referenceOffer ? "Oferta de referência" : "Cotação do anúncio",
          dimensions: "Cotação por embalagem",
          billable: "Peso faturável",
          package: "Embalagem",
          physical: "Peso físico sem cubagem",
          volume: "Cubagem sem peso confirmado",
          specification: "Medidas do produto sem embalagem",
          same_product: "Embalagem de outra oferta do produto",
          category: "Amostra de " + (estimate.sampleCount || "outros") + " anúncios",
          profile: "Peso suposto pelo tipo de produto",
          assumed: "Peso padrão suposto",
          flex: "Custo contratado · sem descontar créditos",
        }[estimate.source] || "Simulação"
      const assumption = estimate.standardOnly
        ? ["self_service", "turbo"].includes(item?.logistics)
          ? "Envio comum simulado, sem contrato Flex"
          : item?.specialCategory ||
              item?.condition === "used" ||
              (item?.mode && item?.mode !== "me2")
            ? "Cenário de produto novo com envio comum"
            : ["assumed", "profile"].includes(estimate.source)
              ? ""
              : "Simulação padrão"
        : ""
      return [assumption, title, kg].filter(Boolean).join(" · ")
    }
    function render() {
      const price = value("price"),
        q = quotes[plan],
        custom = $("custom").checked
      const estimate = resolveFreight(price, q)
      const shipping = estimate?.cost
      const fee = Number.isFinite(q?.fee) ? q.fee : value("manualFeeValue")
      const tax =
        Number.isFinite(price) && Number.isFinite(value("tax"))
          ? Math.round((cents(price) * cents(value("tax"))) / 10000) / 100
          : NaN
      $("manual").hidden = !custom
      const waiting = busy && !q && !errors[plan]
      $("manualFee").hidden = waiting || !(price > 0) || Number.isFinite(q?.fee)
      $("inlineError").textContent = $("manualFee").hidden
        ? ""
        : errors[plan] || "Confira a tarifa deste anúncio."
      for (const key in types) {
        $(key).setAttribute("aria-pressed", String(key === plan))
        $("rate_" + key).textContent =
          busy && !quotes[key] && !errors[key]
            ? "…"
            : Number.isFinite(quotes[key]?.fee)
              ? (quotes[key]?.partial || item?.categorySource === "suggestion" ? "≈ " : "") +
                money(quotes[key].fee)
              : "Manual"
        $("pct_" + key).textContent = Number.isFinite(quotes[key]?.commissionPercent)
          ? pct(quotes[key].commissionPercent)
          : ""
      }
      const scenario = globalThis.BranchProfitCore.calculateScenario({
        price,
        productCost: value("cost"),
        marketplaceFee: fee,
        shipping,
        tax,
        packaging,
        otherCosts: 0,
      })
      const result = Number.isFinite(fee) ? scenario.result : null
      $("profitLabel").textContent =
        result && scenario.missing.length ? "Lucro parcial" : "Lucro estimado"
      $("profit").textContent = result ? money(result.netProfit) : "—"
      $("profitRow").classList.toggle("loss", !!result && result.netProfit < 0)
      $("margin").textContent = pct(result?.margin)
      $("roi").textContent = pct(result?.roi)
      $("freight").textContent = Number.isFinite(shipping)
        ? (custom || estimate?.source === "flex" ? "" : "≈ ") + money(shipping)
        : "—"
      $("freeBadge").hidden = custom || !freeForBuyer()
      $("fee").textContent = Number.isFinite(fee)
        ? (Number.isFinite(q?.fee) && (q.partial || item?.categorySource === "suggestion")
            ? "≈ "
            : "") + money(fee)
        : waiting
          ? "…"
          : "A informar"
      $("feePct").textContent = Number.isFinite(q?.commissionPercent)
        ? pct(q.commissionPercent)
        : ""
      $("taxValue").textContent = money(tax)
      $("taxPct").textContent = Number.isFinite(value("tax")) ? pct(value("tax")) : ""
      $("productCost").textContent = money(value("cost"))
      $("packagingLine").hidden = !packaging
      $("packaging").textContent = packaging ? money(packaging) : ""
      const guessed =
        estimate?.standardOnly ||
        [
          "assumed",
          "profile",
          "same_product",
          "category",
          "volume",
          "physical",
          "specification",
        ].includes(estimate?.source)
      $("freightSource").textContent =
        demo && !custom ? "Valor de exemplo" : describeFreight(estimate)
      $("freightSource").classList.toggle("warning", !!guessed)
      $("freightLabel").textContent = custom
        ? "Frete informado"
        : guessed
          ? "Frete simulado"
          : "Frete estimado"
    }
    function refresh(wait = 0) {
      if (!item) {
        render()
        return
      }
      clearTimeout(timer)
      const seq = ++revision
      quotes = {}
      errors = {}
      if (!(value("price") > 0)) {
        busy = false
        render()
        return
      }
      const params = {
        organizationId: item.organizationId,
        item_id: item.itemId || item.quoteItemId,
        category_id: item.category,
        price: String(value("price")),
        free_shipping: String(sellerFree()),
        variation_id: item.variationId,
        product_id: item.productId,
        ...(item.specialCategory ? { special_category: "true" } : {}),
        ...(item.dimensionsSource ? { dimensions_source: item.dimensionsSource } : {}),
        ...(item.volumeWeight?.grams ? { volume_weight: String(item.volumeWeight.grams) } : {}),
        auto_shipping: "true",
      }
      if (/^[a-z_]+$/.test(item.logistics || "")) params.logistic_type = item.logistics
      if (/^[a-z0-9_]+$/.test(item.mode || "")) params.shipping_mode = item.mode
      if (/^\d+x\d+x\d+,\d+$/.test(item.dimensions || "")) params.dimensions = item.dimensions
      if (Number.isSafeInteger(item.physicalWeight?.grams) && item.physicalWeight.grams > 0)
        params.physical_weight = String(item.physicalWeight.grams)
      if (["new", "used", "not_specified"].includes(item.condition))
        params.condition = item.condition
      // Catalog and suggested categories often have no package measurements.
      // The simulator defaults to a new product unless the listing says otherwise.
      else params.condition = "new"
      busy = true
      render()
      timer = setTimeout(async () => {
        await Promise.all(
          Object.keys(types).map(async (key) => {
            try {
              const r = await request("BRANCH_V2_QUOTE", { ...params, listing_type_id: key })
              if (!alive() || seq !== revision) return
              if (!r?.ok) throw new Error(r?.error || "Tarifa indisponível.")
              if (r.organizationId !== item.organizationId)
                throw new Error("Empresa alterada. Recarregue o anúncio.")
              if (
                (!Number.isFinite(r.fee) || r.fee < 0) &&
                !Number.isFinite(r.shippingEstimate?.cost) &&
                !Number.isFinite(r.shippingCost)
              )
                throw new Error("Confira a tarifa de venda.")
              quotes[key] = r
            } catch (e) {
              if (alive() && seq === revision)
                errors[key] = e.message || "Não foi possível consultar a tarifa."
            }
            if (alive() && seq === revision) render()
          }),
        )
        if (!alive() || seq !== revision) return
        busy = false
        render()
      }, wait)
    }
    for (const key in types)
      $(key).onclick = () => {
        written.add("plan")
        if (key !== plan) $("manualFeeValue").value = ""
        plan = key
        render()
      }
    shadow.querySelectorAll("input").forEach((el) => {
      let previous = el.value
      el.addEventListener("focus", () => {
        previous = el.value
      })
      el.addEventListener("input", () => {
        if (el.inputMode === "decimal") {
          let raw = el.value
            .trim()
            .replace(/^R\$\s*/, "")
            .replace(/\s/g, "")
          if (/^\d{1,3}(?:\.\d{3})+(?:,\d{0,2})?$/.test(raw)) raw = raw.replace(/\./g, "")
          raw = raw.replace(".", ",").replace(/^,/, "0,")
          if (
            !/^\d{0,10}(?:,\d{0,2})?$/.test(raw) ||
            (el.id === "tax" && Number(raw.replace(",", ".")) > 100)
          ) {
            el.value = previous
            return
          }
          if (el.value !== raw) el.value = raw
          previous = raw
        }
        written.add(el.id)
        if (el.id === "price") {
          $("manualFeeValue").value = ""
          refresh(220)
        } else render()
      })
      if (el.inputMode === "decimal" && el.id !== "tax")
        el.addEventListener("blur", () => {
          const n = value(el.id)
          if (Number.isFinite(n)) el.value = n.toFixed(2).replace(".", ",")
        })
    })
    const catalog = globalThis.BranchCatalog.bind({
      $,
      money,
      request,
      alive,
      read: () => readOffer(),
      company: () => item?.organizationId,
    })
    async function loadItem() {
      clearTimeout(timer)
      const offer = readOffer()
      if (
        (reading.item_id && offer.item_id && reading.item_id !== offer.item_id) ||
        (reading.variation_id && reading.variation_id !== offer.variation_id)
      ) {
        for (const key of ["price", "shipping", "cost", "manualFeeValue"]) {
          written.delete(key)
          $(key).value = ""
        }
        $("free").checked = true
      }
      catalog.reset(offer)
      $("pageKind").innerHTML = page.typeBadge(type)
      reading = offer
      offerKey = JSON.stringify(offer)
      const pagePrice = (lastPagePrice = page.extractPriceFromPage())
      if (!written.has("price")) $("price").value = ""
      setPrice(pagePrice)
      const seq = ++revision
      item = null
      quotes = {}
      errors = {}
      busy = true
      render()
      try {
        if (!offer.item_id && !offer.product_id && !offer.title && !offer.category_id)
          throw new Error("Aguarde o anúncio carregar e tente novamente.")
        const data = await request("BRANCH_ITEM", { ...offer, organizationId: company })
        if (!alive() || seq !== revision) return
        if (!data?.ok || !data.organizationId)
          throw new Error(data?.error || "Dados do anúncio indisponíveis.")
        item = data
        if (
          offer.item_id &&
          item.itemId === offer.item_id &&
          typeof item.catalogListing === "boolean"
        ) {
          $("pageKind").innerHTML = page.typeBadge(item.catalogListing ? "catalog" : "traditional")
        }
        shadow.querySelector(".brand").title = item.company || "Branch Hunter"
        if (!Number.isFinite(value("price"))) setPrice(item.price)
        selectPlan()
        // Only the user can select the manual mode.
        refresh()
      } catch (error) {
        if (alive() && seq === revision) {
          errors[plan] = error?.message || "Não foi possível identificar o anúncio."
          busy = false
          render()
        }
      }
    }
    checkOffer = () => {
      if (JSON.stringify(readOffer()) !== offerKey) void loadItem()
      else if (!written.has("price")) {
        const next = page.extractPriceFromPage()
        if (next > 0 && next !== lastPagePrice) {
          lastPagePrice = next
          setPrice(next)
          $("manualFeeValue").value = ""
          refresh()
        }
      }
    }
    globalThis.addEventListener?.("focus", resume)
    if (!demo && preferences) applyPreferences(preferences)
    void loadItem()
    return (next) => {
      applyPreferences(next)
      render()
    }
  }
  mount()
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.type !== "BRANCH_OPEN_CALCULATOR") return false
    mount()
    const host = activeUrl ? document.getElementById(hostId) : null
    host?.scrollIntoView({ block: "center", behavior: "smooth" })
    respond({ ok: !!host })
    return false
  })
  let queued = false
  function schedule() {
    // In-page navigation can reuse the previous product's DOM for a moment.
    // Close its dialog immediately, then wait for the new page to settle.
    if (activeUrl && activeUrl !== location.href) unmount()
    if (queued || !productType()) return
    queued = true
    setTimeout(() => {
      queued = false
      mount()
    }, 600)
  }
  globalThis.navigation?.addEventListener("currententrychange", schedule)
  globalThis.addEventListener?.("popstate", schedule)
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true })
})()
