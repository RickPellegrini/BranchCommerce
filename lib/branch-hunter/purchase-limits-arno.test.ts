import { readFileSync } from "node:fs"
import { createContext, runInContext } from "node:vm"
import { JSDOM } from "jsdom"
import { afterEach, expect, it, vi } from "vitest"

const scripts = ["offer-stock", "purchase-limits"].map((file) =>
  readFileSync(`extensions/branch-hunter/src/${file}.js`, "utf8"),
)
const origin = "https://www.mercadolivre.com.br"
afterEach(() => vi.useRealTimers())

// Twelve offers on two pages. Only the initial ten participate in the
// comparison, even when another seller appears at a higher quantity.
function open(
  options: {
    unchanged?: boolean
    partial?: number
    delivery?: number
    report?: number
    changedSeller?: boolean
    other?: number
    count?: number
    availability?: (index: number, quantity: number) => "missing" | "stock" | "delivery" | undefined
    confirmed?: string
    hidden?: boolean
  } = {},
) {
  vi.useFakeTimers()
  let quantity = 1
  let note = ""
  const calls: number[] = []
  const limits = [5, options.count ?? 92, options.other ?? 100, 100, 10, 10, 14, 3, 2, 2, 2, 4]
  const rows = limits.map((_, i) => ({
    itemId: "MLB" + (1000 + i),
    price: i === 1 ? 269.99 : 290,
    sellerId: String(i + 1),
    store: "shop" + i,
    publicUnits: { low: 1, high: null },
    stock: i === 1 ? options.confirmed : undefined,
    canBuy: true,
  }))
  const main = { id: rows[1].itemId, store: rows[1].store, value: { low: 50, high: null } }
  function cards() {
    const result = new Map()
    for (const [i, row] of rows.entries()) {
      if (!options.unchanged && (limits[i] < quantity || result.size >= 10)) continue
      const refusal = options.availability?.(i, quantity)
      if (refusal === "missing") continue
      const denied = refusal === "delivery" || (i === 1 && quantity > (options.delivery ?? 100))
      const count = i === 1 && quantity === 2 ? options.report : null
      result.set(row.itemId, {
        ...row,
        sellerId: count && options.changedSeller ? "999" : row.sellerId,
        publicUnits: count ? { low: count, high: count } : { low: quantity, high: null },
        deliveryBlocked: denied,
        refusal,
        canBuy: !denied && !refusal,
      })
    }
    return result
  }
  const page = {
    querySelector: (s: string) =>
      quantity === options.partial && s.includes(".andes-pagination") ? {} : null,
    querySelectorAll: (s: string) => (s === ".ui-pdp-s-table__row" ? [...cards().values()] : []),
  }
  const document = Object.assign(new EventTarget(), {
    hidden: !!options.hidden,
    createElement: () => ({ content: page }),
  })
  const location = { origin, href: origin + "/p/MLB68773047" }
  const context = createContext({
    document,
    location,
    AbortController,
    AbortSignal,
    clearTimeout,
    setTimeout,
    Date,
    URL,
    fetch: async (url: string) => {
      expect(document.hidden).toBe(false)
      quantity = Number(new URL(url).searchParams.get("quantity"))
      calls.push(quantity)
      await new Promise((resolve) => setTimeout(resolve, 200))
      return {
        url,
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "text/html" }),
        text: async () => "<html></html>",
      }
    },
  })
  for (const script of scripts) runInContext(script, context)
  const stock = context.BranchOfferStock
  stock.selection = () => quantity
  const signal = new AbortController()
  const comparison = context.BranchPurchaseLimits.create({
    base: { quantity: 1, cards: cards(), variant: "", destination: "", path: "/p/MLB68773047/s" },
    rows,
    main,
    product: "MLB68773047",
    valid: () => true,
    signal: signal.signal,
    readPublic: cards,
    update: (message: string) => {
      note = message
    },
  })
  const done = comparison.run()
  return {
    calls,
    location,
    signal,
    note: () => note,
    read: (i = 1) => comparison.describe(rows[i], stock.describe(rows[i], main)),
    hide(hidden: boolean) {
      document.hidden = hidden
      document.dispatchEvent(new Event("visibilitychange"))
    },
    async finish() {
      await vi.advanceTimersByTimeAsync(181_000)
      await done
      expect(calls.length).toBeLessThanOrEqual(99)
      expect(calls).toEqual(Array.from({ length: calls.length }, (_, i) => i + 2))
    },
  }
}

it.each([3900, 4100])(
  "retoma o grupo da Arno após ocultar a aba em %i ms, inclusive durante uma resposta",
  async (at) => {
    const view = open()
    await vi.advanceTimersByTimeAsync(at)
    expect(view.read().value).toBe("≥ 50")
    view.hide(true)
    const before = [...view.calls]
    await vi.advanceTimersByTimeAsync(5500)
    expect(view.calls).toEqual(before)
    expect(view.note()).toContain("pausada")
    view.hide(false)
    await view.finish()
    expect(view.calls.at(-1)).toBe(100)
    expect(view.read()).toMatchObject({ value: "92", style: "stockChecked" })
    expect(view.read().hint).toContain("ausente com 93")
    expect(Array.from({ length: 12 }, (_, i) => view.read(i).value)).toEqual([
      "5",
      "92",
      "≥ 1",
      "≥ 1",
      "10",
      "10",
      "14",
      "3",
      "2",
      "2",
      "≥ 1",
      "≥ 1",
    ])
  },
)

it.each(["troca", "fechamento", "prazo"])(
  "não consulta depois de %s durante a pausa",
  async (which) => {
    const view = open({ hidden: true })
    await vi.advanceTimersByTimeAsync(2000)
    if (which === "troca") view.location.href += "?attributes=VOLTAGE:220V"
    if (which === "fechamento") view.signal.abort()
    if (which === "prazo") await vi.advanceTimersByTimeAsync(180_000)
    view.hide(false)
    await view.finish()
    expect(view.calls).toEqual([])
    if (which === "prazo") expect(view.note()).toContain("Tempo esgotado")
  },
)

it.each([{ partial: 93 }, { count: 100, delivery: 92 }])(
  "não infere um teto a partir de paginação ou restrição de entrega %o",
  async (options) => {
    const view = open(options)
    await view.finish()
    expect(view.read().style).toBe(options.delivery ? "purchaseCeiling" : "stockLower")
    expect(view.read().value).toBe(options.delivery ? "92" : "≥ 50")
  },
)
it("reaproveita a contagem explícita da mesma loja sem confundir o filtro de quantidade com estoque", async () => {
  for (const changedSeller of [true, false]) {
    const view = open({ report: 92, changedSeller })
    await vi.advanceTimersByTimeAsync(1550)
    expect(view.read().value).toBe(changedSeller ? "≥ 50" : "92")
    expect(view.read().units).toBe(changedSeller ? undefined : 92)
    view.signal.abort()
    await view.finish()
  }
})
it("preserva o estoque confirmado da conta mesmo com quantidade diferente no catálogo", async () => {
  const view = open({ confirmed: "61", report: 92 })
  await view.finish()
  expect(view.read()).toMatchObject({ value: "61", style: "stockExact" })
})

it("fecha cada loja assim que a quantidade seguinte é confirmada, sem esperar a última", async () => {
  const view = open({ other: 41 })
  await vi.advanceTimersByTimeAsync(40 * 1250 + 200)
  expect(view.read(2).value).toBe("≥ 1")
  expect(view.read().value).toBe("≥ 50")
  await vi.advanceTimersByTimeAsync(1250)
  expect(view.read(2)).toMatchObject({ value: "41", style: "stockChecked" })
  await vi.advanceTimersByTimeAsync(50 * 1250)
  expect(view.read().value).toBe("≥ 50")
  await vi.advanceTimersByTimeAsync(1250)
  expect(view.read()).toMatchObject({ value: "92", style: "stockChecked" })
  await view.finish()
  expect(view.read(2)).toMatchObject({ value: "41", style: "stockChecked" })
  expect(view.read(3)).toMatchObject({ value: "≥ 1", style: "stockMuted" })
})

it("mantém a Arno em 51 e retoma as outras ofertas até 100 após uma lista parcial em 52", async () => {
  const view = open({
    count: 100,
    partial: 52,
    availability: (index, q) => {
      if (index === 1 && q >= 52) return "stock"
      if (index === 2 && q === 52) return "missing"
      if (index === 2 && q >= 78) return "stock"
      if (index === 3 && q === 52) return "delivery"
      if (index === 3 && q === 100) return "stock"
    },
  })
  await vi.advanceTimersByTimeAsync(51 * 1250 + 200)
  expect(view.calls.at(-1)).toBe(52)
  expect(view.read()).toMatchObject({ style: "stockChecked", units: 51 })
  expect(view.read(2).units).toBeUndefined()
  expect(view.read(3).units).toBeUndefined()
  await view.finish()
  expect(view.calls.at(-1)).toBe(100)
  expect(view.read()).toMatchObject({ style: "stockChecked", units: 51 })
  expect(view.read(2)).toMatchObject({ style: "stockChecked", units: 77 })
  expect(view.read(3)).toMatchObject({ style: "stockChecked", units: 99 })
  expect(view.read(4)).toMatchObject({ style: "stockChecked", units: 10 })
})

it("chega a 100 sem replicar as 51 unidades da Arno nas ofertas com entrega bloqueada", async () => {
  const view = open({
    count: 100,
    availability: (index, q) => {
      if (index === 1 && q >= 52) return "stock"
      if ((index === 2 || index === 3) && q > 1) return "delivery"
    },
  })
  await view.finish()
  expect(view.calls.at(-1)).toBe(100)
  expect(view.read()).toMatchObject({ style: "stockChecked", units: 51 })
  for (const index of [2, 3]) {
    expect(view.read(index).units).toBeUndefined()
    expect(view.read(index).style).not.toBe("stockChecked")
  }
})

it("Arno com 12 ofertas inalteradas no teste 97 não replica 96 nem 100 nas linhas", async () => {
  const v = open({ unchanged: true })
  await vi.advanceTimersByTimeAsync(95 * 1250 + 200)
  expect(v.calls.at(-1)).toBe(96)
  const prices = () => Array.from({ length: 12 }, (_, i) => v.read(i).value)
  const original = Array.from({ length: 12 }, (_, i) => (i === 1 ? "≥ 50" : "≥ 1"))
  expect(prices()).toEqual(original)
  await v.finish()
  expect(v.calls.at(-1)).toBe(100)
  expect(prices()).toEqual(original)
})

// Exercise the actual dialog as well as the quantity engine. The same seller
// cards remain visible with a stock refusal, even after they stop accepting orders.
it.each([
  { product: "MLB68773047", name: "Ferro", initial: [4, 1], changed: [2, 5] },
  { product: "MLB28257443", name: "Etiquetas", initial: [2, 6], changed: [1, 3] },
])(
  "refaz a consulta de $name desde 1 ao reabrir e encerra cada oferta separadamente",
  async ({ product, name, initial, changed }) => {
    vi.useFakeTimers()
    const options = name === "Ferro" ? "COLOR:Azul e Preto,VOLTAGE:127V" : null
    const current = new URL(origin + "/p/" + product)
    if (options) current.searchParams.set("attributes", options)
    current.searchParams.set("tracking_id", "nao-compartilhar")
    const { window } = new JSDOM("", { url: current.href, pretendToBeVisual: true })
    const received = new Set<string | null>()
    const { document, location } = window
    const requests: number[] = []
    const timestamps: number[] = []
    const modes: (RequestCache | undefined)[] = []
    let limits = initial
    const context = createContext({
      document,
      location,
      AbortController,
      AbortSignal,
      clearTimeout,
      setTimeout,
      Date,
      URL,
      fetch: async (url: string, init: RequestInit) => {
        const params = new URL(url).searchParams
        received.add(params.get("attributes"))
        expect(params.has("tracking_id")).toBe(false)
        const q = Number(params.get("quantity"))
        requests.push(q)
        modes.push(init.cache)
        timestamps.push(Date.now())
        const selector = options
          ? `<a href="/ferro/p/${product}/?attributes=${encodeURIComponent(options)}"><h1 class="ui-pdp-title">Ferro</h1></a><button id="quantity-selector" class="andes-button ui-pdp-buybox__quantity__trigger" role="combobox" aria-label="Quantidade: ${q} unidades"><span>Quantidade:</span><span>${q} unidades</span></button>`
          : `<span class="ui-pdp-buybox__quantity__trigger" role="combobox">Quantidade: ${q} unidades</span>`
        const cards = limits
          .map(
            (limit, i) => `
        <div class="ui-pdp-s-table__row">
          <div class="ui-pdp-s-table__seller"><a class="ui-pdp-seller__link" href="/loja/loja-${i}?item_id=MLB30${i}">Loja ${i}</a></div>
          <div class="ui-pdp-price__second-line"><span class="andes-money-amount"><span class="andes-money-amount__currency-symbol">R$</span><span class="andes-money-amount__fraction">${200 + i}</span></span></div>
          ${q > limit ? "<p>Estoque indisponível</p>" : ""}
          <button class="ui-pdp-action--primary" ${q > limit ? "disabled" : ""}>Comprar agora</button>
        </div>`,
          )
          .join("")
        return {
          url,
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "text/html" }),
          text: async () => selector + cards,
        }
      },
    })
    for (const script of scripts) runInContext(script, context)
    for (const file of ["offer-logistics", "catalog-offers"])
      runInContext(readFileSync(`extensions/branch-hunter/src/${file}.js`, "utf8"), context)
    const catalog = context.BranchCatalog
    document.body.innerHTML = catalog.button + catalog.dialog
    const $ = (id: string) => document.getElementById(id)!
    const modal = $("offers") as HTMLDialogElement
    modal.showModal = () => {
      modal.open = true
    }
    modal.close = () => {
      modal.open = false
    }
    catalog.bind({
      $,
      alive: () => true,
      company: () => "org",
      money: String,
      read: () => ({ product_id: product }),
      request: async () => ({
        ok: true,
        organizationId: "org",
        productId: product,
        productName: name,
        offers: [],
        canCheckPurchaseLimits: true,
        canCheckOfferShipping: false,
      }),
    })
    const values = () =>
      Array.from(document.querySelectorAll("#offerRows .stockData .units"), (el) => el.textContent)
    for (const stock of [initial, changed]) {
      limits = stock
      requests.length = 0
      $("seeOffers").click()
      // The regular minimum spacing still applies across openings.
      await vi.advanceTimersByTimeAsync(stock === initial ? 10 : 1200)
      expect(requests).toEqual([1])
      expect(values()).toEqual(["—", "—"])
      const max = Math.max(...stock)
      await vi.advanceTimersByTimeAsync(1250 * max + 100)
      expect(requests).toEqual(Array.from({ length: max + 1 }, (_, i) => i + 1))
      expect(values()).toEqual(stock.map(String))
      expect($("colStock").getAttribute("aria-busy")).toBe("true")
      await vi.advanceTimersByTimeAsync((99 - max) * 1250)
      expect(requests).toEqual(Array.from({ length: 100 }, (_, i) => i + 1))
      expect(values()).toEqual(stock.map(String))
      expect($("offerTime").textContent).toContain("1 a 100")
      expect($("colStock").getAttribute("aria-busy")).toBe("false")
      $("closeOffers").click()
    }
    expect(timestamps.slice(1).every((time, i) => time - timestamps[i] >= 1250)).toBe(true)
    expect(received).toEqual(new Set([options]))
    expect(new Set(modes)).toEqual(new Set(["no-store"]))
    window.close()
  },
)
