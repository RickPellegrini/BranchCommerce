import { readFileSync } from "node:fs"
import { createContext, runInContext } from "node:vm"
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
      const denied = i === 1 && quantity > (options.delivery ?? 100)
      const count = i === 1 && quantity === 2 ? options.report : null
      result.set(row.itemId, {
        ...row,
        sellerId: count && options.changedSeller ? "999" : row.sellerId,
        publicUnits: count ? { low: count, high: count } : { low: quantity, high: null },
        deliveryBlocked: denied,
        canBuy: !denied,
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
    expect(view.read().value).toBe(changedSeller ? "≥ 50" : "≈ 92")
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
