/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, describe, expect, it, vi } from "vitest"

import { api, internal } from "./_generated/api"
import { NextRequest } from "next/server"
import { POST } from "../app/api/store/payments/mp-webhook/route"
import * as storeClient from "../lib/store/convex-http"
import schema from "./schema"
import { reconcileDreCash } from "../lib/finance/dre-reconciliation"

const modules = import.meta.glob("./**/*.ts")
const testServerKey = "test-store-server-key"
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
async function setup() {
  const t = convexTest(schema, modules).withIdentity({
    subject: "owner1",
    issuer: "https://test.example",
  })
  const id = await t.mutation(api.organizations.createOwned, { name: "Branch store" })
  vi.stubEnv("STORE_SERVER_KEY", testServerKey)
  vi.stubEnv("BRANCH_ORGANIZATION_ID", id)
  return t
}

async function setupPublishedProduct(t: Awaited<ReturnType<typeof setup>>, quantity = 5) {
  const stockProductId = await t.mutation(api.stock.addProduct, {
    userId: "owner1",
    name: "Fone Branch X1",
    mlItemId: "MLB900001",
    category: "Eletronicos",
    quantity,
    minStock: 1,
    unitCost: 35,
    sellingPrice: 129.9,
  })

  const storeProductId = await t.mutation(api.storeCatalog.upsertStoreProduct, {
    userId: "owner1",
    stockProductId,
    title: "Fone Branch X1",
    slug: "fone-branch-x1",
    subtitle: "Som limpo para trabalho e jogo",
    description: "Produto publicado na loja propria.",
    price: 129.9,
    compareAtPrice: 169.9,
    status: "published",
    featured: true,
    sortOrder: 1,
  })

  return { stockProductId, storeProductId }
}

describe("store MVP", () => {
  it("lists only published products without operational cost fields", async () => {
    const t = await setup()
    await setupPublishedProduct(t)

    const draftStockId = await t.mutation(api.stock.addProduct, {
      userId: "owner1",
      name: "Produto oculto",
      mlItemId: "MLB900002",
      category: "Interno",
      quantity: 3,
      minStock: 1,
      unitCost: 10,
      sellingPrice: 50,
    })
    await t.mutation(api.storeCatalog.upsertStoreProduct, {
      userId: "owner1",
      stockProductId: draftStockId,
      title: "Produto oculto",
      slug: "produto-oculto",
      price: 50,
      status: "draft",
      featured: false,
    })

    const catalog = await t.query(api.storeCatalog.listPublishedProducts, { limit: 10 })
    expect(catalog.products).toHaveLength(1)
    expect(catalog.products[0].title).toBe("Fone Branch X1")
    expect(catalog.products[0]).not.toHaveProperty("unitCost")
    expect(catalog.products[0]).not.toHaveProperty("supplier")
    expect(catalog.products[0]).not.toHaveProperty("kanbanStatus")
  })

  it("adds cart items and rejects quantities above public availability", async () => {
    const t = await setup()
    const { storeProductId } = await setupPublishedProduct(t, 2)

    const cart = await t.mutation(api.storeCart.addItem, {
      cartTokenHash: "cart-hash-1",
      storeProductId,
      quantity: 2,
    })

    expect(cart.itemCount).toBe(2)
    expect(cart.subtotal).toBe(259.8)

    await expect(
      t.mutation(api.storeCart.addItem, {
        cartTokenHash: "cart-hash-1",
        storeProductId,
        quantity: 1,
      }),
    ).rejects.toThrow("estoque disponivel")
  })

  it("creates reservations, consumes them on payment, and keeps webhook idempotent", async () => {
    const t = await setup()
    const { storeProductId } = await setupPublishedProduct(t, 5)

    await t.mutation(api.storeCart.addItem, {
      cartTokenHash: "cart-hash-2",
      storeProductId,
      quantity: 2,
    })

    const pending = await t.mutation(api.storeCheckout.createPendingOrder, {
      cartTokenHash: "cart-hash-2",
      customer: {
        email: "cliente@example.com",
        name: "Cliente Branch",
      },
      shippingAddress: {
        name: "Cliente Branch",
        zipCode: "01001000",
        street: "Rua Teste",
        number: "123",
        district: "Centro",
        city: "Sao Paulo",
        state: "SP",
      },
    })

    expect(pending.order?.paymentStatus).toBe("pending")
    expect(pending.items).toHaveLength(1)

    const productDuringReservation = await t.query(api.storeCatalog.getProductBySlug, {
      slug: "fone-branch-x1",
    })
    expect(productDuringReservation?.availableQuantity).toBe(3)

    await t.mutation(api.storeCheckout.applyMercadoPagoPayment, {
      serverKey: testServerKey,
      orderNumber: pending.order!.orderNumber,
      mpPaymentId: "mp-payment-1",
      status: "paid",
      rawStatus: "approved",
      currency: "BRL",
      amount: pending.order!.grandTotal,
    })

    await t.mutation(api.storeCheckout.applyMercadoPagoPayment, {
      serverKey: testServerKey,
      orderNumber: pending.order!.orderNumber,
      mpPaymentId: "mp-payment-1",
      status: "paid",
      rawStatus: "approved",
      currency: "BRL",
      amount: pending.order!.grandTotal,
    })

    const stock = await t.query(api.stock.getDashboardData, { userId: "owner1" })
    const product = stock.products.find((row) => row.name === "Fone Branch X1")
    expect(product?.quantity).toBe(3)
    expect(stock.movements.filter((movement) => movement.externalSource === "store")).toHaveLength(
      1,
    )

    const finance = await t.query(api.finance.getDashboardData, { userId: "owner1" })
    const storeRevenue = finance.transactions.filter(
      (transaction) => transaction.externalSource === "store",
    )
    expect(storeRevenue).toHaveLength(1)
    expect(storeRevenue[0].amount).toBe(pending.order!.grandTotal)
  })

  it("rejects payment confirmation without the server-side key", async () => {
    const t = await setup()
    const { storeProductId } = await setupPublishedProduct(t, 1)

    await t.mutation(api.storeCart.addItem, {
      cartTokenHash: "cart-hash-3",
      storeProductId,
      quantity: 1,
    })
    const pending = await t.mutation(api.storeCheckout.createPendingOrder, {
      cartTokenHash: "cart-hash-3",
      customer: {
        email: "cliente@example.com",
        name: "Cliente Branch",
      },
      shippingAddress: {
        name: "Cliente Branch",
        zipCode: "01001000",
        street: "Rua Teste",
        number: "123",
        district: "Centro",
        city: "Sao Paulo",
        state: "SP",
      },
    })

    await expect(
      t.mutation(api.storeCheckout.applyMercadoPagoPayment, {
        serverKey: "wrong",
        orderNumber: pending.order!.orderNumber,
        mpPaymentId: "mp-payment-forged",
        status: "paid",
        rawStatus: "approved",
        currency: "BRL",
        amount: pending.order!.grandTotal,
      }),
    ).rejects.toThrow("Chave server-side invalida")
  })
})

async function sale(quantity = 1) {
  const t = await setup()
  const { storeProductId, stockProductId } = await setupPublishedProduct(t, quantity)
  async function checkout(cartTokenHash: string) {
    await t.mutation(api.storeCart.addItem, { cartTokenHash, storeProductId, quantity: 1 })
    const { order } = await t.mutation(api.storeCheckout.createPendingOrder, {
      cartTokenHash,
      customer: { email: "cliente@example.com", name: "Cliente" },
      shippingAddress: {
        name: "Cliente",
        zipCode: "01001000",
        street: "Rua",
        number: "1",
        district: "Centro",
        city: "São Paulo",
        state: "SP",
      },
    })
    expect(order?.grandTotal).toBe(144.8)
    return order!
  }
  const a = await checkout("a")
  async function read() {
    return await t.run(async (ctx) => ({
      stock: (await ctx.db.get(stockProductId))?.quantity,
      movements: (await ctx.db.query("stockMovements").take(5)).filter(
        (row) => row.externalSource === "store",
      ),
      ledger: await ctx.db.query("transactions").take(5),
      attempts: await ctx.db.query("storePaymentAttempts").take(5),
      queue: await ctx.db.query("opsTasks").take(5),
      order: await ctx.db.get(a._id),
    }))
  }
  const payment = {
    serverKey: testServerKey,
    orderNumber: a.orderNumber,
    mpPaymentId: "1337",
    status: "paid" as const,
    amount: 144.8,
    currency: "BRL",
  }
  return { a, t, checkout, read, payment, stockProductId }
}
const apply = api.storeCheckout.applyMercadoPagoPayment

describe("store payment reconciliation", () => {
  it.each([
    { amount: 100 },
    { amount: 144.81 },
    { amount: 144.801 },
    { currency: "USD" },
    { currency: undefined },
  ])("sends divergent payment %j to finance exactly once", async (change) => {
    const { t, read, payment } = await sale()
    for (let i = 0; i < 2; i++) await t.mutation(apply, { ...payment, ...change })
    expect(await read()).toMatchObject({
      stock: 1,
      movements: [],
      ledger: [],
      queue: [{ area: "finance", kind: "discrepancy", status: "open" }],
      order: { paymentStatus: "review" },
      attempts: [{ status: "review" }],
    })
  })
  it.each([true, false])(
    "does not sell the last unit twice after expiration (cleanup %s)",
    async (cleanup) => {
      vi.useFakeTimers()
      const { t, read, checkout, payment } = await sale()
      vi.setSystemTime(Date.now() + 21 * 60 * 1000)
      if (cleanup) await t.mutation(internal.storeReservations.releaseExpired, {})
      const b = await checkout("b")
      await t.mutation(apply, { ...payment, orderNumber: b.orderNumber, mpPaymentId: "2" })
      await t.mutation(apply, payment)
      await t.mutation(apply, payment)
      expect(await read()).toMatchObject({
        stock: 0,
        movements: [{ externalOrderId: b.orderNumber }],
        ledger: [{ externalOrderId: b.orderNumber }],
        queue: [{ area: "finance" }],
        order: { paymentStatus: "review" },
      })
    },
  )
  it("does not claim a unit withdrawn after reservation", async () => {
    const { t, read, payment, stockProductId } = await sale()
    await t.run((ctx) => ctx.db.patch(stockProductId, { quantity: 0 }))
    await t.mutation(apply, payment)
    expect(await read()).toMatchObject({
      stock: 0,
      movements: [],
      ledger: [],
      queue: [{ area: "finance" }],
    })
  })
  it("keeps payment IDs bound to their order and refuses another organization", async () => {
    vi.useFakeTimers()
    const { t, a, payment, checkout, read } = await sale(2)
    const b = await checkout("b")
    expect(b.orderNumber).not.toBe(a.orderNumber)
    await t.mutation(apply, payment)
    await expect(t.mutation(apply, { ...payment, orderNumber: b.orderNumber })).rejects.toThrow(
      "outro pedido",
    )
    vi.stubEnv("BRANCH_ORGANIZATION_ID", "other")
    await expect(t.mutation(apply, { ...payment, status: "refunded" })).rejects.toThrow()
    expect(await read()).toMatchObject({
      stock: 1,
      movements: [{ externalOrderId: a.orderNumber }],
      ledger: [{ amount: 144.8 }],
      attempts: [{ status: "paid" }],
    })
  })
  it("will not reverse a different payment or count two approvals", async () => {
    const { t, payment, read } = await sale()
    await t.mutation(apply, payment)
    await t.mutation(apply, { ...payment, mpPaymentId: "2" })
    await t.mutation(apply, { ...payment, mpPaymentId: "3", status: "refunded" })
    expect(await read()).toMatchObject({
      stock: 0,
      movements: [{ quantity: 1 }],
      ledger: [{ amount: 144.8 }],
      queue: [{ area: "finance" }, { area: "finance" }],
      order: { paymentStatus: "paid" },
    })
  })
  it("handles replays, partial review and total refund via the local MP route without restocking", async () => {
    const { t, a, read } = await sale()
    vi.stubEnv("MERCADO_PAGO_STORE_ACCESS_TOKEN", "test")
    vi.spyOn(storeClient, "getStoreConvexClient").mockReturnValue(
      t as unknown as ReturnType<typeof storeClient.getStoreConvexClient>,
    )
    async function event(status: string, refunded: number) {
      vi.stubGlobal("fetch", async () =>
        Response.json({
          id: 1337,
          status,
          transaction_amount: "144.80",
          currency_id: "BRL",
          transaction_amount_refunded: refunded,
          external_reference: a.orderNumber,
        }),
      )
      const response = await POST(
        new NextRequest("https://example.test/notify?data.id=1337", { method: "POST" }),
      )
      expect(response.status).toBe(200)
    }
    await event("approved", 0)
    await event("approved", 10)
    await event("approved", 10)
    expect(await read()).toMatchObject({
      ledger: [{ kind: "income", amount: 144.8 }],
      queue: [{ area: "finance" }],
    })
    await event("refunded", 144.8)
    await event("refunded", 144.8)
    await event("approved", 0)
    const state = await read()
    const categories = await t.run((ctx) => ctx.db.query("categories").take(100))
    const report = reconcileDreCash(state.ledger, categories, [{ _id: "card-1", type: "card" }])
    expect(report.excluded).toEqual([])
    expect(
      report.groups.reduce((sum, g) => sum + (g.kind === "income" ? g.amount : -g.amount), 0),
    ).toBe(0)
    expect(state).toMatchObject({
      queue: [{ status: "closed" }],
      stock: 0,
      movements: [{ quantity: 1 }],
      order: { paymentStatus: "refunded" },
      attempts: [{ status: "refunded" }],
      ledger: [
        { kind: "income", amount: 144.8 },
        { kind: "expense", amount: 144.8, linkedSourceTransactionId: state.ledger[0]._id },
      ],
    })
  })
})

it("conserva a preferência original e a reserva da tentativa atual quando outra é recusada", async () => {
  const { t, a, payment, read } = await sale()
  const attach = (mpPreferenceId: string) =>
    t.mutation(api.storeCheckout.attachPaymentPreference, {
      serverKey: testServerKey,
      orderId: a._id,
      mpPreferenceId,
    })
  const first = await attach("one")
  expect(first.preferenceId).toBe("one")
  expect(await attach("two")).toEqual(first)
  await t.mutation(apply, { ...payment, mpPreferenceId: "one", status: "pending" })
  await t.mutation(apply, {
    ...payment,
    mpPreferenceId: "two",
    mpPaymentId: "stale",
    status: "pending",
  })
  await t.mutation(apply, {
    ...payment,
    mpPreferenceId: "one",
    mpPaymentId: "old",
    status: "failed",
  })
  await t.mutation(apply, { ...payment, mpPreferenceId: "one" })
  expect(await read()).toMatchObject({
    order: { paymentStatus: "paid", mpPaymentId: payment.mpPaymentId, mpPreferenceId: "one" },
    movements: [{ quantity: 1 }],
    ledger: [{ kind: "income" }],
    queue: [],
  })
})
it("encaminha para conciliação o estorno integral após tratamento manual da devolução parcial", async () => {
  const { t, payment, read, a } = await sale()
  await t.mutation(apply, payment)
  await t.mutation(apply, { ...payment, status: "review" })
  const [task] = (await read()).queue
  await t.mutation(api.ops.decide, {
    organizationId: a.organizationId,
    id: task._id,
    action: "resolve",
    version: 1,
    reason: "Já conciliado manualmente",
  })
  for (let i = 0; i < 2; i++) await t.mutation(apply, { ...payment, status: "refunded" })
  expect(await read()).toMatchObject({
    ledger: [{ kind: "income" }],
    queue: [{ status: "closed" }, { status: "open" }],
  })
})
