// Runs in the extension's isolated world. Only static markup goes into the template.
;(() => {
  const people =
    '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2 20v-2a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v2M16 5a3 3 0 0 1 0 6m2 3q4 1 4 6"/></svg>'
  const button = `<button type="button" id="seeOffers" aria-haspopup="dialog" hidden>${people}Ver concorrentes<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>`
  const stockTools = globalThis.BranchOfferStock
  const limits = globalThis.BranchPurchaseLimits
  const dialog = `<style>
 #seeOffers,#moreOffers{display:flex;align-items:center;justify-content:center;gap:7px;background:#eff2ff;border:1px solid #c2cdfa;color:#30439c;font-size:13px;font-weight:650;border-radius:9px;cursor:pointer;padding:9px 12px}
 #seeOffers:hover,#moreOffers:hover{background:#e4e9ff;border-color:#8296e8}
 #offers{
   --ink:#17243b;--muted:#516078;--stroke:#dfe6f0;--light:#f5f7fb;--primary:#3446a1;--tint:#ebefff;--link:#174780;
   margin:auto;width:min(925px,95vw);max-width:none;max-height:85dvh;overflow:hidden;
   border:none;padding:0;border-radius:16px;background:white;color:var(--ink);
   box-shadow:0 20px 72px #0c1a3b38,0 3px 14px #0c1a3b12;
   font:inherit;font-size:13px;line-height:1.4;font-variant-numeric:tabular-nums
 }
 #offers[open]{display:flex;flex-direction:column}
 #offers::backdrop{background:#111d32a1}
 #offers [hidden]{display:none!important}
 #offers a{color:var(--link);text-decoration:underline;text-decoration-color:#99afcc;text-underline-offset:3px}
 #offers a:hover{color:#153ab2;text-decoration-color:currentColor}
 #offers :is(a,button,select,summary):focus-visible,#seeOffers:focus-visible{outline:2px solid #3646c9;outline-offset:2px}
 #offers .top{display:flex;gap:12px;align-items:center;padding:16px 19px;border-bottom:1px solid var(--stroke)}
 #offers .top>.ico{background:var(--tint);color:var(--primary);width:36px;height:36px;padding:8px;border-radius:11px}
 #offers .top div{min-width:0}
 #offers h2{font-size:16px;font-weight:700;letter-spacing:-.25px;margin:0;line-height:1.35;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
 #offerStatus{color:var(--muted);font-size:12px;margin-top:3px}
 #closeOffers{margin-left:auto;flex:none;border:0;border-radius:50%;cursor:pointer;width:34px;height:34px;background:var(--light);color:#394a66;font-size:20px}
 #closeOffers:hover{background:#e6eaf3;color:var(--ink)}

 #offers .toolbar{display:flex;align-items:center;gap:7px;flex-wrap:wrap;padding:11px 16px;border-bottom:1px solid var(--stroke)}
 #offers select,#offers .action{min-width:0;max-width:195px;background:white;border:1px solid #cbd6e5;font:inherit;font-size:12px;font-weight:550;color:#30415f;padding:7px 9px;border-radius:8px;cursor:pointer}
 #offers select:disabled{display:none}
 #offers .action:hover,#offers select:hover{background:var(--light);border-color:#a7b5cc}
 #offers select:has(option:checked:not([value=""])),#offers .action[aria-expanded=true]{background:var(--tint);color:var(--primary);border-color:#a8b6f5}
 #offers #offerHistoryToggle,#offers #offerHistoryToggle[hidden]+#offerHelpToggle{margin-left:auto}
 #offers #offerHistoryToggle{color:var(--primary)}
 #offers #offerHelpToggle{font-weight:700;border-radius:50%;width:31px;height:31px;padding:0}
 #offers #offerHelp,#offers #offerHistory{background:#f4f6ff;color:#334469;border-bottom:1px solid var(--stroke);padding:12px 16px;font-size:12px;max-height:25dvh;overflow:auto}
 #offers #offerHistoryList>div{padding:3px 0;display:flex;gap:8px;justify-content:space-between}
 #offers #offerHistoryList span{text-align:right}
 #offers #offerEmpty{padding:18px;color:var(--muted);text-align:center}
 #offers .foot{display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 16px;border-top:1px solid var(--stroke);font-size:12px;color:var(--muted);background:#fafbfe}
 #offers #modeProgress:not(:empty){font-variant-numeric:tabular-nums;color:#384c91;font-weight:600}
 #offers #modeProgress:empty{display:none}
 #offers #modeCoverage:not(:empty)::before{content:"Com selo "}
 #offers #offerLink{display:block;text-align:center;font-size:12px;font-weight:600}
 #moreOffers{margin:12px auto}

 #offers .scroll{overflow:auto;overscroll-behavior:contain;min-height:0}
 #offers table{width:100%;border-spacing:0;font:inherit}
 #offers th,#offers td{padding:11px 14px;text-align:left;vertical-align:middle;border-bottom:1px solid #e7ebf2}
 #offers th{background:#f1f4fa;position:sticky;z-index:1;top:0;color:#435470;font-size:12px;font-weight:600}
 #offers tbody tr:not(.winner,.featured):is(:hover,:focus-within){background:#f8faff}
 #offers td:first-child{font-weight:600;overflow-wrap:anywhere}
 #offers .number,#offers td:nth-child(2),#offers th:nth-child(2){text-align:right;white-space:nowrap}
 #offers td:nth-child(2){font-size:14px;font-weight:700;letter-spacing:-.15px}
 #offers td:nth-child(4){max-width:175px;color:#394c69;font-size:12px;line-height:1.45}
 #offers td:nth-child(5){color:var(--muted)}
 #offers .detail,#offers .location,#offers .level,#offers .medal,#offers .official{display:block;color:var(--muted);font-size:11.5px;font-weight:400;letter-spacing:normal;line-height:1.4;margin-top:2px;white-space:normal}
 #offers .official{font-weight:600;color:#215b98}
 #offers .interest{color:#08684d;font-weight:500}
 #offers .medal{color:#7b4e06;font-weight:600}

 #offers .featured{--row-color:#f0f3ff;--stripe:#5262d5;--tag-bg:#dce3ff;--tag-ink:#293a91}
 #offers .winner{--row-color:#fff9eb;--stripe:#c0870e;--tag-bg:#ffe9b2;--tag-ink:#704100}
 #offers :is(.winner,.featured){background:var(--row-color)}
 #offers :is(.winner,.featured)>td:first-child{box-shadow:inset 4px 0 var(--stripe)}
 #offers .winning{display:flex;width:fit-content;align-items:center;gap:5px;font-size:11.5px;line-height:1.35;font-weight:650;color:var(--tag-ink);background:var(--tag-bg);border-radius:6px;padding:3px 7px;margin-top:5px}
 #offers .winning svg{width:15px;height:15px;flex:none}
 #offers .featured .winning svg{color:#3a4ebe}
 #offers .winner .winning svg{color:#945804}
 #offers .level{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
 #offers .level i{display:inline-block;width:43px;height:4px;border-radius:2px;background:linear-gradient(to right,#ef6959 0 17%,transparent 17% 21%,#fb984a 21% 38%, transparent 38% 42%,#e2bc17 42% 59%,transparent 59% 63%,#89c466 63% 80%,transparent 80% 84%,#049064 84%);position:relative}
 #offers .level i:after{content:'';position:absolute;width:6px;height:6px;top:-2px;border:1px solid white;border-radius:50%;box-shadow:0 0 0 1px currentColor;background:currentColor;left:var(--pos)}
 #offers .r1 i{--pos:0%;color:#c05041}#offers .r2 i{--pos:21%;color:#dc7119}#offers .r3 i{--pos:42%;color:#b7990c}#offers .r4 i{--pos:63%;color:#5e993b}#offers .r5 i{--pos:84%;color:#038055}

 #offers .pill{display:inline-flex;align-items:center;gap:3px;font-size:12px;background:#edf1f7;color:#3d506a;padding:3px 7px;margin:2px 4px 2px 0;border-radius:6px;font-weight:600;white-space:nowrap;line-height:1.35}
 #offers .fulfillment{color:#006743;background:#d9f7e9;font-weight:800;font-style:italic}
 #offers .self_service{color:#164f9b;background:#dfedff}
 #offers .productFlex{border:1px dashed #9c6a06;background:#fff8df;color:#805000;font-size:11px;white-space:normal}
 #offers .cross_docking{color:#6139a6;background:#f0e8ff}
 #offers .xd_drop_off{color:#933f05;background:#ffebd9}
 #offers .drop_off{color:#086371;background:#d9f5f7}
 #offers .custom{color:#47516c;background:#edf0f7}
 #offers .turbo{color:#9d2258;background:#fde7f1}
 #offers .me1{color:#674f26;background:#f5eee0}
 #offers .me2{color:#255278;background:#e5f2fa}
 #offers .no_flex{color:#4a566b;background:#f3f5f8;font-weight:500}
 #offers .preparation{display:block;color:#924309;font-weight:600;font-size:11.5px;margin-top:3px}
 #offers .type{color:#62338b;background:#f6eaff}
 #offers .classic{color:#24546f;background:#e6f2f9}

 #offers .stockData{min-width:78px;white-space:nowrap}
 #offers .units{display:inline-block;min-width:52px;padding:4px 8px;box-sizing:border-box;font-size:12.5px;font-weight:700;line-height:1.3;border-radius:7px;text-align:center;white-space:nowrap;font-variant-numeric:tabular-nums}
 #offers .units.low{background:#ffebeb;color:#a01f33}
 #offers .units.medium{background:#fff2c7;color:#805002}
 #offers .units.high{background:#dff7ea;color:#086043}
 #offers .units.unknown{color:#64748b;font-weight:500}
 @media (forced-colors:active){#offers .units{outline:1px solid CanvasText}}
 #offers #colStock{white-space:nowrap;min-width:96px}
 @keyframes branchStockSpin{to{transform:rotate(1turn)}}
 #offers #colMode[aria-busy=true]::before,#offers #colStock[aria-busy=true]::before,#offers:has(#colStock[aria-busy=true]) #offerStatus::after{content:"";display:inline-block;box-sizing:border-box;width:12px;height:12px;vertical-align:-2px;border:2px solid #c5cff4;border-top-color:#4255ba;border-right-color:#4255ba;border-radius:50%;animation:branchStockSpin .8s linear infinite}
 #offers #colMode[aria-busy=true]::before,#offers #colStock[aria-busy=true]::before{margin-right:6px}
 #offers #colMode{white-space:nowrap}
 #offers .coverage{display:block;margin-top:2px;color:#526285;font-weight:500;font-size:10.5px}
 #offers .unknownService{font-weight:400;color:#617088;font-size:11.5px}
 #offers:has(#colStock[aria-busy=true]) #offerStatus::after{margin-left:6px}
 @media(min-width:736px){#offers:has(#offerTable:not([hidden])) #offerStatus::after{display:none}}
 @media(prefers-reduced-motion:reduce){#offers #colMode[aria-busy=true]::before,#offers #colStock[aria-busy=true]::before,#offers:has(#colStock[aria-busy=true]) #offerStatus::after{animation:none}}
 @media(forced-colors:active){#offers .winning,#offers .pill{outline:1px solid CanvasText}#offers #colMode[aria-busy=true]::before,#offers #colStock[aria-busy=true]::before,#offers:has(#colStock[aria-busy=true]) #offerStatus::after{border-color:CanvasText CanvasText transparent transparent}}

 #offers .mobileName{display:none}
 @media(max-width:735px){
 #offers .top{padding:12px;gap:8px} #offers .top>.ico{display:none}
 #offers h2{font-size:14px}
 #offers .toolbar{padding:8px 10px;gap:5px}
 #offers select{max-width:43%;padding:7px 4px}
 #offers thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
 #offers tbody,#offers table{display:block}
 #offers tbody tr{display:grid;grid-template-columns:minmax(0,1fr) minmax(100px,42%);gap:7px;padding:12px 14px;border-bottom:1px solid var(--stroke)}
 #offers :is(.winner,.featured){box-shadow:inset 4px 0 var(--stripe)}
 #offers :is(.winner,.featured)>td:first-child{box-shadow:none}
 #offers td{border:0;padding:0} #offers td:nth-child(even){text-align:right}
 #offers .number{text-align:left;white-space:normal}
 #offers .mobileName{display:block;color:var(--muted);font-size:11px;font-weight:400}
 #offers td:nth-child(5)::before{content:"Logística";display:block;font-size:11px;font-weight:400}
 #offers .foot{padding:8px 12px;font-size:11.5px}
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
 <div id="offerHelp" hidden><b>Estoque</b> · ${limits ? "A cada abertura, a consulta começa em 1 e avança até 100. O número é a quantidade informada para o anúncio ou o limite de compra confirmado para este destino. Passe o mouse para ver a origem. O traço (—) indica que ainda não foi possível confirmar a quantidade. Aceitar 100 unidades, por si só, não confirma o total." : "A quantidade aparece quando há um valor exato informado para a oferta. Um traço (—) indica que a quantidade não foi confirmada."} Vermelho até 3 unidades, amarelo de 4 a 9 e verde a partir de 10.<br><b>Logística</b> · Exibimos a modalidade informada para cada anúncio. O prazo e a opção de retirada não identificam a postagem. O filtro Flex também inclui ofertas com Envios Turbo. ME2 indica Mercado Envios quando o tipo específico não foi informado. O contador indica quantas ofertas exibidas têm modalidade específica. Passe o mouse na coluna para ver a fonte ou o motivo da falta de confirmação.<br>A coroa marca a liderança confirmada e a estrela, a oferta principal exibida para você. As vendas da loja são separadas das unidades vendidas por anúncio.</div>
 <div id="offerHistory" hidden><strong>Últimas 6 horas neste navegador</strong> · Mudanças observadas ao consultar este produto.
 <div id="offerHistoryList"></div><button type="button" class="action" id="clearHistory">Apagar histórico deste produto</button></div>
 <div class="scroll"><p id="offerEmpty" hidden>Nenhuma oferta com esses filtros.</p>
 <table aria-label="Ofertas do Mercado Livre" id="offerTable" hidden>
 <thead><tr><th scope="col">Vendedor</th><th scope="col">Preço</th><th scope="col" id="colStock" class="number">Estoque<small class="coverage" id="stockProgress"></small></th><th scope="col" id="colDelivery">Entrega</th><th scope="col" id="colMode">Logística<small class="coverage" id="modeCoverage"></small></th><th scope="col" id="colSold" class="number">Vendidos</th><th scope="col" id="colPlan">Anúncio</th></tr></thead>
 <tbody id="offerRows"></tbody></table>
 <button type="button" id="moreOffers" hidden>Carregar mais</button></div>
 <div class="foot" id="offerFoot" hidden><span id="offerTime"></span><span id="modeProgress" title="Consultas individuais de logística para a lista completa. Uma consulta pode terminar sem confirmar a modalidade."></span><a id="offerLink" target="_blank" rel="noopener noreferrer" hidden>Ver ofertas no Mercado Livre ↗</a></div>
 </dialog>`
  const origin = "https://www.mercadolivre.com.br"
  const levels = {
    "1_red": "Vermelha",
    "2_orange": "Laranja",
    "3_yellow": "Amarela",
    "4_light_green": "Verde-clara",
    "5_green": "Verde",
  }
  const hiddenShipping =
    '[hidden],[aria-hidden="true"],[inert],[style*="display:none" i],[style*="display: none" i]'
  function handlingTime(card, rendered) {
    const pattern =
      /as datas de entrega incluem os (\d{1,3}) dias necessários para deixar o produto pronto\./iu
    for (const el of card.querySelectorAll(
      ".ui-pdp-s-stock-information .ui-pdp-stock-information__title",
    )) {
      if (
        el.closest(hiddenShipping) ||
        el.querySelector(hiddenShipping) ||
        (rendered && !el.getClientRects().length)
      )
        continue
      const match = el.textContent.replace(/\s+/g, " ").match(pattern)
      if (match && Number(match[1]) > 0) return Number(match[1])
    }
    return null
  }
  const {
    serviceLabel,
    labels: shippingLabels,
    resolve: resolveShipping,
    modes,
    decide,
  } = globalThis.BranchOfferLogistics
  function readRecords(doc, product, trace) {
    try {
      return globalThis.BranchShippingRecords?.read(doc, product, trace)
    } catch {
      return null
    }
  }
  // Keep only parsed labels and per-document lookups for as long as this row
  // is live. Never use a store ID, nickname or another listing as a seller ID.
  const pendingShipping = new WeakMap()
  function forSeller(card, sellerId) {
    const pending = pendingShipping.get(card)
    sellerId ??= pending?.paired
    if (
      !pending ||
      card.ignoreShipping ||
      card.ignoreMain ||
      card.sellerId ||
      !/^[1-9]\d{0,17}$/.test(sellerId)
    )
      return card
    const { labels, shippingServices, records, confirmed } = pending
    if ((confirmed && confirmed !== sellerId) || (pending.paired && pending.paired !== sellerId))
      return card
    const services = shippingServices(card.itemId, card.price, sellerId)
    const record = records?.(card.itemId, card.price, sellerId)
    const delivery = resolveShipping(labels, services, record)
    if (record || services.length)
      pending.trace?.(
        card.itemId,
        delivery.unclearMode ? "source_conflict" : "pending_ok",
        delivery,
      )
    return { ...card, ...delivery, sellerId }
  }

  // Alternate item links are shipping evidence only. The stock parser below
  // retains its narrower contract, including its own rejection of filters.
  function shippingIdentity(url, product, offer) {
    if (
      offer.variation_id != null ||
      offer.variation != null ||
      offer.variationId != null ||
      (offer.variations != null && (!Array.isArray(offer.variations) || offer.variations.length))
    )
      return null
    const parts = [url.searchParams, new URLSearchParams(url.hash.slice(1))]
    const values = (name) => parts.flatMap((p) => p.getAll(name))
    if (values("variation_id").length || values("variation").length) return null
    const ids = new Set()
    for (const key of ["item_id", "itemId", "wid", "pdp_filters"]) {
      const fields = values(key)
      if (!fields.length) continue
      if (fields.length !== 1) return null
      const match = (key === "pdp_filters" ? /^item_id:(MLB\d{1,18})$/ : /^(MLB\d{1,18})$/).exec(
        fields[0],
      )
      if (!match || match[1] === product) return null
      ids.add(match[1])
    }
    if (ids.size !== 1) return null
    const [itemId] = ids
    if (typeof offer.sku === "string" && /^MLB\d+$/.test(offer.sku) && offer.sku !== itemId)
      return null
    const sellers = values("seller_id")
    if (sellers.length > 1) return null
    if (offer.seller_id != null) {
      if (typeof offer.seller_id !== "string" && !Number.isSafeInteger(offer.seller_id)) return null
      sellers.push(String(offer.seller_id))
    }
    if (sellers.some((id) => !/^[1-9]\d{0,17}$/.test(id)) || new Set(sellers).size > 1) return null
    return { itemId, sellerId: sellers[0] }
  }

  // Schema.org allows a shipping service object (or list) inside a single
  // OfferShippingDetails. Never import seller-wide service lists or convert
  // a shipping rate, pickup point or transit time into a seller badge.
  function shippingNames(details, services) {
    const add = (name) => {
      if (
        typeof name === "string" &&
        services.length < 12 &&
        serviceLabel(name) &&
        !services.includes(name)
      )
        services.push(name)
    }
    for (const detail of [].concat(details ?? [])) {
      if (
        detail?.["@type"] !== "OfferShippingDetails" ||
        detail.doesNotShip ||
        detail.validForMemberTier
      )
        continue
      add(detail.name)
      for (const service of [].concat(detail.hasShippingService ?? [])) {
        if (
          service?.["@type"] !== "ShippingService" ||
          service.doesNotShip ||
          service.validForMemberTier
        )
          continue
        const conditions = [].concat(service.shippingConditions ?? [])
        if (conditions.some((c) => c?.doesNotShip)) continue
        add(service.name)
      }
    }
  }

  // Never use aggregate prices, stock, or services. A child must be a
  // self-contained Offer, linked independently to this listing and seller.
  function* schemaOffers(node, trace) {
    const offers = node?.["@type"] === "Product" ? [].concat(node.offers || []) : [node]
    for (const offer of offers) {
      if (offer?.["@type"] === "Offer") yield { offer, nested: false }
      if (offer?.["@type"] !== "AggregateOffer") continue
      trace?.(null, "ld_group")
      for (const child of [].concat(offer.offers ?? [])) {
        if (child?.["@type"] === "Offer") yield { offer: child, nested: true }
      }
    }
  }
  function structuredAvailability(doc, product, trace) {
    const confirmed = new Map()
    const shipping = new Map()
    let hasOffers = false,
      hasDetails = false,
      unlinked = false
    const scripts = doc.querySelectorAll('script[type="application/ld+json"]')
    if (!scripts.length) trace?.(null, "ld_absent")
    for (const script of scripts) {
      if (script.textContent.length > 500000) {
        trace?.(null, "ld_format")
        continue
      }
      let root
      try {
        root = JSON.parse(script.textContent)
      } catch {
        trace?.(null, "ld_format")
        continue
      }
      const nodes = [].concat(root || []).flatMap((n) => n?.["@graph"] || n)
      for (const node of nodes) {
        for (const { offer, nested } of schemaOffers(node, trace)) {
          hasOffers = true
          if (offer.shippingDetails) hasDetails = true
          if (offer.priceCurrency !== "BRL" || !offer.url) {
            if (offer.shippingDetails && !offer.url) unlinked = true
            continue
          }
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
          const identity = typeof offer.url === "string" && shippingIdentity(url, product, offer)
          if (
            nested &&
            (!identity?.sellerId || offer.variation_id != null || offer.variation != null)
          ) {
            if (offer.shippingDetails) unlinked = true
            continue
          }
          if (offer.shippingDetails && !identity) unlinked = true
          if (identity) {
            const { itemId, sellerId } = identity
            const prior = shipping.get(itemId)
            const price =
              typeof offer.price === "number"
                ? offer.price
                : typeof offer.price === "string" && /^\d+(?:\.\d{1,2})?$/.test(offer.price)
                  ? Number(offer.price)
                  : NaN
            if (
              !/^https?:\/\/schema\.org\/InStock$/.test(offer.availability) ||
              !Number.isFinite(price) ||
              price <= 0 ||
              (shipping.has(itemId) &&
                (!prior ||
                  prior.price !== price ||
                  (sellerId && prior.sellerId && prior.sellerId !== sellerId)))
            )
              shipping.set(itemId, null)
            else {
              const services = prior?.services ?? []
              shippingNames(offer.shippingDetails, services)
              shipping.set(itemId, { price, sellerId: sellerId ?? prior?.sellerId, services })
            }
          }
          // Grouped entries are only used for explicit shipping services.
          if (nested) continue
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
            (confirmed.has(id) && (!previous || previous.price !== price))
          )
            confirmed.set(id, null)
          // Discard inconsistent counts without discarding an independently
          // verified service for the same in-stock offer and price.
          else if (
            previous &&
            (previous.stockConflict ||
              previous.inventory?.low !== inventory?.low ||
              previous.inventory?.high !== inventory?.high)
          )
            confirmed.set(id, { price, inventory: null, stockConflict: true })
          else confirmed.set(id, { price, inventory })
        }
      }
    }
    if (hasOffers && !hasDetails) trace?.(null, "ld_no_details")
    if (unlinked) trace?.(null, "ld_unlinked")
    return {
      availability: confirmed,
      // Some official storefront URLs omit seller_id. Only use a seller
      // confirmed by two distinct offer formats, never the storefront ID.
      pairedSeller(itemId, price, records) {
        const entry = shipping.get(itemId)
        if (
          !entry?.sellerId ||
          entry.price !== price ||
          (confirmed.has(itemId) && confirmed.get(itemId)?.price !== price) ||
          !records?.matchesSeller?.(itemId, price, entry.sellerId)
        )
          return null
        trace?.(itemId, "paired_seller")
        return entry.sellerId
      },
      shippingServices(itemId, price, sellerId) {
        const entry = shipping.get(itemId)
        const reject = (reason) => {
          trace?.(itemId, reason)
          return []
        }
        if (!entry) return reject(shipping.has(itemId) ? "ld_invalid" : "ld_missing")
        if (entry.price !== price) return reject("ld_price")
        if (entry.sellerId && entry.sellerId !== sellerId)
          return reject(sellerId ? "ld_seller" : "ld_wait")
        if (confirmed.has(itemId) && confirmed.get(itemId)?.price !== price)
          return reject("ld_invalid")
        trace?.(
          itemId,
          entry.services.length ? "ld_ok" : "ld_empty",
          entry.services.map(serviceLabel),
        )
        return entry.services
      },
    }
  }
  // Pages can overlap when a candidate was already returned by the item lookup.
  // Merge only shipping, never quantities, prices or winner flags. Both records
  // have equal authority. Preserve disagreements separately for base and Flex.
  function repeatedShipping(first, next) {
    if (
      first.itemId !== next.itemId ||
      !first.sellerId ||
      first.sellerId !== next.sellerId ||
      first.price !== next.price ||
      first.store !== next.store ||
      first.officialStoreId !== next.officialStoreId ||
      first.ignoreShipping ||
      next.ignoreShipping ||
      first.deliveryBlocked ||
      next.deliveryBlocked ||
      first.variation_id != null ||
      next.variation_id != null ||
      first.variationId != null ||
      next.variationId != null
    )
      return null
    const evidence = (row) => ({
      ...row,
      unclearMode: row.unclearMode || row.logisticsConflict,
    })
    const { logistics, flexActive, me2, unclearMode, flexConflict } = decide(
      null,
      evidence(first),
      evidence(next),
    )
    return {
      ...first,
      logistics,
      flexActive,
      me2,
      flexConflict,
      unclearMode,
      logisticsConflict: unclearMode,
    }
  }
  function readPublic(doc, product, page, trace) {
    const selected = stockTools.selection(doc, page)
    const { availability, shippingServices, pairedSeller } = structuredAvailability(
      doc,
      product,
      trace,
    )
    const records = readRecords(doc, product, trace)
    const found = new Map(),
      conflicts = new Set()
    for (const card of doc.querySelectorAll(".ui-pdp-s-table__row")) {
      const links = card.querySelectorAll(".ui-pdp-s-table__seller a.ui-pdp-seller__link")
      if (card.closest("[hidden],[aria-hidden=true]")) continue
      if (links.length !== 1) {
        trace?.(null, "page_store_link")
        continue
      }
      const a = links[0],
        nickname = a.textContent.trim().replace(/\s+/g, " ")
      let url
      try {
        url = new URL(a.getAttribute("href"), origin)
      } catch {
        trace?.(null, "listing_invalid")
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
      ) {
        trace?.(null, "listing_invalid")
        continue
      }
      const path = url.pathname.replace(/\/$/, "")
      const account =
        url.origin === "https://lista.mercadolivre.com.br" && path.match(/^\/_CustId_(\d+)$/)
      if (!account && !(url.origin === origin && /^\/(loja|pagina)\/[\w-]+$/.test(path))) {
        trace?.(null, "page_store_link")
        continue
      }
      const sellerIds = url.searchParams.getAll("seller_id")
      if (sellerIds.length > 1 || (account && sellerIds.length && sellerIds[0] !== account[1])) {
        trace?.(itemId, "page_seller")
        continue
      }
      const sellerId = account
        ? account[1]
        : /^[1-9]\d{0,17}$/.test(sellerIds[0])
          ? sellerIds[0]
          : null
      const amounts = card.querySelectorAll(
        ".ui-pdp-price__second-line .andes-money-amount:not(.andes-money-amount--previous)",
      )
      if (amounts.length !== 1) {
        trace?.(itemId, "page_price")
        continue
      }
      const amount = amounts[0]
      const reais = amount.querySelector(".andes-money-amount__fraction")?.textContent.trim()
      const cents = amount.querySelector(".andes-money-amount__cents")?.textContent.trim() ?? "00"
      if (
        amount.querySelector(".andes-money-amount__currency-symbol")?.textContent.trim() !== "R$" ||
        !/^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(reais) ||
        !/^\d{2}$/.test(cents)
      ) {
        trace?.(itemId, "page_price")
        continue
      }
      const value = Number(reais.replaceAll(".", "") + cents)
      if (!Number.isSafeInteger(value) || value <= 0) {
        trace?.(itemId, "page_price")
        continue
      }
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
      const officialIds = url.searchParams.getAll("official_store_id")
      const officialStoreId =
        path.startsWith("/loja/") &&
        officialIds.length === 1 &&
        /^[1-9]\d{0,17}$/.test(officialIds[0])
          ? officialIds[0]
          : null
      trace?.(itemId, sellerId ? "listing_seller" : "listing_unknown")
      const meta = availability.get(itemId)
      const matched = meta?.price === value / 100 ? meta : null
      const variationConflict =
        (availability.has(itemId) && !matched) || url.searchParams.has("variation_id")
      const declaredItem = card.getAttribute("data-item-id")
      const rowOwner = card.getAttribute("data-seller-id")
      const invalidOwner =
        rowOwner != null &&
        (!/^[1-9]\d{0,17}$/.test(rowOwner) || (sellerId && rowOwner !== sellerId))
      const ignoreMain = Boolean(
        variationConflict || invalidOwner || (declaredItem && declaredItem !== itemId),
      )
      const refusal = stockTools.refusal(card, doc === document)
      const ignoreShipping =
        ignoreMain || url.searchParams.has("pdp_filters") || (sellerIds.length && !sellerId)
      const row = {
        delivery,
        handlingDays: ignoreShipping ? null : handlingTime(card, doc === document),
        ignoreShipping: !!ignoreShipping,
        payment,
        sales,
        ignoreMain,
        canBuy: !ignoreMain && !refusal && !!stockTools.buyable(card, doc === document, selected),
        refusal,
        deliveryBlocked: refusal === "delivery",
        publicUnits:
          ignoreMain || matched?.stockConflict
            ? null
            : stockTools.fromCard(card, doc === document, matched, refusal ? null : selected),
        inStock: !ignoreMain && !!matched && !matched.stockConflict,
        itemId,
        nickname,
        price: value / 100,
        store: url.origin + path,
        sellerId,
        officialStoreId,
        official: !!officialStoreId,
      }
      if (ignoreShipping) trace?.(itemId, "listing_skip")
      else {
        const labels = shippingLabels(card, doc === document, trace, itemId, sellerId || rowOwner)
        if (delivery && !labels.size) trace?.(itemId, "delivery_only")
        trace?.(itemId, labels.size ? "dom_ok" : "dom_none", [...labels])
        Object.assign(
          row,
          resolveShipping(
            labels,
            shippingServices(itemId, row.price, sellerId),
            records?.(itemId, row.price, sellerId),
          ),
        )
        if (row.unclearMode) trace?.(itemId, "source_conflict")
        if (!sellerId)
          pendingShipping.set(row, {
            labels,
            shippingServices,
            records,
            trace,
            confirmed: rowOwner || undefined,
            paired:
              !rowOwner && !row.deliveryBlocked ? pairedSeller(itemId, row.price, records) : null,
          })
      }
      const previous = found.get(itemId)
      if (previous) {
        if (JSON.stringify(previous) === JSON.stringify(row)) continue
        const merged = repeatedShipping(previous, row)
        if (
          !merged ||
          previous.canBuy !== row.canBuy ||
          previous.inStock !== row.inStock ||
          JSON.stringify(previous.publicUnits) !== JSON.stringify(row.publicUnits)
        )
          conflicts.add(itemId)
        else found.set(itemId, merged)
        continue
      }
      found.set(itemId, row)
    }
    for (const id of conflicts) {
      found.delete(id)
      trace?.(id, "listing_conflict")
    }
    if (!found.size) trace?.(null, "listing_none")
    return found
  }
  // Do not manufacture page numbers, cursors or search filters. Only follow
  // the public next URL supplied by the offers table for this same catalog.
  function nextOffers(doc, current, product, variant) {
    const links = new Set()
    const selectors =
      '.andes-pagination__button--next a[href], .andes-pagination a[rel~="next"][href]'
    const page = Number(current.searchParams.get("page") ?? 1)
    if (!Number.isSafeInteger(page) || page < 1) return null
    for (const node of doc.querySelectorAll(selectors)) {
      if (
        node.closest(
          "[hidden],[aria-disabled=true],[disabled],.andes-pagination__button--disabled,.ui-pdp-s-table__row,.ui-recommendations",
        )
      )
        continue
      try {
        const url = new URL(node.getAttribute("href"), current)
        if (
          url.origin !== origin ||
          url.username ||
          url.password ||
          !url.pathname.replace(/\/$/, "").endsWith("/p/" + product + "/s") ||
          !/^\/(?:[a-z0-9_-]+\/)?p\/MLB\d+\/s\/?$/i.test(url.pathname)
        )
          continue
        const params = url.searchParams
        if (
          [...params.keys()].some((k) => !["attributes", "quantity", "page"].includes(k)) ||
          params.getAll("page").length !== 1 ||
          params.get("page") !== String(page + 1) ||
          params.getAll("quantity").length > 1 ||
          (params.has("quantity") && params.get("quantity") !== "1") ||
          params.getAll("attributes").length > 1 ||
          (params.has("attributes") &&
            params
              .get("attributes")
              .split(",")
              .map((a) => a.trim())
              .sort()
              .join(",") !== variant)
        )
          continue
        url.hash = ""
        links.add(url.href)
      } catch {
        /* A malformed link cannot authorize navigation. */
      }
    }
    return links.size === 1 ? [...links][0] : null
  }
  async function expandPublic({ product, base, visible, signal, valid, paint, trace }) {
    // The quantity algorithm must see only the original snapshot. In particular
    // a later page is not evidence that a missing offer is sold out.
    const began = location.href
    const until = AbortSignal.any([signal, AbortSignal.timeout(15000)])
    const active = () =>
      !until.aborted && !document.hidden && location.href === began && valid() && !limits.blocked()
    let next = base.next
    for (let i = 0; next && active(); i++) {
      if (i >= 4 || visible.size >= 50) return trace?.(null, "page_bound")
      await new Promise((resolve) => {
        const id = setTimeout(done, 850)
        function done() {
          clearTimeout(id)
          until.removeEventListener("abort", done)
          resolve()
        }
        until.addEventListener("abort", done, { once: true })
      })
      if (!active()) return
      const response = await fetch(next, {
        method: "GET",
        mode: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([until, AbortSignal.timeout(4000)]),
      })
      if (limits.pauseOnDenial(response)) return trace?.(null, "page_denied")
      if (!active()) return
      if (
        !response.ok ||
        response.redirected ||
        response.url !== next ||
        !response.headers.get("content-type")?.includes("text/html")
      )
        return trace?.(null, "page_response")
      const html = await response.text()
      if (!html || html.length > 5000000 || !active()) return trace?.(null, "page_response")
      const doc = document.createElement("template")
      doc.innerHTML = html
      if (limits.challenge(doc.content)) return trace?.(null, "page_challenge")
      const url = new URL(next)
      const currentPage = doc.content.querySelector(".andes-pagination__button--current")
      if (currentPage && currentPage.textContent.trim() !== url.searchParams.get("page"))
        return trace?.(null, "page_mismatch")
      const cards = readPublic(doc.content, product, url, trace)
      const batch = limits.snapshot(doc.content, url, product, cards)
      if (
        batch?.quantity !== 1 ||
        batch.variant !== base.variant ||
        batch.destination !== base.destination
      )
        return trace?.(null, "page_mismatch")
      const fresh = []
      const updates = []
      for (const [id, card] of cards) {
        const old = visible.get(id)
        if (!old) fresh.push(card)
        else {
          const merged = repeatedShipping(old, card)
          if (merged) updates.push(merged)
          else if (
            old.price !== card.price ||
            old.store !== card.store ||
            old.sellerId !== card.sellerId
          )
            trace?.(id, "listing_conflict")
        }
      }
      if (!active()) return
      for (const card of updates) visible.set(card.itemId, card)
      for (const card of fresh.slice(0, 50 - visible.size)) visible.set(card.itemId, card)
      trace?.(null, fresh.length ? "page_added" : "page_repeat")
      if (fresh.length || updates.length) paint()
      // An overlapping page can still point to new sellers. Require the current
      // page marker in that case. nextOffers accepts only the next page number.
      if (!fresh.length && !currentPage) return
      next = nextOffers(doc.content, url, product, batch.variant)
      if (!next) trace?.(null, "page_end")
    }
  }
  async function publicPage(product, signal, observe, trace) {
    const empty = new Map()
    const stop = (code) => {
      trace?.(null, code)
      return empty
    }
    if (location.origin !== origin || !/^MLB\d+$/.test(product)) return empty
    const suffix = "/p/" + product + "/s"
    try {
      if (limits?.blocked()) return stop("page_denied")
      if (limits?.waitForFirst) await limits.waitForFirst(signal)
      if (signal.aborted) return stop("page_cancel")
      if (limits?.blocked()) return stop("page_denied")
      // Never seed a new dialog with the quantity from the already open product.
      const first = new URL(suffix, origin)
      first.searchParams.set("quantity", "1")
      const selected = limits?.selectionFor?.(product)
      if (selected) first.searchParams.set("attributes", selected)
      const res = await fetch(first.href, {
        mode: "same-origin",
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(5500)]),
      })
      if (limits?.pauseOnDenial(res)) return stop("page_denied")
      if (!res.ok || !res.headers.get("content-type")?.includes("text/html"))
        return stop("page_response")
      const target = new URL(res.url)
      if (target.origin !== origin || !target.pathname.replace(/\/$/, "").endsWith(suffix))
        return stop("page_redirect")
      const template = document.createElement("template")
      template.innerHTML = await res.text()
      if (limits?.challenge(template.content)) return stop("page_challenge")
      const cards = readPublic(template.content, product, target, trace)
      if (limits && observe) {
        try {
          const base = limits.snapshot(template.content, target, product, cards)
          if (base) {
            base.next = nextOffers(template.content, target, product, base.variant)
            if (base.next || base.limited) trace?.(null, base.next ? "page_more" : "page_end")
            try {
              base.link = globalThis.BranchOfferPage?.listingLink(
                template.content,
                product,
                base.variant,
              )
            } catch {
              base.link = null
            }
          }
          observe(base)
        } catch {
          observe(null)
        }
      }
      return cards
    } catch (error) {
      return stop(
        signal.aborted
          ? "page_cancel"
          : error?.name === "TimeoutError"
            ? "page_timeout"
            : "page_network",
      )
    }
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
  function readMain(product, selected, trace) {
    const result = stockTools.primary(product, selected)
    if (!result?.buybox) return result
    const { buybox, ...main } = result
    const shipping = resolveShipping(shippingLabels(buybox, true, trace, main.id), [], null)
    if (shipping.logistics || shipping.flexActive || shipping.me2)
      trace?.(main.id, "main_signal", shipping)
    return { ...main, shipping }
  }
  // Several sellers may share a brand's official storefront. The display
  // key is for the filter only, never a source of seller or logistics IDs.
  function displayStore(card) {
    return card?.store?.startsWith(origin + "/loja/") && card.nickname
      ? card.store + "#" + card.nickname.trim().replace(/\s+/g, " ").toLowerCase()
      : card?.store
  }
  function combine(rows, visible, winner, main, observed, openLookup, flexChecks) {
    const merged = new Map(),
      stores = new Map()
    for (const original of visible.values()) {
      const card = original
      const won =
        winner?.itemId === card.itemId &&
        winner.currency === "BRL" &&
        winner.price === card.price &&
        !!card.sellerId &&
        card.sellerId === winner.sellerId
      merged.set(card.itemId, { ...card, winner: won })
    }
    for (const row of rows.values()) {
      const card = merged.get(row.itemId)
      if (!card || (card.sellerId && card.sellerId !== row.sellerId)) {
        merged.set(row.itemId, { ...row, ignoreMain: !!card })
        continue
      }
      const key = displayStore(card)
      if (!stores.has(key)) stores.set(key, new Set())
      stores.get(key).add(row.sellerId)
      const samePrice = card.price === row.price
      merged.set(row.itemId, {
        ...row,
        store: card.store,
        officialStoreId: card.officialStoreId,
        official: row.official ?? card.official,
        nickname: row.nickname || card.nickname,
        ignoreMain: !samePrice || card.ignoreMain,
        publicUnits: samePrice ? card.publicUnits : null,
        inStock: samePrice && card.inStock,
        delivery: card.delivery,
        handlingDays: samePrice ? card.handlingDays : null,
        payment: samePrice ? card.payment : null,
      })
    }
    // The primary purchase box is local to this page and destination. It
    // never becomes an official winner or a winner event in history.
    const primary = main?.shipping && merged.get(main.id)
    if (primary && primary.store === main.store && !primary.ignoreMain) {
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
      const key = displayStore(visible.get(r.itemId) ?? r)
      const ids = stores.get(key)
      r.storeKey = r.sellerId || (ids?.size === 1 ? [...ids][0] : key)
      r.nickname = r.nickname || "Vendedor " + r.sellerId
      const card = visible.get(r.itemId)
      const api = rows.get(r.itemId)
      const compatible =
        card &&
        !r.ignoreMain &&
        !card.ignoreShipping &&
        r.price === card.price &&
        r.store === card.store
      const pending = pendingShipping.get(card)
      const seller = r.sellerId || pending?.confirmed
      const shippingSeller = seller || pending?.paired
      const extra = compatible && observed.get(r.itemId)
      const selected = compatible && primary === r && main.store === r.store
      // A price-less catalog header can confirm a service for the exact
      // public listing and seller. It cannot confirm price, stock or victory.
      const header =
        !api &&
        compatible &&
        seller &&
        !card.deliveryBlocked &&
        winner?.itemId === r.itemId &&
        winner.sellerId === seller &&
        winner.price == null &&
        (winner.currency == null || winner.currency === "BRL")
          ? winner.shipping
          : null
      const check = compatible && flexChecks.get(r.itemId)
      const decision = decide(
        api ?? header,
        compatible ? forSeller(card, seller) : null,
        selected ? main.shipping : null,
        extra && (!extra.sellerId || !shippingSeller || extra.sellerId === shippingSeller)
          ? extra
          : null,
        compatible && seller && openLookup ? openLookup(r.itemId, r.price, seller) : null,
        check && globalThis.BranchOfferFlex.matches(r, check) ? check.active : null,
      )
      if (r.ignoreMain || card?.ignoreShipping || card?.deliveryBlocked)
        decision.productFlexAvailable = false
      if (r.ignoreMain || card?.ignoreShipping) {
        decision.modes = decision.modes.filter((m) => m !== "no_flex")
        decision.flexViaTurbo = false
      }
      Object.assign(r, decision)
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
      [
        $("byMode"),
        "Logística",
        (r) => (r.flexViaTurbo ? [...r.modes, "self_service"] : r.modes),
        (_, id) => labelFor(modes, id),
      ],
      [$("byState"), "Estado", (r) => [r.state], (r) => r.state],
      [$("bySeller"), "Vendedor", (r) => [r.storeKey], (r) => r.nickname],
    ]
    const matchesFilters = (row) =>
      filters.every(([select, , keys]) => !select.value || keys(row).includes(select.value))
    const stockBusy = (active) => $("colStock").setAttribute("aria-busy", String(active))
    const flexClient = globalThis.BranchOfferFlex?.create()
    let generation = 0,
      controller
    const close = () => {
      generation++
      controller?.abort()
      $("colMode").setAttribute("aria-busy", "false")
      if (modal.open) modal.close()
    }
    const reset = (offer = {}) => {
      close()
      flexClient?.clear()
      globalThis.BranchShippingReport?.clear()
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
        observed = new Map(),
        flexChecks = new Map(),
        individualEvidence = new Map(),
        history = new Map()
      controller = new AbortController()
      const signal = controller.signal
      const report = globalThis.BranchShippingReport?.start(product_id, signal)
      const initialDestination = limits?.destinationOf?.(document)
      const finishStock = () => {
        report?.task("estoque", false)
        if (generation === seq) {
          stockBusy(false)
          $("stockProgress").textContent = ""
        }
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
        itemAccess = null,
        historyNote = ""
      function valid() {
        if (signal.aborted || seq !== generation || !modal.open || !alive()) return false
        const now = read()
        if (
          now.product_id !== product_id ||
          now.item_id !== item_id ||
          now.variation_id !== variation_id ||
          (initialDestination && limits.destinationOf(document) !== initialDestination) ||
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
      const shippingChecks = new Map()
      const shippingCells = new Map()
      const modeCells = new Map()
      function explainMode(cell, reason) {
        cell.title =
          (itemAccess === "denied" ? "A API recusou os detalhes dos anúncios consultados. " : "") +
          reason
        cell.ariaLabel =
          (cell.textContent === "N/D" ? "Logística não confirmada. " : "Logística divergente. ") +
          cell.title
      }
      function noteShipping(row, matched) {
        if (!valid()) return
        const original = visible.get(row.itemId)
        const pending = pendingShipping.get(original)
        if (
          matched &&
          pending &&
          !pending.confirmed &&
          !rows.has(row.itemId) &&
          row.sellerId &&
          original.price === row.price &&
          original.store === row.store
        ) {
          pending.confirmed = row.sellerId
          report?.combinacao(row.itemId, "page_rechecked")
          const checked = forSeller(original, row.sellerId)
          if (
            checked.logistics !== original.logistics ||
            checked.me2 !== original.me2 ||
            checked.flexActive !== original.flexActive ||
            checked.unclearMode !== original.unclearMode ||
            openLookup?.(row.itemId, row.price, row.sellerId) ||
            observed.get(row.itemId)?.sellerId ||
            (winner?.shipping && winner.itemId === row.itemId && winner.sellerId === row.sellerId)
          )
            paint()
        }
        const note = matched
          ? "Anúncio conferido. O Mercado Livre não detalhou a modalidade de envio."
          : "A página individual não confirmou a mesma oferta, loja, preço e destino."
        shippingChecks.set(row.itemId, note)
        const cell = shippingCells.get(row.itemId)
        if (cell) explainMode(cell, note)
      }
      function readShipping(doc, box, row) {
        const trace = doc === document ? report?.aberta : report?.individual
        const { shippingServices, pairedSeller } = structuredAvailability(doc, product, trace)
        const records = readRecords(doc, product, trace)
        const pending = pendingShipping.get(visible.get(row.itemId))
        const known = row.sellerId ?? pending?.confirmed ?? pending?.paired
        const pair = pairedSeller(row.itemId, row.price, records)
        if (pair && known && pair !== known) {
          trace?.(row.itemId, "source_conflict")
          return { unclearMode: true }
        }
        const sellerId = known ?? pair
        const labels = shippingLabels(box, doc === document, trace, row.itemId, sellerId)
        trace?.(row.itemId, labels.size ? "dom_ok" : "dom_none", [...labels])
        // Both callers have independently verified this page's buy box, store,
        // exact item, total and destination. Never apply it to the offer list.
        const declared = globalThis.BranchSelectedShipping?.read(doc, product, row, sellerId, trace)
        if (declared) for (const code of declared) labels.add(code)
        const shipping = resolveShipping(
          labels,
          shippingServices(row.itemId, row.price, sellerId),
          records?.(row.itemId, row.price, sellerId),
        )
        return sellerId ? { ...shipping, sellerId } : shipping
      }
      function quantityFor(row) {
        const original = stockTools.describe(row)
        return comparison?.describe(row, original) ?? original
      }
      function renderStock(chip, q) {
        // Bounds and delivery blocks are useful for the scan, never a count.
        const count = q.units
        const known = Number.isSafeInteger(count) && count >= 0
        const text = known ? String(count) : "—"
        const css =
          "units " + (!known ? "unknown" : count <= 3 ? "low" : count < 10 ? "medium" : "high")
        const hint = known
          ? q.hint
          : q.style === "purchaseCeiling"
            ? "Entrega ou compra bloqueada neste destino. Quantidade não confirmada."
            : "Quantidade não confirmada para esta oferta."
        if (chip.className !== css) chip.className = css
        if (chip.title !== hint || chip.textContent !== text) {
          chip.textContent = text
          chip.title = hint
          chip.ariaLabel = (known ? text + " un. " : "") + hint
        }
      }
      function updateStock(note, quantity) {
        if (!valid()) return
        stockNote = note
        $("stockProgress").textContent = quantity ? "Testando " + quantity + " un." : ""
        $("offerTime").textContent = "Consulta das " + clock(Date.now()) + " · " + stockNote
        for (const { row, chip } of stockCells.values()) renderStock(chip, quantityFor(row))
      }
      let mainShipping = null
      let openLookup = null
      const mergedRows = () =>
        combine(rows, visible, winner, mainShipping, observed, openLookup, flexChecks)
      function observeShipping(cards, reason) {
        if (!valid()) return
        const resetQuantities = !cards
        if (resetQuantities) {
          report?.combinacao(null, "candidate_reset")
          if (reason) report?.quantidades(null, reason)
          // A quantity page may no longer match the selected destination or
          // variant. Discard its evidence, not independently validated offers.
          observed.clear()
          cards = [...individualEvidence.values()]
        }
        let dirty = resetQuantities
        for (const candidate of cards) {
          const trace = candidate.individual ? report?.individual : report?.quantidades
          if (candidate.ignoreShipping || candidate.deliveryBlocked) {
            trace?.(candidate.itemId, "candidate_skip")
            continue
          }
          const initial = visible.get(candidate.itemId)
          const official = rows.get(candidate.itemId)
          const pending = pendingShipping.get(initial)
          const knownSeller = pending?.confirmed ?? pending?.paired
          const card = forSeller(candidate, official?.sellerId ?? initial?.sellerId ?? knownSeller)
          if (
            !(
              card.logistics ||
              card.me2 ||
              card.flexActive != null ||
              card.unclearMode ||
              card.flexConflict
            )
          )
            continue
          if (
            !initial ||
            initial.ignoreShipping ||
            initial.store !== card.store ||
            initial.price !== card.price ||
            (official && official.price !== card.price)
          ) {
            trace?.(card.itemId, "candidate_skip")
            continue
          }
          const last = observed.get(card.itemId)
          const ids = new Set(
            [
              initial.sellerId,
              card.sellerId,
              official?.sellerId,
              last?.sellerId,
              knownSeller,
            ].filter(Boolean),
          )
          if (ids.size > 1) {
            trace?.(card.itemId, "candidate_skip")
            continue
          }
          if (card.individual) individualEvidence.set(card.itemId, card)
          const conflict =
            last?.conflict ||
            card.unclearMode ||
            (last?.mode && card.logistics && last.mode !== card.logistics)
          trace?.(card.itemId, conflict ? "source_conflict" : "candidate_ok", card)
          const mode = conflict ? null : card.logistics || last?.mode || null
          // A service unavailable for a batch can still serve one unit.
          // Only a matched individual offer can establish a negative here.
          const direct = card.individual && (card.flexActive != null || card.flexConflict)
          const directFlex = !!(direct || last?.directFlex)
          const batchFlex = !card.individual && card.flexActive === true && !card.flexConflict
          const flex = direct
            ? card.flexActive === true && !card.flexConflict
            : !!(last?.flex || (!directFlex && batchFlex))
          const me2 = !!(last?.me2 || card.me2)
          const flexConflict = direct ? !!card.flexConflict : !!last?.flexConflict
          const flexDenied = direct
            ? card.flexActive === false && !flexConflict
            : !!last?.flexDenied
          if (!card.individual && (card.flexActive === false || card.flexConflict))
            trace?.(card.itemId, "quantity_flex_ignored")
          const source = card.individual
            ? "Página individual do anúncio"
            : "Página da oferta durante a conferência de estoque"
          observed.set(card.itemId, {
            me2,
            me2Source: last?.me2Source ?? (card.me2 ? source : null),
            mode,
            flex,
            directFlex,
            flexDenied,
            flexConflict,
            conflict,
            sellerId: [...ids][0],
            modeSource: last?.modeSource ?? (card.logistics ? source : null),
            flexSource: flex ? (direct ? source : (last?.flexSource ?? source)) : null,
          })
          if (
            last?.mode !== mode ||
            last?.flex !== flex ||
            !!last?.directFlex !== directFlex ||
            last?.flexDenied !== flexDenied ||
            !!last?.flexConflict !== flexConflict ||
            last?.me2 !== me2 ||
            !!last?.conflict !== !!conflict
          )
            dirty = true
        }
        if (dirty) paint(true, !resetQuantities)
      }
      function clear() {
        stockCells.clear()
        shippingCells.clear()
        modeCells.clear()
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
      $("stockProgress").textContent = limits ? "Testando 1 un." : ""
      const progressLabel = $("modeProgress")
      if (progressLabel) progressLabel.textContent = ""
      function showProgress({ state, requests, total }) {
        if (!progressLabel || seq !== generation || signal.aborted) return
        const counters = requests + "/" + total
        const label =
          state === "cooldown"
            ? "Aguardando nova consulta"
            : state === "interrupted"
              ? "Consulta interrompida · " + counters
              : state === "running"
                ? "Fichas consultadas " + counters
                : ""
        progressLabel.textContent = label
      }
      modal.showModal()
      stockBusy(true)
      signal.addEventListener("abort", () => stockBusy(false), { once: true })
      function modeKey(row) {
        return JSON.stringify([
          row.modes,
          row.flexConflict,
          row.unclearMode,
          row.flexViaTurbo,
          row.productFlexAvailable,
          row.flexActive,
          row.modeSource,
          row.flexSource,
        ])
      }
      function renderModes(target, row) {
        modeCells.set(row.itemId, { target, key: modeKey(row) })
        shippingCells.delete(row.itemId)
        target.replaceChildren()
        target.textContent = ""
        target.className = ""
        target.title = ""
        target.ariaLabel = null
        if (!row.modes.length && !row.productFlexAvailable) {
          const conflict = row.unclearMode || row.flexConflict
          const reason = conflict
            ? "Fontes divergentes para este anúncio."
            : (shippingChecks.get(row.itemId) ??
              "A oferta não identifica a modalidade. Só o prazo não confirma Flex, Coleta ou Agência.")
          target.className = "unknownService"
          target.textContent = conflict ? "Divergente" : "N/D"
          if (!conflict) shippingCells.set(row.itemId, target)
          explainMode(target, reason)
        }
        for (const mode of row.modes) {
          const pill = add(target, "span", modes[mode], "pill " + mode)
          pill.title =
            mode === "turbo" && row.flexViaTurbo
              ? row.modeSource +
                " · Envios Turbo exige Flex ativo. A modalidade da entrega depende do destino."
              : mode === "no_flex"
                ? row.flexSource === "Flex por anúncio"
                  ? "Flex inativo segundo a consulta do anúncio. Modalidade principal ainda não identificada."
                  : "A API de anúncios informou que o Flex está inativo neste anúncio. A modalidade principal não foi identificada."
                : mode === "me2"
                  ? row.modeSource + " · Mercado Envios. O anúncio não especifica a modalidade."
                  : mode === "self_service"
                    ? row.flexSource + " · Flex ativo no anúncio. A entrega depende do destino."
                    : row.modeSource + " · " + modes[mode]
          if (row.flexConflict || row.unclearMode) {
            pill.title += row.flexConflict
              ? " Há divergência sobre o Flex."
              : " Há divergência sobre a modalidade principal."
            pill.ariaLabel = modes[mode] + ". " + pill.title
          } else if (
            ["xd_drop_off", "cross_docking", "fulfillment", "drop_off"].includes(mode) &&
            row.flexActive !== true
          ) {
            pill.title +=
              row.flexActive === false ? " · Flex inativo neste anúncio" : " · Flex não confirmado"
            pill.ariaLabel = modes[mode] + ". " + pill.title
          }
          if (mode === "fulfillment")
            pill.insertAdjacentHTML(
              "afterbegin",
              '<svg aria-hidden="true" width="11" height="13" viewBox="0 0 12 14" fill="currentColor"><path d="M5 0h6L7 5h5L2 14l2-6H0z"/></svg>',
            )
        }
        if (row.productFlexAvailable) {
          const note = add(target, "span", "Flex no produto", "pill productFlex")
          note.title =
            "O Mercado Livre lista Flex para este produto do vendedor. A ativação no anúncio ainda não foi confirmada."
          note.ariaLabel = note.title
        }
      }
      function paint(updateFilters = true, shippingOnly = false) {
        const all = mergedRows()
        report?.update(all)
        if (updateFilters)
          for (const [select, name, keys, label] of filters) {
            if (shippingOnly && select !== $("byMode")) continue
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
        const specific = list.filter((r) =>
          r.modes.some((mode) => mode !== "no_flex" && mode !== "me2"),
        ).length
        const countModes = $("modeCoverage")
        if (itemAccess === "denied" && specific < list.length)
          status.textContent += " · Detalhes restritos pelo Mercado Livre"
        if (countModes) {
          countModes.textContent = specific + " de " + list.length
          countModes.title =
            itemAccess === "denied"
              ? "O Mercado Livre restringiu os detalhes dos anúncios consultados. Modalidades verificadas na página."
              : itemAccess === "partial"
                ? "O Mercado Livre restringiu parte da consulta. Conferimos também as ofertas na página."
                : "Anúncios exibidos com modalidade específica confirmada."
        }
        const fields = {
          colDelivery: all.some((r) => r.delivery),
          colMode: true,
          colStock: true,
          colSold: all.some((r) => Number.isSafeInteger(r.sold) && r.sold >= 0),
          colPlan: all.some((r) => labelFor(plans, r.plan)),
        }
        // Keep focus, scroll and stock cells stable while shipment evidence arrives.
        // Changing the filtered set still requires rendering the matching rows.
        if (
          shippingOnly &&
          list.length === modeCells.size &&
          list.every((row) => modeCells.has(row.itemId))
        ) {
          for (const row of list) {
            const previous = modeCells.get(row.itemId)
            if (previous.key !== modeKey(row)) renderModes(previous.target, row)
          }
          return
        }
        for (const [key, shown] of Object.entries(fields)) $(key).hidden = !shown
        stockCells.clear()
        shippingCells.clear()
        modeCells.clear()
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
          const stockCell = cell(tr, fields.colStock, "", null, "number stockData")
          const chip = add(stockCell, "span", "")
          add(stockCell, "span", "Estoque", "mobileName")
          renderStock(chip, quantityFor(row))
          stockCells.set(row.itemId, { row, chip })
          const delivery = cell(tr, fields.colDelivery, row.delivery, "Entrega")
          if (row.handlingDays)
            add(
              delivery,
              "small",
              row.handlingDays + (row.handlingDays === 1 ? " dia" : " dias") + " de preparo",
              "preparation",
            )
          const target = cell(tr, fields.colMode, row.modes.length ? "" : null)
          renderModes(target, row)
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
        if (busy || offset == null || !valid()) return
        busy = true
        report?.task("catalogo", true)
        if (offset) paint(false)
        more.disabled = true
        more.textContent = "Carregando…"
        const first = offset === 0
        // Use the IDs from this same list even when it takes more than 350 ms.
        // The page already has a deadline and shares this dialog's abort signal.
        let responseReady = false
        const readVisible = async (id) => {
          const cards = await publicPage(
            id,
            signal,
            (data) => {
              base = data
            },
            report?.lista,
          )
          if (signal.aborted || !valid() || !cards.size) return
          if (variation_id)
            for (const card of cards.values()) {
              card.publicUnits = null
              card.inStock = false
              card.logistics = card.flexActive = card.handlingDays = null
              card.ignoreShipping = true
            }
          visible = new Map(cards)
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
        const canPage =
          first && limits && product_id && !variation_id && !candidate_ids && base?.next
        if (
          canPage &&
          (!base.destination || (initialDestination && initialDestination !== base.destination))
        )
          report?.lista(null, "page_destination")
        else if (canPage && !base.link) report?.lista(null, "no_link")
        else if (canPage && base.quantity === 1) {
          $("colMode").setAttribute("aria-busy", "true")
          partial = true
          try {
            await expandPublic({
              product,
              base,
              visible,
              signal,
              valid,
              paint: () => {
                if (org) paint()
              },
              trace: report?.lista,
            })
          } catch (error) {
            report?.lista(
              null,
              signal.aborted
                ? "page_cancel"
                : error?.name === "TimeoutError"
                  ? "page_timeout"
                  : "page_network",
            )
          }
          if (!valid()) return
          $("colMode").setAttribute("aria-busy", "false")
        }
        // For large catalogs the API and individual-page budgets are limited.
        // A short, unambiguous window changes only the order of checks. It
        // never proves that a seller uses Flex or another dispatch service.
        const priority = (row) => {
          if (
            row.ignoreShipping ||
            row.deliveryBlocked ||
            row.handlingDays ||
            row.flexActive != null
          )
            return 4
          if (row.logistics) return 3
          if (visible.size <= 10) return 2
          if (
            /^(?:chega(?:rá)?|receba|entrega)(?: grátis)? (?:hoje|amanhã|domingo|segunda|terça|quarta|quinta|sexta|sábado)(?:-feira)?$/iu.test(
              row.delivery,
            )
          )
            return 0
          return row.delivery?.includes("grátis") ? 1 : 2
        }
        const rank = (a, b) => priority(a) - priority(b)
        const publicIds =
          first && !candidate_ids
            ? [...visible.keys()]
                .filter((id) => id !== product && !visible.get(id).ignoreShipping)
                .sort((a, b) => rank(visible.get(a), visible.get(b)))
                .slice(0, 20)
            : []
        if (item_id && !publicIds.includes(item_id) && publicIds.length === 20) publicIds.pop()
        const candidates = first ? candidate_ids || publicIds.join(",") || undefined : undefined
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
          report?.api(null, "api_error")
          report?.fail()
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
        report?.product(product)
        if (first && !variation_id) mainShipping = readMain(product, item_id, report?.aberta)
        winnerId = result.winnerId
        const allowShipping =
          result.canCheckOfferShipping === undefined
            ? result.canCheckPurchaseLimits === true
            : result.canCheckOfferShipping === true
        report?.access?.(result.validationIssues)
        const details =
          result.winnerDetails?.shipping && result.winnerDetails.itemId !== winnerId
            ? null
            : result.winnerDetails
        // A later partial page may omit the header enrichment from page one.
        if (
          first ||
          !winner?.shipping ||
          details?.shipping ||
          details?.itemId !== winner.itemId ||
          details?.sellerId !== winner.sellerId ||
          details?.price != null ||
          details?.currency !== winner.currency
        )
          winner = details
        restricted = !!result.restricted
        if (first && ["denied", "partial"].includes(result.itemAccess)) {
          itemAccess = result.itemAccess
          report?.api(null, itemAccess === "denied" ? "api_items_denied" : "api_items_partial")
        }
        if (restricted) report?.api(null, "api_restricted")
        if (first && result.canCheckCatalogFlex === true && !result.offers.length)
          report?.api(null, "up_no_source")
        if (result.productName) $("offersTitle").textContent = result.productName
        for (const row of result.offers) {
          if (
            !/^MLB\d{1,18}$/.test(row.itemId) ||
            !row.sellerId ||
            !Number.isFinite(row.price) ||
            row.price <= 0
          ) {
            report?.api(row.itemId, "api_duplicate")
            partial = true
            continue
          }
          const prior = rows.get(row.itemId)
          const merged = prior ? !variation_id && repeatedShipping(prior, row) : row
          if (!merged) {
            report?.api(row.itemId, "api_duplicate")
            partial = true
            continue
          }
          rows.set(row.itemId, merged)
          report?.api(row.itemId, "api_ok", merged)
          if (typeof row.productFlex === "string") report?.api(row.itemId, "up_" + row.productFlex)
        }
        const next = result.nextOffset
        const advances = Number.isSafeInteger(next) && next > offset && next <= 9999999
        partial ||= !!result.partial || (next != null && !advances)
        more.hidden = !advances
        offset = advances ? next : null
        if (first) {
          if (rows.size) paint()
          await (page ?? readVisible(product))
          if (!valid()) return
          // Index once, without depending on the stock pilot, destination
          // marker, or the availability of a link to each individual page.
          if (
            !variation_id &&
            product_id === product &&
            location.origin === origin &&
            location.pathname.replace(/\/$/, "").endsWith("/p/" + product)
          ) {
            openLookup = readRecords(document, product, report?.aberta)
          }
          if (report) {
            for (const id of candidates?.split(",") ?? []) {
              if (!rows.has(id)) report.api(id, "api_missing")
            }
            for (const card of visible.values()) {
              const api = rows.get(card.itemId)
              if (
                api &&
                (api.price !== card.price || (card.sellerId && api.sellerId !== card.sellerId))
              )
                report.api(card.itemId, "api_mismatch")
              else if (card.flexActive === true && api?.flexActive === false)
                report.combinacao(card.itemId, "flex_blocked")
            }
            if (!limits || !allowShipping) report.individual(null, "no_permission")
            else if (variation_id) report.individual(null, "no_variant")
            else if (limits.blocked()) report.individual(null, "page_denied")
            else if (!base) report.individual(null, "no_base")
            else if (!base.link) report.individual(null, "no_link")
          }
          if (base?.link && !variation_id && product_id === product && allowShipping) {
            try {
              const opened = globalThis.BranchOfferPage?.currentOffer(
                base,
                item_id,
                rows,
                report?.aberta,
              )
              if (opened) {
                const { row, box } = opened
                const existing = mainShipping
                if (
                  !existing ||
                  (existing.id === row.itemId && (!existing.store || existing.store === row.store))
                ) {
                  const shipping = readShipping(document, box, row)
                  mainShipping = { ...existing, id: row.itemId, store: row.store, shipping }
                  noteShipping(row, true)
                }
              }
            } catch {
              report?.aberta(null, "page_parse")
              // Optional page details must not affect the original stock data.
            }
          }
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
          "Consultado às " + clock(Date.now()) + (stockNote ? " · " + stockNote : "")
        paint()
        if (limits?.blocked()) updateStock("Consulta pausada pelo Mercado Livre")
        else if (first && !limits && result.canCheckPurchaseLimits === true)
          updateStock(
            "Esta instalação não inclui a conferência. Baixe a extensão no painel da Branch.",
          )
        else if (first && !limits)
          updateStock("Esta edição exibe apenas as quantidades informadas pelo Mercado Livre.")
        else if (first && limits && (variation_id || product_id !== product || candidate_ids))
          updateStock("Abra o produto de catálogo na variação desejada para conferir o estoque.")
        else if (limits && first && !variation_id && product_id === product && !candidate_ids) {
          if (result.canCheckPurchaseLimits === true) {
            if (!base) {
              report?.quantidades(null, "no_base")
              updateStock(
                visible.size
                  ? "O ML não confirmou o filtro de quantidade"
                  : "O ML não confirmou a lista de ofertas.",
              )
            } else if (base) {
              try {
                comparison = limits.create({
                  base,
                  product,
                  rows: mergedRows(),
                  observeShipping,
                  readPublic: (doc, id, url) => readPublic(doc, id, url, report?.quantidades),
                  valid,
                  signal,
                  update: updateStock,
                })
                if (comparison) {
                  report?.task("estoque", true)
                  void comparison
                    .run()
                    .catch(() => {
                      report?.quantidades(null, "candidate_error")
                      updateStock("Não foi possível concluir a conferência")
                    })
                    .finally(finishStock)
                } else {
                  const confirmed = mergedRows().every((row) =>
                    Number.isSafeInteger(quantityFor(row).units),
                  )
                  const controls = [...base.cards.values()].some((card) => card.canBuy)
                  if (!confirmed)
                    report?.quantidades(null, controls ? "batch_variant" : "no_purchase_action")
                  updateStock(
                    confirmed && base.cards.size
                      ? "Quantidades informadas nas ofertas"
                      : controls
                        ? "Oferta ou variação não confirmada para comparar quantidades."
                        : "O ML não confirmou a compra de 1 unidade nas ofertas.",
                  )
                }
              } catch {
                comparison = null
                report?.quantidades(null, "candidate_error")
                updateStock("Não foi possível iniciar a conferência")
              }
            }
          } else {
            const issues = Array.isArray(result.validationIssues) ? result.validationIssues : []
            report?.quantidades(null, "no_permission")
            updateStock(
              issues.some((issue) => issue?.status === 429)
                ? "Limite de consultas do ML atingido. Tente novamente mais tarde."
                : issues.some((issue) => issue?.status === 401)
                  ? "Confira a conexão do Mercado Livre no painel da Branch."
                  : "Conferência de estoque não habilitada nesta sessão. Confira a conta na Branch.",
            )
          }
          // Independent of quantity and individual page reads. Only check the
          // same verified public offers shown in this open dialog.
          if (allowShipping && result.canCheckCatalogFlex === true && flexClient && visible.size) {
            report?.task("flex", true)
            const candidates = mergedRows().filter((row) => {
              const card = visible.get(row.itemId)
              return (
                card &&
                !card.refusal &&
                (card.canBuy || (base?.quantity === 1 && base.destination && base.link)) &&
                !card.ignoreShipping &&
                !card.deliveryBlocked &&
                !row.ignoreMain &&
                row.price === card.price &&
                row.store === card.store
              )
            })
            void flexClient
              .scan({
                organizationId: org,
                product,
                rows: candidates,
                request,
                signal,
                valid,
                trace: report?.flex,
                apply(entries) {
                  if (!valid()) return
                  for (const entry of entries) flexChecks.set(entry.itemId, entry)
                  paint(true, true)
                },
              })
              .catch(() => report?.flex(null, "flex_failed"))
              .finally(() => report?.task("flex", false))
          }
          if (allowShipping && base?.link && globalThis.BranchOfferPage) {
            report?.task("individual", true)
            void Promise.resolve()
              .then(() =>
                globalThis.BranchOfferPage.scan({
                  trace: report?.individual,
                  progress: showProgress,
                  base: { ...base, cards: visible },
                  rows: mergedRows().sort(rank),
                  signal,
                  valid,
                  apply: observeShipping,
                  checked: noteShipping,
                  needed(row) {
                    const extra = observed.get(row.itemId)
                    const official = rows.get(row.itemId)
                    if (shippingChecks.has(row.itemId)) return false
                    // A Flex-only answer must not consume the lookup for its base service.
                    const baseMode = extra?.mode || official?.logistics || row.logistics
                    const hasBase = baseMode && !["me2", "self_service"].includes(baseMode)
                    const check = flexChecks.get(row.itemId)
                    const flexKnown =
                      extra?.flexDenied ||
                      (extra?.directFlex && extra.flex) ||
                      official?.flexActive != null ||
                      (check && globalThis.BranchOfferFlex.matches(row, check))
                    return !hasBase || !flexKnown
                  },
                  busy(active) {
                    if (seq === generation) $("colMode").setAttribute("aria-busy", String(active))
                  },
                  read: readShipping,
                }),
              )
              .catch(() => {
                report?.individual(null, "candidate_error")
                /* Failure to check logistics cannot cancel the stock comparison. */
              })
              .finally(() => report?.task("individual", false))
          } else if (allowShipping && progressLabel && visible.size && !base?.link) {
            progressLabel.textContent = "Logística parcial · ficha da variação não confirmada"
          }
        }
        report?.task("catalogo", false)
        if (first && !comparison) finishStock()
        if (!result.historyTicket || !(rows.size || visible.size)) return
        ticket = result.historyTicket
        const entries = first ? mergedRows() : result.offers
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
          mergedRows().filter(matchesFilters),
        )
      }
      more.onclick = load
      return load().catch(() => {
        // History is independent of an already running stock check.
        if (!valid() || ticket) return
        report?.fail()
        report?.combinacao(null, "invalid_context")
        controller.abort()
        clear()
        status.textContent = "Não foi possível carregar as ofertas. Abra a consulta novamente."
      })
    }
    return { reset }
  }
  globalThis.BranchCatalog = { bind, button, dialog }
})()
