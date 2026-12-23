;(() => {
  const hostId = "branch-hunter-v2"
  const money = (n) =>
    Number.isFinite(n) ? n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—"
  const pct = (n) =>
    Number.isFinite(n) ? n.toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "%" : "—"
  const request = async (type, params) => {
    try {
      return await chrome.runtime.sendMessage({ type, params })
    } catch {
      return { ok: false, error: "Recarregue a página do anúncio para reconectar a extensão." }
    }
  }
  let activeUrl = "",
    dispose = () => {},
    checkOffer = () => {}
  function mount() {
    const existing = document.getElementById(hostId)
    if (activeUrl === location.href && existing) return checkOffer()
    dispose()
    existing?.remove()
    const anchor =
      document.querySelector(".ui-pdp-price") ||
      document.querySelector("h1.ui-pdp-title, [data-testid='product-title']")
    if (!anchor || !/MLB(?:U|-)?\d+/i.test(location.pathname)) return
    const url = (activeUrl = location.href)
    const host = document.createElement("section")
    host.id = hostId
    const shadow = host.attachShadow({ mode: "closed" })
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
        receipt: '<path d="M5 3h14v18l-3-2-4 2-4-2-3 2zM8 8h8m-8 4h8"/>',
        wallet: '<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 8V5l14-3v3m0 7h4"/>',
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
    const modeCard = (id, title, description, help, checked = false) =>
      `<div class="mode-card"><div class="mode-copy"><div class="mode-heading">${title}${hint(title, help)}</div><small>${description}</small></div>
      <label class="switch"><input type="radio" name="freight" id="${id}" aria-label="${title}" ${checked ? "checked" : ""}><span></span></label></div>`
    const types = { gold_special: "Clássico", gold_pro: "Premium" }
    shadow.innerHTML = `<style>
      :host {display:block; width:100%; max-width:490px; min-width:0; margin:16px 0;
        font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;
        color:#1e332d;text-align:left;letter-spacing:normal;font-variant-numeric:tabular-nums;container-type:inline-size}
      * {box-sizing:border-box}
      [hidden],#message:empty {display:none!important}
      article {background:#fff;border:1px solid #dce4df;border-radius:14px; padding:15px;display:grid;
        gap:13px;grid-template-columns:minmax(0,1fr);box-shadow:0 3px 12px #163b290b}
      header,.row,.line,.input,.plan-title,.fees,.brand {display:flex;align-items:center;justify-content:space-between;gap:6px}
      .ico {width:16px;height:16px;flex:none;vertical-align:middle}
      header {justify-content:flex-start!important;gap:8px!important}
      header>.ico {width:21px;height:21px;color:#16775b;background:#dcf3e7;box-sizing:content-box;padding:5px;border-radius:8px}
      header .brand {margin-left:auto}
      .caption .ico {color:#8b5e12;margin-right:4px}
      .freight-title {display:flex;align-items:center;gap:6px;color:#176b79;font-weight:650}
      .freight-title .ico {background:#dff3f6;padding:4px;box-sizing:content-box;border-radius:6px}
      .plans button:last-child {border-color:#d7c9ea}
      .plans button:last-child[aria-pressed=true] {background:#f2ebfc;color:#66409a;border-color:#8055b5;box-shadow:inset 0 0 0 .5px #8055b5}
      .plans button:last-child[aria-pressed=true] .plan-title:after {background:#8055b5;border-color:#8055b5}
      header {font-size:17px;letter-spacing:-.45px;font-weight:700}
      .brand {font-size:11px;letter-spacing:-.15px;color:#345548;font-weight:600;white-space:nowrap}
      .brand b {display:grid;place-items:center;background:#acf084;color:#154532;width:19px;height:19px;border-radius:6px;font-size:14px;line-height:1;letter-spacing:-.6px}
      label,.caption {font-size:12px;font-weight:600;color:#30453c;min-width:0}
      .field {display:grid;gap:5px;grid-template-columns:minmax(0,1fr)}
      .pair,.plans {display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:9px}
      .plans {grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:5px}
      input,button {margin:0;color:inherit;font:inherit;min-width:0}
      .input {border:1px solid #cad7cf;border-radius:8px;min-width:0;padding:0 10px;height:39px;background:#fff;gap:7px}
      .unit {white-space:nowrap;word-break:normal;overflow-wrap:normal;flex:0 0 auto;font-size:13px;color:#52685e;font-weight:500;line-height:1}
      .percent .unit {order:1}
      .input input {flex:1 1 0;width:0;line-height:1.3;font-size:15px;font-weight:600;color:#162e25;outline:0;border:0;background:transparent;padding:0}
      .input input::placeholder {color:#87978f;font-weight:400}
      .input:focus-within,button:focus-visible,input[type=radio]:focus-visible {outline:2px solid #248467;outline-offset:2px}
      button,.row {cursor:pointer}
      .plans button {border:1px solid #d2dcd6;background:#fff;border-radius:9px;padding:8px 10px;display:grid;gap:4px;text-align:left}
      .plans button:hover {border-color:#40916d}
      .plans [aria-pressed=true] {color:#0a6045;border-color:#137854;background:#edf9f1;box-shadow:inset 0 0 0 0.5px #137854}
      .plan-title {font-weight:600;font-size:12px}
      .plan-title:after {content:"";width:11px;height:11px;flex:none;border:1px solid #b1c3b9;background:white;border-radius:50%}
      [aria-pressed=true] .plan-title:after {border-color:#147653;background:#147653;box-shadow:inset 0 0 0 2px #fff}
      .fees {gap:3px 6px;flex-wrap:wrap;line-height:1.3}
      .fees b {font-size:14px;white-space:nowrap;letter-spacing:-.25px}
      small {font-weight:500;font-size:11px;color:#52685e}
      .fees small:empty {display:none}
      .modes {display:flex;flex-wrap:wrap;gap:2px 16px;justify-content:space-between}
      .row {min-height:32px;justify-content:flex-start;font-weight:500}
      .row:has(:checked) {color:#0a6045;font-weight:600}
      .modes {display:grid;background:transparent;padding:0;gap:8px}
      .mode-card {position:relative;display:flex;align-items:center;justify-content:space-between;gap:8px;
        padding:10px;border:1px solid #dce4df;border-radius:10px;background:#fff}
      .mode-card:has(input:checked) {border-color:#b9d9ca;background:#f4faf6}
      .mode-copy {min-width:0}
      .mode-heading {display:flex;align-items:center;gap:3px;font-weight:650;color:#253e32}
      .mode-copy small {display:block;font-weight:400;line-height:1.35}
      .switch {position:relative;display:block;width:38px;height:22px;flex:none;cursor:pointer}
      .switch input {position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;margin:0}
      .switch span {display:block;width:100%;height:100%;background:#c5d0c9;border-radius:20px;pointer-events:none}
      .switch span:after {content:"";display:block;width:16px;height:16px;margin:3px;background:white;border-radius:50%;transition:transform .15s}
      .switch input:checked + span {background:#21805d}
      .switch input:checked + span:after {transform:translateX(16px)}
      .switch input:focus-visible + span {outline:2px solid #21805d;outline-offset:2px}
      .hint {position:relative;display:inline-block;font-size:12px;font-weight:400}
      .hint summary {list-style:none;display:grid;place-items:center;width:22px;height:22px;color:#687970;cursor:pointer}
      .hint summary::-webkit-details-marker {display:none}
      .hint summary:focus-visible {outline:2px solid #21805d;border-radius:50%}
      .hint svg {width:15px;height:15px}
      .hint-text {position:absolute;top:100%;left:0;z-index:5;width:190px;padding:9px 11px;border-radius:8px;background:#20372d;color:white;box-shadow:0 4px 12px #10271c26}
      @media (prefers-reduced-motion:reduce) {.switch span:after {transition:none}}
      #manual {margin-top:7px}
      .summary {display:grid;gap:0}
      .line {display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:33px;
        border-bottom:1px solid #e4e9e6;font-size:12px;color:#52665d}
      .line:last-child {border-bottom:0}
      .line-label,.amount {display:flex;align-items:center;gap:4px;min-width:0}
      .line-label {flex-wrap:wrap}
      .line-label > .ico {width:14px;height:14px;margin:0;color:#537466}
      .line .hint summary {width:17px;height:20px}
      .line .hint svg {width:13px;height:13px}
      .line b {color:#20372d;font-weight:650;white-space:nowrap}
      .amount {flex:none}
      .amount small {font-size:10px;font-weight:400}
      .badge {padding:2px 5px;border-radius:5px;background:#e4f5eb;color:#17694d;font-size:10px;font-weight:600;white-space:nowrap}
      .result-line,.result-line b,.result-line .line-label > .ico {color:#265fc2}
      .mode-card {padding:6px 9px;min-height:40px}
      .modes {gap:5px}
      .mode-copy small {font-size:10px}
      .modes {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin-top:5px}
      .mode-card {min-width:0;min-height:34px;padding:5px 7px;gap:4px}
      .mode-heading {font-size:11px;gap:1px}
      .mode-copy small {display:none}
      .mode-heading .hint summary {width:16px;height:18px}
      .mode-heading .hint svg {width:12px;height:12px}
      .switch {width:15px;height:15px}
      .switch input {opacity:1;appearance:auto;accent-color:#21805d}
      .switch span {display:none}
      .summary {border-top:1px solid #e4e9e6}
      .cost-line .line-label > .ico {color:#8055a3}
      .freight-line .line-label > .ico {color:#167788}
      .fee-line .line-label > .ico {color:#a66a16}
      .tax-line .line-label > .ico {color:#a65360}
      .metric-line .line-label > .ico {color:#426fba}
      .profit-line .line-label > .ico {color:#168057}
      .profit-line {border-top:1px solid #bdd9c9;margin-top:3px;color:#126348;font-weight:650}
      .profit-line b {color:#126348;font-size:16px}
      .profit-line.loss,.profit-line.loss b {color:#a02822}
      #freightSource {font-size:11px;line-height:1.35;color:#116257;margin:-2px 0 7px;overflow-wrap:anywhere}
      #freightSource.warning {color:#8a4b07}
      #freightSource:empty {display:none}
      #diagnostic {font-size:11px;color:#546962} #diagnostic summary{cursor:pointer}
      .summary-note {font-size:11px;color:#52665d;line-height:1.4}
      .summary-note:empty {display:none}
      #message {font-size:12px;color:#52665d;line-height:1.45;overflow-wrap:anywhere}
      #retry {font-size:12px;font-weight:600;background:transparent;padding:0;border:0;color:#116346;text-decoration:underline;text-underline-offset:2px}
      @container (max-width: 292px) {article{padding:12px;gap:11px}.plans button{padding:8px}.fees small{width:100%}.input{padding:0 7px;gap:4px}}
      @container (max-width: 230px) {.brand{display:none}.pair{grid-template-columns:minmax(0,1fr)}.plan-title:after{display:none}.fees b{font-size:12px}.plans button{padding:6px}.payout small{display:none}}
    </style>
    <article aria-label="Calculadora Branch Hunter" lang="pt-BR">
      <header>${icon("calculator")}Calculadora<span class="brand"><b aria-hidden="true">b.</b>Branch Hunter ${chrome.runtime.getManifest().version}</span></header>
      ${field("price", "Preço de venda")}
      <div><span class="caption">${icon("tag")}Tipo de anúncio</span>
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
      <div class="pair">${field("cost", "Custo do produto")}${field("tax", "Imposto", "%", "0")}</div>
      <div>
        <div class="freight-title">${icon("truck")}Frete</div>
        <div class="modes" role="radiogroup" aria-label="Frete">
          ${modeCard("free", "Frete grátis", "Grátis para o comprador.", "O vendedor pode pagar parte ou todo o envio. O valor exibido considera o custo do vendedor quando disponível.", true)}
          ${modeCard("custom", "Frete personalizado", "Informe o custo do envio.", "Substitui o custo estimado do vendedor pelo valor que você informar. Escolher esta opção não altera o frete anunciado.")}
        </div>
        <div id="manual" hidden>${field("shipping", "Custo do frete ao vendedor")}</div>
      </div>
      <div id="manualFee" hidden>${field("manualFeeValue", "Tarifa manual do anúncio")}</div>
      <div class="summary" aria-label="Resumo da venda">
        <div class="line freight-line"><span class="line-label">${icon("truck")}<span id="freightLabel">Frete estimado</span> ${hint("Frete estimado", "Estimativa antes da venda. Sem cotação, usamos medidas, amostras ou um peso suposto. No frete personalizado vale o custo informado.")}<span id="freeBadge" class="badge" hidden>grátis p/ comprador</span></span><span class="amount"><b id="freight">—</b></span></div>
        <div id="freightSource" aria-live="polite"></div>
        <div class="line fee-line"><span class="line-label">${icon("tag")}Taxa ML ${hint("Taxa ML", "Tarifa do tipo de anúncio selecionado, incluindo eventual parcela fixa informada.")}</span><span class="amount"><b id="fee">—</b><small id="feePct"></small></span></div>
        <div class="line tax-line"><span class="line-label">${icon("percent")}Imposto ${hint("Imposto", "Alíquota informada aplicada ao preço de venda.")}</span><span class="amount"><b id="taxValue">—</b><small id="taxPct"></small></span></div>
        <div class="line cost-line"><span class="line-label">${icon("box")}Custo do produto ${hint("Custo do produto", "Valor de aquisição por unidade.")}</span><b id="productCost">—</b></div>
        <div class="line profit-line" id="profitRow"><span class="line-label">${icon("chart")}Lucro estimado ${hint("Lucro", "Valor líquido menos o custo do produto.")}</span><b id="profit">—</b></div>
        <div class="line metric-line"><span class="line-label">${icon("percent")}Margem ${hint("Margem", "Lucro dividido pelo preço de venda.")}</span><b id="margin">—</b></div>
        <div class="line metric-line"><span class="line-label">${icon("target")}ROI ${hint("ROI", "Lucro dividido pelo custo do produto.")}</span><b id="roi">—</b></div>
      </div>
      <div id="assumptions" class="summary-note"></div>
      <div id="message" role="status"></div>
      <button id="retry" hidden type="button">Tentar novamente</button>
      <details id="diagnostic" hidden>
        <summary>Diagnóstico do frete</summary>
        <pre id="diagnosticText" style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:11px"></pre>
        <button id="copyDiagnostic" type="button">Copiar diagnóstico</button>
      </details>
    </article>`
    shadow.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        const hint = event.target.closest?.(".hint[open]")
        if (hint) {
          hint.open = false
          hint.querySelector("summary")?.focus()
        }
      }
    })
    shadow.addEventListener("click", (event) => {
      shadow.querySelectorAll(".hint[open]").forEach((hint) => {
        if (!hint.contains(event.target)) hint.open = false
      })
    })
    anchor.insertAdjacentElement("afterend", host)
    const $ = (key) => shadow.getElementById(key)
    const written = new Set()
    let plan = "gold_special",
      quotes = {},
      errors = {},
      offerKey,
      timer,
      revision = 0,
      busy = true,
      item
    dispose = () => {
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
    const setPrice = (n) => {
      if (Number.isFinite(n) && n > 0 && !written.has("price")) {
        $("price").value = n.toFixed(2).replace(".", ",")
      }
    }
    const page = globalThis.BranchHunterPageUtils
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
      $("manualFee").hidden = Number.isFinite(q?.fee)
      for (const key in types) {
        $(key).setAttribute("aria-pressed", String(key === plan))
        $("rate_" + key).textContent =
          busy && !quotes[key] && !errors[key]
            ? "…"
            : Number.isFinite(quotes[key]?.fee)
              ? (quotes[key]?.partial ? "≈ " : "") + money(quotes[key].fee)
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
        otherCosts: 0,
      })
      const result = Number.isFinite(fee) ? scenario.result : null
      const labels = {
        productCost: "custo do produto",
        marketplaceFee: "tarifa",
        shipping: "frete",
        tax: "imposto",
      }
      const missing = scenario.missing.map((key) => labels[key]).filter(Boolean)
      $("assumptions").textContent =
        missing.includes("frete") && custom
          ? "Informe seu custo de envio."
          : missing.length && !busy
            ? "Para refinar, informe " + missing.join(", ") + "."
            : ""
      $("profit").textContent = result ? money(result.netProfit) : "—"
      $("profitRow").classList.toggle("loss", !!result && result.netProfit < 0)
      $("margin").textContent = pct(result?.margin)
      $("roi").textContent = pct(result?.roi)
      $("freight").textContent = Number.isFinite(shipping)
        ? (custom || estimate?.source === "flex" ? "" : "≈ ") + money(shipping)
        : "—"
      $("freeBadge").hidden = !freeForBuyer()
      $("fee").textContent = Number.isFinite(fee) ? money(fee) : "A informar"
      $("feePct").textContent = Number.isFinite(q?.commissionPercent)
        ? pct(q.commissionPercent)
        : ""
      $("taxValue").textContent = money(tax)
      $("taxPct").textContent = Number.isFinite(value("tax")) ? pct(value("tax")) : ""
      $("productCost").textContent = money(value("cost"))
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
      $("freightSource").textContent = describeFreight(estimate)
      $("freightSource").classList.toggle("warning", !!guessed)
      $("freightLabel").textContent = custom
        ? "Frete informado"
        : guessed
          ? "Frete simulado"
          : "Frete estimado"
      $("diagnostic").hidden =
        busy || custom || (!guessed && !errors[plan] && Number.isFinite(shipping))
      $("diagnosticText").textContent = JSON.stringify(
        {
          version: chrome.runtime.getManifest().version,
          categorySource: item?.categorySource ?? null,
          catalogStatus: item?.catalogStatus ?? null,
          hasCategory: !!item?.category,
          hasDimensions: !!(item?.dimensions || reading.page_dimensions),
          hasVariation: !!item?.variationId,
          quote: q?.shippingDebug ?? null,
          chosen: estimate?.source ?? null,
          grams: estimate?.grams ?? null,
          error: errors[plan] ?? null,
        },
        null,
        2,
      )
      $("retry").hidden =
        busy ||
        !(price > 0) ||
        (Number.isFinite(q?.fee) && (custom || !guessed) && Object.keys(quotes).length === 2)
      $("message").textContent = !(price > 0)
        ? "Informe o preço de venda."
        : busy
          ? "Consultando valores…"
          : !q
            ? errors[plan] || "Confira a conexão com a BranchCommerce."
            : !Number.isFinite(q.fee)
              ? "Frete preservado. Confira a tarifa de venda."
              : [
                  item?.categorySource === "suggestion" || q.partial ? "Tarifa de referência." : "",
                  q.fixedFee > 0
                    ? "Parcela fixa de " + money(q.fixedFee) + " incluída na tarifa."
                    : "",
                ]
                  .filter(Boolean)
                  .join(" ")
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
    async function loadItem() {
      clearTimeout(timer)
      const offer = page.readOffer()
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
        const data = await request("BRANCH_ITEM", offer)
        if (!alive() || seq !== revision) return
        if (!data?.ok || !data.organizationId)
          throw new Error(data?.error || "Dados do anúncio indisponíveis.")
        item = data
        shadow.querySelector(".brand").title = item.company || "Branch Hunter"
        if (!Number.isFinite(value("price"))) setPrice(item.price)
        if (!written.has("plan") && Object.hasOwn(types, item.listingType)) plan = item.listingType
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
    $("copyDiagnostic").onclick = async () => {
      try {
        await navigator.clipboard.writeText($("diagnosticText").textContent)
        $("copyDiagnostic").textContent = "Copiado"
      } catch {
        $("copyDiagnostic").textContent = "Selecione o texto acima"
      }
    }
    $("retry").onclick = loadItem
    checkOffer = () => {
      if (JSON.stringify(page.readOffer()) !== offerKey) void loadItem()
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
    void loadItem()
  }
  mount()
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.type !== "BRANCH_OPEN_CALCULATOR") return false
    mount()
    const host = document.getElementById(hostId)
    host?.scrollIntoView({ block: "center", behavior: "smooth" })
    respond({ ok: !!host })
    return false
  })
  let queued = false
  new MutationObserver(() => {
    if (!queued && (activeUrl || /MLB(?:U|-)?\d+/i.test(location.pathname))) {
      queued = true
      setTimeout(() => {
        queued = false
        mount()
      }, 600)
    }
  }).observe(document.body, { childList: true, subtree: true })
})()
