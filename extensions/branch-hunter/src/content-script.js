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
  function mount() {
    if (document.getElementById(hostId) || !/MLB[-]?\d+/i.test(location.href)) return
    const initialPrice = globalThis.BranchHunterPageUtils.extractPriceFromPage()
    const host = document.createElement("section")
    host.id = hostId
    const shadow = host.attachShadow({ mode: "open" })
    shadow.innerHTML = `<style>:host{display:block;margin:14px 0;font:14px system-ui;color:#182321}section{border:1px solid #d6e1dc;border-radius:15px;background:white;padding:19px;box-shadow:0 6px 18px #18352b12}header{display:flex;gap:10px;align-items:center;margin-bottom:12px}b.logo{background:#176249;color:#fff;border-radius:9px;padding:8px 11px;font-size:18px}h2{margin:0;font-size:18px}small{color:#56645e}main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}label{display:grid;gap:4px;font-size:12px}input,select{box-sizing:border-box;width:100%;padding:8px;border:1px solid #ccd9d0;border-radius:7px;font:inherit}button{background:#176249;color:white;border:0;border-radius:7px;padding:9px 12px;font:600 13px system-ui;cursor:pointer;margin:9px 0}button:disabled{opacity:.5}.result{background:#e6f5ed;padding:13px;border-radius:9px;margin-top:12px;font-size:15px;white-space:pre-line}.reviews{white-space:pre-line;line-height:1.55;color:#33443d;font-size:12px;margin-top:6px}details{margin-top:10px}summary{cursor:pointer;font-weight:600}p{font-size:12px;color:#596c60;margin:7px 0}#message{white-space:pre-line;font-size:12px} @media(max-width:450px){main{grid-template-columns:1fr}}</style><section><header><b class="logo">b.</b><div><h2>Branch Hunter</h2><small>Rentabilidade por unidade</small></div></header><main><label>Preço de venda (R$)<input id="price" type="number" min="0" step=".01"></label><label>Custo da compra (R$)<input id="productCost" type="number" min="0" step=".01"></label><label>Tarifa total (R$)<input id="marketplaceFee" type="number" min="0" step=".01"></label><label>Frete (R$)<input id="shipping" type="number" min="0" step=".01"></label><label>Impostos (R$)<input id="tax" type="number" min="0" step=".01"></label><label>Outros custos (R$)<input id="otherCosts" type="number" min="0" step=".01"></label></main><details><summary>Consultar tarifa oficial</summary><p>Abra sua conta BranchCommerce e selecione a empresa. Informe os dados logísticos reais.</p><main><label>Categoria MLB<input id="category_id"></label><label>Anúncio<select id="listing_type_id"><option value="gold_special">Clássico</option><option value="gold_pro">Premium</option></select></label><label>Tipo logístico<input id="logistic_type"></label><label>Modalidade<input id="shipping_mode"></label><label>Peso faturável (g)<input id="billable_weight" type="number" min="1"></label></main><button id="quote">Buscar tarifa</button></details><p id="message"></p><div class="result" id="result">Informe todos os custos (incluindo zero, se aplicável).</div><button id="reviews">Buscar opiniões recentes</button><div class="reviews" id="reviewOutput" aria-live="polite"></div></section>`
    const $ = (id) => shadow.getElementById(id)
    if (typeof initialPrice === "number" && initialPrice > 0)
      $("price").value = String(initialPrice)
    const keys = ["price", "productCost", "marketplaceFee", "shipping", "tax", "otherCosts"]
    let apiFee = false
    function compute() {
      const values = Object.fromEntries(
        keys.map((key) => [key, $(key).value.trim() === "" ? NaN : Number($(key).value)]),
      )
      const result = globalThis.BranchProfitCore.calculateProfit(values)
      $("result").textContent = result
        ? `Lucro: ${money(result.netProfit)}\nMargem: ${result.margin.toFixed(2)}% · ROI: ${result.roi === null ? "—" : result.roi.toFixed(2) + "%"}`
        : "Informe todos os custos (incluindo zero, se aplicável)."
    }
    function invalidate() {
      if (apiFee) {
        $("marketplaceFee").value = ""
        $("message").textContent = "Parâmetros alterados. Consulte novamente."
        apiFee = false
      }
    }
    keys.forEach((key) =>
      $(key).addEventListener("input", () => {
        if (key === "price") invalidate()
        if (key === "marketplaceFee") {
          apiFee = false
          $("message").textContent = "Tarifa informada manualmente."
        }
        compute()
      }),
    )
    const quoteKeys = [
      "price",
      "category_id",
      "listing_type_id",
      "logistic_type",
      "shipping_mode",
      "billable_weight",
    ]
    quoteKeys.slice(1).forEach((key) =>
      $(key).addEventListener("input", () => {
        invalidate()
        compute()
      }),
    )
    $("quote").addEventListener("click", async () => {
      const params = Object.fromEntries(quoteKeys.map((key) => [key, $(key).value]))
      $("quote").disabled = true
      $("message").textContent = "Consultando API oficial…"
      try {
        const result = await chrome.runtime.sendMessage({ type: "BRANCH_V2_QUOTE", params })
        if (!result?.ok) throw new Error(result?.error || "Tarifa indisponível.")
        if (quoteKeys.some((key) => $(key).value !== params[key]))
          throw new Error("Parâmetros alterados. Consulte novamente.")
        $("marketplaceFee").value = String(result.fee)
        apiFee = true
        $("message").textContent = "Tarifa oficial · Empresa: " + result.company
      } catch (error) {
        $("marketplaceFee").value = ""
        apiFee = false
        $("message").textContent = error.message || "Tarifa indisponível."
      } finally {
        $("quote").disabled = false
        compute()
      }
    })
    $("reviews").addEventListener("click", async () => {
      $("reviews").disabled = true
      $("reviewOutput").textContent = "Procurando opiniões…"
      try {
        await reviews($("reviewOutput"))
      } catch {
        $("reviewOutput").textContent = "Não foi possível ler as opiniões da página."
      } finally {
        $("reviews").disabled = false
      }
    })
    const anchor =
      document.querySelector(".ui-pdp-container__row--main-display") ||
      document.querySelector("main")
    if (anchor) anchor.insertAdjacentElement("afterend", host)
    else document.body.prepend(host)
  }
  mount()
  const observer = new MutationObserver(() => {
    if (!document.getElementById(hostId)) mount()
  })
  observer.observe(document.body, { childList: true, subtree: true })
})()
