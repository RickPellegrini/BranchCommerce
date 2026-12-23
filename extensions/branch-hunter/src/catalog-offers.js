// Runs in the extension's isolated world. Only static markup goes into the template.
;(() => {
  const people =
    '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2 20v-2a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v2M16 5a3 3 0 0 1 0 6m2 3q4 1 4 6"/></svg>'
  const button = `<button type="button" id="seeOffers" aria-haspopup="dialog" hidden>${people}Ver concorrentes<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>`
  const dialog = `<style>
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
 #offers .winner{background:#effaf2}
 #offers .winner small:not(.detail){display:block;color:#0b6b44;font-size:11px}
 #offers .pill{display:inline-flex;align-items:center;gap:3px;font-size:12px;background:#eff3f6;color:#465d68;padding:3px 7px;border-radius:6px;font-weight:600;white-space:nowrap}
 #offers .fulfillment{color:#007349;background:#daf6e8;font-weight:800;font-style:italic}
 #offers .self_service,#offers .turbo{background:#e5efff;color:#215ba3}
 #offers a{color:#09654b;text-decoration:underline;text-underline-offset:3px}
 #offers .official,#offers .level{display:block;font-size:11px;color:#1465aa}
 #offers .level{color:#465d68} #offers td:nth-child(3){color:var(--muted);font-size:12px}
 #offers [hidden]{display:none!important}
 #offers .detail{display:block;color:var(--muted);font-weight:400;font-size:11px;line-height:1.4;margin-top:3px;white-space:normal}
 #offers .interest{color:#087352}
 #offers td:nth-child(3){max-width:175px;line-height:1.4}
 #moreOffers{margin:12px auto}
 @media(max-width:540px){
 #offers .top{padding:14px;gap:8px} #offers .top>.ico{display:none}
 #offers h2{font-size:15px}
 #offers thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
 #offers tbody,#offers table{display:block}
 #offers tbody tr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;padding:12px 14px;border-bottom:1px solid var(--stroke)}
 #offers td{border:0;padding:0} #offers td:nth-child(even){text-align:right}
 }
 </style>
 <dialog id="offers" aria-labelledby="offersTitle" lang="pt-BR">
 <div class="top">${people}<div><h2 id="offersTitle">Concorrentes do catálogo</h2><div role="status" id="offerStatus"></div></div><button id="closeOffers" type="button" aria-label="Fechar" autofocus>×</button></div>
 <div class="scroll"><table aria-label="Ofertas do Mercado Livre" id="offerTable" hidden>
 <thead><tr><th scope="col">Vendedor</th><th scope="col">Preço</th><th scope="col">Entrega</th><th scope="col">Logística</th></tr></thead>
 <tbody id="offerRows"></tbody></table>
 <button type="button" id="moreOffers" hidden>Carregar mais</button></div>
 <a id="offerLink" target="_blank" rel="noopener noreferrer" hidden>Ver ofertas no Mercado Livre ↗</a>
 </dialog>`

  const origin = "https://www.mercadolivre.com.br"
  const levels = {
    "1_red": "Vermelha",
    "2_orange": "Laranja",
    "3_yellow": "Amarela",
    "4_light_green": "Verde-clara",
    "5_green": "Verde",
  }
  function publicLogistics(card) {
    const scope = card.querySelector(".ui-pdp-shipping")
    if (!scope || scope.closest("[hidden],[aria-hidden=true]")) return null
    if (scope.querySelector(".ui-pdp-icon--full")) return "fulfillment"
    // A pickup point for the buyer does not identify the seller's dispatch method.
    const labels = [
      scope,
      ...scope.querySelectorAll("[aria-label], [title], img[alt], svg title, span"),
    ]
    for (const node of labels) {
      if (node.closest("[hidden],[aria-hidden=true]")) continue
      for (const value of [
        node.getAttribute("aria-label"),
        node.getAttribute("title"),
        node.getAttribute("alt"),
        node.textContent,
      ]) {
        const label = value?.trim().replace(/\s+/g, " ")
        if (/^(?:envios? )?flex$/i.test(label)) return "self_service"
        if (/^(?:envios? )?full$/i.test(label)) return "fulfillment"
        if (/^(?:postagem|despacho) (?:em|na) agência(?: do mercado livre)?$/i.test(label))
          return "xd_drop_off"
      }
    }
    return null
  }
  function readPublic(doc) {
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
        !/^MLB\d+$/.test(itemId) ||
        url.searchParams.getAll("item_id").length !== 1
      )
        continue
      const path = url.pathname.replace(/\/$/, "")
      const account =
        url.origin === "https://lista.mercadolivre.com.br" && path.match(/^\/_CustId_(\d+)$/)
      if (!account && !(url.origin === origin && /^\/(loja|pagina)\/[\w-]+$/.test(path))) continue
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
      const row = {
        delivery,
        payment,
        sales,
        itemId,
        nickname,
        price: value / 100,
        store: url.origin + path,
        sellerId: account ? account[1] : null,
        official:
          path.startsWith("/loja/") && /^[1-9]\d*$/.test(url.searchParams.get("official_store_id")),
        logistics: publicLogistics(card),
      }
      if (found.has(itemId) && JSON.stringify(found.get(itemId)) !== JSON.stringify(row))
        conflicts.add(itemId)
      found.set(itemId, row)
    }
    for (const id of conflicts) found.delete(id)
    return found
  }
  async function publicPage(product) {
    const empty = new Map()
    if (location.origin !== origin || !/^MLB\d+$/.test(product)) return empty
    const suffix = "/p/" + product + "/s"
    try {
      if (location.pathname.replace(/\/$/, "").endsWith(suffix)) return readPublic(document)
      const res = await fetch(origin + suffix, {
        mode: "same-origin",
        cache: "no-store",
        signal: AbortSignal.timeout(5500),
      })
      if (!res.ok || !res.headers.get("content-type")?.includes("text/html")) return empty
      const target = new URL(res.url)
      if (target.origin !== origin || !target.pathname.replace(/\/$/, "").endsWith(suffix))
        return empty
      const template = document.createElement("template")
      template.innerHTML = await res.text()
      return readPublic(template.content)
    } catch {
      return empty
    }
  }
  function combine(rows, visible) {
    const merged = new Map(visible)
    const stores = new Map()
    for (const row of rows.values()) {
      const card = visible.get(row.itemId)
      if (!card || (card.sellerId && card.sellerId !== row.sellerId)) {
        merged.set(row.itemId, row)
        continue
      }
      stores.set(card.store, row.sellerId)
      merged.set(row.itemId, {
        ...row,
        store: card.store,
        delivery: card.delivery,
        sales: card.sales,
        payment: card.price === row.price ? card.payment : null,
        official: card.official,
        nickname: card.nickname,
        logistics: row.logistics || card.logistics,
      })
    }
    const sorted = [...merged.values()].sort((a, b) => a.price - b.price)
    const n = new Set(sorted.map((r) => r.sellerId || stores.get(r.store) || r.store)).size
    return { sorted, n }
  }
  const modes = {
    fulfillment: "FULL",
    self_service: "Flex",
    cross_docking: "Coleta",
    xd_drop_off: "Agência",
    drop_off: "Postagem",
    custom: "Próprio",
    turbo: "Turbo",
  }
  function bind({ $, money, request, alive, read, company }) {
    const modal = $("offers"),
      trigger = $("seeOffers"),
      status = $("offerStatus"),
      body = $("offerRows"),
      more = $("moreOffers")
    let generation = 0
    const reset = (offer = {}) => {
      generation++
      if (modal.open) modal.close()
      trigger.hidden = !(offer.product_id || offer.item_id)
    }
    $("closeOffers").onclick = () => modal.close()
    modal.onclick = (e) => {
      if (e.target === modal) modal.close()
    }
    const add = (node, tag, text, style = "") => {
      const el = document.createElement(tag)
      el.textContent = text
      el.className = style
      node.append(el)
      return el
    }
    const badge = (tr, labels, key) => {
      const cell = add(tr, "td", "")
      if (!Object.hasOwn(labels, key)) {
        cell.textContent = "—"
        return
      }
      const pill = add(cell, "span", labels[key], "pill " + key)
      if (key === "fulfillment")
        pill.insertAdjacentHTML(
          "afterbegin",
          '<svg aria-hidden="true" width="11" height="13" viewBox="0 0 12 14" fill="currentColor"><path d="M5 0h6L7 5h5L2 14l2-6H0z"/></svg>',
        )
    }
    trigger.onclick = () => {
      if (modal.open || !alive()) return
      const { item_id, variation_id, product_id, candidate_ids } = read()
      const link = $("offerLink")
      link.hidden = true
      $("offersTitle").textContent = "Concorrentes do catálogo"
      const seq = ++generation,
        rows = new Map()
      let org = company(),
        product = product_id,
        winnerId,
        visible = new Map(),
        offset = 0,
        partial = false,
        busy = false
      body.replaceChildren()
      $("offerTable").hidden = more.hidden = true
      status.textContent = "Consultando ofertas…"
      modal.showModal()
      const load = async () => {
        if (busy) return
        busy = true
        more.disabled = true
        more.textContent = "Carregando…"
        const reading = offset === 0 && product ? publicPage(product) : null
        const result = await request("BRANCH_CATALOG", {
          item_id,
          variation_id,
          product_id,
          candidate_ids,
          organizationId: org,
          offset,
        })
        if (offset === 0 && result?.ok && result.productId)
          visible = await (reading ?? publicPage(result.productId))
        if (seq !== generation || !modal.open || !alive()) return
        const now = read()
        if (
          now.product_id !== product_id ||
          now.item_id !== item_id ||
          now.variation_id !== variation_id
        ) {
          reset(now)
          return
        }
        busy = false
        more.disabled = false
        more.textContent = "Carregar mais"
        if (
          !result?.ok ||
          !Array.isArray(result.offers) ||
          !result.organizationId ||
          !result.productId ||
          (org && org !== result.organizationId) ||
          (company() && company() !== result.organizationId) ||
          (offset > 0 && result.winnerId !== winnerId) ||
          (product && product !== result.productId)
        ) {
          body.replaceChildren()
          $("offerTable").hidden = true
          status.textContent = result?.error || "Não foi possível confirmar o catálogo."
          more.hidden = true
          return
        }
        if ((result.partial || visible.size) && /^MLB\d+$/.test(result.productId)) {
          const page = new URL(location.href)
          const own =
            page.hostname.endsWith(".mercadolivre.com.br") &&
            page.pathname.replace(/\/$/, "").endsWith("/p/" + result.productId)
          link.href =
            (own
              ? page.origin + page.pathname.replace(/\/$/, "")
              : "https://www.mercadolivre.com.br/p/" + result.productId) + "/s"
          link.hidden = false
        }
        winnerId = result.winnerId
        org = result.organizationId
        product = result.productId
        const count = rows.size
        for (const row of result.offers) {
          if (rows.has(row.itemId)) partial = true
          else rows.set(row.itemId, row)
        }
        partial ||= result.partial || (offset > 0 && rows.size === count)
        more.hidden = !(result.nextOffset > offset && (offset === 0 || rows.size > count))
        offset = result.nextOffset
        const { sorted, n } = combine(rows, visible)
        $("offersTitle").textContent = result.productName || "Concorrentes do catálogo"
        status.textContent = sorted.length
          ? n +
            (n === 1 ? " loja" : " lojas") +
            " · " +
            sorted.length +
            (sorted.length === 1 ? " anúncio exibido" : " anúncios exibidos") +
            (visible.size ? " · Página pública" : !more.hidden || partial ? " · Lista parcial" : "")
          : partial || !more.hidden
            ? "Nenhuma oferta confirmada nesta página."
            : "Nenhuma oferta no catálogo."
        if (!sorted.length && result.partial && result.productName) {
          $("offersTitle").textContent = result.productName
          status.textContent = result.restricted
            ? "O Mercado Livre restringiu a lista de vendedores."
            : "Não foi possível confirmar os vendedores."
        }
        body.replaceChildren()
        for (const row of sorted) {
          const won = row.winner || (!rows.has(row.itemId) && winnerId === row.itemId)
          const tr = add(body, "tr", "", won ? "winner" : "")
          const seller = add(tr, "td", row.nickname || "ID " + row.sellerId)
          if (row.store) {
            seller.textContent = ""
            const anchor = add(seller, "a", row.nickname + " ↗")
            anchor.href = row.store
            anchor.target = "_blank"
            anchor.rel = "noopener noreferrer"
          }
          if (row.official) add(seller, "small", "Loja oficial", "official")
          if (Object.hasOwn(levels, row.reputation))
            add(seller, "small", "Reputação " + levels[row.reputation].toLowerCase(), "level")
          if (won) add(seller, "small", "Oferta vencedora")
          if (row.sales) add(seller, "small", row.sales + " na loja", "detail")
          const price = add(tr, "td", money(row.price))
          price.title = rows.has(row.itemId) ? "Preço do catálogo" : "Preço na página de ofertas"
          if (row.payment)
            add(
              price,
              "small",
              row.payment,
              /sem juros/i.test(row.payment) ? "detail interest" : "detail",
            )
          add(tr, "td", row.delivery || "—").title =
            "Prazo exibido para o destino selecionado no Mercado Livre"
          badge(tr, modes, row.logistics)
        }
        $("offerTable").hidden = !sorted.length
      }
      more.onclick = load
      return load()
    }
    return { reset }
  }
  globalThis.BranchCatalog = { bind, button, dialog }
})()
