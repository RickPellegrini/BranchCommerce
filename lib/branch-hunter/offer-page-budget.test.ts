import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { it, expect } from "vitest"

const source = readFileSync("extensions/branch-hunter/src/offer-page.js", "utf8")
const origin = "https://www.mercadolivre.com.br"
const link = origin + "/p/MLB100"
const full = "MLB110"
const agency = "MLB111"

async function inspect(
  needed: (id: string, now: number) => boolean,
  response: "missing" | "timeout" = "missing",
) {
  const starts: Array<{ id: string; at: number }> = []
  const events: string[] = []
  let now = 0
  const rows = Array.from({ length: 11 }, (_, i) => ({
    itemId: "MLB" + (101 + i),
    store: origin + "/loja/teste",
    canBuy: true,
    price: 290,
    logistics: i === 9 ? "fulfillment" : i === 10 ? "xd_drop_off" : null,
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
    BranchPurchaseLimits: { blocked: () => false, pauseOnDenial: () => false },
    fetch: async (url: string, init: RequestInit) => {
      expect(init.method).toBe("GET")
      const id = new URL(url).searchParams.get("pdp_filters")!.replace("item_id:", "")
      starts.push({ id, at: now })
      if (response === "timeout") throw new DOMException("timeout", "TimeoutError")
      return { url, status: 404 }
    },
  })
  await scan({
    base: { link, quantity: 1, cards: new Map(rows.map((row) => [row.itemId, row])) },
    rows,
    signal: new AbortController().signal,
    valid: () => true,
    needed: (row: { itemId: string }) => needed(row.itemId, now),
    busy: () => {},
    trace: (id: string, code: string) => events.push(id + " " + code),
  })
  return { starts, events }
}

it("a ficha Full já conferida na aba deixa a décima consulta livre para Agência", async () => {
  const { starts, events } = await inspect((id) => id !== full)
  expect(starts).toHaveLength(10)
  expect(starts.map((r) => r.id)).not.toContain(full)
  expect(starts[9]).toEqual({ id: agency, at: 13500 })
  expect(events).toContain(full + " page_known")
  expect(events).not.toContain(agency + " page_cap")
})

it("reaproveita a vaga quando o dado chega durante a espera pelo próximo GET", async () => {
  const { starts, events } = await inspect((id, now) => id !== full || now < 13500)
  expect(starts).toHaveLength(10)
  expect(starts[9]).toEqual({ id: agency, at: 13500 })
  expect(events).toContain(full + " page_known")
})

it.each(["missing", "timeout"] as const)(
  "cada GET iniciado conta até o máximo de dez, inclusive %s",
  async (response) => {
    const { starts, events } = await inspect(() => true, response)
    expect(starts).toHaveLength(10)
    expect(starts[9].id).toBe(full)
    expect(events).toContain(agency + " page_cap")
    expect(events).not.toContain(agency + " page_request")
    expect(starts.map((r) => r.at)).toEqual(
      Array.from({ length: 10 }, (_, index) => (index + 1) * 1350),
    )
  },
)
