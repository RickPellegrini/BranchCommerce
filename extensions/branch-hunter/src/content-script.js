;(() => {
  const hostId = "branch-hunter-v2"
  const money = (n) =>
    Number.isFinite(n) ? n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "—"
  const pct = (n) =>
    Number.isFinite(n) ? n.toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "%" : "—"
  let activeUrl = "",
    dispose = () => {}
  function mount() {
    const path = location.pathname,
      catalog = path.match(/\/p\/(MLB\d+)/i)
    const id = (catalog?.[1] || path.match(/MLB-?\d+/i)?.[0])?.toUpperCase().replace("-", "")
    const existing = document.getElementById(hostId)
    if (activeUrl === location.href && existing) return
    dispose()
    existing?.remove()
    const anchor =
      document.querySelector(".ui-pdp-price") ||
      document.querySelector("h1.ui-pdp-title, [data-testid='product-title']")
    if (!anchor || !id) return
    const url = (activeUrl = location.href)
    const host = document.createElement("section")
    host.id = hostId
    const shadow = host.attachShadow({ mode: "closed" })
    const field = (key, label, unit = "R$", value = "") =>
      `<label>${label}<span class="input"><small>${unit}</small><input inputmode="decimal" id="${key}" value="${value}" placeholder="0,00" autocomplete="off"></span></label>`
    const toggle = (key, label) =>
      `<label class="row">${label}<input type="checkbox" role="switch" id="${key}"></label>`
    const types = { gold_special: "Clássico", gold_pro: "Premium" }
    shadow.innerHTML = `<style>
 :host{display:block;margin:16px 0;font:13px/1.45 system-ui;color:#20352e;text-align:left;max-width:490px;min-width:0}
 *{box-sizing:border-box}article{background:white;border:1px solid #d7e1db;border-radius:16px;padding:15px;display:grid;gap:12px;box-shadow:0 4px 16px #164c3010}
 header,.row,.line,.input{display:flex;align-items:center;justify-content:space-between;gap:8px}header{font-weight:730;font-size:18px;letter-spacing:-.4px}
 small,summary,#message{font-size:11px;color:#536d63;font-weight:500;overflow-wrap:anywhere}label{display:grid;gap:5px;min-width:0;font-weight:550;font-size:12px}
 .pair{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:10px}
 input,select,button{font:inherit;color:inherit;min-width:0;width:100%;background:white;border:1px solid #cfdbd4;border-radius:9px;padding:9px}
 .input{border:1px solid #cfdbd4;border-radius:9px;padding:0 10px;gap:5px}.input input{border:0;padding:9px 0;font-size:15px;font-weight:600;outline:none}
 .input:focus-within,:focus-visible{outline:2px solid #248467;outline-offset:1px}
 button,summary,.row{cursor:pointer}button{font-weight:650;color:#195843}button small{display:block;color:inherit}
 .plans{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:5px}button[aria-pressed=true]{background:#145940;color:white;border-color:#145940}
 #gold_pro[aria-pressed=true]{background:#864227;border-color:#864227}
 .row{display:flex;font-size:13px}.row input{appearance:none;background:#d1dbd6;border:0;width:36px;flex:none;padding:3px;border-radius:20px;cursor:pointer;margin:0}
 .row input:before{content:"";display:block;width:15px;height:15px;background:white;border-radius:100%}.row input:checked{background:#17694d}.row input:checked:before{transform:translateX(15px)}
 .box{background:#e9f6ee;color:#104c37;border-radius:12px;padding:13px}.box.loss{background:#fff0ec;color:#963328}
 #profit{display:block;font-size:24px;letter-spacing:-.6px;line-height:1.4}.box .pair{margin-top:9px;border-top:1px solid #163d2e22;padding-top:8px}.pair b{display:block}
 .line{font-size:12px;padding:4px 0}.line b{font-variant-numeric:tabular-nums}details label,details button{margin-top:8px}summary{font-size:12px;font-weight:650}
 [hidden]{display:none!important}#message:empty{display:none}#message{line-height:1.4}button:disabled{opacity:.55}
 </style><article aria-label="Calculadora Branch Hunter"><header>Calculadora<small>Branch Hunter</small></header>
 ${field("price", "Preço de venda")}
 <div>Tipo de anúncio<div class="plans" role="group" aria-label="Tipo de anúncio">${Object.entries(
   types,
 )
   .map(
     ([key, title]) =>
       `<button id="${key}" type="button">${title}<small id="rate_${key}">—</small></button>`,
   )
   .join("")}</div></div>
 <div class="pair">${field("cost", "Custo do produto")}${field("tax", "Imposto", "%", "0")}</div>
 ${toggle("free", "Frete grátis")}${toggle("custom", "Frete personalizado")}
 <div id="manual" hidden>${field("shipping", "Frete")}<small>Para Flex, use o custo contratado antes do crédito.</small>${field("credit", "Crédito Flex confirmado", "R$", "0")}</div>
 <div class="box" aria-live="polite">Lucro líquido estimado<strong id="profit">—</strong><div class="pair"><div>Margem<b id="margin">—</b></div><div>ROI<b id="roi">—</b></div></div></div>
 <div>${Object.entries({
   freight: "Frete",
   fee: "Tarifa ML",
   taxValue: "Imposto",
   payout: "Após tarifa e frete",
 })
   .map(([key, label]) => `<div class="line"><span>${label}</span><b id="${key}">—</b></div>`)
   .join("")}</div>
 <div id="message" role="status"></div>
 <div id="fallback" hidden>${field("percent", "Comissão estimada do tipo selecionado", "%")}</div>
 <details id="options"><summary>Outros custos e dados da cotação</summary>
 ${field("packaging", "Embalagem por unidade", "R$", "0")}
 ${field("full", "Full por unidade · armazenagem e operação", "R$", "0")}
 ${field("other", "Outros custos por unidade", "R$", "0")}
 <label>Categoria<input id="category_id" placeholder="MLB…"></label>
 <div class="pair"><label>Logística<input id="logistic_type" placeholder="fulfillment"></label><label>Modalidade<input id="shipping_mode" placeholder="me2"></label></div>
 <label>Condição<select id="condition"><option value="">Selecione</option><option value="new">Novo</option><option value="used">Usado</option><option value="not_specified">Não especificado</option></select></label>
 <label>Embalagem (A × L × C em cm, peso em g)<input id="dimensions" placeholder="9x17x22,462"></label>
 <label>Peso faturável (g)<input inputmode="numeric" id="billable_weight"></label>
 <button id="refresh" type="button">Atualizar cotação</button></details></article>`
    anchor.insertAdjacentElement("afterend", host)
    const $ = (key) => shadow.getElementById(key)
    const written = new Set(),
      rates = { gold_special: "", gold_pro: "" }
    let plan = "gold_special",
      quotes = {},
      timer,
      revision = 0,
      status = "Consultando anúncio…",
      organization
    dispose = () => {
      clearTimeout(timer)
      revision++
    }
    const alive = () => host.isConnected && url === location.href
    const value = (k) => ($(k).value.trim() ? Number($(k).value.replace(",", ".")) : NaN)
    const setPrice = (n) => {
      if (Number.isFinite(n) && n > 0) {
        $("price").value = n.toFixed(2).replace(".", ",")
        $("free").checked = n >= 79
      }
    }
    setPrice(globalThis.BranchHunterPageUtils.extractPriceFromPage())
    function render() {
      const price = value("price"),
        q = quotes[plan],
        custom = $("custom").checked
      const shipping = custom ? value("shipping") : q?.shippingCost
      const credit = custom ? value("credit") : 0
      const fee = q?.fee ?? (price * value("percent")) / 100
      const tax = (price * value("tax")) / 100
      $("manual").hidden = !custom
      $("fallback").hidden = !!q || !!timer
      for (const key in types) {
        $(key).setAttribute("aria-pressed", String(key === plan))
        $("rate_" + key).textContent = quotes[key]
          ? Number.isFinite(quotes[key].commissionPercent)
            ? pct(quotes[key].commissionPercent)
            : money(quotes[key].fee)
          : rates[key]
            ? pct(Number(rates[key].replace(",", "."))) + " est."
            : "—"
      }
      const result = globalThis.BranchProfitCore.calculateProfit({
        price,
        productCost: value("cost"),
        marketplaceFee: fee,
        shipping,
        tax,
        otherCosts: value("other"),
        packaging: value("packaging"),
        full: value("full"),
        credit,
      })
      $("profit").textContent = money(result?.netProfit)
      $("profit").parentElement.classList.toggle("loss", !!result && result.netProfit < 0)
      $("margin").textContent = pct(result?.margin)
      $("roi").textContent = pct(result?.roi)
      $("freight").textContent = money(shipping - credit)
      $("fee").textContent = money(fee)
      $("taxValue").textContent = money(tax)
      $("payout").textContent = Number.isFinite(shipping)
        ? money(price - fee - shipping + credit)
        : "—"
      $("message").textContent = [
        q ? "Cotação · " + q.company : status,
        $("free").disabled ? "Frete grátis obrigatório no anúncio." : "",
        credit > 0 ? "Crédito Flex descontado uma vez no frete." : "",
        q?.fixedFee > 0 ? "Tarifa fixa de " + money(q.fixedFee) + " já incluída na tarifa ML." : "",
        !q && Number.isFinite(fee) ? "Simulação por percentual, sem tarifas fixas." : "",
        !timer && !Number.isFinite(shipping)
          ? custom
            ? "Informe o frete."
            : "Sem cotação de frete. Ative Frete personalizado."
          : "",
        !Number.isFinite(value("cost")) ? "Informe o custo do produto." : "",
      ]
        .filter(Boolean)
        .join(" ")
    }
    const keys = [
      "category_id",
      "logistic_type",
      "shipping_mode",
      "condition",
      "dimensions",
      "billable_weight",
    ]
    function refresh(wait = 0) {
      clearTimeout(timer)
      timer = null
      const seq = ++revision
      quotes = {}
      const params = Object.fromEntries(keys.map((k) => [k, $(k).value.trim()]))
      params.price = String(value("price"))
      params.free_shipping = String($("free").checked)
      if (
        !(value("price") > 0) ||
        !params.category_id ||
        !params.logistic_type ||
        !params.shipping_mode ||
        !(params.dimensions || params.billable_weight)
      ) {
        status = "Complete os dados da cotação ou simule por percentual."
        render()
        return
      }
      status = "Consultando tarifas…"
      timer = setTimeout(async () => {
        const answers = await Promise.all(
          Object.keys(types).map(async (key) => {
            try {
              const r = await chrome.runtime.sendMessage({
                type: "BRANCH_V2_QUOTE",
                params: { ...params, listing_type_id: key },
              })
              if (!r?.ok || !Number.isFinite(r.fee) || r.fee < 0) return [key, null, r?.error]
              return [key, r]
            } catch {
              return [key, null]
            }
          }),
        )
        if (seq !== revision || !alive()) return
        timer = null
        const ids = new Set(answers.map((a) => a[1]?.organizationId).filter(Boolean))
        if (ids.size > 1 || (organization && ids.size && !ids.has(organization)))
          status = "Empresa alterada. Recarregue o anúncio."
        else {
          for (const [key, r] of answers) if (r) quotes[key] = r
          status = answers.find((a) => a[2])?.[2] || "Sem cotação. Simule por percentual."
        }
        render()
      }, wait)
      render()
    }
    for (const key in types)
      $(key).onclick = () => {
        written.add("plan")
        plan = key
        $("percent").value = rates[key]
        render()
      }
    shadow.querySelectorAll("input,select").forEach((el) => {
      let previous = ""
      el.addEventListener("focus", () => {
        previous = el.value
      })
      el.addEventListener("input", () => {
        if (el.inputMode === "decimal" || el.inputMode === "numeric") {
          const raw = el.value.replace(".", ",")
          if (
            !(el.inputMode === "numeric" ? /^\d*$/ : /^\d*(?:,\d{0,2})?$/).test(raw) ||
            (["tax", "percent"].includes(el.id) && Number(raw.replace(",", ".")) > 100)
          ) {
            el.value = previous
            return
          }
          el.value = previous = raw
        }
        written.add(el.id)
        if (el.id === "percent") rates[plan] = el.value
        if (el.id === "price" && !$("free").disabled && !written.has("free"))
          $("free").checked = value("price") >= 79
        if (keys.includes(el.id) || ["price", "free"].includes(el.id)) refresh(450)
        else render()
      })
    })
    $("refresh").onclick = () => refresh()
    render()
    ;(async () => {
      try {
        const item = await chrome.runtime.sendMessage({
          type: "BRANCH_ITEM",
          params: { id, catalog: !!catalog },
        })
        if (!alive()) return
        if (!item?.ok) throw new Error(item?.error || "Anúncio indisponível.")
        organization = item.organizationId
        if (!written.has("price") && !Number.isFinite(value("price"))) setPrice(item.price)
        if (!written.has("plan") && Object.hasOwn(types, item.listingType)) plan = item.listingType
        $("percent").value = rates[plan]
        if (item.mandatoryFreeShipping) {
          $("free").checked = true
          $("free").disabled = true
        } else if (
          !written.has("free") &&
          !written.has("price") &&
          typeof item.freeShipping === "boolean"
        )
          $("free").checked = item.freeShipping
        for (const [key, v] of Object.entries({
          category_id: item.category,
          logistic_type: item.logistics,
          shipping_mode: item.mode,
          dimensions: item.dimensions,
          condition: item.condition,
        })) {
          if (!written.has(key) && v != null) $(key).value = String(v)
        }
        refresh()
      } catch (err) {
        if (alive()) {
          status = err.message || "Cotação indisponível."
          render()
        }
      }
    })()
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
    if (!queued && (location.href !== activeUrl || !document.getElementById(hostId))) {
      queued = true
      setTimeout(() => {
        queued = false
        mount()
      }, 250)
    }
  }).observe(document.body, { childList: true, subtree: true })
})()
