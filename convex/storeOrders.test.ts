/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import schema from "./schema"
import { api } from "./_generated/api"

const modules = import.meta.glob("./**/*.ts")
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

async function fixture() {
  const t = convexTest(schema, modules)
  const as = (subject: string) => t.withIdentity({ subject, issuer: "https://example.test" })
  const owner = as("seller"),
    a = as("a"),
    b = as("b")
  const organizationId = await owner.mutation(api.organizations.createOwned, {
    name: "Loja de teste",
  })
  vi.stubEnv("BRANCH_ORGANIZATION_ID", organizationId)
  const stockProductId = await owner.mutation(api.stock.addProduct, {
    userId: "seller",
    name: "Fone de teste",
    mlItemId: "MLB33130",
    category: "Fones",
    quantity: 25,
    minStock: 1,
    unitCost: 30,
    sellingPrice: 100,
  })
  const storeProductId = await owner.mutation(api.storeCatalog.upsertStoreProduct, {
    userId: "seller",
    stockProductId,
    title: "Fone azul",
    slug: "fone-azul",
    price: 100,
    status: "published",
    featured: false,
  })
  const createCart = (cartTokenHash: string) =>
    t.mutation(api.storeCart.addItem, { storeProductId, cartTokenHash, quantity: 1 })
  const input = (cartTokenHash: string) => ({
    cartTokenHash,
    customer: { email: "contato@example.test", name: "Cliente " + cartTokenHash },
    shippingAddress: {
      name: "Teste",
      zipCode: "01001000",
      street: "Rua de Teste",
      number: "123",
      district: "Centro",
      city: "São Paulo",
      state: "SP",
    },
  })
  await createCart("first")
  const { order } = await a.mutation(api.storeCheckout.createPendingOrder, {
    ...input("first"),
    clerkUserId: "a",
  })
  if (!order) throw new Error("Pedido de teste ausente.")
  return { t, a, b, as, createCart, input, order }
}

it("consulta o histórico da sessão e da empresa, mesmo depois de pedidos mais recentes de outro cliente", async () => {
  const { t, a, b, as, createCart, input, order } = await fixture()
  for (let i = 0; i < 4; i++) {
    const token = "other" + i
    await createCart(token)
    await b.mutation(api.storeCheckout.createPendingOrder, input(token))
  }
  const list = api.storeOrders.listCustomerOrders
  expect(await a.query(list, { limit: 1 })).toMatchObject([
    { order: { orderNumber: order.orderNumber } },
  ])
  expect(await b.query(list, {})).toHaveLength(4)
  expect(await b.query(list, { clerkUserId: "a" })).toEqual([])
  expect(await t.query(list, { clerkUserId: "a" })).toEqual([])
  expect(await t.query(list, {})).toEqual([])
  const other = await as("seller2").mutation(api.organizations.createOwned, { name: "Outra loja" })
  vi.stubEnv("BRANCH_ORGANIZATION_ID", other)
  expect(await a.query(list, {})).toEqual([])
})

it("exige a conta do pedido em detalhes e na retomada, mesmo com e-mail e cookie do carrinho", async () => {
  const { t, a, b, order, input, createCart } = await fixture()
  const args = { orderNumber: order.orderNumber, email: order.email, cartTokenHash: "first" }
  const read = api.storeOrders.getPublicOrderStatus
  expect(await a.query(read, { orderNumber: order.orderNumber })).toMatchObject({
    order: { orderNumber: order.orderNumber },
    items: [{ title: "Fone azul" }],
  })
  for (const client of [t, b]) {
    expect(await client.query(read, args)).toBeNull()
    await expect(
      client.mutation(api.storeCheckout.createPendingOrder, input("first")),
    ).rejects.toThrow()
  }
  expect((await a.mutation(api.storeCheckout.createPendingOrder, input("first"))).reused).toBe(true)
  await createCart("new")
  for (const client of [t, b]) {
    await expect(
      client.mutation(api.storeCheckout.createPendingOrder, { ...input("new"), clerkUserId: "a" }),
    ).rejects.toThrow()
  }
})

it("o pedido de visitante exige o carrinho de origem dentro da validade e não altera cadastro por e-mail", async () => {
  const { t, a, input, order, createCart } = await fixture()
  await createCart("guest")
  const result = await t.mutation(api.storeCheckout.createPendingOrder, input("guest"))
  const guest = result.order!
  expect(guest.customerId).not.toBe(order.customerId)
  expect(await t.run((ctx) => ctx.db.get(order.customerId!))).toMatchObject({
    name: "Cliente first",
    clerkUserId: "a",
  })
  const read = api.storeOrders.getPublicOrderStatus
  const lookup = { orderNumber: guest.orderNumber }
  expect(await t.query(read, { ...lookup, email: guest.email })).toBeNull()
  expect(await a.query(read, { ...lookup, cartTokenHash: "first" })).toBeNull()
  const key = { ...lookup, cartTokenHash: "guest" }
  expect(await t.query(read, key)).toMatchObject({ order: lookup })
  await t.run((ctx) => ctx.db.patch(guest.cartId, { expiresAt: Date.now() - 1 }))
  expect(await t.query(read, key)).toBeNull()
  expect(await a.query(api.storeOrders.listCustomerOrders, {})).toHaveLength(1)
})

it("usa o carrinho atual após mais de dez compras no mesmo navegador", async () => {
  const { a, order, createCart, input } = await fixture()
  const ids = new Set([order._id])
  for (let i = 0; i < 11; i++) {
    await createCart("first")
    const next = await a.mutation(api.storeCheckout.createPendingOrder, input("first"))
    expect(next.reused).toBe(false)
    ids.add(next.order!._id)
  }
  expect(ids.size).toBe(12)
})
it("bloqueia a retomada após vinte minutos, mesmo antes da rotina de limpeza", async () => {
  vi.useFakeTimers()
  const { a, input } = await fixture()
  vi.setSystemTime(Date.now() + 20 * 60 * 1000)
  await expect(a.mutation(api.storeCheckout.createPendingOrder, input("first"))).rejects.toThrow()
})
