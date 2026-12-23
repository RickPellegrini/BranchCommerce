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
      .freight-help {color:#46646b;font-size:11px;display:block;margin:3px 0 5px}
      .modes {background:#f1f6f6;border-radius:8px;padding:3px 7px}
      .reference {margin-top:8px;border:1px solid #cbdde5;background:#f0f7fa;border-radius:8px;padding:8px;color:#365763;font-size:12px}
      .reference summary {cursor:pointer;font-weight:600}
      .reference label {display:flex;align-items:flex-start;gap:5px;margin:7px 0}
      .reference input[type=checkbox] {accent-color:#137854}
      .reference a {color:#176b79;text-decoration:underline}
      .reference .input {height:32px}
      .line .ico {color:#98641b;margin-right:4px}
      .payout .ico {color:#16775b}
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
      .row input {accent-color:#147653;cursor:pointer;width:15px;height:15px;flex:none}
      #manual {margin-top:7px}
      .line {font-size:12px;color:#455c52;min-height:23px}
      .line b {color:#1d362c;font-weight:600}
      .payout {border-top:1px solid #e1e9e3;padding-top:9px;margin-top:6px;color:#173c30;font-size:14px;font-weight:650}
      .payout b {font-size:16px;letter-spacing:-.25px}
      .payout small {display:block}
      .box {background:#edf8f1;color:#0c5b40;border-radius:10px;padding:12px;font-weight:500;font-size:12px}
      .box.loss {background:#fff1ef;color:#a02822}
      #profit {display:block;font-size:24px;font-weight:700;letter-spacing:-.6px}
      .box .pair {grid-template-columns:1fr 1fr;margin-top:7px;border-top:1px solid #163d2e22;padding-top:8px}
      .box .pair div {display:grid;gap:1px}
      .box b {font-size:14px}
      #message {font-size:12px;color:#52665d;line-height:1.45;overflow-wrap:anywhere}
      #retry {font-size:12px;font-weight:600;background:transparent;padding:0;border:0;color:#116346;text-decoration:underline;text-underline-offset:2px}
      @container (max-width: 292px) {article{padding:12px;gap:11px}.plans button{padding:8px}.fees small{width:100%}.input{padding:0 7px;gap:4px}}
      @container (max-width: 230px) {.brand{display:none}.pair{grid-template-columns:minmax(0,1fr)}.plan-title:after{display:none}.fees b{font-size:12px}.plans button{padding:6px}.payout small{display:none}}
    </style>
    <article aria-label="Calculadora Branch Hunter" lang="pt-BR">
      <header>${icon("calculator")}Calculadora<span class="brand"><b aria-hidden="true">b.</b>Branch Hunter</span></header>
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
        <small class="freight-help">Grátis para o comprador pode ter custo para o vendedor.</small>
        <div class="modes" role="radiogroup" aria-label="Frete">
          <label class="row"><input type="radio" name="freight" id="free" checked>Grátis ao comprador</label>
          <label class="row"><input type="radio" name="freight" id="custom">Frete personalizado</label>
        </div>
        <details class="reference" id="reference">
          <summary>Referência pela tabela do ML</summary>
          <label><input id="green" type="checkbox">Confirmo produto novo, reputação verde / MercadoLíder ou sem reputação, sem categoria especial.</label>
          <label><input id="fast" type="checkbox">Frete rápido opcional abaixo de R$ 79</label>
          <label for="grams">Peso faturável (g), se conhecido</label>
          <span class="input"><input id="grams" inputmode="numeric" placeholder="Automático quando disponível"></span>
          <small>Use o peso faturável do pacote, considerando o volume. <a href="https://www.mercadolivre.com.br/ajuda/40538" target="_blank" rel="noreferrer">Consultar tabela</a></small>
        </details>
        <div id="manual" hidden>${field("shipping", "Valor do frete")}</div>
      </div>
      <div>
        <div class="line"><span>${icon("tag")}Tarifa de venda</span><b id="fee">—</b></div>
        <div class="line"><span>Custo do frete ao vendedor</span><b id="freight">—</b></div>
        <div class="line payout"><span>${icon("wallet")}Payout<small>Após tarifa e frete</small></span><b id="payout">—</b></div>
        <div class="line"><span>Imposto</span><b id="taxValue">—</b></div>
      </div>
      <div class="box" aria-live="polite">Lucro líquido estimado<strong id="profit">—</strong>
        <div class="pair"><div>Margem<b id="margin">—</b></div><div>ROI<b id="roi">—</b></div></div>
      </div>
      <div id="message" role="status"></div>
      <button id="retry" hidden type="button">Tentar novamente</button>
    </article>`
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
      status = "Consultando anúncio…",
      item
    dispose = () => {
      clearTimeout(timer)
      clearTimeout(weightTimer)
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
    // A manual seller cost does not change the buyer's shipping benefit.
    const freeForBuyer = () =>
      $("free").checked || !!item?.mandatoryFreeShipping || !!item?.freeShipping
    function render() {
      const price = value("price"),
        q = quotes[plan],
        custom = $("custom").checked
      if (custom && !written.has("shipping") && !freeForBuyer()) {
        $("shipping").value = Number.isFinite(q?.shippingCost)
          ? q.shippingCost.toFixed(2).replace(".", ",")
          : ""
      }
      const shipping = custom ? value("shipping") : (q?.shippingCost ?? q?.referenceShipping)
      const fee = q?.fee
      const tax = Math.round((cents(price) * cents(value("tax"))) / 10000) / 100
      $("manual").hidden = !custom
      $("reference").hidden = custom || Number.isFinite(q?.shippingCost)
      $("grams").placeholder = Number.isFinite(q?.billableWeight)
        ? "Automático: " + q.billableWeight + " g"
        : "Informe se souber"
      for (const key in types) {
        $(key).setAttribute("aria-pressed", String(key === plan))
        $("rate_" + key).textContent =
          busy && !quotes[key] && !errors[key]
            ? "…"
            : (quotes[key]?.partial ? "≈ " : "") + money(quotes[key]?.fee)
        $("pct_" + key).textContent = Number.isFinite(quotes[key]?.commissionPercent)
          ? pct(quotes[key].commissionPercent)
          : ""
      }
      const result = globalThis.BranchProfitCore.calculateProfit({
        price,
        productCost: value("cost"),
        marketplaceFee: fee,
        shipping,
        tax,
        otherCosts: 0,
      })
      const payout = [price, fee, shipping].every(Number.isFinite)
        ? (cents(price) - cents(fee) - cents(shipping)) / 100
        : null
      $("profit").textContent = money(result?.netProfit)
      $("profit").parentElement.classList.toggle("loss", !!result && result.netProfit < 0)
      $("margin").textContent = pct(result?.margin)
      $("roi").textContent = pct(result?.roi)
      $("freight").textContent =
        !custom && q?.shippingCost == null && Number.isFinite(q?.referenceShipping)
          ? "≈ " + money(shipping)
          : money(shipping)
      $("fee").textContent = money(fee)
      $("taxValue").textContent = money(tax)
      $("payout").textContent = money(payout)
      $("retry").hidden =
        busy ||
        (!!item && !(price > 0)) ||
        (Object.keys(quotes).length === 2 && (custom || Number.isFinite(shipping)))
      $("message").textContent = !q
        ? errors[plan] || status || "Tarifa indisponível para este tipo de anúncio."
        : [
            item.categorySource === "suggestion"
              ? "Tarifa de referência para a categoria sugerida pelo Mercado Livre" +
                (item.categoryName ? " (" + item.categoryName + ")." : ".")
              : q.partial
                ? "Tarifa de referência. Faltam dados de envio para confirmar a cotação."
                : "",
            !custom && q?.shippingCost == null && Number.isFinite(q?.referenceShipping)
              ? "Frete estimado pela tabela de referência."
              : !Number.isFinite(shipping)
                ? custom
                  ? "Informe o valor do frete."
                  : "Custo do vendedor indisponível. Consulte a tabela ou informe o frete personalizado."
                : !Number.isFinite(value("cost"))
                  ? "Informe o custo do produto para ver o lucro."
                  : "",
            !Number.isFinite(value("tax")) ? "Informe o imposto." : "",
            q.fixedFee > 0 ? "Tarifa fixa de " + money(q.fixedFee) + " já incluída." : "",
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
        status = "Informe o preço de venda."
        render()
        return
      }
      const params = {
        organizationId: item.organizationId,
        item_id: item.itemId,
        category_id: item.category,
        price: String(value("price")),
        free_shipping: String(freeForBuyer()),
      }
      if (/^[a-z_]+$/.test(item.logistics || "")) params.logistic_type = item.logistics
      if (/^[a-z0-9_]+$/.test(item.mode || "")) params.shipping_mode = item.mode
      if (/^\d+x\d+x\d+,\d+$/.test(item.dimensions || "")) params.dimensions = item.dimensions
      if (["new", "used", "not_specified"].includes(item.condition))
        params.condition = item.condition
      if ($("free").checked && $("green").checked) {
        params.reference_green = "true"
        params.reference_fast = String($("fast").checked)
        if (/^[1-9]\d{0,6}$/.test($("grams").value.trim()))
          params.reference_grams = $("grams").value.trim()
        if (!params.condition) params.condition = "new"
      }
      busy = true
      status = "Consultando tarifas…"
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
              if (!Number.isFinite(r.fee) || r.fee < 0) throw new Error("Tarifa indisponível.")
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
        status = ""
        render()
      }, wait)
    }
    for (const key in types)
      $(key).onclick = () => {
        written.add("plan")
        plan = key
        render()
      }
    for (const key of ["green", "fast"]) $(key).addEventListener("change", () => refresh())
    let weightTimer
    $("grams").addEventListener("input", () => {
      $("grams").value = $("grams").value.replace(/\D/g, "").slice(0, 7)
      if ($("green").checked) {
        clearTimeout(weightTimer)
        weightTimer = setTimeout(() => refresh(), 400)
      }
    })
    shadow.querySelectorAll("input").forEach((el) => {
      if (["green", "fast", "grams"].includes(el.id)) return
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
        if (el.id === "price") refresh(220)
        else if (
          el.type === "radio" &&
          item?.itemId &&
          !item.mandatoryFreeShipping &&
          !item.freeShipping
        )
          refresh()
        else render()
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
      offerKey = JSON.stringify(offer)
      const pagePrice = page.extractPriceFromPage()
      if (!written.has("price")) $("price").value = ""
      setPrice(pagePrice)
      const seq = ++revision
      item = null
      quotes = {}
      errors = {}
      status = "Consultando anúncio…"
      busy = true
      render()
      try {
        if (!offer.item_id && !offer.title && !offer.category_id)
          throw new Error("Aguarde o anúncio carregar e tente novamente.")
        const data = await request("BRANCH_ITEM", offer)
        if (!alive() || seq !== revision) return
        if (!data?.ok || !data.category || !data.organizationId)
          throw new Error(data?.error || "Dados do anúncio indisponíveis.")
        item = data
        shadow.querySelector(".brand").title = item.company || "Branch Hunter"
        if (!Number.isFinite(value("price"))) setPrice(item.price)
        if (!written.has("plan") && Object.hasOwn(types, item.listingType)) plan = item.listingType
        if (!written.has("free") && !written.has("custom")) {
          const mode =
            item.freeShipping === false && !item.mandatoryFreeShipping ? "custom" : "free"
          $(mode).checked = true
        }
        refresh()
      } catch (err) {
        if (alive() && seq === revision) {
          busy = false
          status = err.message || "Cotação indisponível."
          render()
        }
      }
    }
    $("retry").onclick = loadItem
    checkOffer = () => {
      if (JSON.stringify(page.readOffer()) !== offerKey) void loadItem()
      else if (!written.has("price") && !Number.isFinite(value("price"))) {
        setPrice(page.extractPriceFromPage())
        if (value("price") > 0) refresh()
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
