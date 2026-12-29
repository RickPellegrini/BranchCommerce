/// <reference types="vite/client" />
import type { FunctionArgs } from "convex/server"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const sync = internal.fiscalSync
type Ticket = FunctionArgs<typeof sync.work>
type Completion = FunctionArgs<typeof sync.complete>
const minute = 60000
const day = 1440 * minute
const start = Date.parse("2026-12-29T12:34:56.000Z")
const issuer = "12345678000195"

// Move the clock without executing the scheduled worker. These tests drive the
// same internal queue operations a worker uses and never contact Mercado Livre.
const elapse = (delta: number) => vi.setSystemTime(Date.now() + delta)
beforeEach(() => {
  vi.useFakeTimers({ now: start })
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

async function fixture() {
  const t = convexTest(schema, modules)
  const user = (subject: string) =>
    t.withIdentity({
      subject,
      issuer: "https://test.invalid",
      emailVerified: true,
      email: subject + "@example.test",
    })
  const owner = user("owner")
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Fiscal" })
  vi.stubEnv("BRANCH_ORGANIZATION_ID", organizationId)
  const accountId = await t.run(async (ctx) => {
    await ctx.db.insert("fiscalProfiles", {
      organizationId,
      issuer,
      total: 0,
      matched: 0,
      canceled: 0,
      activeCents: 0,
      revision: 0,
    })
    return ctx.db.insert("mercadoLivreAccounts", {
      organizationId,
      appUserId: "owner",
      mlUserId: "42",
      accessToken: "fake-access",
      refreshToken: "fake-refresh",
      expiresIn: 3600,
      expiresAt: start + 3600000,
      createdAt: start,
      updatedAt: start,
    })
  })
  const job = async () => {
    const record = await t.run((ctx) => ctx.db.query("fiscalSyncJobs").unique())
    if (!record) throw Error("Nenhuma fila foi criada.")
    return record
  }
  const ticket = async () => {
    const { _id: jobId, lease } = await job()
    return { jobId, lease }
  }
  const tick = () => t.mutation(sync.tick, {})
  const launch = async () => {
    expect(await tick()).toBe(true)
    return ticket()
  }
  const page = async (a: Ticket) => {
    const work = await t.query(sync.work, a)
    if (!work?.page) throw Error("Consulta fiscal sem página.")
    return work.page
  }
  const enqueue = async (
    a: Ticket,
    orderIds: string[],
    total = orderIds.length,
    nextOffset: number | null = null,
  ) => t.mutation(sync.enqueue, { ...a, ...(await page(a)), orderIds, total, nextOffset })
  const complete = (a: Ticket, results: Completion["results"] = [], error?: Completion["error"]) =>
    t.mutation(sync.complete, { ...a, results, error })
  const orders = () => t.run((ctx) => ctx.db.query("fiscalSyncOrders").take(80))
  const status = () => owner.query(api.fiscalSync.status, { organizationId })
  const refresh = () => owner.mutation(api.fiscalSync.refresh, { organizationId })
  return {
    t,
    user,
    organizationId,
    accountId,
    job,
    ticket,
    tick,
    launch,
    page,
    enqueue,
    complete,
    orders,
    status,
    refresh,
  }
}

it("mantém apenas um worker ativo e retoma o cursor e a fila após expirar a concessão", async () => {
  const { t, tick, ticket, launch, enqueue, complete, orders, job, page, refresh } = await fixture()
  const attempts = await Promise.all([tick(), tick()])
  expect(attempts.sort()).toEqual([false, true])
  expect(await refresh()).toBe(false)
  const stale = await ticket()
  expect(await enqueue(stale, ["100", "101"], 3, 2)).toBe(true)
  const cursor = await page(stale)
  expect(cursor.offset).toBe(2)
  vi.setSystemTime(stale.lease)
  expect(await t.query(sync.work, stale)).toBeNull()
  expect(await t.query(sync.pending, stale)).toEqual([])
  const current = await launch()
  expect(await page(current)).toEqual(cursor)
  expect(await t.query(sync.pending, current)).toEqual(["100", "101"])
  expect(
    await t.mutation(sync.enqueue, {
      ...stale,
      ...cursor,
      orderIds: ["102"],
      total: 3,
      nextOffset: null,
    }),
  ).toBe(false)
  await complete(stale, [{ orderId: "100", state: "linked" }], "limit")
  expect(await orders()).toHaveLength(2)
  expect(await job()).toMatchObject({
    lease: current.lease,
    failures: 0,
    counts: { queued: 2, linked: 0 },
  })
})

it("isola empresas e não revela credenciais nem processa a fila após troca de vendedor", async () => {
  const { t, user, organizationId, accountId, tick, status, launch, enqueue, complete, orders } =
    await fixture()
  vi.stubEnv("BRANCH_ORGANIZATION_ID", undefined)
  expect(await tick()).toBe(false)
  vi.stubEnv("BRANCH_ORGANIZATION_ID", organizationId)
  await t.run((ctx) => ctx.db.patch(organizationId, { status: "suspended" }))
  expect(await tick()).toBe(false)
  await t.run((ctx) => ctx.db.patch(organizationId, { status: "active" }))
  const a = await launch()
  await enqueue(a, ["123"])
  const other = user("other")
  const foreignId = await other.mutation(api.organizations.createOwned, { name: "Outro" })
  await expect(other.query(api.fiscalSync.status, { organizationId })).rejects.toThrow()
  await expect(other.mutation(api.fiscalSync.refresh, { organizationId })).rejects.toThrow()
  expect(await other.query(api.fiscalSync.status, { organizationId: foreignId })).toBeNull()
  expect(await other.mutation(api.fiscalSync.refresh, { organizationId: foreignId })).toBe(false)
  const visible = await status()
  expect(visible).toMatchObject({ enabled: true, report: { running: true, counts: { queued: 1 } } })
  expect(JSON.stringify(visible)).not.toMatch(/fake-|[a-z]+Token|sellerId|issuer|lease/)
  await t.run((ctx) => ctx.db.patch(accountId, { mlUserId: "88" }))
  expect(await t.query(sync.work, a)).toBeNull()
  expect(await t.query(sync.pending, a)).toEqual([])
  await complete(a, [{ orderId: "123", state: "linked" }])
  expect(await orders()).toMatchObject([{ state: "queued" }])
  expect(await status()).toEqual({ enabled: false, report: null, issues: [] })
  vi.setSystemTime(a.lease)
  expect(await tick()).toBe(false)
})

it("percorre 12 meses sem lacunas nem duplicação e confere as vendas alteradas após o histórico", async () => {
  const { t, launch, page, enqueue, complete, job, tick, orders } = await fixture()
  const since = Date.parse("2025-12-29T12:34:56.000Z")
  let to = start
  let steps = 0
  while (to > since) {
    const a = await launch()
    const from = Math.max(since, to - 28 * day)
    expect(await page(a)).toEqual({ history: true, from, to, offset: 0 })
    await enqueue(a, ["101", "102"])
    expect(await t.query(sync.pending, a)).toEqual(steps ? [] : ["101", "102"])
    await complete(
      a,
      steps
        ? []
        : [
            { orderId: "101", state: "linked" },
            { orderId: "102", state: "other" },
          ],
    )
    steps++
    to = from
    elapse(1200)
  }
  expect(steps).toBe(14)
  expect(await job()).toMatchObject({
    since,
    lastScan: start,
    history: false,
    counts: { queued: 0, linked: 1, other: 1 },
  })
  expect(await tick()).toBe(false)
  vi.setSystemTime(start + 15 * minute)
  const incremental = await launch()
  expect(await page(incremental)).toEqual({
    history: false,
    from: start - 60 * minute,
    to: Date.now(),
    offset: 0,
  })
  await enqueue(incremental, ["101", "102", "103"])
  expect((await t.query(sync.pending, incremental)).sort()).toEqual(["101", "103"])
  await complete(incremental, [
    { orderId: "101", state: "other" },
    { orderId: "103", state: "canceled" },
  ])
  expect(await orders()).toHaveLength(3)
  expect(await job()).toMatchObject({
    lastScan: Date.now(),
    counts: { queued: 0, linked: 0, review: 1, other: 1, canceled: 1 },
  })
})

it("repete a janela se mudar o total no meio da paginação e rejeita páginas inválidas e obsoletas", async () => {
  const { t, launch, page, enqueue, job, orders } = await fixture()
  const a = await launch()
  const window = await page(a)
  await expect(enqueue(a, ["1", "1"])).rejects.toThrow()
  await expect(enqueue(a, ["inválido"])).rejects.toThrow()
  await expect(enqueue(a, ["1"], 4, 2)).rejects.toThrow()
  await expect(enqueue(a, ["1"], 4)).rejects.toThrow()
  expect(await orders()).toHaveLength(0)
  await enqueue(a, ["1", "2"], 4, 2)
  await expect(
    t.mutation(sync.enqueue, { ...a, ...window, orderIds: ["5"], total: 1, nextOffset: null }),
  ).rejects.toThrow()
  expect(await job()).toMatchObject({ offset: 2, expected: 4 })
  await enqueue(a, ["4"], 3)
  expect(await page(a)).toEqual(window)
  expect(await job()).toMatchObject({ offset: 0, expected: 3 })
  await enqueue(a, ["1", "3"], 3, 2)
  await enqueue(a, ["4"], 3)
  expect((await page(a)).to).toBe(window.from)
  const next = await page(a)
  await enqueue(a, ["1", "2"], 3, 2)
  await enqueue(a, [], 1)
  expect(await page(a)).toEqual(next)
  expect(await job()).toMatchObject({ offset: 0, expected: 1 })
  await enqueue(a, ["1"])
  expect((await page(a)).to).toBe(next.from)
  expect((await orders()).map((x) => x.orderId).sort()).toEqual(["1", "2", "3", "4"])
  expect((await job()).counts.queued).toBe(4)
})

it("subdivide períodos densos antes de atingir o limite de paginação e preserva a fronteira", async () => {
  const { launch, enqueue, page, orders } = await fixture()
  const a = await launch()
  const window = await page(a)
  const from = Math.floor((window.from + window.to) / 2)
  await enqueue(a, ["123"], 1001, 1)
  expect(await page(a)).toEqual({ ...window, from })
  expect(await orders()).toHaveLength(0)
  await enqueue(a, ["123"])
  expect((await page(a)).to).toBe(from)
  await enqueue(a, ["123", "124"])
  expect(await orders()).toHaveLength(2)
})

it("respeita o backoff de 429, preserva respostas parciais e zera as falhas ao retomar", async () => {
  const { t, launch, enqueue, complete, job, refresh, tick, status } = await fixture()
  let a = await launch()
  await enqueue(a, ["1", "2"])
  for (const [i, minutes] of [5, 10, 20, 40, 80, 120, 120].entries()) {
    await complete(a, i ? [] : [{ orderId: "1", state: "linked" }], "limit")
    const nextAt = Date.now() + minutes * minute
    expect(await job()).toMatchObject({
      failures: i + 1,
      nextAt,
      lease: 0,
      counts: { linked: 1, queued: 1 },
    })
    expect((await status())?.report?.error).toMatch(/Limite/)
    vi.setSystemTime(nextAt - 1)
    expect(await refresh()).toBe(false)
    expect(await tick()).toBe(false)
    vi.setSystemTime(nextAt)
    a = await launch()
    expect(await t.query(sync.pending, a)).toEqual(["2"])
  }
  await complete(a, [{ orderId: "2", state: "linked" }])
  expect(await job()).toMatchObject({ failures: 0, counts: { linked: 2, queued: 0 } })
  expect((await status())?.report?.error).toBeUndefined()
})

it("limita lotes a 24 e computa cada pedido uma vez inclusive quando recebe respostas repetidas", async () => {
  const { t, launch, enqueue, complete, orders, status, job } = await fixture()
  const a = await launch()
  const ids = Array.from({ length: 26 }, (_, i) => String(i + 1))
  await enqueue(a, ids)
  expect(await t.query(sync.pending, a)).toHaveLength(24)
  await expect(
    complete(
      a,
      ids.map((orderId) => ({ orderId, state: "linked" })),
    ),
  ).rejects.toThrow()
  expect((await job()).counts.queued).toBe(26)
  await complete(a, [
    { orderId: "1", state: "linked" },
    { orderId: "1", state: "linked" },
    { orderId: "2", state: "other" },
    { orderId: "3", state: "review" },
    { orderId: "4", state: "retry" },
    { orderId: "5", state: "pending" },
    { orderId: "6", state: "canceled" },
    { orderId: "7", state: "queued" },
    { orderId: "999", state: "linked" },
  ])
  expect(await orders()).toHaveLength(26)
  expect((await job()).counts).toEqual({
    queued: 20,
    linked: 1,
    other: 1,
    review: 1,
    retry: 1,
    pending: 1,
    canceled: 1,
  })
  const report = await status()
  expect(report?.issues.map(({ orderId }) => orderId).sort()).toEqual(["3", "4", "5", "6"])
  expect(await t.query(sync.health, {})).toEqual({
    ...report?.report,
    archive: { total: 0, matched: 0, canceled: 0 },
  })
})

it.each([
  ["retry", 6],
  ["pending", 16],
] as const)(
  "encaminha %s para revisão depois de %i tentativas sem perder o pedido",
  async (state, max) => {
    const { t, launch, enqueue, complete, orders, job } = await fixture()
    let a = await launch()
    await enqueue(a, ["42"])
    for (let i = 1; i <= max; i++) {
      expect(await t.query(sync.pending, a)).toEqual(["42"])
      await complete(a, [{ orderId: "42", state }])
      const [record] = await orders()
      if (i === max) break
      expect(record).toMatchObject({
        state,
        attempts: i,
        due: Date.now() + Math.min(day, 15 * minute * 2 ** (i - 1)),
      })
      vi.setSystemTime(record.due - 1)
      a = await launch()
      expect(await t.query(sync.pending, a)).toEqual([])
      elapse(1)
    }
    expect(await orders()).toMatchObject([{ orderId: "42", state: "review", attempts: max }])
    expect((await job()).counts).toMatchObject({ [state]: 0, review: 1, queued: 0 })
  },
)

it("aceita a reconexão só após expirar a concessão, para o mesmo vendedor e CNPJ", async () => {
  const { t, launch, enqueue, tick, accountId, organizationId, job, page } = await fixture()
  const old = await launch()
  await enqueue(old, ["10", "11"], 3, 2)
  const cursor = await page(old)
  const replacement = await t.run(async (ctx) => {
    await ctx.db.delete(accountId)
    return ctx.db.insert("mercadoLivreAccounts", {
      organizationId,
      appUserId: "owner",
      mlUserId: "42",
      accessToken: "fake-new",
      refreshToken: "fake-new-refresh",
      expiresIn: 3600,
      expiresAt: start + 3600000,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    })
  })
  expect(await t.query(sync.work, old)).toBeNull()
  expect(await tick()).toBe(false)
  expect((await job()).accountId).toBe(accountId)
  vi.setSystemTime(old.lease + 1)
  const fiscal = await t.run((ctx) => ctx.db.query("fiscalProfiles").unique())
  if (!fiscal) throw Error("Sem cadastro fiscal.")
  await t.run((ctx) => ctx.db.patch(fiscal._id, { issuer: "11111111000111" }))
  expect(await tick()).toBe(false)
  await t.run(async (ctx) => {
    await ctx.db.patch(fiscal._id, { issuer })
    await ctx.db.patch(replacement, { mlUserId: "77" })
  })
  expect(await tick()).toBe(false)
  expect((await job()).accountId).toBe(accountId)
  await t.run((ctx) => ctx.db.patch(replacement, { mlUserId: "42" }))
  const active = await launch()
  expect(active.jobId).toBe(old.jobId)
  expect(await t.query(sync.work, active)).toMatchObject({
    page: cursor,
    account: { _id: replacement },
  })
  expect(await t.query(sync.pending, active)).toEqual(["10", "11"])
  expect(await t.query(sync.work, old)).toBeNull()
  expect(await job()).toMatchObject({ accountId: replacement, counts: { queued: 2 } })
})

it("em janela incremental densa avança além da última consulta mesmo com a hora de sobreposição", async () => {
  const { t, launch, page, enqueue, complete, orders, job } = await fixture()
  const boot = await launch()
  await t.run((ctx) => ctx.db.patch(boot.jobId, { history: false, lastScan: start, to: start }))
  await complete(boot)
  elapse(15 * minute)
  const request = await launch()
  const current = await page(request)
  expect(current).toMatchObject({
    history: false,
    from: start - 60 * minute,
    to: start + 15 * minute,
  })
  await enqueue(request, ["101"], 1001, 1)
  await complete(request)
  expect(await orders()).toHaveLength(0)
  elapse(1200)
  const retry = await launch()
  expect(await page(retry)).toEqual({ ...current, from: start })
  await enqueue(retry, ["102"])
  await complete(retry, [{ orderId: "102", state: "linked" }])
  expect(await job()).toMatchObject({ lastScan: current.to, counts: { queued: 0, linked: 1 } })
})
it("explica a revisão, atualiza uma amostra e só repete os pedidos não resolvidos até o corte", async () => {
  const { launch, t, enqueue, complete, job, status, refresh, organizationId, user, ticket } =
    await fixture()
  const first = await launch()
  const ids = Array.from({ length: 26 }, (_, i) => String(i + 1))
  await enqueue(first, [...ids, "100"])
  await complete(
    first,
    ids.slice(0, 24).map((orderId) => ({ orderId, state: "review" })),
  )
  elapse(1500)
  const rest = await launch()
  await enqueue(rest, [])
  await complete(rest, [
    { orderId: "25", state: "review" },
    { orderId: "26", state: "review" },
    { orderId: "100", state: "linked" },
  ])
  elapse(1500)
  expect(await refresh()).toBe(true)
  const sample = await ticket()
  const ten = await t.query(sync.pending, sample)
  expect(ten).toHaveLength(10)
  await complete(
    sample,
    ten.map((orderId) => ({ orderId, state: "review", reason: "invoice_item_seller" })),
  )
  expect((await status())?.issues[0].reason).toBe("invoice_item_seller")
  const args = { organizationId, recheck: true }
  await expect(user("another").mutation(api.fiscalSync.refresh, args)).rejects.toThrow()
  elapse(minute + 1)
  const owner = user("owner")
  expect(await owner.mutation(api.fiscalSync.refresh, args)).toBe(true)
  const a = await ticket(),
    batch = await t.query(sync.pending, a)
  expect(batch).toHaveLength(24)
  expect(batch).not.toContain("100")
  await complete(
    a,
    batch.map((orderId) => ({ orderId, state: "review", reason: "secret-01234" })),
  )
  elapse(1500)
  const b = await launch()
  const remaining = await t.query(sync.pending, b)
  expect(remaining).toHaveLength(2)
  expect(remaining.every((i) => !batch.includes(i))).toBe(true)
  await complete(
    b,
    remaining.map((orderId) => ({ orderId, state: "linked" })),
  )
  expect((await job()).recheckBefore).toBeUndefined()
  expect((await job()).counts).toMatchObject({ linked: 3, review: 24 })
  expect(JSON.stringify(await status())).not.toContain("secret-")
  elapse(minute + 1)
  expect(await owner.mutation(api.fiscalSync.refresh, args)).toBe(false)
})
