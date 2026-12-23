import { readFileSync } from "node:fs"
import { createContext, runInContext } from "node:vm"
import { afterEach, expect, it, vi } from "vitest"

const source = readFileSync("extensions/branch-hunter/src/purchase-limits.js", "utf8")
const origin = "https://www.mercadolivre.com.br"
afterEach(() => vi.useRealTimers())

// Reproduce the dialog immediately after loading its initial one-unit page.
// The clock covers both the scheduler and the simulated response latency.
async function simulate(
  limits: number[],
  options: {
    delay?: number
    delivery?: number[]
    minimum?: number
    otherDenied?: boolean
  } = {},
) {
  vi.useFakeTimers()
  const started = Date.now()
  const requests: number[] = []
  const times: number[] = []
  let inflight = 0,
    peak = 0,
    q = 1
  const rows = limits.map((_, i) => ({
    itemId: "MLB" + (i + 1),
    store: "store" + i,
    price: 120,
    canBuy: true,
    publicUnits: { low: options.minimum ?? 1 },
  }))
  const cards = () =>
    new Map(
      rows
        .filter((_, i) => limits[i] >= q)
        .map((row) => {
          const index = rows.indexOf(row)
          const deliveryBlocked = q > (options.delivery?.[index] ?? 100)
          return [row.itemId, { ...row, deliveryBlocked, canBuy: !deliveryBlocked }]
        }),
    )
  const doc = {
    querySelector: () => null,
    querySelectorAll: (s: string) => {
      if (s === ".ui-pdp-s-table__row") return [...cards().values()]
      if (s.includes("[role='alert']"))
        return [{ closest: () => null, textContent: "Não há ofertas para essa quantidade" }]
      return []
    },
  }
  const env = createContext({
    AbortController,
    AbortSignal,
    Date,
    URL,
    clearTimeout,
    setTimeout,
    BranchOfferStock: { describe: () => ({ style: "stockMuted" }), selection: () => q },
    document: { hidden: false, createElement: () => ({ content: doc }) },
    location: { origin, href: origin + "/p/MLB123" },
    fetch: async (url: string) => {
      peak = Math.max(peak, ++inflight)
      times.push(Date.now() - started)
      q = Number(new URL(url).searchParams.get("quantity"))
      requests.push(q)
      await new Promise((resolve) => setTimeout(resolve, options.delay ?? 600))
      inflight--
      return {
        url,
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "text/html" }),
        text: async () => "html",
      }
    },
  })
  runInContext(source, env)
  let status = ""
  const compare = env.BranchPurchaseLimits.create({
    base: { quantity: 1, cards: cards(), variant: "", destination: "", path: "/p/MLB123/s" },
    rows,
    product: "MLB123",
    readPublic: cards,
    signal: new AbortController().signal,
    valid: () => true,
    update: (note: string) => {
      status = note
    },
  })
  if (options.otherDenied)
    setTimeout(
      () => env.BranchPurchaseLimits.pauseOnDenial(new Response(null, { status: 429 })),
      2000,
    )
  const done = compare.run().then(() => Date.now() - started)
  await vi.advanceTimersByTimeAsync(46000)
  const elapsed = await done
  expect(peak).toBe(1)
  expect(times.every((time, i) => time - (times[i - 1] ?? 0) >= 1250)).toBe(true)
  expect(requests.length).toBeLessThanOrEqual(18)
  expect(new Set(requests).size).toBe(requests.length)
  const observed = rows.map((row) => {
    const result = compare.describe(row, { value: "1", style: "stockMuted" })
    return [Number(result.value.match(/\d+/)?.[0]), result.style === "stockChecked"]
  })
  return { requests, elapsed, observed, status }
}

it("mantém as dez leituras em uma lista parcial sem somar a latência às pausas", async () => {
  const report = await simulate([100, 24, 100, 100, 10, 10, 14, 100, 2, 2], {
    delivery: [1, 100, 32, 32, 100, 100, 100, 3],
  })
  expect(report.observed).toEqual([
    [1, false],
    [24, true],
    [32, false],
    [32, false],
    [10, true],
    [10, true],
    [14, true],
    [3, false],
    [2, true],
    [2, true],
  ])
  expect(report.requests.length).toBeLessThanOrEqual(17)
  expect(report.elapsed).toBeLessThanOrEqual(21850)
})
it("confere a unidade seguinte ao mínimo sem registrar limite quando a entrega falha", async () => {
  const report = await simulate([100, 100], { delivery: [32, 32] })
  expect(report.requests).toEqual([2, 4, 8, 16, 32, 100, 33])
  expect(report.observed).toEqual([
    [32, false],
    [32, false],
  ])
  expect(report.status).toContain("entrega limitada")
})
it("verifica o mínimo publicado e não sobrepõe consultas lentas", async () => {
  const report = await simulate([18], { minimum: 10, delay: 1800 })
  expect(report.requests[0]).toBe(10)
  expect(report.requests).toEqual(expect.arrayContaining([18, 19]))
  expect(report.observed).toEqual([[18, true]])
})
it("respeita uma pausa solicitada por outra consulta no intervalo entre duas páginas", async () => {
  const report = await simulate([20], { otherDenied: true })
  expect(report.requests).toEqual([2])
  expect(report.status).toContain("pausada")
})
