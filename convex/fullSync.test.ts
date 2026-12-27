/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import schema from "./schema"
import { decryptToken } from "../lib/crypto/token-cipher"

const modules = import.meta.glob("./**/*.ts")
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
const sellerId = "42",
  itemId = "MLB12345"
const shipping = { id: 800, sender_id: 42, status: "shipped", logistic_type: "self_service" }
async function fixture() {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({ subject: "owner", issuer: "https://test.example" })
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Sync test" })
  const now = Date.now()
  const { id, productId, accountId, linkId } = await t.run(async (ctx) => {
    const accountId = await ctx.db.insert("mercadoLivreAccounts", {
      organizationId,
      appUserId: "owner",
      mlUserId: sellerId,
      accessToken: "APP_USR-test",
      refreshToken: "test-only",
      expiresIn: 3600,
      expiresAt: now + 3600000,
      createdAt: now,
      updatedAt: now,
    })
    const productId = await ctx.db.insert("supplyInventory", {
      organizationId,
      sku: "TEST",
      name: "Produto",
      variation: "",
      quantity: 100,
      blocked: 0,
      reserved: 0,
      transit: 0,
      full: 0,
      fullBlocked: 0,
      coverageDays: 60,
      version: 1,
      updatedAt: now,
    })
    const linkId = await ctx.db.insert("fullLinks", {
      organizationId,
      productId,
      itemId,
      variationId: "",
      sellerId,
      createdBy: "owner",
      verifiedAt: now,
    })
    const id = await ctx.db.insert("fullConfig", {
      organizationId,
      sellerId,
      actor: "owner",
      enabled: true,
      historyAt: now,
      liveAt: now - 1000,
      updatedAt: now,
    })
    return { id, accountId, productId, linkId }
  })
  const order = (id: number) => ({
    id,
    seller: { id: 42 },
    date_created: new Date(now + 200).toISOString(),
    shipping: { id: 800 },
    status: "paid",
    order_items: [{ item: { id: itemId }, quantity: 2 }],
  })
  const item = { id: itemId, seller_id: 42 }
  const data: Record<string, unknown> = {
    "/items/MLB12345": item,
    "/users/me": { id: 42 },
    "/orders/search": { paging: { total: 0 }, results: [] },
    "/shipments/800": shipping,
  }
  const get = vi.fn(async (path: string) => {
    const url = new URL(path)
    const value = data[url.pathname]
    if (typeof value === "function") return value(url)
    if (typeof value === "number") return new Response("secret-untrusted-body", { status: value })
    if (value === undefined) return new Response(null, { status: 404 })
    return Response.json(value)
  })
  vi.stubGlobal("fetch", get)
  const run = async () => {
    await t.action(internal.fullSync.sync, { id })
    return t.run(async (ctx) => ({
      cfg: await ctx.db.get(id),
      account: await ctx.db.get(accountId),
      stock: await ctx.db.get(productId),
      inbox: await ctx.db.query("fullInbox").take(15),
      link: await ctx.db.get(linkId),
    }))
  }
  return { t, organizationId, accountId, productId, id, data, order, item, get, run }
}
it("isola um pedido 404, persiste uma única tentativa por ciclo e recupera mesmo fora da pesquisa", async () => {
  const { data, order, run, get } = await fixture()
  data["/orders/search"] = { paging: { total: 2 }, results: [order(100), order(101)] }
  data["/orders/101"] = order(101)
  for (let i = 1; i <= 2; i++) {
    const { cfg, stock, inbox } = await run()
    expect(cfg?.lastError).toContain("HTTP 404")
    expect(cfg?.lastError).not.toContain("/orders/")
    expect(cfg?.cursor).toBeGreaterThan(0)
    expect(cfg?.lastSuccessAt).toBeUndefined()
    expect(stock?.quantity).toBe(98)
    expect(inbox).toHaveLength(1)
    expect(inbox[0]).toMatchObject({ resource: "/orders/100", attempts: i })
  }
  expect(get.mock.calls.filter(([p]) => p.includes("/orders/100"))).toHaveLength(2)
  data["/orders/search"] = { paging: { total: 0 }, results: [] }
  data["/orders/100"] = order(100)
  const recovered = await run()
  expect(recovered.cfg?.lastSuccessAt).toBe(recovered.cfg?.lastSync)
  expect(recovered.cfg?.lastError).toBeUndefined()
  expect(recovered.inbox).toHaveLength(0)
  expect(recovered.stock?.quantity).toBe(96)
})
it("preserva o próximo pedido do mesmo pacote e encaminha o filho com falha para conferência na quinta tentativa", async () => {
  const { t, organizationId, data, order, run } = await fixture()
  await t.run((ctx) =>
    ctx.db.insert("fullInbox", {
      organizationId,
      sellerId,
      resource: "/shipments/800",
      version: 1,
      attempts: 0,
    }),
  )
  data["/shipments/800/orders"] = [
    { order_id: 100, seller_id: 42 },
    { order_id: 101, seller_id: 42 },
  ]
  data["/orders/101"] = order(101)
  for (let i = 0; i < 5; i++) await run()
  const { inbox, stock, cfg } = await run()
  expect(inbox).toHaveLength(1)
  expect(inbox[0]).toMatchObject({ resource: "/orders/100", attempts: 5 })
  expect(inbox[0].taskId).toBeTruthy()
  expect(stock?.quantity).toBe(98)
  expect(cfg?.lastError).toContain("pendentes")
})
it.each([401, 429])(
  "interrompe o lote em HTTP %i sem avançar nem esgotar tentativas individuais",
  async (status) => {
    const { data, order, get, run } = await fixture()
    data["/orders/search"] = { paging: { total: 2 }, results: [order(100), order(101)] }
    data["/orders/100"] = status
    const { cfg, inbox } = await run()
    expect(cfg?.lastError).toContain("HTTP " + status)
    expect(cfg?.lastError).not.toContain("secret-untrusted-body")
    expect(cfg?.cursor).toBeUndefined()
    expect(inbox).toHaveLength(0)
    expect(get.mock.calls.some(([p]) => p.includes("/orders/101"))).toBe(false)
  },
)
const operations = "/stock/fulfillment/operations/search"
const stockPath = "/inventories/ABC/stock/fulfillment"
const suggestion = "/marketplace/fbm/user-products/UP/replenishment"
function remittance(organizationId: Id<"organizations">, productId: Id<"supplyInventory">) {
  return {
    organizationId,
    sellerId,
    requestId: "test",
    name: "Remessa",
    origin: "Branch",
    destination: "SP",
    date: "2026-12-26",
    inboundId: "311",
    notes: "",
    boxes: 1,
    pallets: 0,
    owner: "owner",
    createdBy: "owner",
    updatedBy: "owner",
    updatedAt: Date.now(),
    version: 1,
    stage: "moving" as const,
    items: [{ productId, quantity: 6, received: 0, blocked: 0, returned: 0 }],
  }
}
it("sem inbound próprio, mantém notificações, vendas e saldos sem buscar operações por inventário", async () => {
  const { t, organizationId, productId, get, data, item, order, run } = await fixture()
  const other = t.withIdentity({ subject: "other", issuer: "https://test.example" })
  const otherOrg = await other.mutation(api.organizations.createOwned, { name: "Outra empresa" })
  const resource = "/stock/fulfillment/operations/99"
  await t.run(async (ctx) => {
    const shipment = remittance(organizationId, productId)
    await ctx.db.insert("fullRemittances", { ...shipment, inboundId: undefined })
    await ctx.db.insert("fullRemittances", { ...shipment, sellerId: "43", requestId: "other" })
    await ctx.db.insert("fullRemittances", { ...shipment, organizationId: otherOrg, items: [] })
    await ctx.db.insert("fullInbox", {
      organizationId,
      sellerId,
      resource,
      version: 1,
      attempts: 0,
    })
  })
  data[resource] = { id: 99, seller_id: 42, inventory_id: "ABC", type: "sale_confirmation" }
  data["/orders/search"] = { paging: { total: 1 }, results: [order(100)] }
  data["/orders/100"] = order(100)
  data["/items/MLB12345"] = { ...item, inventory_id: "ABC" }
  data[stockPath] = { inventory_id: "ABC", available_quantity: 5, not_available_quantity: 0 }
  data[operations] = 429
  const { cfg, link, stock, inbox } = await run()
  expect(get.mock.calls.some(([p]) => p.includes(operations))).toBe(false)
  expect(get.mock.calls.some(([p]) => p.includes(resource))).toBe(true)
  expect(inbox).toHaveLength(0)
  expect(link?.available).toBe(5)
  expect(stock?.quantity).toBe(98)
  expect(cfg?.lastError).toBeUndefined()
  expect(cfg?.lastSuccessAt).toBeGreaterThan(0)
})
it("com inbound próprio, informa o HTTP 429 de operações mesmo após ler o saldo Full", async () => {
  const { t, organizationId, productId, data, item, run } = await fixture()
  await t.run((ctx) => ctx.db.insert("fullRemittances", remittance(organizationId, productId)))
  data["/items/MLB12345"] = { ...item, inventory_id: "ABC" }
  data[stockPath] = { inventory_id: "ABC", available_quantity: 5, not_available_quantity: 0 }
  data[operations] = 429
  const { cfg, link } = await run()
  expect(link?.available).toBe(5)
  expect(cfg?.lastError).toContain("Operações Full · HTTP 429")
  expect(cfg?.lastSuccessAt).toBeUndefined()
})
it("expõe falhas de saldo, recomendação e operações sem apagar a última conclusão anterior", async () => {
  const { t, organizationId, productId, data, item, run } = await fixture()
  await t.run((ctx) => ctx.db.insert("fullRemittances", remittance(organizationId, productId)))
  const first = await run()
  data["/items/MLB12345"] = { ...item, inventory_id: "ABC", user_product_id: "UP" }
  data[stockPath] = 503
  data[suggestion] = 206
  data[operations] = 503
  const { cfg, link } = await run()
  expect(cfg?.lastError).toContain("Saldo Full · HTTP 503")
  expect(cfg?.lastError).toContain("Operações Full · HTTP 503")
  expect(cfg?.lastWarning).toContain("HTTP 206")
  expect(cfg?.lastSuccessAt).toBe(first.cfg!.lastSuccessAt)
  expect(link?.available).toBeUndefined()
  expect(link?.verifiedAt).toBeTruthy()
})
it("lê a segunda página com scroll e inclui o recebimento após a centésima operação", async () => {
  const { data, item, t, organizationId, productId, run } = await fixture()
  data["/items/MLB12345"] = { ...item, inventory_id: "ABC" }
  data[stockPath] = { inventory_id: "ABC", available_quantity: 1, not_available_quantity: 0 }
  await t.run((ctx) => ctx.db.insert("fullRemittances", remittance(organizationId, productId)))
  const seen: Array<string | null> = []
  data[operations] = (url: URL) => {
    const scroll = url.searchParams.get("scroll")
    seen.push(scroll)
    return Response.json({
      paging: { total: 101, limit: 100 },
      scroll: "cursor+/==:",
      results:
        scroll === null
          ? Array.from({ length: 100 }, (_, i) => ({
              id: i + 1,
              inventory_id: "ABC",
              seller_id: 42,
              type: "sale_confirmation",
            }))
          : [
              {
                id: 101,
                inventory_id: "ABC",
                seller_id: 42,
                type: "inbound_reception",
                quantity: 6,
                external_references: [{ inbound_id: 311 }],
              },
            ],
    })
  }
  const { cfg } = await run()
  expect(cfg?.lastError).toBeUndefined()
  expect(seen).toEqual([null, "cursor+/==:"])
  expect(await t.run((ctx) => ctx.db.query("fullOperations").unique())).toMatchObject({
    operationId: "101",
    quantity: 6,
  })
  data[operations] = { paging: { total: 1 }, results: [] }
  expect((await run()).cfg?.lastError).toContain("incompleta")
})
it.each(["refused", "wrong-account", "ok"])(
  "encerra a trava da renovação do worker em %s",
  async (scenario) => {
    const { t, accountId, data, run, get } = await fixture()
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", "synthetic-test-only")
    vi.stubEnv("MERCADO_LIVRE_CLIENT_ID", "test-id")
    vi.stubEnv("MERCADO_LIVRE_CLIENT_SECRET", "test-secret")
    await t.run((ctx) => ctx.db.patch(accountId, { expiresAt: Date.now() - 1 }))
    data["/oauth/token"] =
      scenario === "refused"
        ? 401
        : {
            user_id: scenario === "ok" ? 42 : 43,
            access_token: "APP_USR-new",
            refresh_token: "new",
            expires_in: 900,
          }
    const { cfg, account } = await run()
    expect(account?.refreshLease).toBeUndefined()
    if (scenario === "ok") {
      expect(cfg?.lastError).toBeUndefined()
      expect(decryptToken(account!.refreshToken)).toBe("new")
      expect(decryptToken(account!.accessToken)).toBe("APP_USR-new")
    } else {
      expect(account?.refreshToken).toBe("test-only")
      expect(get).toHaveBeenCalledTimes(1)
      expect(cfg?.lastError).toContain("Renovação do acesso")
      expect(cfg?.lastError).not.toMatch(/test-secret|secret-untrusted-body|APP_USR/)
    }
  },
)

it("reserva com falha não impede a conferência de outro despacho válido", async () => {
  const { data, order, run } = await fixture()
  data["/orders/search"] = { paging: { total: 1 }, results: [order(100)] }
  data["/orders/100"] = order(100)
  data["/shipments/800"] = { ...shipping, status: "ready_to_ship" }
  expect((await run()).stock?.reserved).toBe(2)
  data["/orders/100"] = 404
  data["/orders/search"] = { paging: { total: 1 }, results: [order(101)] }
  data["/orders/101"] = order(101)
  data["/shipments/800"] = shipping
  const { cfg, inbox, stock } = await run()
  expect(cfg?.lastError).toContain("Pedidos com reserva")
  expect(stock).toMatchObject({ reserved: 2, quantity: 98 })
  expect(inbox).toHaveLength(1)
  expect(inbox[0].resource).toBe("/orders/100")
})
it("somente a recomendação opcional pode falhar sem bloquear a leitura operacional", async () => {
  const { data, item, run } = await fixture()
  data["/items/MLB12345"] = { ...item, user_product_id: "UP", inventory_id: "ABC" }
  data[stockPath] = { available_quantity: 1, not_available_quantity: 0 }
  data[operations] = { paging: { total: 0 }, results: [] }
  data[suggestion] = 503
  const { cfg, link } = await run()
  expect(cfg?.lastWarning).toContain("HTTP 503")
  expect(cfg?.lastError).toBeUndefined()
  expect(link?.suggested).toBeUndefined()
  expect(link?.available).toBe(1)
  data[stockPath] = { available_quantity: 3 }
  expect((await run()).cfg?.lastError).toContain("Saldo Full")
})

it("gira por pedido distinto além da linha 500 mesmo com os dez primeiros em 404, sem mudar datas dos eventos", async () => {
  const { t, organizationId, productId, get, data, run } = await fixture()
  await t.run(async (ctx) => {
    // Ten multi-line orders fill the old 500-row window. Only the 501st
    // record can dispatch. The failed records must keep their timestamps.
    const created = Date.now() + 200
    for (let i = 0; i < 501; i++) {
      await ctx.db.insert("fullOrderLines", {
        organizationId,
        sellerId,
        orderId: String(1000 + Math.floor(i / 50)),
        itemId: i === 500 ? itemId : "MLB" + (100 + i),
        variationId: "",
        quantity: i === 500 ? 2 : 1,
        productId,
        created,
        observed: 17,
        changed: created,
        kind: "reserve",
        state: "reserved",
      })
    }
    await ctx.db.patch(productId, { quantity: 502, reserved: 502 })
    data["/orders/1010"] = {
      id: 1010,
      seller: { id: 42 },
      status: "paid",
      date_created: new Date(created).toISOString(),
      shipping: { id: 800 },
      order_items: [{ item: { id: itemId }, quantity: 2 }],
    }
  })
  const first = await run()
  expect(first.inbox).toHaveLength(10)
  expect(first.cfg?.reservationCursor).toEqual({ after: "1009", through: "1010" })
  expect(first.stock?.quantity).toBe(502)
  const second = await run()
  expect(second.stock).toMatchObject({ quantity: 500, reserved: 500 })
  expect(second.cfg?.reservationCursor).toBeUndefined()
  expect(second.inbox.every((r) => r.attempts === 2)).toBe(true)
  expect(get.mock.calls.filter(([p]) => p.includes("/orders/1010"))).toHaveLength(1)
  expect((await t.run((ctx) => ctx.db.query("fullOrderLines").first()))?.observed).toBe(17)
})
it("não recicla reservas esgotadas por repetição de webhook, busca ou pedido de pacote", async () => {
  const { t, organizationId, productId, get, order, data, run } = await fixture()
  const resource = "/orders/100"
  const serverKey = "test-only"
  vi.stubEnv("STORE_SERVER_KEY", serverKey)
  await t.run(async (ctx) => {
    await ctx.db.insert("fullOrderLines", {
      organizationId,
      sellerId,
      orderId: "100",
      itemId,
      variationId: "",
      quantity: 2,
      productId,
      created: 1,
      observed: 8,
      changed: 1,
      kind: "reserve",
      state: "reserved",
    })
    await ctx.db.insert("fullInbox", {
      organizationId,
      sellerId,
      resource,
      attempts: 5,
      version: 1,
    })
    await ctx.db.insert("fullInbox", {
      organizationId,
      sellerId,
      resource: "/shipments/800",
      attempts: 0,
      version: 1,
    })
  })
  await t.mutation(api.fullChanges.notice, { sellerId, resource, serverKey })
  data["/orders/search"] = { paging: { total: 1 }, results: [order(100)] }
  data["/shipments/800/orders"] = [
    { order_id: 100, seller_id: 42 },
    { order_id: 101, seller_id: 42 },
  ]
  data["/orders/101"] = order(101)
  const result = await run()
  expect(get.mock.calls.filter(([p]) => p.includes("/orders/100"))).toHaveLength(0)
  expect(result.inbox).toHaveLength(1)
  expect(result.inbox[0]).toMatchObject({ resource, attempts: 5, version: 1 })
  expect(result.stock?.quantity).toBe(98)
})
