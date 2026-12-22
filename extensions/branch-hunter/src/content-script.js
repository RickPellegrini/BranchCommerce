;(() => {
  const hostId = "branch-hunter-v2"
  const money = (v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
  const months = {
    jan: 0,
    fev: 1,
    mar: 2,
    abr: 3,
    mai: 4,
    jun: 5,
    jul: 6,
    ago: 7,
    set: 8,
    out: 9,
    nov: 10,
    dez: 11,
  }
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  function parseDate(value) {
    const text = value.toLowerCase().trim()
    const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/)
    const numeric = text.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/)
    const named = text.match(
      /\b(\d{1,2})\s+(?:de\s+)?(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-zç]*\.?\s+(?:de\s+)?(\d{4})\b/,
    )
    let year, month, day
    if (iso) {
      year = +iso[1]
      month = +iso[2] - 1
      day = +iso[3]
    } else if (numeric) {
      year = +numeric[3]
      month = +numeric[2] - 1
      day = +numeric[1]
    } else if (named) {
      year = +named[3]
      month = months[named[2]]
      day = +named[1]
    } else return null
    const date = new Date(Date.UTC(year, month, day))
    return date.getUTCFullYear() === year &&
      date.getUTCMonth() === month &&
      date.getUTCDate() === day &&
      date.getTime() <= Date.now()
      ? date.toISOString().slice(0, 10)
      : null
  }
  function findReviews() {
    const selectors = [
      "#reviews",
      ".ui-pdp-reviews",
      ".ui-review-capability",
      "[data-testid='reviews']",
      "[data-testid='product-reviews']",
    ]
    for (const s of selectors) {
      const el = document.querySelector(s)
      if (el) return el
    }
    const heading = [...document.querySelectorAll("h2,h3")].find((el) =>
      /opiniões do produto|avaliações do produto/i.test(el.textContent || ""),
    )
    return heading?.closest("section") || heading?.parentElement || null
  }
  function visible(el) {
    return !!el.getClientRects().length
  }
  function collect(section) {
    const dateNodes = [
      ...section.querySelectorAll(
        "time, .ui-review-capability-comments__comment__date, [class*='review'][class*='date'], [data-testid*='review-date']",
      ),
    ].filter(visible)
    const dates = dateNodes
      .map((el) => parseDate(el.getAttribute("datetime") || el.textContent || ""))
      .filter(Boolean)
      .sort()
      .reverse()
    // Do not deduplicate identical dates: each distinct visible review counts.
    const ratingEl =
      section.querySelector(
        ".ui-review-capability__rating__average, .ui-pdp-review__rating, [data-testid='rating-average']",
      ) || document.querySelector(".ui-pdp-review__rating")
    const rating = ratingEl?.textContent?.trim().match(/^[0-5](?:[.,]\d+)?$/)?.[0] || null
    return { dates, rating }
  }
  async function reviews(output) {
    let section = findReviews()
    if (!section) {
      output.textContent = "Seção de opiniões não encontrada nesta página."
      return
    }
    section.scrollIntoView({ behavior: "smooth", block: "start" })
    await delay(800)
    section = findReviews() || section
    // Only interact with controls in the visible reviews section.
    const sort = [...section.querySelectorAll("button,[role='button']")].find(
      (el) => visible(el) && /ordenar|mais relevantes/i.test(el.textContent || ""),
    )
    if (sort) {
      sort.click()
      await delay(250)
    }
    const recent = [
      ...document.querySelectorAll("button,[role='option'],[role='menuitem'],a"),
    ].find((el) => visible(el) && /^mais recentes$/i.test(el.textContent?.trim() || ""))
    let recentSelected = false
    if (recent) {
      recent.click()
      recentSelected = true
      await delay(800)
    }
    section = findReviews() || section
    const result = collect(section)
    const dates = result.dates
    const newest = dates[0]
    const today = new Date()
    const cutoff = new Date(today)
    cutoff.setUTCDate(cutoff.getUTCDate() - 6)
    const within = dates.filter((d) => d >= cutoff.toISOString().slice(0, 10)).length
    output.textContent = [
      result.rating ? "Nota: " + result.rating + " / 5" : "Nota não localizada.",
      dates.length
        ? "Datas visíveis: " +
          dates
            .slice(0, 15)
            .map((d) => d.split("-").reverse().join("/"))
            .join(", ")
        : "Nenhuma data válida encontrada.",
      newest ? "Última observada: " + newest.split("-").reverse().join("/") : "",
      dates.length ? within + " avaliações visíveis nos últimos 7 dias." : "",
      recentSelected
        ? "Ordenação de recentes selecionada; confirme se a página aplicou o filtro."
        : "Amostra visível; não foi possível confirmar ordenação por mais recentes.",
      "Avaliações não são vendas confirmadas.",
    ]
      .filter(Boolean)
      .join("\n")
  }
  let activeUrl = ""
  let openPanel = null
  function mount() {
    const path = location.pathname
    const catalog = path.match(/\/p\/(MLB\d+)/i)
    const listing = path.match(/MLB-?\d+/i)
    const id = (catalog?.[1] || listing?.[0])?.toUpperCase().replace("-", "")
    if (
      !id ||
      !document.querySelector("h1.ui-pdp-title, [data-testid='product-title'], .ui-pdp-price")
    )
      return
    if (activeUrl === location.href && document.getElementById(hostId)) return
    document.getElementById(hostId)?.remove()
    activeUrl = location.href
    const productUrl = activeUrl
    const host = document.createElement("section")
    host.id = hostId
    const shadow = host.attachShadow({ mode: "open" })
    shadow.innerHTML = `<style>
      :host{display:block;margin:14px 0;font:13px/1.5 system-ui;color:#21372a}
      *{box-sizing:border-box}button,input,select{font:inherit}
      .card{border:1px solid #d6ded5;border-radius:12px;background:#fff;overflow:hidden;max-width:500px}
      header{background:#234e37;color:white;padding:12px 15px;display:flex;align-items:center;justify-content:space-between;gap:10px}
      header strong{font-size:15px;letter-spacing:-.25px}header small{color:#c5ddca}
      .body{padding:14px}.metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
      .metric{padding:10px;border-radius:8px;background:#f2f5f1;min-width:0}.metric small{display:block;color:#59685c;font-size:11px}.metric strong{font-size:15px}
      button{border:1px solid transparent;border-radius:7px;padding:9px 12px;background:#356b43;color:white;font-weight:650;cursor:pointer}
      button:disabled{opacity:.55;cursor:wait}button.secondary{background:#fff;color:#264d34;border-color:#c8d6c9}
      button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #467b53;outline-offset:2px}
      .actions{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}.actions button{flex:1}
      .panel{position:fixed;inset:0 0 0 auto;width:min(390px,100vw);z-index:2147483646;background:#fff;box-shadow:-8px 0 32px #192f2530;overflow:auto;overscroll-behavior:contain}
      [hidden]{display:none!important}.panel header{position:sticky;top:0;z-index:1}.close{background:#ffffff18;border-color:#ffffff44;color:white;line-height:1}
      .section{border-bottom:1px solid #e4e9e3;padding:15px}.section h3{font-size:14px;margin:0 0 10px}
      .fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}label{display:grid;gap:4px;font-size:12px;color:#46564a}
      label.check{display:flex;align-items:center;gap:8px;grid-column:1/-1}label.check input{width:auto}
      input,select{width:100%;min-width:0;padding:9px;border:1px solid #cbd6cb;border-radius:7px;background:#fff;color:#21372a}input::placeholder{color:#7a857b}.wide{grid-column:1/-1}
      .result{background:#eaf3e7;border:1px solid #d0e3cd;padding:14px;border-radius:10px;font-size:14px;white-space:pre-line;font-weight:650}.result.negative{background:#fff0ed;border-color:#f3d1c8;color:#9c3022}
      .reviews{white-space:pre-line;font-size:12px;line-height:1.6;color:#43574a}.note{font-size:12px;color:#68796d;margin:8px 0;white-space:pre-line}
      summary{cursor:pointer;font-weight:650;color:#31543b}details{margin:9px 0}a{color:#315c3b} .line{display:flex;justify-content:space-between;border-bottom:1px solid #edf0eb;padding:7px 0}
      .title{font-size:13px;font-weight:600;margin:0 0 8px;overflow-wrap:anywhere}
      </style>
      <article class="card"><header><strong>Branch Hunter</strong><small id="inlineType">Mercado Livre</small></header><div class="body">
      <div class="metrics"><div class="metric"><small>Preço</small><strong id="inlinePrice">—</strong></div><div class="metric"><small>Vendidos</small><strong id="inlineSold">—</strong></div><div class="metric"><small>Tarifa</small><strong id="inlineFee">—</strong></div><div class="metric"><small>Frete vendedor</small><strong id="inlineShipping">—</strong></div></div>
      <div class="note" id="inlineStatus" aria-live="polite">Consultando dados do anúncio…</div>
      <div class="reviews" id="inlineReviews"></div>
      <div class="actions"><button id="open">Abrir calculadora</button><button id="inlineReviewBtn" class="secondary">Ver opiniões</button></div></div></article>
      <aside class="panel" hidden id="panel" aria-label="Calculadora Branch Hunter"><header><strong>Branch · Calculadora</strong><button class="close" id="close" aria-label="Fechar calculadora">✕</button></header>
      <div class="section"><p class="title" id="productTitle"></p><div class="fields">
      <label class="wide">Preço de venda (R$)<input id="price" type="number" min="0" step=".01"></label>
      <label class="wide">Tipo de anúncio<select id="listing_type_id"><option value="">Selecione</option><option value="gold_special">Clássico</option><option value="gold_pro">Premium</option></select></label>
      <label>Custo de compra (R$)<input id="productCost" type="number" min="0" step=".01" placeholder="Informe"></label>
      <label>Imposto (%)<input id="taxPercent" type="number" min="0" step=".01" placeholder="Informe"></label>
      <label class="wide">Outros custos por unidade (R$)<input id="otherCosts" type="number" min="0" step=".01" placeholder="0 se não houver"></label></div></div>
      <div class="section"><h3>Tarifas e envio</h3><div class="fields">
      <label>Tarifa total (R$)<input id="marketplaceFee" type="number" min="0" step=".01" placeholder="Automático ou manual"></label>
      <label>Frete do vendedor (R$)<input id="shipping" type="number" min="0" step=".01" placeholder="Automático ou manual"></label>
      </div><details id="shippingDetails"><summary>Parâmetros da cotação</summary><div class="fields" style="margin-top:10px">
      <label>Categoria MLB<input id="category_id"></label><label>Logística<input id="logistic_type" placeholder="fulfillment"></label>
      <label>Modalidade<input id="shipping_mode" placeholder="me2"></label>
      <label>Condição<select id="condition"><option value="">Selecione</option><option value="new">Novo</option><option value="used">Usado</option><option value="not_specified">Não especificado</option></select></label>
      <label class="wide">Embalagem (A×L×C cm, peso g)<input id="dimensions" placeholder="Ex.: 9x17x22,462"></label>
      <label class="wide">Peso faturável (g), se conhecido<input id="billable_weight" type="number" min="1"></label>
      <label class="wide">Frete grátis ao comprador<select id="free_shipping"><option value="">Selecione</option><option value="true">Sim</option><option value="false">Não</option></select></label>
      </div><p class="note">Confirme sua logística e embalagem. Os dados do anúncio podem pertencer a outro vendedor.</p></details>
      <button id="quote">Consultar tarifas e frete</button><p id="message" class="note" aria-live="polite"></p></div>
      <div class="section"><h3>Resultado por unidade</h3><div id="result" class="result" aria-live="polite"></div><div class="line"><span>Valor após tarifas e frete</span><strong id="payout">—</strong></div></div>
      <div class="section"><h3>Opiniões e sinal de demanda</h3><button id="reviews" class="secondary">Ler opiniões recentes</button><div class="reviews" id="reviewOutput" aria-live="polite"></div></div></aside>`
    const $ = (id) => shadow.getElementById(id)
    const section = findReviews()
    const visibleRating = section
      ? collect(section).rating
      : document.querySelector(".ui-pdp-review__rating")?.textContent?.trim()
    if (visibleRating && /^[0-5](?:[.,]\d+)?$/.test(visibleRating))
      $("inlineReviews").textContent = "Nota: " + visibleRating + " / 5"
    openPanel = () => {
      $("panel").hidden = false
    }
    $("open").onclick = openPanel
    $("close").onclick = () => {
      $("panel").hidden = true
    }
    $("productTitle").textContent = globalThis.BranchHunterPageUtils.getCurrentListingTitle()
    const initialPrice = globalThis.BranchHunterPageUtils.extractPriceFromPage()
    if (Number.isFinite(initialPrice) && initialPrice > 0) $("price").value = String(initialPrice)
    const number = (key) => ($(key).value.trim() === "" ? NaN : Number($(key).value))
    const quoteKeys = [
      "price",
      "category_id",
      "listing_type_id",
      "logistic_type",
      "shipping_mode",
      "billable_weight",
      "dimensions",
      "condition",
      "free_shipping",
    ]
    let apiFee = false,
      apiShipping = false,
      changed = false
    function compute() {
      const price = number("price"),
        marketplaceFee = number("marketplaceFee"),
        shipping = number("shipping")
      $("inlinePrice").textContent = Number.isFinite(price) ? money(price) : "—"
      $("inlineFee").textContent = Number.isFinite(marketplaceFee) ? money(marketplaceFee) : "—"
      $("inlineShipping").textContent = Number.isFinite(shipping) ? money(shipping) : "—"
      $("payout").textContent = [price, marketplaceFee, shipping].every(Number.isFinite)
        ? money(price - marketplaceFee - shipping)
        : "—"
      const result = globalThis.BranchProfitCore.calculateProfit({
        price,
        marketplaceFee,
        shipping,
        productCost: number("productCost"),
        tax: (price * number("taxPercent")) / 100,
        otherCosts: number("otherCosts"),
      })
      $("result").classList.toggle("negative", !!result && result.netProfit < 0)
      $("result").textContent = result
        ? `Lucro: ${money(result.netProfit)}\nMargem: ${result.margin.toFixed(2)}% · ROI: ${result.roi === null ? "—" : result.roi.toFixed(2) + "%"}`
        : "Preencha custos, imposto e frete (zero se não houver)."
    }
    function invalidate() {
      if (apiFee) $("marketplaceFee").value = ""
      if (apiShipping) $("shipping").value = ""
      apiFee = apiShipping = false
      $("message").textContent = "Parâmetros alterados. Consulte novamente."
      $("inlineStatus").textContent = "Cotação precisa ser atualizada."
    }
    shadow.querySelectorAll("input,select").forEach((el) =>
      el.addEventListener("input", () => {
        changed = true
        if (quoteKeys.includes(el.id)) invalidate()
        if (el.id === "marketplaceFee") apiFee = false
        if (el.id === "shipping") apiShipping = false
        if (el.id === "marketplaceFee" || el.id === "shipping")
          $("inlineStatus").textContent = "Valores ajustados manualmente."
        compute()
      }),
    )
    async function quote() {
      const params = Object.fromEntries(quoteKeys.map((key) => [key, $(key).value]))
      const priorFee = $("marketplaceFee").value,
        priorShipping = $("shipping").value
      $("quote").disabled = true
      $("message").textContent = "Consultando tarifas e frete…"
      try {
        const result = await chrome.runtime.sendMessage({ type: "BRANCH_V2_QUOTE", params })
        if (!result?.ok) throw new Error(result?.error || "Cotação indisponível.")
        if (
          quoteKeys.some((key) => $(key).value !== params[key]) ||
          $("marketplaceFee").value !== priorFee ||
          $("shipping").value !== priorShipping
        )
          throw new Error("Parâmetros alterados. Consulte novamente.")
        $("marketplaceFee").value = String(result.fee)
        apiFee = true
        if (result.shippingCost !== null && Number.isFinite(result.shippingCost)) {
          $("shipping").value = String(result.shippingCost)
          apiShipping = true
        } else if (apiShipping) {
          $("shipping").value = ""
          apiShipping = false
        }
        $("message").textContent =
          "Tarifa oficial · " +
          result.company +
          (apiShipping
            ? " · Frete estimado para sua conta (confirme logística)."
            : " · Frete não cotado: informe manualmente.")
        $("inlineStatus").textContent = $("message").textContent
      } catch (error) {
        if (apiFee) $("marketplaceFee").value = ""
        if (apiShipping) $("shipping").value = ""
        apiFee = apiShipping = false
        $("message").textContent = error.message || "Cotação indisponível."
        $("inlineStatus").textContent = $("message").textContent
      } finally {
        $("quote").disabled = false
        compute()
      }
    }
    $("quote").onclick = quote
    async function reviewAction() {
      $("reviews").disabled = $("inlineReviewBtn").disabled = true
      $("reviewOutput").textContent = $("inlineReviews").textContent = "Procurando opiniões…"
      try {
        await reviews($("reviewOutput"))
        $("inlineReviews").textContent = $("reviewOutput").textContent
      } catch {
        $("reviewOutput").textContent = $("inlineReviews").textContent =
          "Não foi possível ler as opiniões."
      } finally {
        $("reviews").disabled = $("inlineReviewBtn").disabled = false
      }
    }
    $("reviews").onclick = $("inlineReviewBtn").onclick = reviewAction
    const anchor =
      document.querySelector(".ui-pdp-price") ||
      document.querySelector("h1.ui-pdp-title") ||
      document.querySelector("[data-testid='product-title']")
    if (anchor) anchor.insertAdjacentElement("afterend", host)
    else document.querySelector("main")?.prepend(host)
    compute()
    ;(async () => {
      try {
        const item = await chrome.runtime.sendMessage({
          type: "BRANCH_ITEM",
          params: { id, catalog: !!catalog },
        })
        if (productUrl !== location.href) return
        if (!item?.ok) throw new Error(item?.error || "Dados indisponíveis.")
        $("inlineSold").textContent = item.sold == null ? "—" : item.sold.toLocaleString("pt-BR")
        $("inlineType").textContent =
          item.listingType === "gold_pro"
            ? "Premium"
            : item.listingType === "gold_special"
              ? "Clássico"
              : "Mercado Livre"
        if (!changed) {
          for (const [key, value] of Object.entries({
            price: item.price,
            category_id: item.category,
            listing_type_id: item.listingType,
            logistic_type: item.logistics,
            shipping_mode: item.mode,
            dimensions: item.dimensions,
            condition: item.condition,
            free_shipping: item.freeShipping,
          })) {
            if (value !== null && value !== undefined) $(key).value = String(value)
          }
        }
        $("inlineStatus").textContent = "Dados do anúncio · Mercado Livre"
        $("message").textContent = "Confira logística e embalagem antes de cotar para sua empresa."
        compute()
        if (!changed && $("dimensions").value && $("free_shipping").value && $("condition").value)
          await quote()
      } catch (error) {
        $("inlineStatus").textContent = error.message || "Dados indisponíveis."
        $("message").textContent = $("inlineStatus").textContent
      }
    })()
  }
  mount()
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.type !== "BRANCH_OPEN_CALCULATOR") return false
    mount()
    if (openPanel && document.getElementById(hostId)) {
      openPanel()
      respond({ ok: true })
    } else respond({ ok: false })
    return false
  })
  let queued = false
  const observer = new MutationObserver(() => {
    if (!queued && (activeUrl !== location.href || !document.getElementById(hostId))) {
      queued = true
      setTimeout(() => {
        queued = false
        mount()
      }, 250)
    }
  })
  observer.observe(document.body, { childList: true, subtree: true })
})()
