import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createCatalogHistory,
  mergeObservations,
} from "@/extensions/branch-hunter/src/catalog-history.js"

const sender = { tab: { id: 42 }, documentId: "a" }
const rows = [{ itemId: "MLB9", price: 269.99 }]
const response = {
  ok: true,
  historyScope: "a".repeat(64),
  productId: "MLB1",
  organizationId: "one",
  offers: [{ itemId: "MLB9", price: 259.99, stock: "1–50", winner: true, nickname: "Loja" }],
}
const hour = 3600000
const start = Date.UTC(2026, 11, 23, 11)
const parameters = { product_id: response.productId, organizationId: response.organizationId }

describe("Histórico do catálogo na extensão", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(start)
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  it("preserva a fonte oficial e limita cada registro aos dados permitidos", async () => {
    const store = vi.fn(async (_key, values) => values)
    const catalog = createCatalogHistory(store)
    const result = catalog.issue(response, parameters, sender)
    expect(result).not.toHaveProperty("historyScope")
    const ticket = result.historyTicket
    const publicOnly = {
      itemId: "MLB8",
      price: 290.5,
      winner: true,
      stock: "200",
      zip: "00000",
      html: "private",
    }
    expect(
      await catalog.access(
        {
          ticket,
          rows: [
            ...rows,
            publicOnly,
            { itemId: "MLB7", price: 0 },
            { price: 1 },
            { itemId: "MLB2", price: 1.023 },
          ],
        },
        sender,
      ),
    ).toEqual({
      ok: true,
      history: [
        { itemId: "MLB9", at: start, price: 259.99, stock: "1–50", winner: true },
        { itemId: "MLB8", at: start, price: 290.5 },
      ],
    })
    expect(store).toHaveBeenCalledOnce()
    expect((await catalog.access({ ticket, rows }, sender)).ok).toBe(false)
    expect(await catalog.access({ ticket, clear: true }, sender)).toEqual({ ok: true, history: [] })
    expect(store).toHaveBeenLastCalledWith(store.mock.calls[0][0], null, start)
  })

  it("não mistura usuários, empresas, produtos, variações ou anúncios vinculados", async () => {
    const store = vi.fn(async () => [])
    const catalog = createCatalogHistory(store)
    for (const [source, params] of [
      [response, {}],
      [{ ...response, historyScope: "b".repeat(64) }, {}],
      [{ ...response, organizationId: "two" }, {}],
      [{ ...response, productId: "MLB2" }, {}],
      [response, { item_id: "MLB9", variation_id: "123" }],
      [response, { item_id: "MLB9", variation_id: "124" }],
      [response, { item_id: "MLB8", variation_id: "123" }],
    ]) {
      const ticket = catalog.issue(source, params, sender).historyTicket
      expect((await catalog.access({ ticket, rows }, sender)).ok).toBe(true)
    }
    expect(new Set(store.mock.calls.map((args: unknown[]) => args[0])).size).toBe(7)
  })

  it("evita armazenar dados sem sessão válida e no modo anônimo", () => {
    const catalog = createCatalogHistory()
    for (const [source, params, who] of [
      [{ ...response, ok: false }, parameters, sender],
      [{ ...response, historyScope: null }, parameters, sender],
      [response, { organizationId: "two" }, sender],
      [response, { product_id: "MLB19" }, sender],
      [response, { variation_id: "200" }, sender],
      [response, parameters, { ...sender, tab: { id: 42, incognito: true } }],
      [response, parameters, { ...sender, documentId: null }],
    ]) {
      const result = catalog.issue(source, params, who)
      expect(result).not.toHaveProperty("historyTicket")
      expect(result).not.toHaveProperty("historyScope")
    }
  })

  it("vincula cada consulta à aba e ao documento e expira as permissões temporárias", async () => {
    const store = vi.fn(async () => [])
    const catalog = createCatalogHistory(store)
    const ticket = catalog.issue(response, parameters, sender).historyTicket
    expect((await catalog.access({ ticket, rows }, { ...sender, tab: { id: 1 } })).ok).toBe(false)
    expect((await catalog.access({ ticket, clear: true }, { ...sender, documentId: "b" })).ok).toBe(
      false,
    )
    const next = catalog.issue(response, parameters, sender).historyTicket
    expect((await catalog.access({ ticket, rows }, sender)).ok).toBe(false)
    vi.advanceTimersByTime(5 * 60000)
    expect((await catalog.access({ ticket: next, rows }, sender)).ok).toBe(false)
    const fresh = catalog.issue(response, parameters, sender).historyTicket
    await catalog.access({ ticket: fresh, close: true }, sender)
    expect((await catalog.access({ ticket: fresh, rows }, sender)).ok).toBe(false)
    expect(store).not.toHaveBeenCalled()
  })

  it("expurga eventos com seis horas, elimina somente repetições seguidas e limita volumes", () => {
    const old = { ...rows[0], at: start - hour }
    const current = { ...rows[0], at: start }
    const winner = { ...old, at: start - 2 * hour, winner: true }
    expect(
      mergeObservations(
        [
          { ...old, price: 50, at: start - 6 * hour },
          old,
          winner,
          { ...old, at: start - 3 * hour },
        ],
        [current],
        start,
      ),
    ).toEqual([current, winner, { ...old, at: start - 3 * hour }])
    expect(
      mergeObservations(
        Array.from({ length: 20 }, (_, i) => ({ ...old, at: start - i, price: i + 1 })),
        [],
        start,
      ),
    ).toHaveLength(10)
    expect(
      mergeObservations(
        [],
        Array.from({ length: 600 }, (_, i) => ({ ...old, itemId: "MLB" + i })),
        start,
      ),
    ).toHaveLength(500)
  })
})
