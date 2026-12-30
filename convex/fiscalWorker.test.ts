/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import schema from "./schema"
import { sale, issuer, key, protocol } from "../lib/fiscal/signed-xml.fixture"

const modules = import.meta.glob("./**/*.ts")
const orderId = "1000000000000009"
const path = "/users/42/invoices/documents/xml/88/authorized"
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
async function fixture() {
  vi.useFakeTimers()
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({ subject: "owner", issuer: "https://test.example" })
  const organizationId = await owner.mutation(api.organizations.createOwned, {
    name: "Test worker",
  })
  vi.stubEnv("BRANCH_ORGANIZATION_ID", organizationId)
  const now = Date.now()
  await t.run(async (ctx) => {
    await ctx.db.insert("mercadoLivreAccounts", {
      organizationId,
      appUserId: "owner",
      mlUserId: "42",
      accessToken: "test-only",
      refreshToken: "test-only",
      expiresIn: 3600,
      expiresAt: now + 3600000,
      createdAt: now,
      updatedAt: now,
    })
    await ctx.db.insert("fiscalProfiles", {
      organizationId,
      issuer,
      revision: 0,
      matched: 0,
      total: 0,
      canceled: 0,
      activeCents: 0,
    })
  })
  const orders = [orderId, "2", "3", "4"].map((id, i) => ({
    id,
    seller: { id: 42 },
    shipping: { id: 100 + i },
    pack_id: null,
    status: "paid",
  }))
  const data: Record<string, unknown> = {
    "/users/me": { id: 42, site_id: "MLB" },
    "/orders/search": { paging: { offset: 0, total: 4 }, results: orders },
    ["/users/42/invoices/orders/" + orderId]: {
      id: 88,
      order_id: orderId,
      issuer: { user_id: 42 },
      shipment: { id: 100 },
      status: "authorized",
      transaction_status: "authorized",
      fiscal_data: { transaction_type: "sale" },
      attributes: {
        invoice_source: "internal",
        environment_type: "production",
        status_code: 100,
        invoice_key: key,
        protocol,
        xml_location: path,
      },
    },
    [path]: sale(),
  }
  orders.forEach(
    (_, i) =>
      (data["/shipments/" + (100 + i)] = {
        id: 100 + i,
        origin: { sender_id: i === 3 ? 99 : 42 },
        logistic: { type: i === 1 ? "self_service" : "fulfillment" },
      }),
  )
  const requests = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method && init.method !== "GET") throw Error("Unexpected write")
    const x = data[new URL(url).pathname] ?? 404
    if (typeof x === "number") return new Response("private error", { status: x })
    if (typeof x === "string") return new Response(x)
    return Response.json(x)
  })
  vi.stubGlobal("fetch", requests)
  const job = () => t.run((ctx) => ctx.db.query("fiscalSyncJobs").unique())
  const run = async () => {
    expect(await t.mutation(internal.fiscalSync.tick, {})).toBe(true)
    const current = await job()
    if (!current) throw Error()
    await t.action(internal.fiscalWorker.run, { jobId: current._id, lease: current.lease })
    return job()
  }
  const snapshot = () =>
    t.run(async (ctx) => ({
      invoice: await ctx.db.query("fiscalInvoices").unique(),
      xml: await ctx.db.query("fiscalOriginals").unique(),
      profile: await ctx.db.query("fiscalProfiles").unique(),
      stock: await ctx.db.query("supplyInventory").first(),
      orders: await ctx.db.query("fiscalSyncOrders").take(8),
    }))
  return { snapshot, run, data, requests, owner, organizationId }
}

it("imports an authenticated signed Full XML once, then reconciles without issuing, relinking or changing stock", async () => {
  const { snapshot, run, requests, owner, organizationId } = await fixture()
  const counts = { queued: 0, linked: 1, other: 1, pending: 1, review: 1, canceled: 0, retry: 0 }
  let result = await run()
  expect(result).toMatchObject({ counts, history: true, failures: 0 })
  const first = await snapshot()
  expect(first.invoice).toMatchObject({ key, orderId, amountCents: 12999, source: "faturador" })
  expect(first.xml).not.toBeNull()
  expect(first.profile).toMatchObject({ total: 1, matched: 1, activeCents: 12999, revision: 1 })
  expect(first.stock).toBeNull()
  expect(first.orders).toHaveLength(4)
  for (let i = 0; result?.history && i < 15; i++) {
    vi.setSystemTime(Date.now() + 2000)
    result = await run()
  }
  expect(result).toMatchObject({ history: false, counts })
  vi.setSystemTime(Date.now() + 16 * 60000)
  expect(await run()).toMatchObject({ history: false, counts })
  const last = await snapshot()
  expect(last.invoice).toEqual(first.invoice)
  expect(last.xml).toEqual(first.xml)
  expect(last.profile).toEqual(first.profile)
  expect(last.orders).toHaveLength(4)
  expect(requests.mock.calls.filter(([url]) => url.endsWith(path))).toHaveLength(2)
  expect(requests.mock.calls.every(([, init]) => (init.method ?? "GET") === "GET")).toBe(true)
  expect(requests.mock.calls.some(([url]) => url.includes("order.date_last_updated"))).toBe(true)
  const status = await owner.query(api.fiscalSync.status, { organizationId })
  expect(status?.issues).toHaveLength(2)
  expect(status?.issues).toContainEqual({
    orderId: "4",
    state: "review",
    reason: "shipment_origin_sender",
  })
  expect(JSON.stringify(status)).not.toContain("test-only")
})

it("preserves the queue during a rate limit and retries the missing XML with a new lease", async () => {
  const { snapshot, run, data } = await fixture()
  data[path] = 429
  const failed = await run()
  expect(failed).toMatchObject({ failures: 1, counts: { queued: 2, linked: 0 } })
  expect(failed?.error).toMatch(/Limite/)
  expect((await snapshot()).invoice).toBeNull()
  data[path] = sale()
  vi.setSystemTime(Date.now() + 300001)
  expect(await run()).toMatchObject({ failures: 0, counts: { queued: 0, linked: 1 } })
  expect((await snapshot()).invoice).toMatchObject({ key, orderId })
})
it("does not archive a modified document", async () => {
  const { snapshot, run, data } = await fixture()
  data[path] = sale().replace("129.99", "130.01")
  expect(await run()).toMatchObject({ counts: { review: 2, linked: 0 } })
  expect((await snapshot()).invoice).toBeNull()
})

it("isolates a forbidden document but stops on an account-wide denial", async () => {
  const { run, data } = await fixture()
  data[path] = 403
  expect(await run()).toMatchObject({
    failures: 0,
    counts: { queued: 0, retry: 1, review: 1, other: 1, pending: 1 },
  })
  data["/orders/search"] = 403
  vi.setSystemTime(Date.now() + 2000)
  const result = await run()
  expect(result?.failures).toBe(1)
  expect(result?.error).toMatch(/permissões/)
})

it("confere a venda Full com o XML, preserva o vínculo e remove o alerta na nova consulta", async () => {
  const { run, snapshot, data, owner, organizationId } = await fixture()
  const order = (data["/orders/search"] as { results: Record<string, unknown>[] }).results[0]
  Object.assign(order, {
    total_amount: 130,
    currency_id: "BRL",
    buyer: { name: "Não retornar" },
    order_items: [
      { quantity: 1, item: { seller_sku: "SKU-A" } },
      { quantity: 1, item: { seller_sku: "SKU-C" } },
    ],
  })
  let job = await run()
  const report = await owner.query(api.fiscalSync.status, { organizationId })
  const alert = report?.issues.find((i) => i.orderId === orderId)
  expect(alert).toMatchObject({
    state: "review",
    reason: "invoice_difference",
    difference: {
      number: "12",
      series: "1",
      invoiceCents: 12999,
      orderCents: 13000,
      invoiceUnits: 3,
      orderUnits: 2,
      codes: true,
    },
  })
  expect(JSON.stringify(report)).not.toMatch(/Não retornar|SKU-C/)
  const page = await owner.query(api.fiscalSync.issuesPage, {
    organizationId,
    state: "review",
    paginationOpts: { numItems: 1, cursor: null },
  })
  expect(page.page).toEqual([alert])
  expect(page.isDone).toBe(false)
  const before = await snapshot()
  expect(before.invoice).toMatchObject({ orderId, amountCents: 12999 })
  for (let i = 0; job?.history && i < 15; i++) {
    vi.setSystemTime(Date.now() + 2000)
    job = await run()
  }
  Object.assign(order, {
    total_amount: 129.99,
    order_items: [
      { quantity: 1, item: { seller_sku: "SKU-A" } },
      { quantity: 2, item: { seller_sku: "SKU-B" } },
    ],
  })
  vi.setSystemTime(Date.now() + 16 * 60000)
  expect(await run()).toMatchObject({ counts: { review: 1, linked: 1 } })
  const after = await snapshot()
  expect(after.invoice).toEqual(before.invoice)
  expect(after.profile).toEqual(before.profile)
  expect(after.orders.find((o) => o.orderId === orderId)?.difference).toBeUndefined()
})
