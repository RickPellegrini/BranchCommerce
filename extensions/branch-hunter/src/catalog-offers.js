// Runs in the extension's isolated world. Only static markup goes into the template.
;(() => {
  const people =
    '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2 20v-2a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v2M16 5a3 3 0 0 1 0 6m2 3q4 1 4 6"/></svg>'
  const button = `<button type="button" id="seeOffers" aria-haspopup="dialog" hidden>${people}Ver concorrentes<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>`
  const stockTools = globalThis.BranchOfferStock
  const limits = globalThis.BranchPurchaseLimits
  const dialog = `<style>
 #offers .stockData{min-width:78px;font-weight:650;white-space:nowrap}
 #offers .stockExact,#offers .stockReported{color:#09654b}
 #offers .stockChecked{color:#086a50;font-weight:700}
 #offers .stockLower,#offers .stockRange{color:#245f98}
 #offers .stockMuted{color:var(--muted);font-weight:450}
 #offers #colStock{white-space:nowrap}
 @keyframes branchStockSpin{to{transform:rotate(1turn)}}
 #offers #colStock[aria-busy=true]::after,#offers:has(#colStock[aria-busy=true]) #offerStatus::after{content:"";display:inline-block;box-sizing:border-box;width:12px;height:12px;margin-left:6px;vertical-align:-2px;border:2px solid #b9dfd2;border-top-color:#087352;border-right-color:#087352;border-radius:50%;animation:branchStockSpin .8s linear infinite}
 @media(min-width:736px){#offers:has(#offerTable:not([hidden])) #offerStatus::after{display:none}}
 @media(prefers-reduced-motion:reduce){#offers #colStock[aria-busy=true]::after,#offers:has(#colStock[aria-busy=true]) #offerStatus::after{animation:none}}
 #seeOffers,#moreOffers{display:flex;align-items:center;justify-content:center;gap:7px;background:#edf8f2;border:1px solid #b7decd;color:#09654b;font-size:13px;font-weight:650;border-radius:9px;cursor:pointer;padding:9px 12px}
 #seeOffers:hover,#moreOffers:hover{background:#dff3e8;border-color:#71b49a}
 #offers {margin:auto;width:min(710px,94vw);max-width:none;max-height:85dvh;overflow:hidden;border:none;padding:0;border-radius:16px;color:var(--ink);background:white;box-shadow:0 20px 70px #072d2533; font:inherit}
 #offers[open]{display:flex;flex-direction:column}
 #offers::backdrop{background:#0c221f91}
 #offers .top{display:flex;gap:12px;align-items:center;padding:18px 20px;border-bottom:1px solid var(--stroke)}
 #offers .top>.ico{background:var(--tint);color:var(--primary);width:36px;height:36px;padding:8px;border-radius:11px}
 #offers h2{font-size:17px;letter-spacing:-.35px;margin:0;line-height:1.3}
 #offerStatus{color:var(--muted);font-size:12px;margin-top:3px}
 #closeOffers{margin-left:auto;flex:none;border:0;border-radius:50%;cursor:pointer;width:34px;height:34px;background:var(--light);font-size:20px}
 #closeOffers:hover{background:#e1eae6}
 #offerLink{display:block;text-align:center;background:#f4faf6;color:var(--primary);font-weight:600;padding:14px 16px}
 #offers .scroll{overflow:auto;overscroll-behavior:contain}
 #offers table{width:100%;border-spacing:0;font:inherit}
 #offers th,#offers td{padding:12px 16px;text-align:left;border-bottom:1px solid #edf1ef}
 #offers th{background:#f5f8f6;position:sticky;top:0;color:var(--muted);font-size:12px;font-weight:550}
 #offers td:first-child{font-weight:600;overflow-wrap:anywhere}
 #offers td:nth-child(2),#offers th:nth-child(2){text-align:right;font-weight:650;white-space:nowrap}
 #offers .pill{display:inline-flex;align-items:center;gap:3px;font-size:12px;background:#eff3f6;color:#465d68;padding:3px 7px;border-radius:6px;font-weight:600;white-space:nowrap}
 #offers .fulfillment{color:#007349;background:#daf6e8;font-weight:800;font-style:italic}
 #offers .self_service,#offers .turbo{background:#e5efff;color:#215ba3}
 #offers a{color:#09654b;text-decoration:underline;text-underline-offset:3px}
 #offers .official,#offers .level{display:block;font-size:11px;color:#1465aa}
 #offers .level{color:#465d68} #offers td:nth-child(4){color:var(--muted);font-size:12px}
 #offers [hidden]{display:none!important}
 #offers .detail{display:block;color:var(--muted);font-weight:400;font-size:11px;line-height:1.4;margin-top:3px;white-space:normal}
 #offers .interest{color:#087352}
 #offers td:nth-child(4){max-width:175px;line-height:1.4}
 #moreOffers{margin:12px auto}

 #offers{width:min(925px,95vw);font-size:13px;line-height:1.4;font-variant-numeric:tabular-nums}
 #offers .top{padding:16px 19px}
 #offers .top div{min-width:0}
 #offers h2{font-size:16px;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
 #offers .toolbar{display:flex;align-items:center;gap:7px;flex-wrap:wrap;padding:11px 16px;border-bottom:1px solid var(--stroke)}
 #offers select,#offers .action{min-width:0;max-width:195px;background:white;border:1px solid var(--stroke);font:inherit;font-size:12px;font-weight:550;color:#294b40;padding:7px 9px;border-radius:8px;cursor:pointer}
 #offers select:focus-visible,#offers summary:focus-visible{outline:2px solid var(--primary)}
 #offers select:disabled{display:none}
 #offers .action:hover,#offers select:hover{background:var(--light)}
 #offers #offerHistoryToggle[hidden]+#offerHelpToggle{margin-left:auto}
 #offers #offerHelpToggle{font-weight:700;border-radius:50%;width:29px;height:29px;padding:0}
 #offers #offerHelp,#offers #offerHistory{background:#f5faf7;color:#35584c;border-bottom:1px solid var(--stroke);padding:12px 16px;font-size:12px;max-height:25dvh;overflow:auto}
 #offers #offerHistory{background:#f7fafc}
 #offers #offerHistoryList>div{padding:3px 0;display:flex;gap:8px;justify-content:space-between}
 #offers #offerHistoryList span{text-align:right}
 #offers .foot{display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 16px;border-top:1px solid var(--stroke);font-size:11px;color:var(--muted)}
 #offers #offerLink{background:transparent;padding:0;font-size:12px}
 #offers #offerHistoryToggle{margin-left:auto;color:var(--primary)}
 #offers #offerHistoryToggle[aria-expanded=true]{background:var(--tint)}
 #offers #offerEmpty{padding:18px;color:var(--muted);text-align:center}
 #offers th,#offers td{padding:11px 14px;vertical-align:middle}
 #offers th{z-index:1}
 #offers .winner{--row-color:#fff8e7;--stripe:#d69312;--tag-bg:#ffeabb;--tag-ink:#784404}
 #offers .featured{--row-color:#edf9f6;--stripe:#14836c;--tag-bg:#d1f1e8;--tag-ink:#095844}
 #offers :is(.winner,.featured){background:var(--row-color)}
 #offers :is(.winner,.featured)>td:first-child{box-shadow:inset 4px 0 var(--stripe)}
 #offers .winning{display:flex;width:fit-content;align-items:center;gap:5px;font-size:11px;line-height:1.35;font-weight:650;color:var(--tag-ink);background:var(--tag-bg);border-radius:6px;padding:3px 7px;margin-top:5px}
 #offers .winning svg{width:15px;height:15px;flex:none}
 #offers .winner .winning svg{color:#945804}
 @media(max-width:735px){#offers :is(.winner,.featured){box-shadow:inset 4px 0 var(--stripe)}#offers :is(.winner,.featured)>td:first-child{box-shadow:none}}
 #offers .level{display:flex;align-items:center;gap:6px;margin-top:3px}
 #offers .level i{display:inline-block;width:43px;height:4px;border-radius:2px;background:linear-gradient(to right,#ef6959 0 17%,transparent 17% 21%,#fb984a 21% 38%, transparent 38% 42%,#e2bc17 42% 59%,transparent 59% 63%,#89c466 63% 80%,transparent 80% 84%,#049064 84%);position:relative}
 #offers .level i:after{content:'';position:absolute;width:6px;height:6px;top:-2px;border:1px solid white;border-radius:50%;box-shadow:0 0 0 1px currentColor;background:currentColor;left:var(--pos)}
 #offers .r1 i{--pos:0%;color:#c05041}#offers .r2 i{--pos:21%;color:#dc7119}#offers .r3 i{--pos:42%;color:#b7990c}#offers .r4 i{--pos:63%;color:#5e993b}#offers .r5 i{--pos:84%;color:#038055}
 #offers .medal{color:#6d4a0b;font-size:11px;font-weight:600;display:block}
 #offers .pill+.pill{margin-left:4px}
 #offers .xd_drop_off{color:#654498;background:#f4edfe}
 #offers .cross_docking{color:#974e11;background:#fff0da}
 #offers .number{font-weight:550;white-space:nowrap;text-align:right}
 #offers .location{font-size:11px;color:var(--muted);display:block;font-weight:450;margin-top:3px}
 #offers .type{color:#64429b;background:#f1edfa}
 #offers .classic{color:#20596f;background:#edf6fa}
 #offers .scroll{min-height:0}
 #offers .mobileName{display:none}
 @media(max-width:735px){
 #offers .top{padding:12px;gap:8px} #offers .top>.ico{display:none}
 #offers h2{font-size:14px}
 #offers .toolbar{padding:8px 10px;gap:5px}
 #offers select{font-size:11px;max-width:43%;padding:7px 4px}
 #offers .action{font-size:11px}
 #offers thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
 #offers tbody,#offers table{display:block}
 #offers tbody tr{display:grid;grid-template-columns:minmax(0,1fr) minmax(100px,42%);gap:7px;padding:12px 14px;border-bottom:1px solid var(--stroke)}
 #offers td{border:0;padding:0} #offers td:nth-child(even){text-align:right}
 #offers .number{text-align:left;white-space:normal}
 #offers .mobileName{display:block;color:var(--muted);font-size:11px;font-weight:400}
 #offers .foot{padding:8px 12px}
 }
 </style>
 <dialog id="offers" aria-labelledby="offersTitle" lang="pt-BR">
 <div class="top">${people}<div><h2 id="offersTitle">Concorrentes do catálogo</h2><div role="status" id="offerStatus"></div></div><button id="closeOffers" type="button" aria-label="Fechar" autofocus>×</button></div>
 <div class="toolbar" id="offerFilters" hidden>
 <select id="byMode" aria-label="Filtrar por logística"></select>
 <select id="byState" aria-label="Filtrar por estado"></select>
 <select id="bySeller" aria-label="Filtrar por vendedor"></select>
 <button class="action" type="button" id="clearFilters" hidden>Limpar</button>
 <button class="action" type="button" id="offerHistoryToggle" aria-controls="offerHistory" aria-expanded="false" hidden>Histórico</button>
 <button type="button" class="action" id="offerHelpToggle" aria-controls="offerHelp" aria-expanded="false" aria-label="Como ler as ofertas">?</button>
 </div>
 <div id="offerHelp" hidden>Estoque por anúncio · ≈ quantidade indicada ou limite de compra observado, ≥ mínimo, — sem confirmação. Passe o mouse sobre o número para conferir a origem. O estoque físico pode ser diferente. A disponibilidade pode variar por destino e horário. A coroa indica liderança confirmada pelo Mercado Livre, inclusive quando compartilhada. A estrela marca a oferta principal exibida para você quando não há confirmação de liderança. Flex aparece quando confirmado, inclusive junto de outra modalidade. Um traço indica que o envio não foi identificado. As vendas da loja são separadas das unidades vendidas por anúncio.</div>
 <div id="offerHistory" hidden><strong>Últimas 6 horas neste navegador</strong> · Mudanças observadas ao consultar este produto.
 <div id="offerHistoryList"></div><button type="button" class="action" id="clearHistory">Apagar histórico deste produto</button></div>
 <div class="scroll"><p id="offerEmpty" hidden>Nenhuma oferta com esses filtros.</p>
 <table aria-label="Ofertas do Mercado Livre" id="offerTable" hidden>
 <thead><tr><th scope="col">Vendedor</th><th scope="col">Preço</th><th scope="col" id="colStock" class="number">Estoque</th><th scope="col" id="colDelivery">Entrega</th><th scope="col" id="colMode">Logística</th><th scope="col" id="colSold" class="number">Vendidos</th><th scope="col" id="colPlan">Anúncio</th></tr></thead>
 <tbody id="offerRows"></tbody></table>
 <button type="button" id="moreOffers" hidden>Carregar mais</button></div>
 <div class="foot" id="offerFoot" hidden><span id="offerTime"></span><a id="offerLink" target="_blank" rel="noopener noreferrer" hidden>Ver ofertas no Mercado Livre ↗</a></div>
 </dialog>`
  const origin = "https://www.mercadolivre.com.br"
  const levels = {
    "1_red": "Vermelha",
    "2_orange": "Laranja",
    "3_yellow": "Amarela",
    "4_light_green": "Verde-clara",
    "5_green": "Verde",
  }
  function publicLogistics(card, rendered = false) {
    const found = new Set()
    const hidden =
      '[hidden],[aria-hidden="true"],[inert],[style*="display:none" i],[style*="display: none" i]'
    const sections = ".ui-pdp-shipping, .ui-pdp-s-shipping-summary, .xprod-lib-shipping-section"
    for (const scope of card.querySelectorAll(
      rendered ? sections + ", .ui-pdp-icon--full, .ui-pdp-icon--flex" : sections,
    )) {
      if (scope.closest(hidden)) continue
      for (const node of [
        scope,
        ...scope.querySelectorAll(
          "[aria-label], [title], img[alt], svg, svg title, span, .ui-pdp-icon--full, .ui-pdp-icon--flex",
        ),
      ]) {
        if (node.closest(hidden) || (rendered && !node.getClientRects?.().length)) continue
        const classes = (node.getAttribute("class") || "").split(/\s+/)
        if (classes.includes("ui-pdp-icon--full")) found.add("fulfillment")
        if (classes.includes("ui-pdp-icon--flex")) found.add("self_service")
        // Delivery speed or pickup by the buyer never establish a seller's mode.
        for (const value of [
          node.getAttribute("aria-label"),
          node.getAttribute("title"),
          node.getAttribute("alt"),
          node.querySelector(hidden) ? null : node.textContent,
        ]) {
          const label = value?.trim().replace(/\s+/g, " ")
          if (/^(?:mercado )?(?:envios? )?flex$/i.test(label)) found.add("self_service")
          if (/^(?:mercado )?(?:envios? )?full$/i.test(label)) found.add("fulfillment")
          if (
            /^(?:mercado )?envios? (?:com )?coletas?$|^coletado pelo mercado livre$/iu.test(label)
          )
            found.add("cross_docking")
          if (/^(?:mercado )?envios? turbo$/iu.test(label)) found.add("turbo")
          if (/^(?:mercado )?envios? (?:1|me1)$/iu.test(label)) found.add("me1")
          if (/^(?:postagem|despacho) (?:em|na) agência(?: do mercado livre)?$/i.test(label))
            found.add("xd_drop_off")
        }
      }
    }
    const flexActive = found.delete("self_service") ? true : null
    return { logistics: found.size === 1 ? [...found][0] : null, flexActive }
  }

  // Only consume explicit Offer data already attached to this page. An
  // AggregateOffer or a Product's stock cannot stand in for any one seller.
  function structuredAvailability(doc, product) {
    const confirmed = new Map()
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      if (script.textContent.length > 500000) continue
      let root
      try {
        root = JSON.parse(script.textContent)
      } catch {
        continue
      }
      const nodes = [].concat(root || []).flatMap((n) => n?.["@graph"] || n)
      for (const node of nodes) {
        const offers = node?.["@type"] === "Product" ? [].concat(node.offers || []) : [node]
        for (const offer of offers) {
          if (offer?.["@type"] !== "Offer" || offer.priceCurrency !== "BRL" || !offer.url) continue
          let url
          try {
            url = new URL(offer.url, origin)
          } catch {
            continue
          }
          if (
            url.origin !== origin ||
            !url.pathname.replace(/\/$/, "").endsWith("/p/" + product) ||
            url.username ||
            url.password
          )
            continue
          const ids = url.searchParams.getAll("item_id")
          if (
            ids.length !== 1 ||
            !/^MLB\d{1,18}$/.test(ids[0]) ||
            ids[0] === product ||
            url.searchParams.has("variation_id") ||
            url.searchParams.has("pdp_filters")
          )
            continue
          const id = ids[0]
          if (!/^https?:\/\/schema\.org\/InStock$/.test(offer.availability)) {
            confirmed.set(id, null)
            continue
          }
          const price = Number(offer.price)
          const inventory = stockTools.inventory(offer.inventoryLevel)
          const previous = confirmed.get(id)
          if (
            !Number.isFinite(price) ||
            price <= 0 ||
            (confirmed.has(id) &&
              (!previous ||
                previous.price !== price ||
                previous.inventory?.low !== inventory?.low ||
                previous.inventory?.high !== inventory?.high))
          )
            confirmed.set(id, null)
          else confirmed.set(id, { price, inventory })
        }
      }
    }
    return confirmed
  }
  function readPublic(doc, product, page) {
    const selected = stockTools.selection(doc, page)
    const availability = structuredAvailability(doc, product)
    const found = new Map(),
      conflicts = new Set()
    for (const card of doc.querySelectorAll(".ui-pdp-s-table__row")) {
      const links = card.querySelectorAll(".ui-pdp-s-table__seller a.ui-pdp-seller__link")
      if (links.length !== 1 || card.closest("[hidden],[aria-hidden=true]")) continue
      const a = links[0],
        nickname = a.textContent.trim().replace(/\s+/g, " ")
      let url
      try {
        url = new URL(a.getAttribute("href"), origin)
      } catch {
        continue
      }
      const itemId = url.searchParams.get("item_id")
      if (
        !nickname ||
        nickname.length > 128 ||
        url.username ||
        url.password ||
        itemId === product ||
        !/^MLB\d{1,18}$/.test(itemId) ||
        url.searchParams.getAll("item_id").length !== 1
      )
        continue
      const path = url.pathname.replace(/\/$/, "")
      const account =
        url.origin === "https://lista.mercadolivre.com.br" && path.match(/^\/_CustId_(\d+)$/)
      if (!account && !(url.origin === origin && /^\/(loja|pagina)\/[\w-]+$/.test(path))) continue
      const sellerIds = url.searchParams.getAll("seller_id")
      if (sellerIds.length > 1 || (account && sellerIds.length && sellerIds[0] !== account[1]))
        continue
      const sellerId = account
        ? account[1]
        : /^[1-9]\d{0,17}$/.test(sellerIds[0])
          ? sellerIds[0]
          : null
      const amounts = card.querySelectorAll(
        ".ui-pdp-price__second-line .andes-money-amount:not(.andes-money-amount--previous)",
      )
      if (amounts.length !== 1) continue
      const amount = amounts[0]
      const reais = amount.querySelector(".andes-money-amount__fraction")?.textContent.trim()
      const cents = amount.querySelector(".andes-money-amount__cents")?.textContent.trim() ?? "00"
      if (
        amount.querySelector(".andes-money-amount__currency-symbol")?.textContent.trim() !== "R$" ||
        !/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(reais) ||
        !/^\d{2}$/.test(cents)
      )
        continue
      const value = Number(reais.replaceAll(".", "") + cents)
      if (!Number.isSafeInteger(value) || value <= 0) continue
      const label = (selector, pattern) => {
        const node = card.querySelector(selector)
        if (!node || node.closest("[hidden],[aria-hidden=true]")) return null
        const text = node.textContent.trim().replace(/\s+/g, " ")
        return text.length <= 96 && pattern.test(text) ? text : null
      }
      const delivery = label(
        ".ui-pdp-s-shipping-summary .ui-pdp-media__title",
        /^(?:chega(?:rá)?|receba|entrega|frete|retire)(?=\s|$)/iu,
      )
      const payment = label(
        ".ui-pdp-s-payment .ui-pdp-media__title",
        /^(?:em )?\d{1,2}x\s*R\$\s*[\d.]+(?:,\d{2})?(?: sem juros)?$/i,
      )
      const sales = label(
        ".ui-pdp-seller__header__subtitle",
        /^\+?[\d.,]+(?: (?:mil|M|milhões))? vendas?$/i,
      )
      const meta = availability.get(itemId)
      const matched = meta?.price === value / 100 ? meta : null
      const ignoreMain =
        (availability.has(itemId) && !matched) || url.searchParams.has("variation_id")
      const row = {
        delivery,
        payment,
        sales,
        ignoreMain,
        canBuy: !ignoreMain && !!stockTools.buyable(card, doc === document, selected),
        deliveryBlocked:
          !!card.querySelector(
            'button.ui-pdp-action--primary[disabled],button.ui-pdp-action--primary[aria-disabled="true"]',
          ) &&
          /não podemos enviar este produto para sua localização atual/iu.test(
            card.textContent.replace(/\s+/g, " "),
          ),
        publicUnits: ignoreMain
          ? null
          : stockTools.fromCard(card, doc === document, matched, selected),
        inStock: !ignoreMain && !!matched,
        itemId,
        nickname,
        price: value / 100,
        store: url.origin + path,
        sellerId,
        official:
          path.startsWith("/loja/") && /^[1-9]\d*$/.test(url.searchParams.get("official_store_id")),
        ...publicLogistics(card, doc === document),
      }
      if (found.has(itemId) && JSON.stringify(found.get(itemId)) !== JSON.stringify(row))
        conflicts.add(itemId)
      found.set(itemId, row)
    }
    for (const id of conflicts) found.delete(id)
    return found
  }
  async function publicPage(product, signal, observe) {
    const empty = new Map()
    if (location.origin !== origin || !/^MLB\d+$/.test(product)) return empty
    const suffix = "/p/" + product + "/s"
    try {
      if (location.pathname.replace(/\/$/, "").endsWith(suffix))
        return readPublic(document, product, new URL(location.href))
      if (limits?.blocked()) return empty
      const res = await fetch(origin + suffix, {
        mode: "same-origin",
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(5500)]),
      })
      if (
        limits?.pauseOnDenial(res) ||
        !res.ok ||
        !res.headers.get("content-type")?.includes("text/html")
      )
        return empty
      const target = new URL(res.url)
      if (target.origin !== origin || !target.pathname.replace(/\/$/, "").endsWith(suffix))
        return empty
      const template = document.createElement("template")
      template.innerHTML = await res.text()
      if (limits?.challenge(template.content)) return empty
      const cards = readPublic(template.content, product, target)
      if (limits && observe) {
        try {
          observe(limits.snapshot(template.content, target, product, cards))
        } catch {
          observe(null)
        }
      }
      return cards
    } catch {
      return empty
    }
  }

  const modes = {
    fulfillment: "FULL",
    self_service: "Flex",
    cross_docking: "Coleta",
    xd_drop_off: "Agência",
    drop_off: "Postagem",
    custom: "Próprio",
    turbo: "Turbo",
    me1: "ME1",
  }
  const plans = { gold_pro: "Premium", gold_special: "Clássico" }
  const medals = {
    platinum: "MercadoLíder Platinum",
    gold: "MercadoLíder Gold",
    silver: "MercadoLíder",
  }
  const labelFor = (dict, key) => (Object.hasOwn(dict, key) ? dict[key] : null)
  const clock = (at) =>
    new Date(at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
  function readMain(product, selected) {
    const result = stockTools.primary(product, selected)
    if (!result?.buybox) return result
    const { buybox, ...main } = result
    return { ...main, shipping: publicLogistics(buybox, true) }
  }
  function combine(rows, visible, winner, main) {
    const merged = new Map(),
      stores = new Map()
    for (const card of visible.values()) {
      const won =
        winner?.itemId === card.itemId &&
        winner.currency === "BRL" &&
        winner.price === card.price &&
        !!card.sellerId &&
        card.sellerId === winner.sellerId
      merged.set(card.itemId, { ...card, winner: won })
    }
    for (const row of rows.values()) {
      const card = visible.get(row.itemId)
      if (!card || (card.sellerId && card.sellerId !== row.sellerId)) {
        merged.set(row.itemId, { ...row, ignoreMain: !!card })
        continue
      }
      if (!stores.has(card.store)) stores.set(card.store, new Set())
      stores.get(card.store).add(row.sellerId)
      const samePrice = card.price === row.price
      merged.set(row.itemId, {
        ...row,
        store: card.store,
        official: row.official ?? card.official,
        nickname: row.nickname || card.nickname,
        ignoreMain: !samePrice || card.ignoreMain,
        publicUnits: samePrice ? card.publicUnits : null,
        inStock: samePrice && card.inStock,
        delivery: card.delivery,
        payment: samePrice ? card.payment : null,
        logistics: row.logistics || (samePrice && !card.ignoreMain ? card.logistics : null),
        flexActive: row.flexActive ?? (samePrice && !card.ignoreMain ? card.flexActive : null),
      })
    }
    // The primary purchase box is local to this page and destination. It
    // never becomes an official winner or a winner event in history.
    const primary = main?.shipping && merged.get(main.id)
    if (primary && primary.store === main.store && !primary.ignoreMain) {
      if (!primary.logistics) primary.logistics = main.shipping.logistics
      if (primary.flexActive == null && main.shipping.flexActive === true) primary.flexActive = true
      if (!winner?.itemId && ![...merged.values()].some((r) => r.winner)) primary.featured = true
    }
    const sorted = [...merged.values()].sort(
      (a, b) =>
        Number(!!b.winner) - Number(!!a.winner) ||
        Number(!!b.featured) - Number(!!a.featured) ||
        a.price - b.price ||
        a.itemId.localeCompare(b.itemId),
    )
    for (const r of sorted) {
      const ids = stores.get(r.store)
      r.storeKey = r.sellerId || (ids?.size === 1 ? [...ids][0] : r.store)
      r.nickname = r.nickname || "Vendedor " + r.sellerId
      r.modes =
        labelFor(modes, r.logistics) && !(r.logistics === "self_service" && r.flexActive === false)
          ? [r.logistics]
          : []
      if (r.flexActive === true && !r.modes.includes("self_service")) r.modes.push("self_service")
    }
    return sorted
  }
  function bind({ $, money, request, alive, read, company }) {
    const modal = $("offers"),
      trigger = $("seeOffers"),
      status = $("offerStatus"),
      body = $("offerRows"),
      more = $("moreOffers"),
      link = $("offerLink")
    const filters = [
      [$("byMode"), "Logística", (r) => r.modes, (_, id) => labelFor(modes, id)],
      [$("byState"), "Estado", (r) => [r.state], (r) => r.state],
      [$("bySeller"), "Vendedor", (r) => [r.storeKey], (r) => r.nickname],
    ]
    const matchesFilters = (row) =>
      filters.every(([select, , keys]) => !select.value || keys(row).includes(select.value))
    const stockBusy = (active) => $("colStock").setAttribute("aria-busy", String(active))
    let generation = 0,
      controller
    const close = () => {
      generation++
      controller?.abort()
      if (modal.open) modal.close()
    }
    const reset = (offer = {}) => {
      close()
      trigger.hidden = !(offer.product_id || offer.item_id)
    }
    $("closeOffers").onclick = close
    modal.onclick = (e) => {
      if (e.target === modal) close()
    }
    modal.oncancel = close
    const add = (node, tag, text, style = "") => {
      const el = document.createElement(tag)
      el.textContent = text
      el.className = style
      node.append(el)
      return el
    }
    function panel(key, show) {
      $(key).hidden = !show
      $(key + "Toggle").setAttribute("aria-expanded", String(show))
    }
    for (const key of ["offerHistory", "offerHelp"]) {
      $(key + "Toggle").onclick = () => {
        panel(key, $(key).hidden)
        panel(key === "offerHistory" ? "offerHelp" : "offerHistory", false)
      }
    }
    function cell(tr, show, value, name, style = "") {
      const el = add(tr, "td", value ?? "—", style)
      el.hidden = !show
      if (show && value == null) el.title = "Sem confirmação para esta oferta"
      if (show && name) add(el, "span", name, "mobileName")
      return el
    }
    function sellerCell(tr, row) {
      const seller = add(tr, "td", row.store ? "" : row.nickname)
      if (row.store) {
        const a = add(seller, "a", row.nickname + " ↗")
        a.href = row.store
        a.target = "_blank"
        a.rel = "noopener noreferrer"
      }
      if (row.official) add(seller, "small", "Loja oficial", "official")
      const level = labelFor(levels, row.reputation)
      if (level) {
        const rating = add(
          seller,
          "small",
          "Reputação " + level.toLowerCase(),
          "level r" + row.reputation[0],
        )
        add(rating, "i", "")
      }
      const medal = labelFor(medals, row.medal)
      if (medal) add(seller, "small", medal, "medal")
      if (row.winner || row.featured) {
        const mark = add(
          seller,
          "small",
          row.featured
            ? "Oferta principal"
            : row.sharedWinner
              ? "Liderança compartilhada"
              : "Oferta vencedora",
          "winning",
        )
        mark.title = row.featured
          ? "Oferta exibida no botão Comprar agora para você. A liderança do catálogo não foi confirmada pela API."
          : row.sharedWinner
            ? "O Mercado Livre confirmou a liderança compartilhada."
            : "O Mercado Livre confirmou a liderança desta oferta."
        mark.insertAdjacentHTML(
          "afterbegin",
          row.featured
            ? '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2l3 6.4 7 1-5 5 1.2 7L12 18l-6.2 3.4L7 14.4l-5-5 7-1z"/></svg>'
            : '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2 6l5.5 4L12 3l4.5 7L22 6l-2.6 11H4.6zM5 19h14v2H5z"/></svg>',
        )
      }
      if (row.city || row.state)
        add(seller, "small", [row.city, row.state].filter(Boolean).join(", "), "location")
      if (row.sales) add(seller, "small", row.sales + " na loja", "detail")
    }
    function paintHistory(history, list) {
      const box = $("offerHistoryList")
      box.replaceChildren()
      const names = new Map(list.map((r) => [r.itemId, r.nickname]))
      const records = history.filter(
        (r) =>
          names.has(r.itemId) &&
          Number.isFinite(r.at) &&
          r.at > Date.now() - 21600000 &&
          Number.isFinite(r.price),
      )
      for (const r of records) {
        const line = add(box, "div", "")
        add(line, "strong", clock(r.at) + " · " + names.get(r.itemId))
        add(
          line,
          "span",
          [
            money(r.price),
            r.stock != null ? "Estoque " + r.stock : null,
            r.winner ? "Liderança confirmada" : null,
          ]
            .filter(Boolean)
            .join(" · "),
        )
      }
      if (!records.length) add(box, "p", "Sem registros recentes para as ofertas exibidas.")
    }
    trigger.onclick = () => {
      if (modal.open || !alive()) return
      const { item_id, variation_id, product_id, candidate_ids } = read()
      const seq = ++generation,
        rows = new Map(),
        history = new Map()
      controller = new AbortController()
      const signal = controller.signal
      const finishStock = () => {
        if (generation === seq) stockBusy(false)
      }
      let org = company(),
        product = product_id,
        visible = new Map(),
        winnerId,
        winner,
        ticket,
        offset = 0,
        partial = false,
        busy = false,
        restricted = false,
        historyNote = ""
      function valid() {
        if (signal.aborted || seq !== generation || !modal.open || !alive()) return false
        const now = read()
        if (
          now.product_id !== product_id ||
          now.item_id !== item_id ||
          now.variation_id !== variation_id ||
          (org && company() && org !== company())
        ) {
          reset(now)
          return false
        }
        return true
      }
      let base = null,
        comparison = null,
        stockNote = ""
      const stockCells = new Map()
      function quantityFor(row) {
        const original = stockTools.describe(row, mainUnits)
        return comparison?.describe(row, original) ?? original
      }
      function updateStock(note) {
        if (!valid()) return
        stockNote = note
        $("offerTime").textContent = "Consulta das " + clock(Date.now()) + " · " + stockNote
        for (const { row, el } of stockCells.values()) {
          const q = quantityFor(row)
          if (
            el.title === (q.hint || "Sem confirmação para esta oferta") &&
            el.className === "number stockData " + q.style &&
            el.firstChild?.nodeValue === (q.value ?? "—")
          )
            continue
          el.textContent = q.value ?? "—"
          el.className = "number stockData " + q.style
          el.title = q.hint || "Sem confirmação para esta oferta"
          add(el, "span", "Estoque", "mobileName")
        }
      }
      let mainUnits = !variation_id && product ? readMain(product, item_id) : null
      function clear() {
        stockCells.clear()
        body.replaceChildren()
        $("offerTable").hidden =
          $("offerFilters").hidden =
          $("offerHistoryToggle").hidden =
          $("offerFoot").hidden =
          $("offerEmpty").hidden =
          link.hidden =
          more.hidden =
            true
        panel("offerHistory", false)
        panel("offerHelp", false)
      }
      clear()
      for (const [el] of filters) el.value = ""
      $("offersTitle").textContent = "Concorrentes do catálogo"
      status.textContent = "Consultando ofertas…"
      $("offerTime").textContent = ""
      modal.showModal()
      stockBusy(true)
      signal.addEventListener("abort", () => stockBusy(false), { once: true })
      function paint(updateFilters = true) {
        const all = combine(rows, visible, winner, mainUnits)
        if (updateFilters)
          for (const [select, name, keys, label] of filters) {
            const selected = select.value,
              choices = new Map()
            for (const row of all)
              for (const id of keys(row)) if (id && label(row, id)) choices.set(id, label(row, id))
            select.replaceChildren()
            add(select, "option", name).value = ""
            for (const [id, description] of [...choices].sort((a, b) =>
              a[1].localeCompare(b[1], "pt-BR"),
            ))
              add(select, "option", description).value = id
            select.disabled = !choices.size
            select.value = choices.has(selected) ? selected : ""
          }
        const list = all.filter(matchesFilters)
        const n = new Set(list.map((r) => r.storeKey)).size
        const filtered = filters.some(([el]) => !!el.value)
        $("clearFilters").hidden = !filtered
        $("offerFilters").hidden = !all.length
        $("offerEmpty").hidden = !all.length || !!list.length
        $("offerTable").hidden = !list.length
        $("offerFoot").hidden = !all.length && link.hidden
        status.title =
          restricted && all.length
            ? "O Mercado Livre restringiu a lista via API. A página pública pode omitir estoque e logística."
            : ""
        status.textContent = all.length
          ? n +
            (n === 1 ? " loja" : " lojas") +
            " · " +
            list.length +
            (filtered ? " de " + all.length : "") +
            (list.length === 1 && !filtered ? " anúncio exibido" : " anúncios exibidos") +
            (busy ? " · Atualizando…" : !more.hidden || partial ? " · Lista parcial" : "")
          : busy
            ? "Consultando ofertas…"
            : restricted
              ? "Consulte as ofertas disponíveis no Mercado Livre."
              : partial || !more.hidden
                ? "Nenhuma oferta confirmada nesta página."
                : "Nenhuma oferta no catálogo."
        const fields = {
          colDelivery: all.some((r) => r.delivery),
          colMode: all.some((r) => r.modes.length),
          colStock: true,
          colSold: all.some((r) => Number.isSafeInteger(r.sold) && r.sold >= 0),
          colPlan: all.some((r) => labelFor(plans, r.plan)),
        }
        for (const [key, shown] of Object.entries(fields)) $(key).hidden = !shown
        stockCells.clear()
        body.replaceChildren()
        for (const row of list) {
          const tr = add(body, "tr", "", row.winner ? "winner" : row.featured ? "featured" : "")
          sellerCell(tr, row)
          const price = add(tr, "td", money(row.price))
          price.title = rows.has(row.itemId) ? "Preço do catálogo" : "Preço na página de ofertas"
          if (row.payment)
            add(
              price,
              "small",
              row.payment,
              /sem juros/i.test(row.payment) ? "detail interest" : "detail",
            )
          const quantity = quantityFor(row)
          const stockCell = cell(
            tr,
            fields.colStock,
            quantity.value,
            "Estoque",
            "number stockData " + quantity.style,
          )
          stockCells.set(row.itemId, { row, el: stockCell })
          if (quantity.hint) stockCell.title = quantity.hint
          cell(tr, fields.colDelivery, row.delivery, "Entrega")
          const target = cell(tr, fields.colMode, row.modes.length ? "" : null)
          if (!row.modes.length)
            target.title =
              "O ML não identificou a logística desta oferta. O prazo de entrega sozinho não confirma Flex, Coleta ou Agência."
          for (const mode of row.modes) {
            const pill = add(target, "span", modes[mode], "pill " + mode)
            if (mode === "self_service")
              pill.title = "Flex ativo no anúncio. A entrega depende do destino."
            if (mode === "fulfillment")
              pill.insertAdjacentHTML(
                "afterbegin",
                '<svg aria-hidden="true" width="11" height="13" viewBox="0 0 12 14" fill="currentColor"><path d="M5 0h6L7 5h5L2 14l2-6H0z"/></svg>',
              )
          }
          cell(
            tr,
            fields.colSold,
            Number.isSafeInteger(row.sold) && row.sold >= 0
              ? row.sold.toLocaleString("pt-BR")
              : null,
            "Vendidos",
            "number",
          )
          const plan = labelFor(plans, row.plan)
          const planCell = cell(tr, fields.colPlan, plan ? "" : null)
          if (plan)
            add(planCell, "span", plan, "pill " + (row.plan === "gold_pro" ? "type" : "classic"))
        }
        if (historyNote) $("offerHistoryList").textContent = historyNote
        else
          paintHistory(
            [...history.values()].sort((a, b) => b.at - a.at),
            list,
          )
      }
      for (const [el] of filters)
        el.onchange = () => {
          paint(false)
        }
      $("clearFilters").onclick = () => {
        for (const [el] of filters) el.value = ""
        paint(false)
      }
      $("clearHistory").onclick = async () => {
        if (!ticket || !valid()) return
        const result = await request("BRANCH_CATALOG_HISTORY", { ticket, clear: true })
        if (!valid()) return
        if (result?.ok) history.clear()
        historyNote = result?.ok ? "Histórico apagado." : "Abra a consulta novamente para apagar."
        $("offerHistoryList").textContent = historyNote
      }

      const load = async () => {
        if (busy || !valid()) return
        busy = true
        if (offset) paint(false)
        more.disabled = true
        more.textContent = "Carregando…"
        const first = offset === 0
        // Use the IDs from this same list even when it takes more than 350 ms.
        // The page already has a deadline and shares this dialog's abort signal.
        let responseReady = false
        const readVisible = async (id) => {
          const cards = await publicPage(id, signal, (data) => {
            base = data
          })
          if (signal.aborted || !valid() || !cards.size) return
          if (variation_id)
            for (const card of cards.values()) {
              card.publicUnits = null
              card.inStock = false
            }
          visible = cards
          if (
            responseReady ||
            (org &&
              product_id &&
              !variation_id &&
              location.pathname.replace(/\/$/, "").endsWith("/p/" + id))
          )
            paint()
        }
        const page = first && product ? readVisible(product) : null
        if (page && !candidate_ids) await page
        if (!valid()) return
        const candidates = first
          ? candidate_ids ||
            [...visible.keys()]
              .filter((id) => id !== product && id !== item_id)
              .slice(0, item_id ? 19 : 20)
              .join(",") ||
            undefined
          : undefined
        const result = await request("BRANCH_CATALOG", {
          item_id,
          variation_id,
          product_id,
          candidate_ids: candidates,
          organizationId: org,
          offset,
        })
        if (!valid()) return
        if (
          !result?.ok ||
          !Array.isArray(result.offers) ||
          !result.organizationId ||
          !/^MLB\d{1,18}$/.test(result.productId) ||
          (org && org !== result.organizationId) ||
          (company() && company() !== result.organizationId) ||
          (!first && result.winnerId !== winnerId) ||
          (product && product !== result.productId)
        ) {
          closePending()
          status.textContent = result?.error || "O catálogo mudou. Abra a consulta novamente."
          return
        }
        function closePending() {
          controller.abort()
          clear()
          busy = false
        }
        responseReady = true
        org = result.organizationId
        product = result.productId
        if (first && !variation_id) mainUnits = readMain(product, item_id)
        winnerId = result.winnerId
        winner = result.winnerDetails
        restricted = !!result.restricted
        if (result.productName) $("offersTitle").textContent = result.productName
        const count = rows.size
        for (const row of result.offers) {
          if (
            !/^MLB\d{1,18}$/.test(row.itemId) ||
            !row.sellerId ||
            !Number.isFinite(row.price) ||
            row.price <= 0 ||
            rows.has(row.itemId)
          )
            partial = true
          else rows.set(row.itemId, row)
        }
        partial ||= !!result.partial || (!first && rows.size === count)
        more.hidden = !(result.nextOffset > offset && (first || rows.size > count))
        offset = result.nextOffset
        if (first) {
          if (rows.size) paint()
          await (page ?? readVisible(product))
          if (!valid()) return
        }
        if (visible.size || partial || !rows.size) {
          link.href = origin + "/p/" + product + "/s"
          link.hidden = false
        }
        partial ||= [...visible.keys()].some((id) => !rows.has(id))
        busy = false
        more.disabled = false
        more.textContent = "Carregar mais"
        $("offerTime").textContent =
          "Consultado às " + clock(Date.now()) + " · " + (stockNote || "Atualiza ao abrir")
        paint()
        if (limits?.blocked()) updateStock("Consulta pausada pelo Mercado Livre")
        else if (
          limits &&
          result.canCheckPurchaseLimits === true &&
          first &&
          !variation_id &&
          product_id === product &&
          !candidate_ids
        ) {
          if (!base && visible.size) updateStock("O ML não confirmou o filtro de quantidade")
          else if (base) {
            comparison = limits.create({
              base,
              product,
              rows: combine(rows, visible, winner, mainUnits),
              main: mainUnits,
              readPublic,
              valid,
              signal,
              update: updateStock,
            })
            if (comparison)
              void comparison
                .run()
                .catch(() => updateStock("Não foi possível concluir a conferência"))
                .finally(finishStock)
          }
        }
        if (first && !comparison) finishStock()
        if (!result.historyTicket || !(rows.size || visible.size)) return
        ticket = result.historyTicket
        const entries = first ? combine(rows, visible, winner, mainUnits) : result.offers
        const saved = await request("BRANCH_CATALOG_HISTORY", {
          ticket,
          rows: entries.slice(0, 500).map(({ itemId, price }) => ({ itemId, price })),
        })
        if (
          !valid() ||
          ticket !== result.historyTicket ||
          !saved?.ok ||
          !Array.isArray(saved.history)
        )
          return
        for (const entry of saved.history) history.set(entry.itemId + "-" + entry.at, entry)
        historyNote = ""
        $("offerHistoryToggle").hidden = !history.size
        paintHistory(
          [...history.values()].sort((a, b) => b.at - a.at),
          combine(rows, visible, winner, mainUnits).filter(matchesFilters),
        )
      }
      more.onclick = load
      return load().catch(() => {
        // History is independent of an already running stock check.
        if (!valid() || ticket) return
        controller.abort()
        clear()
        status.textContent = "Não foi possível carregar as ofertas. Abra a consulta novamente."
      })
    }
    return { reset }
  }
  globalThis.BranchCatalog = { bind, button, dialog }
})()
