import { createContext, runInContext } from "node:vm"
import { load } from "cheerio"
import { unzipSync, strFromU8 } from "fflate"
import { it, expect, vi, beforeAll, afterEach, describe } from "vitest"
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "user" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: async () => ({ organization: { _id: "org" } }) }),
}))
import { GET } from "@/app/api/branch-hunter/download/route"

let files: Record<string, Uint8Array>
const file = (name: string) => strFromU8(files["branch-hunter/" + name])
beforeAll(async () => {
  vi.stubEnv("VERCEL_ENV", "production")
  try {
    const res = await GET(new Request("https://branchcommercehub.com/api/branch-hunter/download"))
    expect(res.status).toBe(200)
    files = unzipSync(new Uint8Array(await res.arrayBuffer()))
    const version = JSON.parse(file("manifest.json")).version
    expect(res.headers.get("X-Branch-Hunter-Version")).toBe(version)
    expect(res.headers.get("Content-Disposition")).toContain("branch-hunter-" + version + ".zip")
    expect(res.headers.get("Cache-Control")).toContain("no-store")
  } finally {
    vi.unstubAllEnvs()
  }
})
afterEach(() => vi.useRealTimers())
class ElementStub {
  attributes: Record<string, string> = {}
  setAttribute(name: string, value: string) {
    this.attributes[name] = value
  }
  children: ElementStub[] = []
  textContent = ""
  open = false
  append(node: ElementStub) {
    this.children.push(node)
  }
  replaceChildren() {
    this.children = []
  }
  showModal() {
    this.open = true
  }
  close() {
    this.open = false
  }
  insertAdjacentHTML() {}
}
type Field = ElementStub & {
  id: string
  value: string
  textContent: string
  checked: boolean
  hidden: boolean
  href?: string
  disabled?: boolean
  oninput?: () => void
  onpaste?: (e: unknown) => void
  onchange?: () => void
  onclick?: () => void
  events: Record<string, () => void>
}
type Fields = Record<string, Field>
type Message = { type: string; params: Record<string, string> }
function calculator(
  title: string,
  price: number,
  quote?: (params: Message["params"]) => unknown,
  weight?: string,
) {
  vi.useFakeTimers()
  const manifest = JSON.parse(file("manifest.json"))
  const widgets: Fields = {}
  const inputs: Field[] = []
  // Minimal DOM for the content scripts actually shipped by the download route.
  const shadow = {
    set innerHTML(html: string) {
      const $ = load(html)
      $("[id]").each((_, node) => {
        const attr = $(node).attr()!
        const events: Field["events"] = {}
        const el = Object.assign(new ElementStub(), {
          id: attr.id,
          events,
          value: attr.value ?? "",
          inputMode: attr.inputmode,
          checked: "checked" in attr,
          textContent: $(node).text(),
          hidden: "hidden" in attr,
          classList: { toggle: vi.fn() },
          setAttribute: vi.fn(),
          addEventListener: (type: string, fn: () => void) => {
            events[type] = fn
          },
        })
        widgets[attr.id] = el
        if (node.tagName === "input") inputs.push(el)
      })
    },
    addEventListener: vi.fn(),
    getElementById: (id: string) => widgets[id],
    querySelector: () => ({}),
    querySelectorAll: () => inputs,
  }
  const readPage = vi.fn<typeof fetch>()
  const anchor = { insertAdjacentElement: vi.fn() }
  const document = {
    body: {},
    getElementById: () => null,
    createElement: (tag: string) =>
      tag === "template"
        ? new TestTemplate()
        : Object.assign(new ElementStub(), { isConnected: true, attachShadow: () => shadow }),
    querySelector: (q: string) =>
      q === ".ui-pdp-price"
        ? anchor
        : q.includes("h1.ui-pdp-title")
          ? { textContent: title }
          : q === 'meta[itemprop="price"]'
            ? { getAttribute: () => String(price) }
            : null,
    querySelectorAll: (q: string) =>
      q.startsWith("tr,") && weight
        ? [{ children: [{ textContent: "Peso" }, { textContent: weight }] }]
        : [],
  }
  const sendMessage = vi.fn(
    async ({ type, params }: Message): Promise<{ ok: boolean; [field: string]: unknown }> => {
      if (!quote) throw new Error("offline")
      return type === "BRANCH_ITEM"
        ? {
            ok: true,
            organizationId: "org",
            category: "MLB42",
            categorySource: "suggestion",
            productId: params.product_id,
          }
        : {
            ok: true,
            organizationId: "org",
            fee: params.listing_type_id === "gold_special" ? 45.1 : 65.6,
            ...((await quote(params)) as object),
          }
    },
  )
  const sandbox = createContext({
    fetch: readPage,
    AbortSignal,
    AbortController,
    URL,
    URLSearchParams,
    document,
    location: new URL("https://www.mercadolivre.com.br/produto/p/MLB68773047/"),
    MutationObserver: class {
      observe() {}
    },
    chrome: {
      runtime: { sendMessage, getManifest: () => manifest, onMessage: { addListener: vi.fn() } },
    },
    setTimeout,
    clearTimeout,
  })
  for (const path of manifest.content_scripts[0].js)
    runInContext(file(path), sandbox, { filename: path })
  const input = (id: string, value: string) => {
    const el = widgets[id]
    el.value = value
    el.events.input()
  }
  const select = (custom: boolean) => {
    widgets.custom.checked = custom
    widgets.free.checked = !custom
    widgets[custom ? "custom" : "free"].events.input()
  }
  return {
    readPage,
    widgets,
    input,
    select,
    text: (id: string) => widgets[id].textContent.replace(/\s/g, " "),
    sendMessage,
  }
}
describe("ZIP baixado no site", () => {
  it.each([
    ["Ferro a Vapor Arno Ultragliss Plus", 410, "27,05"],
    ["Geladeira Brastemp Frost Free 385 Litros Duplex", 2469.05, "200,35"],
    ["Bola de Beach Tennis", 37.9, "6,95"],
    ["Produto sem dados", 259.99, "25,55"],
  ] as const)("simulação explícita sem amostra para %s", async (title, price, expected) => {
    const { text, widgets } = calculator(title, price, () => ({
      shippingEstimate: null,
      shippingDebug: { categoryFallback: "no_sample" },
    }))
    expect(text("freight")).toContain(expected)
    await vi.advanceTimersByTimeAsync(50)
    expect(text("freight")).toContain(expected)
    expect(text("freightSource")).toContain("suposto")
    expect(text("freightLabel")).toBe("Frete simulado")
    expect(widgets.manual.hidden).toBe(true)
  })
  it("preserva o peso lido na ficha mesmo sem conexão", async () => {
    const { text } = calculator("Produto", 410, undefined, "4,2 kg")
    await vi.advanceTimersByTimeAsync(50)
    expect(text("freight")).toContain("32,45")
    expect(text("freightSource")).toContain("4,2 kg")
    expect(text("profit")).toBe("—")
  })
  it("desconta o frete uma vez e nunca substitui o personalizado", async () => {
    const { widgets, input, text, select } = calculator("Ferro a Vapor Arno", 410, () => ({
      shippingEstimate: { source: "item", cost: 27.05, grams: 2500 },
    }))
    input("cost", "273,00")
    input("tax", "4")
    select(true)
    expect(text("profit")).toBe("—")
    input("shipping", "12,90")
    await vi.advanceTimersByTimeAsync(50)
    expect(text("freight")).toContain("12,90")
    expect(text("profit")).toContain("62,60")
    select(false)
    expect(text("freightSource")).toContain("Cotação")
    expect(text("profit")).toContain("48,45")
    expect(text("margin")).toBe("11,82%")
    expect(text("roi")).toBe("17,75%")
    widgets.gold_pro.onclick?.()
    expect(text("profit")).toContain("27,95")
  })
  it("descarta resposta atrasada quando o preço muda", async () => {
    const { text, input } = calculator("Produto", 410, async (params) => {
      const old = params.price === "410"
      if (old) await new Promise((resolve) => setTimeout(resolve, 600))
      return { shippingEstimate: { source: "item", cost: old ? 27.05 : 14.75 } }
    })
    await vi.advanceTimersByTimeAsync(10)
    input("price", "89,90")
    await vi.advanceTimersByTimeAsync(700)
    expect(text("freight")).toContain("14,75")
  })
})

it("remove o rodapé e mantém avisos de custo parcial junto ao resultado", async () => {
  const { widgets, text, input } = calculator("Produto sem dados", 259.99, () => ({
    shippingEstimate: null,
    partial: true,
  }))
  await vi.advanceTimersByTimeAsync(10)
  expect(file("src/content-script.js")).not.toMatch(
    /Para refinar|Tarifa de referência|Tentar novamente|Diagnóstico do frete|Copiar diagnóstico/i,
  )
  for (const id of ["diagnostic", "retry", "copyDiagnostic", "assumptions", "message"])
    expect(widgets[id]).toBeUndefined()
  expect(text("profitLabel")).toBe("Lucro parcial")
  expect(text("fee")).toContain("≈")
  input("cost", "110")
  expect(text("profitLabel")).toBe("Lucro estimado")
  expect(widgets.inlineError.textContent).toBe("")
})
it("distingue frete zero confirmado de campo personalizado vazio", async () => {
  const { text, widgets, select, input } = calculator("Acessório", 59, () => ({
    fee: 6.49,
    shippingEstimate: { cost: 0, source: "item" },
  }))
  await vi.advanceTimersByTimeAsync(20)
  input("cost", "25,10")
  expect(text("freight")).toBe("≈ R$ 0,00")
  expect(text("profit")).toBe("R$ 27,41")
  select(true)
  expect(text("profit")).toBe("—")
  expect(widgets.freeBadge.hidden).toBe(true)
  input("shipping", "0")
  expect(text("profit")).toBe("R$ 27,41")
})
it("consulta só ao abrir, separa ofertas da mesma loja e preserva a simulação", async () => {
  const { widgets, sendMessage, text, input } = calculator("Ferro a vapor", 410, () => ({
    shippingEstimate: { source: "item", cost: 27.05 },
  }))
  await vi.advanceTimersByTimeAsync(25)
  input("cost", "273,00")
  const before = [text("freight"), text("profit")]
  expect(sendMessage.mock.calls.some(([m]) => m.type === "BRANCH_CATALOG")).toBe(false)
  const common = { ok: true, organizationId: "org", productId: "MLB68773047", winnerId: "MLB1" }
  const first = {
    itemId: "MLB1",
    sellerId: "17",
    nickname: "Loja",
    price: 410,
    plan: "gold_pro",
    logistics: "fulfillment",
    winner: true,
  }
  const other = { ...first, itemId: "MLB2", price: 399, winner: false }
  sendMessage.mockResolvedValueOnce({ ...common, offers: [first, other], nextOffset: 2 })
  expect(widgets.seeOffers.hidden).toBe(false)
  await widgets.seeOffers.onclick?.()
  expect(widgets.offers.open).toBe(true)
  expect(text("offerStatus")).toBe("1 loja · 2 anúncios exibidos · Lista parcial")
  expect(widgets.offerRows.children[0].children[1].textContent).toContain("410,00")
  expect(widgets.offerRows.children[0].children[0].children[0].textContent).toBe("Oferta vencedora")
  expect(widgets.offerRows.children[0].children[3].children[0].textContent).toBe("FULL")
  sendMessage.mockResolvedValueOnce({
    ...common,
    offers: [{ ...other, itemId: "MLB3", sellerId: "18", nickname: null, price: 390 }],
    nextOffset: null,
  })
  await widgets.moreOffers.onclick?.()
  expect(text("offerStatus")).toBe("2 lojas · 3 anúncios exibidos")
  expect(widgets.offerRows.children[1].children[0].textContent).toBe("Vendedor 18")
  expect(widgets.moreOffers.hidden).toBe(true)
  widgets.closeOffers.onclick?.()
  expect(widgets.offers.open).toBe(false)
  expect([text("freight"), text("profit")]).toEqual(before)
})
it("descarta a consulta fechada e nenhuma linha aparece com falha", async () => {
  const { widgets, sendMessage, text } = calculator("Ferro", 410, () => ({
    shippingEstimate: null,
  }))
  await vi.advanceTimersByTimeAsync(25)
  sendMessage.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300))
    return { ok: true, organizationId: "org", productId: "MLB68773047", offers: [] }
  })
  const pending = widgets.seeOffers.onclick?.()
  await vi.advanceTimersByTimeAsync(1)
  widgets.closeOffers.onclick?.()
  sendMessage.mockResolvedValueOnce({ ok: false, error: "Sem catálogo confirmado." })
  await widgets.seeOffers.onclick?.()
  await vi.advanceTimersByTimeAsync(400)
  await pending
  expect(text("offerStatus")).toBe("Sem catálogo confirmado.")
  expect(widgets.offerTable.hidden).toBe(true)
})

class TestTemplate {
  content: unknown
  set innerHTML(html: string) {
    const $ = load(html)
    function wrap(el: import("cheerio").Cheerio<import("domhandler").AnyNode>): unknown {
      return {
        textContent: el.text(),
        getAttribute: (k: string) => el.attr(k),
        closest: (q: string) => el.closest(q).length > 0,
        querySelector: (q: string) => (el.find(q).length ? wrap(el.find(q).first()) : null),
        querySelectorAll: (q: string) =>
          el
            .find(q)
            .toArray()
            .map((n) => wrap($(n))),
      }
    }
    this.content = wrap($.root())
  }
}
const publicCard = (id: string, store: string, price: string, cents = "", full = false) => `
<div class="ui-pdp-s-table__row">
 <div class="ui-pdp-s-shipping-summary"><span class="ui-pdp-media__title">Chegará grátis amanhã</span></div>
 <div class="ui-pdp-s-payment"><span class="ui-pdp-media__title">8x R$33,75 sem juros</span></div>
 ${full ? '<p class="ui-pdp-seller__header__subtitle">+250 mil vendas</p>' : ""}
 <span class="andes-money-amount andes-money-amount--previous">999</span>
 <div class="ui-pdp-price__second-line"><span class="andes-money-amount">
 <span class="andes-money-amount__currency-symbol">R$</span><span class="andes-money-amount__fraction">${price}</span>
 ${cents ? '<span class="andes-money-amount__cents">' + cents + "</span>" : ""}</span></div>
 <span class="andes-money-amount">33,75</span>
 <div class="ui-pdp-shipping">${full ? '<svg class="ui-pdp-icon--full"></svg>' : ""}</div>
 <div class="ui-pdp-s-table__seller"><a class="ui-pdp-seller__link" href="${store}?item_id=${id}&amp;official_store_id=21">Loja</a></div></div>`
const publicResponse = (html: string, id = "MLB68773047") =>
  Object.defineProperty(new Response(html, { headers: { "content-type": "text/html" } }), "url", {
    value: "https://www.mercadolivre.com.br/p/" + id + "/s",
  })
const catalog = {
  ok: true,
  organizationId: "org",
  productId: "MLB68773047",
  productName: "Ferro",
  partial: true,
  restricted: true,
  offers: [],
}
it("lê preços à vista, lojas e Full só nas linhas públicas do produto confirmado", async () => {
  const { widgets, readPage, sendMessage, text } = calculator("Ferro", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  expect(readPage).not.toHaveBeenCalled()
  const first = publicCard("MLB1", "/loja/a", "269", "99", true)
  const html =
    first +
    first +
    publicCard("MLB2", "/loja/b", "290", "50") +
    publicCard("MLB3", "/loja/b", "290", "50") +
    publicCard("MLB4", "https://lista.mercadolivre.com.br/_CustId_233", "447", "80") +
    publicCard("MLB5", "/pagina/web", "499") +
    publicCard("MLB6", "/pagina/store", "499") +
    publicCard("MLB7", "/pagina/other", "1.299") +
    publicCard("MLB8", "/pagina/shop", "345") +
    publicCard("MLB9", "https://evil.example/loja/a", "20") +
    publicCard("MLB10", "/loja/a", "x")
  readPage.mockResolvedValueOnce(publicResponse(html))
  sendMessage.mockResolvedValueOnce({ ...catalog, winnerId: "MLB1" })
  await widgets.seeOffers.onclick?.()
  expect(text("offerStatus")).toContain("7 lojas · 8 anúncios exibidos")
  expect(text("offersTitle")).toBe("Ferro")
  const rows = widgets.offerRows.children
  expect(rows[0].children[0].children[1].textContent).toBe("Loja oficial")
  expect(rows[0].children[0].children.map((c) => c.textContent)).not.toContain("Oferta vencedora")
  expect(text("offerStatus")).not.toContain("MLB")
  expect(rows[0].children[0].children[2].textContent).toBe("+250 mil vendas na loja")
  expect(rows[0].children[1].children[0].textContent).toBe("8x R$33,75 sem juros")
  expect(rows[0].children[2].textContent).toBe("Chegará grátis amanhã")
  expect(rows[0].children[1].textContent).toContain("269,99")
  expect(rows[0].children[3].children[0].textContent).toBe("FULL")
  expect(rows[7].children[1].textContent).toContain("1.299,00")
  expect(rows[7].children[3].textContent).toBe("—")
  widgets.closeOffers.onclick?.()
  readPage.mockResolvedValueOnce(publicResponse(html, "MLB8"))
  sendMessage.mockResolvedValueOnce({ ...catalog, winnerId: "MLB1" })
  await widgets.seeOffers.onclick?.()
  expect(widgets.offerTable.hidden).toBe(true)
})
it("combina pelo código, preservando a reputação e a oferta vencedora confirmadas", async () => {
  const { widgets, readPage, sendMessage } = calculator("Ferro", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  readPage.mockResolvedValueOnce(publicResponse(publicCard("MLB1", "/loja/a", "269", "99")))
  sendMessage.mockResolvedValueOnce({
    ...catalog,
    restricted: false,
    offers: [
      { itemId: "MLB1", sellerId: "123", winner: true, reputation: "5_green", price: 259.99 },
    ],
  })
  await widgets.seeOffers.onclick?.()
  expect(widgets.offerRows.children).toHaveLength(1)
  const row = widgets.offerRows.children[0].children
  expect(row[0].children.map((e) => e.textContent)).toEqual([
    "Loja ↗",
    "Loja oficial",
    "Reputação verde",
    "Oferta vencedora",
  ])
  expect(row[1].textContent).toContain("259,99")
  expect(row[1].children).toHaveLength(0)
})

it("só identifica Flex ou Agência com sinal explícito do envio do vendedor", async () => {
  const { widgets, readPage, sendMessage } = calculator("Ferro", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  const html = ["Envios Flex", "Postagem em agência", "Retire na agência", "Chegará hoje"]
    .map((label, i) =>
      publicCard("MLB" + (i + 1), "/loja/a", String(100 + i)).replace(
        '<div class="ui-pdp-shipping">',
        '<div class="ui-pdp-shipping"><span>' + label + "</span>",
      ),
    )
    .join("")
  readPage.mockResolvedValueOnce(publicResponse(html))
  sendMessage.mockResolvedValueOnce(catalog)
  await widgets.seeOffers.onclick?.()
  expect(
    widgets.offerRows.children.map(
      (r) => r.children[3].children[0]?.textContent ?? r.children[3].textContent,
    ),
  ).toEqual(["Flex", "Agência", "—", "—"])
})

it("filtra logística, estado e loja, destaca a liderança e mostra só colunas com dados", async () => {
  const { widgets, sendMessage, readPage, text } = calculator("Ferro", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  readPage.mockResolvedValueOnce(
    publicResponse(publicCard("MLB3", "/loja/azul", "299", "99", true)),
  )
  sendMessage.mockResolvedValueOnce({
    ...catalog,
    restricted: false,
    partial: false,
    winnerId: "MLB3",
    historyTicket: "abc",
    offers: [
      {
        itemId: "MLB2",
        sellerId: "55",
        nickname: "Loja",
        city: "Curitiba",
        state: "PR",
        price: 280,
        stock: "1–50",
        logistics: "xd_drop_off",
        flexActive: true,
        plan: "gold_special",
        medal: "platinum",
        reputation: "5_green",
      },
      {
        itemId: "MLB3",
        sellerId: "56",
        nickname: "Azul",
        city: "Santos",
        state: "SP",
        price: 304,
        plan: "gold_pro",
        winner: true,
        sharedWinner: true,
        stock: "0",
        sold: 0,
        logistics: "cross_docking",
      },
      {
        itemId: "MLB4",
        sellerId: "55",
        nickname: "Loja",
        state: "PR",
        price: 299,
        flexActive: true,
      },
    ],
  })
  sendMessage.mockResolvedValueOnce({
    ok: true,
    history: [
      { itemId: "MLB3", at: Date.now(), price: 304, winner: true },
      { itemId: "MLB3", at: Date.now() - 60000, price: 310 },
    ],
  })
  await widgets.seeOffers.onclick?.()
  const calls = sendMessage.mock.calls.map(([x]) => x)
  expect(calls.find((x) => x.type === "BRANCH_CATALOG")?.params.candidate_ids).toBe("MLB3")
  expect(calls.at(-1)?.type).toBe("BRANCH_CATALOG_HISTORY")
  expect(widgets.offerHistoryToggle.hidden).toBe(false)
  widgets.offerHistoryToggle.onclick?.()
  expect(widgets.offerHistory.hidden).toBe(false)
  expect(widgets.offerHistoryList.children).toHaveLength(2)
  const [winner, second, third] = widgets.offerRows.children.map((r) => r.children)
  expect(winner[0].children.map((e) => e.textContent)).toContain("Liderança compartilhada")
  expect(winner[1].textContent).toContain("304,00")
  expect(winner[1].children).toHaveLength(0)
  expect(winner[3].children[0].textContent).toBe("Coleta")
  expect(winner[4].textContent).toBe("0")
  expect(winner[5].textContent).toBe("0")
  expect(winner[6].children[0].textContent).toBe("Premium")
  expect(second[0].children.map((e) => e.textContent)).toEqual([
    "Reputação verde",
    "MercadoLíder Platinum",
    "Curitiba, PR",
  ])
  expect(second[3].children[0].textContent).toBe("Agência")
  expect(second[4].textContent).toBe("1–50")
  expect(second[5].textContent).toBe("—")
  expect(second[6].children[0].textContent).toBe("Clássico")
  expect(third[3].children[0].textContent).toBe("Flex")
  expect(widgets.colSold.hidden).toBe(false)
  widgets.bySeller.value = "55"
  widgets.bySeller.onchange?.()
  expect(widgets.offerRows.children).toHaveLength(2)
  widgets.byMode.value = "self_service"
  widgets.byMode.onchange?.()
  expect(text("offerStatus")).toContain("1 de 3")
  widgets.byState.value = "SP"
  widgets.byState.onchange?.()
  expect(widgets.offerEmpty.hidden).toBe(false)
  widgets.clearFilters.onclick?.()
  expect(widgets.offerRows.children).toHaveLength(3)
  sendMessage.mockResolvedValueOnce({ ok: true, history: [] })
  await widgets.clearHistory.onclick?.()
  expect(text("offerHistoryList")).toBe("Histórico apagado.")
})
it("mostra ofertas públicas enquanto aguarda a confirmação e descarta linhas se a empresa muda", async () => {
  const { widgets, sendMessage, readPage, text } = calculator("Produto", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  readPage.mockResolvedValueOnce(publicResponse(publicCard("MLB8", "/loja/a", "219")))
  sendMessage.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300))
    return { ...catalog, organizationId: "other" }
  })
  const ready = widgets.seeOffers.onclick?.()
  await vi.advanceTimersByTimeAsync(5)
  expect(text("offerStatus")).toContain("Atualizando")
  expect(widgets.colSold.hidden).toBe(true)
  expect(widgets.colPlan.hidden).toBe(true)
  expect(widgets.colStock.hidden).toBe(true)
  expect(widgets.offerRows.children).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(320)
  await ready
  expect(widgets.offerTable.hidden).toBe(true)
  expect(widgets.offerRows.children).toHaveLength(0)
})
it("usa disponibilidade estruturada apenas na oferta correspondente e rejeita a coroa com vendedor errado", async () => {
  const { widgets, readPage, sendMessage } = calculator("Produto", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  const linked = {
    "@type": "Offer",
    price: 220,
    priceCurrency: "BRL",
    url: "https://www.mercadolivre.com.br/p/MLB68773047?item_id=MLB8",
    availability: "https://schema.org/InStock",
  }
  const html =
    publicCard("MLB8", "https://lista.mercadolivre.com.br/_CustId_133", "220") +
    publicCard("MLB9", "/loja/b", "300") +
    '<script type="application/ld+json">' +
    JSON.stringify({
      "@type": "Product",
      offers: [linked, { ...linked, url: linked.url.replace("MLB8", "MLB9"), price: 299 }],
    }) +
    "</script>"
  readPage.mockResolvedValueOnce(publicResponse(html))
  sendMessage.mockResolvedValueOnce({
    ...catalog,
    winnerDetails: { itemId: "MLB8", sellerId: "999", price: 220, currency: "BRL" },
  })
  await widgets.seeOffers.onclick?.()
  const rows = widgets.offerRows.children
  expect(rows[0].children[0].children.map((e) => e.textContent)).not.toContain("Oferta vencedora")
  expect(rows[0].children[4].textContent).toBe("Disponível")
  expect(rows[1].children[4].textContent).toBe("—")
})

describe("Conferência local das ofertas por quantidade no ZIP", () => {
  const store = "https://www.mercadolivre.com.br/loja/"
  const url = "https://www.mercadolivre.com.br/produto/p/MLB68773047"
  const sellers = [
    ["MLB1", "arno", "269"],
    ["MLB2", "casas", "290"],
    ["MLB3", "casas", "290"],
    ["MLB4", "bazahome", "345"],
  ]
  async function start(offers: Record<string, unknown>[] = []) {
    const api = calculator("Ferro", 410, () => ({}))
    const { widgets: w, readPage, sendMessage } = api
    await vi.advanceTimersByTimeAsync(25)
    const html = sellers.map(([id, name, price]) => publicCard(id, store + name, price)).join("")
    readPage.mockResolvedValueOnce(publicResponse(html))
    sendMessage.mockResolvedValueOnce({ ...catalog, offers })
    await w.seeOffers.onclick?.()
    expect(w.stockToggle.hidden).toBe(false)
    expect(w.stockCheck.hidden).toBe(true)
    w.stockToggle.onclick?.()
    const stock = () => w.offerRows.children.map((r) => r.children[4].textContent)
    const open = (n: number) => {
      w.stockQty.value = String(n)
      w.stockQty.oninput?.()
      expect(w.stockOpen.href).toBe(url + "/s?quantity=" + n)
      w.stockOpen.onclick?.()
      expect(w.colCheck.hidden).toBe(false)
    }
    const button = (row: number, yes: boolean) =>
      w.offerRows.children[row].children[7].children[yes ? 1 : 2] as Field
    const paste = (qty: number, links: string, product = url) => {
      const clipboardData = {
        getData: (type: string) =>
          type === "text/plain"
            ? "Quantidade:\n" + qty + " unidades\nPreço"
            : '<a href="' + product + '/">Ferro</a>' + links,
      }
      w.offers.onpaste?.({ clipboardData, preventDefault: vi.fn() })
    }
    const link = (i: number) =>
      '<a href="' + store + sellers[i][1] + "?item_id=" + sellers[i][0] + '">Loja</a>'
    return {
      ...api,
      w,
      html,
      stock,
      open,
      button,
      paste,
      link,
      save: () => w.stockSave.onclick?.(),
    }
  }
  it("confirma cortes de compra sem alterar frete, conta ou histórico e apaga ao fechar", async () => {
    const { w, open, button, save, stock, sendMessage, readPage, html, text } = await start()
    const count = sendMessage.mock.calls.length
    const shipping = text("freight")
    expect(w.stockOpen.href).toBe(url + "/s?quantity=5")
    open(4)
    button(3, true).onclick?.()
    save()
    expect(stock()[3]).toBe("≥ 4")
    open(5)
    button(3, false).onclick?.()
    save()
    expect(stock()[3]).toBe("≈ 4")
    open(19)
    button(0, false).onclick?.()
    save()
    expect(stock()[0]).toBe("—")
    open(18)
    button(0, true).onclick?.()
    save()
    open(100)
    button(1, true).onclick?.()
    button(2, true).onclick?.()
    save()
    expect(stock()).toEqual(["≈ 18", "≥ 100", "≥ 100", "≈ 4"])
    expect(text("freight")).toBe(shipping)
    expect(sendMessage).toHaveBeenCalledTimes(count)
    expect(readPage).toHaveBeenCalledTimes(1)
    w.stockToggle.onclick?.()
    expect(w.stockCheck.hidden).toBe(true)
    expect(stock()[3]).toBe("≈ 4")
    w.closeOffers.onclick?.()
    readPage.mockResolvedValueOnce(publicResponse(html))
    sendMessage.mockResolvedValueOnce(catalog)
    await w.seeOffers.onclick?.()
    expect(w.colStock.hidden).toBe(true)
    expect(w.stockCheck.hidden).toBe(true)
  })
  it("separa anúncios iguais e não marca como ausente quem faltou na cópia parcial", async () => {
    const { w, open, stock, paste, button, link, save, text } = await start()
    open(4)
    paste(4, link(1) + link(3))
    expect(text("stockSave")).toBe("Confirmar (2)")
    expect(button(1, true).attributes["aria-pressed"]).toBe("true")
    expect(button(2, true).attributes["aria-pressed"]).toBe("false")
    save()
    open(5)
    paste(5, link(2))
    save()
    expect(stock()).toEqual(["—", "≥ 4", "≥ 5", "≥ 4"])
    open(5)
    paste(5, link(2))
    w.stockRest.onclick?.()
    save()
    expect(stock()).toEqual(["—", "≈ 4", "≥ 5", "≈ 4"])
    w.stockUndo.onclick?.()
    expect(stock()).toEqual(["—", "≥ 4", "≥ 5", "≥ 4"])
    w.stockReset.onclick?.()
    expect(w.colStock.hidden).toBe(true)
  })
  it("rejeita quantidade incorreta, domínio alheio, loja trocada e produto diferente", async () => {
    const { w, open, stock, paste, link, save } = await start()
    open(5)
    paste(6, link(0))
    paste(5, link(3), url + "9")
    paste(5, link(3).replace("www.mercadolivre.com.br", "invalido.example"))
    paste(5, link(3).replace("bazahome", "casas"))
    paste(5, link(3).replace("MLB4", "MLB4&item_id=MLB1"))
    expect(w.stockSave.disabled).toBe(true)
    save()
    expect(stock()).toEqual(["—", "—", "—", "—"])
    for (const qty of ["0", "-1", "101", "2.3", "4e1", ""]) {
      w.stockQty.value = qty
      w.stockQty.oninput?.()
      expect(w.stockOpen.hidden).toBe(true)
    }
  })
  it("protege o estoque confirmado, separa a quantidade da vencedora e sinaliza contraditórios", async () => {
    const { w, open, button, stock, save } = await start([
      {
        itemId: "MLB1",
        price: 269,
        sellerId: "1",
        reportedQuantity: 18,
        winner: true,
        stock: "1–50",
      },
      { itemId: "MLB2", price: 290, sellerId: "2", stock: "0" },
      { itemId: "MLB3", price: 290, sellerId: "2", reportedQuantity: 15, winner: false },
    ])
    expect(stock()).toEqual(["≈ 18", "0", "—", "—"])
    open(3)
    expect(w.offerRows.children[1].children[7].children).toHaveLength(0)
    button(3, false).onclick?.()
    save()
    open(4)
    button(3, true).onclick?.()
    save()
    expect(stock()[3]).toBe("Rever")
    w.stockUndo.onclick?.()
    expect(stock()[3]).toBe("—")
    open(2)
    button(3, true).onclick?.()
    save()
    expect(stock()[3]).toBe("≈ 2")
  })
  it("converge para todos os 100 limites simulados usando as sugestões sem tráfego adicional", async () => {
    const { w, stock, button, save, readPage, sendMessage } = await start()
    const messages = sendMessage.mock.calls.length
    for (let limit = 1; limit <= 100; limit++) {
      w.stockReset.onclick?.()
      const expected = limit === 100 ? "≥ 100" : "≈ " + limit
      const visited = new Set<number>()
      for (let n = 0; n < 12 && stock()[3] !== expected; n++) {
        const q = Number(w.stockQty.value)
        expect(visited.has(q)).toBe(false)
        expect(q).toBeGreaterThanOrEqual(1)
        expect(q).toBeLessThanOrEqual(100)
        visited.add(q)
        w.stockOpen.onclick?.()
        button(3, q <= limit).onclick?.()
        save()
      }
      expect(stock()[3]).toBe(expected)
    }
    expect(readPage).toHaveBeenCalledTimes(1)
    expect(sendMessage).toHaveBeenCalledTimes(messages)
  })
  it("descarta a marcação se a quantidade muda antes da confirmação", async () => {
    const { w, open, button, save, stock } = await start()
    open(10)
    button(0, true).onclick?.()
    w.stockQty.value = "12"
    w.stockQty.oninput?.()
    save()
    expect(w.stockSave.disabled).toBe(true)
    expect(stock()[0]).toBe("—")
    expect(w.colCheck.hidden).toBe(true)
  })
})
