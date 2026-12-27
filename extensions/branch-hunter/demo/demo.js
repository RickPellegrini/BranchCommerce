// Local interactive examples. No credentials, network or stored user data.
;(() => {
  const models = [
    ["Aura S1", "Verde menta", 249.9, "125,00", "catalog"],
    ["Pulse Max", "Grafite", 329.9, "170,00", "traditional"],
    ["Lume Air", "Areia", 219.9, "110,00", "traditional"],
    ["Wave S2", "Azul", 289.9, "145,00", "catalog"],
  ]
  const money = (n) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
  const grid = document.querySelector(".ui-search-layout")
  if (grid) {
    for (const [i, [name, color, price, , type]] of models.entries()) {
      const row = document.createElement("li")
      row.className = "ui-search-layout__item"
      row.innerHTML =
        '<article class="poly-card"><div class="poly-card__portada"><div class="image"></div></div><div class="copy"><span></span><a class="poly-component__title"></a><strong></strong></div></article>'
      row.querySelector(".image").dataset.model = String(i)
      row.querySelector("span").textContent = color
      const link = row.querySelector("a")
      link.textContent = "Fone Bluetooth " + name
      link.href = "index.html?modelo=" + i
      link.dataset.sampleUrl =
        "https://www.mercadolivre.com.br/" + (type === "catalog" ? "p/MLB" : "up/MLBU") + (1000 + i)
      row.querySelector("strong").textContent = money(price)
      grid.append(row)
    }
    globalThis.BranchHunterDemo = { type: "search" }
    return
  }
  const id = new URLSearchParams(location.search).get("modelo")
  const index = /^[0-3]$/.test(id) ? Number(id) : 0
  const [name, color, price, cost, type] = models[index]
  const title = "Fone Bluetooth " + name
  document.querySelector("h1").textContent = title
  document.querySelector("#color").textContent = color
  document.querySelector("#productPrice").textContent = money(price)
  document.querySelector(".image").dataset.model = String(index)
  document.querySelector("#tip").textContent =
    type === "catalog"
      ? "Altere os custos ou abra Ver concorrentes para comparar as ofertas deste catálogo."
      : "Altere os custos e compare o lucro nos planos Clássico e Premium."
  const productId = type === "catalog" ? "MLB" + (1000 + index) : undefined
  const itemId = "MLB" + (4000 + index * 20)
  const offer = productId ? { title, item_id: itemId, product_id: productId } : { title }
  const base = { ok: true, organizationId: "demo" }
  const examples = [
    ["Som da Vila", 0, "fulfillment", 18, "São Paulo", "SP"],
    ["Estação Áudio", 5, "xd_drop_off", 4, "Campinas", "SP"],
    ["Studio Norte", 10, "cross_docking", 12, "Curitiba", "PR"],
    ["Ponto Musical", 14, "fulfillment", 6, "Belo Horizonte", "MG"],
    ["Casa do Fone", 18, "xd_drop_off", 2, "Rio de Janeiro", "RJ"],
    ["Ritmo Digital", 22, "fulfillment", 24, "São Paulo", "SP"],
    ["Loja Harmonia", 28, "cross_docking", null, "Curitiba", "PR"],
  ]
  async function request(kind, params) {
    if (kind === "BRANCH_ITEM")
      return {
        ...base,
        itemId,
        productId,
        company: "Demonstração",
        price,
        catalogListing: !!productId,
        listingType: "gold_special",
      }
    if (kind === "BRANCH_V2_QUOTE") {
      const commissionPercent = params.listing_type_id === "gold_pro" ? 17 : 12
      return {
        ...base,
        fee: Math.round(Number(params.price) * commissionPercent) / 100,
        commissionPercent,
        shippingCost: 18.9,
        shippingSource: "item",
      }
    }
    if (kind === "BRANCH_CATALOG" && productId) {
      const offers = examples.map(
        ([nickname, extra, logistics, catalogQuantity, city, state], i) => ({
          itemId: "MLB" + (4000 + index * 20 + i),
          sellerId: String(8000 + i),
          nickname,
          price: price + extra,
          currency: "BRL",
          logistics,
          catalogQuantity,
          city,
          state,
          winner: i === 0,
          plan: i % 2 === 0 ? "gold_special" : "gold_pro",
        }),
      )
      return {
        ...base,
        productId,
        productName: "Demonstração · " + title + " · Dados fictícios",
        winnerId: itemId,
        winnerDetails: offers[0],
        offers,
        canCheckPurchaseLimits: false,
        canCheckOfferShipping: false,
        canCheckCatalogFlex: false,
      }
    }
    return { ok: false }
  }
  globalThis.BranchHunterDemo = { type, offer, cost, request }
})()
