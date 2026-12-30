/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import schema from "./schema"
import { projectCash } from "../lib/finance/outlook"
import { businessDay } from "../lib/finance/payment-calendar"

const modules = import.meta.glob("./**/*.ts")
const today = "2024-01-05"
afterEach(() => vi.useRealTimers())

async function setup() {
  const db = convexTest(schema, modules)
  const as = (subject: string) => db.withIdentity({ issuer: "https://outlook.test", subject })
  const owner = as("owner")
  const organizationId = await owner.mutation(api.organizations.createOwned, {
    name: "Teste de projeção",
  })
  const cash = (days: 30 | 60 | 90 = 90) =>
    owner.query(api.outlook.cash, { organizationId, today, days })
  const member = async (role: "finance" | "stock") => {
    const user = as(role)
    await user.run(async (ctx) =>
      ctx.db.insert("organizationMembers", {
        role,
        organizationId,
        status: "active",
        authUserId: (await ctx.auth.getUserIdentity())!.tokenIdentifier,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    )
    return user
  }
  return { db, owner, as, member, organizationId, cash }
}

it("protege o caixa, o estoque e a empresa ativa mesmo com ID fornecido pelo cliente", async () => {
  const { db, as, member, owner, organizationId } = await setup()
  const finance = await member("finance"),
    stock = await member("stock")
  const args = { organizationId, today, days: 30 as const }
  const other = await as("other").mutation(api.organizations.createOwned, { name: "Outra empresa" })
  await expect(db.query(api.outlook.cash, args)).rejects.toThrow()
  await expect(owner.query(api.outlook.cash, { ...args, organizationId: other })).rejects.toThrow()
  await expect(owner.query(api.outlook.stock, { organizationId: other, today })).rejects.toThrow()
  await expect(stock.query(api.outlook.cash, args)).rejects.toThrow()
  await expect(finance.query(api.outlook.stock, { organizationId, today })).rejects.toThrow()
  await expect(stock.query(api.outlook.stock, { organizationId, today })).rejects.toThrow()
  expect(await finance.query(api.outlook.cash, args)).toMatchObject({
    stockStatus: "restricted",
    inventory: null,
  })
  await expect(owner.query(api.outlook.cash, { ...args, today: "2024-02-31" })).rejects.toThrow()
})

it("considera só o saldo aberto das repetições e exclui liquidações, conciliação, agenda e vendas externas", async () => {
  const { owner, organizationId, cash, db } = await setup()
  await owner.mutation(api.payables.create, {
    organizationId,
    requestId: "repetir",
    amount: 100.99,
    title: "Aluguel",
    type: "fixed",
    note: "",
    dueDate: "2024-01-01",
    repeatCount: 3,
  })
  const rows = await db.run((ctx) =>
    ctx.db
      .query("bills")
      .withIndex("by_organization_due_date", (q) => q.eq("organizationId", organizationId))
      .take(3),
  )
  await db.run(async (ctx) => {
    await ctx.db.patch(rows[0]._id, { paidCents: 9001 })
    await ctx.db.patch(rows[2]._id, { status: "paid" })
    const family = {
      organizationId,
      userId: "test",
      categoryId: rows[0].categoryId,
      createdAt: 1,
      amount: 25.01,
    }
    const bill = {
      ...family,
      title: "Ignorar",
      kind: "payable" as const,
      status: "pending" as const,
      dueDate: today,
      updatedAt: 1,
    }
    await ctx.db.insert("bills", { ...bill, recognitionOnly: true })
    await ctx.db.insert("bills", { ...bill, agendaOnly: true })
    await ctx.db.insert("bills", { ...bill, title: "Entrada", kind: "receivable" })
    const tx = { ...family, kind: "expense" as const, description: "Despesa", date: "2024-01-09" }
    await ctx.db.insert("transactions", tx)
    await ctx.db.insert("transactions", { ...tx, payableId: rows[0]._id })
    await ctx.db.insert("transactions", { ...tx, paymentMethod: "credit", payStatus: "pending" })
    await ctx.db.insert("transactions", { ...tx, kind: "income", externalSource: "ml" })
    await ctx.db.insert("transactions", { ...tx, kind: "income", date: today })
  })
  const page = await cash(30)
  expect(page.events).toHaveLength(4)
  expect(projectCash(page.events!, today, 30, null)).toMatchObject({
    incoming: 2501,
    outgoing: 1098 + 10099 + 2501,
    overdue: 1098,
  })
})

it("soma só o adicional da assinatura e o substitui pela cobrança real sem mudar a previsão", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(today + "T15:00:00Z"))
  const { owner, organizationId, cash, db } = await setup()
  const memberId = (await owner.query(api.cards.overview, { organizationId })).members[0]._id
  const cardId = await owner.mutation(api.cards.save, {
    organizationId,
    memberId,
    alias: "Compras",
    ownership: "business",
    mixed: false,
    payer: "company",
    closes: 25,
    due: 10,
    account: "Banco",
  })
  const id = await owner.mutation(api.cards.subscribe, {
    organizationId,
    cardId,
    requestId: "mensal",
    title: "Plano",
    date: today,
    firstDate: "2024-02-10",
    amountCents: 1990,
  })
  await owner.mutation(api.cards.add, {
    organizationId,
    cardId,
    requestId: "produto",
    title: "Produto",
    amountCents: 34933,
    firstDate: "2024-03-10",
    installments: 1,
    date: today,
    alreadyPaid: 0,
    interest: 0,
    stock: true,
  })
  const result = async () => projectCash((await cash()).events!, today, 90, null)
  expect(await result()).toMatchObject({ cards: 38913, subscriptions: 1990, outgoing: 38913 })
  vi.setSystemTime(new Date("2024-02-05T15:00:00Z"))
  await db.mutation(internal.cards.renewSubscription, { id, today: "2024-02-05" })
  expect(await result()).toMatchObject({ cards: 38913, subscriptions: 0, outgoing: 38913 })
})

it("usa a demanda verificada do vendedor ativo, reservas, compras a caminho e custo físico", async () => {
  const { owner, db, organizationId, cash } = await setup()
  const date = businessDay()
  const demand = await db.run(async (ctx) => {
    const now = Date.now(),
      sellerId = "42"
    await ctx.db.insert("mercadoLivreAccounts", {
      organizationId,
      appUserId: "test",
      mlUserId: sellerId,
      accessToken: "synthetic",
      refreshToken: "synthetic",
      expiresIn: 300,
      expiresAt: now + 300000,
      createdAt: now,
      updatedAt: now,
    })
    const productId = await ctx.db.insert("supplyInventory", {
      organizationId,
      sku: "PROD",
      variation: "",
      name: "Produto",
      quantity: 10,
      reserved: 3,
      full: 2,
      fullBlocked: 1,
      transit: 4,
      blocked: 2,
      unitCost: 15,
      coverageDays: 30,
      version: 1,
      updatedAt: now,
    })
    const purchaseId = await ctx.db.insert("supplyOrders", {
      organizationId,
      actor: "test",
      buyer: "test",
      channel: "Loja",
      number: "12",
      reference: "test",
      date,
      freightCents: 0,
      method: "unknown",
      status: "ordered",
      version: 1,
    })
    await ctx.db.insert("supplyLines", {
      organizationId,
      productId,
      purchaseId,
      quantity: 5,
      pending: 5,
      damaged: 0,
      received: 0,
      dueDate: date,
    })
    await ctx.db.insert("fullLinks", {
      organizationId,
      productId,
      sellerId,
      itemId: "MLB12345",
      variationId: "",
      inventoryId: "inv",
      verifiedAt: now,
      checkedAt: now,
      available: 2,
      unavailable: 1,
      createdBy: "test",
    })
    return ctx.db.insert("fullDemand", {
      organizationId,
      sellerId,
      productId,
      units: 60,
      periodEnd: date,
      complete: true,
      seenAt: now,
    })
  })
  const read = () => owner.query(api.outlook.stock, { organizationId, today: date })
  expect((await cash()).inventory?.total).toEqual({ units: 17, cents: 25500, unpriced: 0 })
  expect(await read()).toMatchObject({
    available: true,
    products: [{ units: 60, available: 7, plan: { coverage: 4, buy: 42, incoming: 5 } }],
  })
  await db.run((ctx) => ctx.db.patch(demand, { complete: false }))
  expect(await read()).toMatchObject({
    products: [{ units: null, plan: { coverage: null, buy: null } }],
  })
  await db.run((ctx) => ctx.db.patch(demand, { complete: true, sellerId: "999" }))
  expect(await read()).toMatchObject({ products: [{ units: null }] })
})

it("não divulga totais parciais quando há mais títulos do que o limite da consulta", async () => {
  const { db, owner, organizationId, cash } = await setup()
  const categoryId = await owner.mutation(api.finance.addCategory, {
    organizationId,
    name: "Receita",
    kind: "income",
  })
  await db.run(async (ctx) => {
    for (let i = 0; i < 401; i++)
      await ctx.db.insert("bills", {
        organizationId,
        categoryId,
        userId: "test",
        title: "Recebível",
        kind: "receivable",
        amount: 10,
        dueDate: today,
        status: "pending",
        createdAt: i,
        updatedAt: i,
      })
  })
  expect((await cash(30)).events).toBeNull()
})
