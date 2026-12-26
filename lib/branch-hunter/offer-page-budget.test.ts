import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { it, expect } from "vitest"

const source = readFileSync("extensions/branch-hunter/src/offer-page.js", "utf8")
const origin = "https://www.mercadolivre.com.br"
const link = origin + "/p/MLB100"
const full = "MLB150"
const agency = "MLB151"

async function inspect(
  needed: (id: string, now: number) => boolean,
  options: {
    response?: "missing" | "timeout" | "denied"
    latency?: number
    camera?: boolean
  } = {},
) {
  const starts: Array<{ id: string; at: number }> = []
  const events: string[] = []
  const busy: boolean[] = []
  let now = 0
  // Use one extra candidate to prove the ceiling counts requests, not rows.
  // For the camera case, interleave six Full offers among 44 unknown services.
  const fullPositions = new Set([0, 8, 14, 20, 36, 49])
  const rows = Array.from({ length: options.camera ? 50 : 51 }, (_, i) => ({
    itemId: "MLB" + (101 + i),
    store: origin + "/loja/teste",
    canBuy: true,
    price: 290,
    logistics: options.camera
      ? fullPositions.has(i)
        ? "fulfillment"
        : null
      : i === 49
        ? "fulfillment"
        : i === 50
          ? "xd_drop_off"
          : null,
    flexActive: null,
  }))
  const { scan } = runInNewContext(source + "\n;BranchOfferPage", {
    URL,
    AbortController,
    AbortSignal,
    location: { href: link },
    document: { hidden: false },
    Date: { now: () => now },
    setTimeout: (callback: () => void, ms: number) => {
      now += ms
      queueMicrotask(callback)
      return 1
    },
    clearTimeout: () => {},
    BranchPurchaseLimits: {
      blocked: () => false,
      pauseOnDenial: (response: Response) => response.status === 429,
    },
    fetch: async (url: string, init: RequestInit) => {
      expect(init.method).toBe("GET")
      const id = new URL(url).searchParams.get("pdp_filters")!.replace("item_id:", "")
      starts.push({ id, at: now })
      now += options.latency ?? 0
      if (options.response === "timeout") throw new DOMException("timeout", "TimeoutError")
      return { url, status: options.response === "denied" ? 429 : 404 }
    },
  })
  await scan({
    base: { link, quantity: 1, cards: new Map(rows.map((row) => [row.itemId, row])) },
    rows,
    signal: new AbortController().signal,
    valid: () => true,
    needed: (row: { itemId: string }) => needed(row.itemId, now),
    busy: (value: boolean) => busy.push(value),
    trace: (id: string, code: string) => events.push(id + " " + code),
  })
  expect(busy).toEqual([true, false])
  return { starts, events, rows }
}

it("a ficha Full já conferida na aba deixa a 50ª consulta livre para Agência", async () => {
  const { starts, events } = await inspect((id) => id !== full)
  expect(starts).toHaveLength(50)
  expect(starts.map((r) => r.id)).not.toContain(full)
  expect(starts[49]).toEqual({ id: agency, at: 67500 })
  expect(events).toContain(full + " page_known")
  expect(events).not.toContain(agency + " page_cap")
})

it("reaproveita a vaga quando o dado chega durante a espera pelo próximo GET", async () => {
  const { starts, events } = await inspect((id, now) => id !== full || now < 67500)
  expect(starts).toHaveLength(50)
  expect(starts[49]).toEqual({ id: agency, at: 67500 })
  expect(events).toContain(full + " page_known")
})

it.each(["missing", "timeout"] as const)(
  "cada GET iniciado conta até o máximo de 50, inclusive %s",
  async (response) => {
    const { starts, events } = await inspect(() => true, { response })
    expect(starts).toHaveLength(50)
    expect(starts[49].id).toBe(full)
    expect(events).toContain(agency + " page_cap")
    expect(events).not.toContain(agency + " page_request")
    expect(starts.map((r) => r.at)).toEqual(
      Array.from({ length: 50 }, (_, index) => (index + 1) * 1350),
    )
  },
)

it("câmera com 50 anúncios prioriza 44 sem selo e depois confere os 5 Full restantes", async () => {
  const current = "MLB101"
  const { starts, events, rows } = await inspect((id) => id !== current, { camera: true })
  const pending = rows.filter((row) => !row.logistics).map((row) => row.itemId)
  const remainingFull = rows
    .filter((row) => row.logistics && row.itemId !== current)
    .map((row) => row.itemId)
  expect(pending).toHaveLength(44)
  expect(remainingFull).toHaveLength(5)
  expect(starts.map((r) => r.id)).toEqual([...pending, ...remainingFull])
  expect(events).toContain(current + " page_known")
  expect(events.some((event) => /page_cap|page_limit/.test(event))).toBe(false)
})

it("encerra a fila no primeiro 429 do Mercado Livre", async () => {
  const { starts, events } = await inspect(() => true, { response: "denied" })
  expect(starts).toHaveLength(1)
  expect(events).toContain("MLB101 page_denied")
  expect(events).toContain("null page_denied")
})

it("não inicia outra consulta ao atingir 180 segundos com respostas lentas", async () => {
  // 1,350 ms before the first GET, then 45 sequential responses at 3,970 ms each.
  const { starts, events } = await inspect(() => true, { latency: 3970 })
  expect(starts).toHaveLength(45)
  expect(starts.at(-1)?.at).toBe(176030)
  expect(events).toContain("null page_limit")
  expect(events).not.toContain("MLB146 page_request")
})
