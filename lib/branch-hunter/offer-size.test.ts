import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { afterEach, expect, it, vi } from "vitest"

const source = readFileSync("extensions/branch-hunter/src/offer-page.js", "utf8")
const link = "https://www.mercadolivre.com.br/p/MLB68773047/"
const encode = (text: string) => new TextEncoder().encode(text)

afterEach(() => vi.useRealTimers())

function stream(chunks: Uint8Array[], headers: Record<string, string> = {}, pending = false) {
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      if (!pending) controller.close()
    },
    cancel,
  })
  const response = new Response(body, { headers: { "content-type": "text/html", ...headers } })
  return { response, cancel }
}

function scan(count: number, next: (index: number) => Response, challenge = false) {
  vi.useFakeTimers()
  const controller = new AbortController()
  const parsed: string[] = []
  const times: number[] = []
  const trace = vi.fn()
  const start = Date.now()
  const rows = Array.from({ length: count }, (_, i) => ({
    itemId: "MLB" + (i + 1),
    price: 50,
    store: "loja",
    canBuy: true,
  }))
  const page = runInNewContext(source + "\n;BranchOfferPage", {
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    AbortSignal: {
      any: (signals: AbortSignal[]) => AbortSignal.any(signals),
      timeout(ms: number) {
        const timer = new AbortController()
        setTimeout(() => timer.abort(new DOMException("Tempo esgotado", "TimeoutError")), ms)
        return timer.signal
      },
    },
    AbortController,
    TextDecoder,
    location: new URL(link),
    document: {
      hidden: false,
      createElement: () => ({
        content: { querySelector: () => null, querySelectorAll: () => [] },
        set innerHTML(html: string) {
          parsed.push(html.slice(-16))
        },
      }),
    },
    BranchPurchaseLimits: {
      blocked: () => false,
      pauseOnDenial: (response: Response) => [403, 429].includes(response.status),
      challenge: () => challenge,
    },
    fetch: async (url: string) => {
      times.push(Date.now() - start)
      return Object.defineProperty(next(times.length - 1), "url", { value: url })
    },
  })
  const task = page.scan({
    base: { link, quantity: 1, cards: new Map(rows.map((row) => [row.itemId, row])) },
    rows,
    signal: controller.signal,
    valid: () => true,
    needed: () => true,
    busy: vi.fn(),
    checked: vi.fn(),
    read: vi.fn(),
    apply: vi.fn(),
    trace,
  })
  async function finish() {
    await vi.advanceTimersByTimeAsync(31_000)
    await task
  }
  return { finish, parsed, times, trace, controller }
}

it("lê dez ofertas de 1,6 MB sem aumentar o teto de chamadas ou reduzir o intervalo", async () => {
  const chunk = new Uint8Array(1_600_000)
  const run = scan(11, () => stream([chunk]).response)
  await run.finish()
  expect(run.times).toEqual(Array.from({ length: 10 }, (_, i) => (i + 1) * 1350))
  expect(run.parsed).toHaveLength(10)
  expect(run.trace).toHaveBeenCalledWith("MLB9", "page_read")
  expect(run.trace).toHaveBeenCalledWith("MLB11", "page_cap")
})

it("cancela a página grande, mesmo com compressão, e decodifica UTF-8 dividido na próxima", async () => {
  const big = stream(
    [encode("á".repeat(2_000_000)), encode("x")],
    { "content-encoding": "gzip", "content-length": "1000" },
    true,
  )
  const text = encode("São")
  const run = scan(2, (i) =>
    i ? stream([text.slice(0, 2), text.slice(2)]).response : big.response,
  )
  await run.finish()
  expect(big.cancel).toHaveBeenCalledOnce()
  expect(run.trace).toHaveBeenCalledWith("MLB1", "page_size_single")
  expect(run.trace).not.toHaveBeenCalledWith(null, "page_size_single")
  expect(run.parsed).toEqual(["São"])
})

it("descarta o documento grande declarado sem aguardar o corpo", async () => {
  const big = stream([], { "content-length": "4000001" }, true)
  const run = scan(2, (i) => (i ? stream([encode("ok")]).response : big.response))
  await run.finish()
  expect(big.cancel).toHaveBeenCalledOnce()
  expect(run.trace).toHaveBeenCalledWith("MLB1", "page_size_single")
  expect(run.parsed).toEqual(["ok"])
})

it("encerra ao gastar exatamente 24 MB sem solicitar outra página", async () => {
  const chunk = new Uint8Array(4_000_000)
  const run = scan(8, () => stream([chunk]).response)
  await run.finish()
  expect(run.parsed).toHaveLength(6)
  expect(run.times).toHaveLength(6)
  expect(run.trace).toHaveBeenCalledWith(null, "page_size_total")
  expect(run.trace).toHaveBeenCalledWith("MLB7", "page_size_total")
  expect(run.trace).toHaveBeenCalledWith("MLB8", "page_skip")
})

it("contabiliza bytes de uma página descartada e interrompe o fluxo que excede o total", async () => {
  const chunk = new Uint8Array(4_000_000)
  const last = stream([chunk], {}, true)
  const run = scan(7, (i) => {
    if (i === 0) return stream([chunk, encode("x")]).response
    if (i === 5) return last.response
    return stream([chunk]).response
  })
  await run.finish()
  expect(run.parsed).toHaveLength(4)
  expect(last.cancel).toHaveBeenCalledOnce()
  expect(run.trace).toHaveBeenCalledWith("MLB6", "page_size_total")
  expect(run.trace).toHaveBeenCalledWith("MLB7", "page_skip")
})

it("cancela a leitura em andamento quando a consulta é encerrada", async () => {
  const pending = stream([encode("parcial")], {}, true)
  const run = scan(2, () => pending.response)
  await vi.advanceTimersByTimeAsync(1400)
  run.controller.abort()
  await run.finish()
  expect(pending.cancel).toHaveBeenCalledOnce()
  expect(run.trace).toHaveBeenCalledWith(null, "page_cancel")
  expect(run.times).toHaveLength(1)
  expect(run.parsed).toEqual([])
})

it("cancela páginas lentas em 5 s e encerra a varredura inteira em 30 s", async () => {
  const pending = Array.from({ length: 10 }, () => stream([], {}, true))
  const run = scan(10, (i) => pending[i].response)
  await run.finish()
  expect(run.times).toHaveLength(6)
  for (let i = 1; i < run.times.length; i++) {
    const interval = run.times[i] - run.times[i - 1]
    expect(interval).toBeGreaterThanOrEqual(5000)
    expect(interval).toBeLessThanOrEqual(5001)
  }
  expect(run.trace).toHaveBeenCalledWith("MLB1", "page_timeout")
  expect(run.trace).toHaveBeenCalledWith("MLB6", "page_limit")
  expect(run.trace).toHaveBeenCalledWith("MLB7", "page_skip")
  expect(run.parsed).toEqual([])
  for (const page of pending.slice(0, 6)) expect(page.cancel).toHaveBeenCalledOnce()
})

it.each([403, 429, 200])("interrompe a sequência por bloqueio ou desafio (%i)", async (status) => {
  const run = scan(
    2,
    () => new Response("desafio", { status, headers: { "content-type": "text/html" } }),
    true,
  )
  await run.finish()
  expect(run.times).toHaveLength(1)
  expect(run.trace).toHaveBeenCalledWith(null, status === 200 ? "page_challenge" : "page_denied")
})
