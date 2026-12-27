/// <reference types="vite/client" />
// Generated test fixtures only. All records belong to a disposable synthetic database.
import { convexTest } from "convex-test"
import { describe, it, expect } from "vitest"
import schema from "./schema"
import { api } from "./_generated/api"
import { sampleFile, approved } from "../tests/cards-helper"
import {
  divideCents,
  cycleDay,
  firstDue,
  parseCents,
  readStatement,
  statementDate,
} from "../lib/finance/cards"
import { registerPurchase } from "./cardsCore"
import { requireActiveOrg } from "./tenant"
const modules = import.meta.glob("./**/*.ts")
async function setup(personal = false) {
  const db = convexTest(schema, modules)
  const as = (subject: string) =>
    db.withIdentity({ subject, issuer: "https://example.test", email: subject + "@example.test" })
  const owner = as("owner"),
    admin = as("admin"),
    stock = as("stock"),
    foreign = as("other")
  const organizationId = await owner.mutation(api.organizations.createOwned, {
    name: "Empresa de teste",
  })
  for (const [member, role] of [
    [admin, "admin"],
    [stock, "stock"],
  ] as const) {
    await member.run(async (ctx) =>
      ctx.db.insert("organizationMembers", {
        organizationId,
        authUserId: (await ctx.auth.getUserIdentity())!.tokenIdentifier,
        status: "active",
        role,
        createdAt: 1,
        updatedAt: 1,
      }),
    )
  }
  const org = { organizationId }
  const memberId = (await owner.query(api.cards.overview, org)).members[0]._id
  const fields = {
    ...org,
    memberId,
    alias: "Compras",
    ownership: personal ? ("personal" as const) : ("business" as const),
    mixed: personal,
    payer: personal ? ("holder" as const) : ("company" as const),
    closes: 25,
    due: 10,
    account: "Corrente",
  }
  const cardId = await owner.mutation(api.cards.save, fields)
  const card = { ...org, cardId }
  const add = {
    ...card,
    requestId: "purchase",
    title: "Produto",
    amountCents: 60000,
    installments: 1,
    date: "2024-01-05",
    alreadyPaid: 0,
    interest: 0,
    stock: true,
  }
  const list = () => owner.query(api.cards.cycles, { ...card, from: "2024-01" })
  const cash = () =>
    owner.query(api.finance.getWorkspaceSummary, {
      ...org,
      startDate: "2024-01-01",
      endDate: "2024-12-31",
    })
  const bills = async () =>
    (await owner.query(api.payables.list, { ...org, month: "2024-02" })).rows
  return { db, org, owner, admin, stock, foreign, card, fields, add, list, cash, bills }
}
describe("Cartões e reembolsos", () => {
  it("arredonda em centavos, prevê o fechamento e lê apenas CSV coerente", () => {
    expect(divideCents(10000, 3)).toEqual([3334, 3333, 3333])
    expect(cycleDay("2024-02", 31)).toBe("2024-02-29")
    expect(firstDue("2024-12-26", 25, 10)).toBe("2025-02-10")
    const parsed = readStatement('data;nome;valor\r\n29/02/2024;"teste; dois";"R$ 1.105,37"\r\n')
    expect(statementDate(parsed.rows[0][0])).toBe("2024-02-29")
    expect(parseCents(parsed.rows[0][2])).toBe(110537)
    expect(() => readStatement('a;b;c\n"teste')).toThrow()
    expect(() => parseCents("12,222")).toThrow()
  })
  it("mantém somente as seis restantes de uma compra em dez vezes e agrega por cartão", async () => {
    const { owner, card, add, list, org, bills, fields } = await setup()
    const input = {
      ...add,
      amountCents: 600000,
      installments: 10,
      alreadyPaid: 4,
      firstDate: "2024-02-10",
    }
    await owner.mutation(api.cards.add, input)
    await owner.mutation(api.cards.add, input)
    expect(await list()).toHaveLength(6)
    expect((await list()).reduce((n, c) => n + c.total, 0)).toBe(360000)
    await owner.mutation(api.cards.add, { ...add, requestId: "second" })
    expect(await bills()).toMatchObject([{ amount: 1200 }])
    const id = await owner.mutation(api.cards.save, { ...fields, alias: "Viagens" })
    await owner.mutation(api.cards.add, { ...add, cardId: id, requestId: "third" })
    expect(await bills()).toHaveLength(2)
    const current = (await owner.query(api.cards.overview, org)).cards.find(
      (c) => c._id === card.cardId,
    )!
    await owner.mutation(api.cards.archive, {
      ...card,
      updatedAt: current.updatedAt,
      archived: true,
    })
    await expect(owner.mutation(api.cards.add, { ...add, requestId: "fourth" })).rejects.toThrow(
      /arquivado/,
    )
    expect(await list()).toHaveLength(6)
  })
  it("exige aprovação e prova, aceita duas baixas sem duplicar o principal na DRE e preserva a trilha", async () => {
    const { owner, add, org, bills, cash, stock } = await setup()
    await owner.mutation(api.cards.add, { ...add, interest: 230 })
    const [first] = await bills()
    const target = { ...org, billId: first._id, paidOn: "2024-02-10", recordCash: true }
    await expect(
      owner.mutation(api.payables.pay, { ...target, expectedUpdatedAt: first.updatedAt }),
    ).rejects.toThrow(/Aprovação/)
    const data = await approved(owner, target)
    await expect(owner.mutation(api.payables.pay, { ...data, proof: undefined })).rejects.toThrow(
      /comprovante/,
    )
    const partial = { ...data, amountCents: 30000, requestId: "half" }
    await Promise.all([
      owner.mutation(api.payables.pay, partial),
      owner.mutation(api.payables.pay, partial),
    ])
    const [pending] = await bills()
    expect(pending.amount).toBe(302.3)
    expect((await cash()).dreTotals).toEqual([])
    const final = {
      ...target,
      expectedUpdatedAt: pending.updatedAt,
      proof: await sampleFile(owner, org.organizationId),
    }
    await expect(
      owner.mutation(api.payables.pay, { ...final, amountCents: 30231 }),
    ).rejects.toThrow(/saldo/)
    await owner.mutation(api.payables.pay, final)
    expect(await cash()).toMatchObject({ expense: 602.3, dreTotals: [{ amount: 2.3 }] })
    const item = { ...org, billId: first._id }
    await expect(stock.mutation(api.payables.reopen, { ...item, reason: "Erro" })).rejects.toThrow()
    await owner.mutation(api.payables.reopen, { ...item, reason: "Pagamento incorreto" })
    expect((await cash()).expense).toBe(0)
    const log = await owner.query(api.payables.history, item)
    expect(log.payments).toHaveLength(2)
    expect(log.payments.every((p) => p.reversed)).toBe(true)
  })
  it("evita reaproveitar uma aprovação após mudar o valor da fatura", async () => {
    const { owner, add, org, bills } = await setup()
    await owner.mutation(api.cards.add, add)
    const [bill] = await bills()
    const approvedData = await approved(owner, {
      ...org,
      billId: bill._id,
      paidOn: "2024-02-10",
      recordCash: true,
    })
    await owner.mutation(api.cards.add, { ...add, requestId: "change", amountCents: 200 })
    await expect(owner.mutation(api.payables.pay, approvedData)).rejects.toThrow(/alterada/)
    expect(await bills()).toMatchObject([{ approval: "draft", amount: 602 }])
  })
  it("isola gastos pessoais, impede autoaprovação e libera exclusivamente o valor solicitado", async () => {
    const { owner, admin, foreign, stock, card, add, org, bills, list, cash } = await setup(true)
    await owner.mutation(api.cards.add, add)
    expect(await bills()).toHaveLength(0)
    const [cycle] = await list()
    const target = { ...org, cycleId: cycle._id }
    await expect(stock.query(api.cards.detail, target)).rejects.toThrow()
    await expect(foreign.query(api.cards.overview, org)).rejects.toThrow()
    await expect(stock.mutation(api.cards.add, { ...add, requestId: "other" })).rejects.toThrow()
    await expect(
      admin.mutation(api.cards.reconcile, { ...card, rows: [], month: cycle.month, batch: "x" }),
    ).rejects.toThrow()
    const request = {
      ...target,
      updatedAt: cycle.updatedAt,
      reason: "Reposição",
      paidOn: "2024-02-10",
      dueDate: "2024-02-15",
      invoice: await sampleFile(owner, org.organizationId, "invoice"),
      proof: await sampleFile(owner, org.organizationId),
    }
    const billId = await owner.mutation(api.cards.claim, request)
    await expect(owner.mutation(api.cards.claim, request)).rejects.toThrow()
    const bill = await owner.run((ctx) => ctx.db.get(billId))
    const decision = { ...org, id: bill!.approvalId!, action: "approve" as const, version: 1 }
    await expect(owner.mutation(api.ops.decide, decision)).rejects.toThrow(/Outro administrador/)
    await admin.mutation(api.ops.decide, decision)
    await owner.mutation(api.payables.pay, {
      ...org,
      billId,
      expectedUpdatedAt: bill!.updatedAt,
      proof: await sampleFile(owner, org.organizationId),
      paidOn: "2024-02-15",
      recordCash: true,
    })
    expect(await cash()).toMatchObject({ expense: 600, dreTotals: [] })
    expect(await list()).toMatchObject([{ paidCents: 60000, status: "paid" }])
  })
  it("concilia CSV sem duplicar compra, detecta reimportação, desfaz e limita estorno", async () => {
    const { owner, add, card, org, list } = await setup()
    await owner.mutation(api.cards.add, add)
    const [cycle] = await list()
    const detail = () => owner.query(api.cards.detail, { ...org, cycleId: cycle._id })
    const lineId = (await detail()).lines[0]._id
    const row = {
      date: add.date,
      description: "teste",
      amount: add.amountCents,
      stock: true,
      separate: false,
    }
    const target = { ...card, batch: "csv1", month: "2024-02" }
    await expect(owner.mutation(api.cards.reconcile, { ...target, rows: [row] })).rejects.toThrow(
      /mesmo valor/,
    )
    const rows = [
      { ...row, lineId },
      { ...row, amount: 135, description: "outro" },
    ]
    expect(await owner.mutation(api.cards.reconcile, { ...target, rows })).toEqual({
      inserted: 2,
      skipped: 0,
    })
    expect(await owner.mutation(api.cards.reconcile, { ...target, batch: "csv2", rows })).toEqual({
      inserted: 0,
      skipped: 2,
    })
    expect((await list())[0].total).toBe(60135)
    const id = (await detail()).imports.find((i) => i.decision === "new")!._id
    await owner.mutation(api.cards.undoImport, { ...org, id })
    expect((await list())[0].total).toBe(60000)
    const credit = {
      ...org,
      id: lineId,
      reason: "Devolução",
      month: "2024-02",
      requestId: "a",
      amount: 20000,
    }
    await owner.mutation(api.cards.credit, credit)
    await owner.mutation(api.cards.credit, credit)
    expect((await list())[0].total).toBe(40000)
    await expect(
      owner.mutation(api.cards.credit, { ...credit, requestId: "b", amount: 40001 }),
    ).rejects.toThrow()
  })
  it("compra já paga não é exibida como cobrança a vencer e não gera caixa antes da conciliação", async () => {
    const { owner, org, cash, bills } = await setup()
    const ids = await owner.run(async (ctx) =>
      registerPurchase(ctx, await requireActiveOrg(ctx, org.organizationId), {
        purchaseId: "test",
        date: "2024-02-01",
        method: "paid",
        title: "A",
        amountCents: 20000,
      }),
    )
    expect(await bills()).toMatchObject([{ _id: ids[0], recognitionOnly: true }])
    expect(
      (await owner.query(api.payables.upcoming, { ...org, today: "2024-02-01" })).rows,
    ).toEqual([])
    expect((await cash()).expense).toBe(0)
  })
})

it("vincula a saída existente ao cartão pessoal exclusivo e preserva o lançamento ao reabrir", async () => {
  const { owner, org, fields, add, bills, cash } = await setup()
  const cardId = await owner.mutation(api.cards.save, {
    ...fields,
    ownership: "personal",
    alias: "Cartão de teste A",
  })
  await owner.mutation(api.cards.add, { ...add, cardId })
  const [bill] = await bills()
  const approval = await approved(owner, {
    ...org,
    billId: bill._id,
    recordCash: true,
    paidOn: "2024-02-09",
  })
  const categoryId = await owner.mutation(api.finance.addCategory, {
    ...org,
    name: "Débito do cartão",
    kind: "expense",
  })
  const transactionId = await owner.mutation(api.finance.addTransaction, {
    ...org,
    categoryId,
    description: "Pagamento importado",
    date: approval.paidOn,
    amount: 600,
    kind: "expense",
  })
  await owner.mutation(api.payables.pay, {
    ...approval,
    proof: undefined,
    recordCash: false,
    transactionId,
  })
  expect(await cash()).toMatchObject({
    expense: 600,
    dreTotals: [],
    transactions: [{ _id: transactionId, payableId: bill._id }],
  })
  await owner.mutation(api.payables.reopen, { ...org, billId: bill._id, reason: "Conta incorreta" })
  expect(await cash()).toMatchObject({
    expense: 600,
    dreTotals: [{ amount: 600 }],
    transactions: [{ _id: transactionId }],
  })
})

it("separa o adiantamento das parcelas a vencer sem gerar pagamento ou cobrança duplicada", async () => {
  const { owner, org, bills, cash } = await setup()
  const input = {
    purchaseId: "part",
    date: "2024-02-01",
    dueDate: "2024-02-07",
    method: "pending" as const,
    title: "Reposição",
    amountCents: 12000,
    paidCents: 2000,
    installments: 3,
  }
  const run = () =>
    owner.run(async (ctx) =>
      registerPurchase(ctx, await requireActiveOrg(ctx, org.organizationId), input),
    )
  const ids = await run()
  expect(await run()).toEqual(ids)
  expect(ids).toHaveLength(4)
  expect(await bills()).toMatchObject([
    { amount: 20, recognitionOnly: true },
    { amount: 33.34, recognitionOnly: false },
  ])
  expect(
    (await owner.query(api.payables.upcoming, { ...org, today: "2024-02-01" })).rows,
  ).toMatchObject([{ amount: 33.34 }])
  expect((await cash()).expense).toBe(0)
})

it("permite solicitação do titular fora do financeiro sem abrir dados da conta pagadora", async () => {
  const { owner, org, stock, fields, add } = await setup()
  const memberId = await stock.run(
    async (ctx) =>
      (
        await ctx.db
          .query("organizationMembers")
          .withIndex("by_organization_and_auth_user", (q) =>
            q
              .eq("organizationId", org.organizationId)
              .eq("authUserId", "https://example.test|stock"),
          )
          .unique()
      )?._id,
  )
  expect(memberId).toBeTruthy()
  const cardId = await owner.mutation(api.cards.save, {
    ...fields,
    memberId: memberId!,
    alias: "Cartão de teste B",
    ownership: "personal",
    payer: "holder",
    mixed: true,
  })
  const info = await stock.query(api.cards.overview, org)
  expect(info.cards).toHaveLength(1)
  expect(info.cards[0]).toMatchObject({ mine: true, account: "" })
  expect(info.members).toHaveLength(0)
  await stock.mutation(api.cards.add, { ...add, cardId })
  const [cycle] = await stock.query(api.cards.cycles, { ...org, cardId, from: "2024-02" })
  const billId = await stock.mutation(api.cards.claim, {
    ...org,
    cycleId: cycle._id,
    updatedAt: cycle.updatedAt,
    invoice: await sampleFile(stock, org.organizationId, "invoice"),
    proof: await sampleFile(stock, org.organizationId),
    reason: "Compra",
    paidOn: "2024-02-11",
    dueDate: "2024-02-15",
  })
  await expect(stock.query(api.payables.history, { ...org, billId })).rejects.toThrow()
  const bill = await owner.run((ctx) => ctx.db.get(billId))
  await owner.mutation(api.ops.decide, {
    ...org,
    id: bill!.approvalId!,
    action: "approve",
    version: 1,
  })
})
