/// <reference types="vite/client" />
// Generated test fixtures only. All records belong to a disposable synthetic database.
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest"
import schema from "./schema"
import crons from "./crons"
import { api, internal } from "./_generated/api"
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
    finance = as("finance"),
    stock = as("stock"),
    foreign = as("other")
  const organizationId = await owner.mutation(api.organizations.createOwned, {
    name: "Empresa de teste",
  })
  for (const [member, role] of [
    [admin, "admin"],
    [finance, "finance"],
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
  return { db, org, owner, admin, finance, stock, foreign, card, fields, add, list, cash, bills }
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
  it("preserva os vínculos, crédito e aprovação ao tentar alterar o CSV de uma fatura aprovada", async () => {
    const { owner, finance, add, card, org, list, bills } = await setup()
    await owner.mutation(api.cards.add, add)
    const [cycle] = await list()
    const detail = () => finance.query(api.cards.detail, { ...org, cycleId: cycle._id })
    const lineId = (await detail()).lines[0]._id
    const row = { date: add.date, description: "Compra", stock: false, separate: false }
    const input = {
      ...card,
      month: cycle.month,
      batch: "extrato",
      rows: [
        { ...row, lineId, amount: add.amountCents },
        { ...row, description: "Crédito", creditFor: lineId, amount: -1203 },
      ],
    }
    await finance.mutation(api.cards.reconcile, input)
    const [bill] = await bills()
    const payment = await approved(owner, {
      ...org,
      billId: bill._id,
      recordCash: true,
      paidOn: "2024-02-10",
    })
    const before = await detail()
    expect(before.imports).toHaveLength(2)
    for (const { _id: id } of before.imports)
      await expect(finance.mutation(api.cards.undoImport, { ...org, id })).rejects.toThrow(
        /aprovada/,
      )
    await expect(
      finance.mutation(api.cards.reconcile, { ...input, rows: [{ ...row, amount: 200 }] }),
    ).rejects.toThrow(/aprovada/)
    expect(await detail()).toEqual(before)
    expect(await bills()).toMatchObject([{ approval: "approved", amount: 587.97 }])
    await owner.mutation(api.payables.pay, payment)
    expect(await list()).toMatchObject([{ status: "paid", paidCents: 58797 }])
    await expect(
      finance.mutation(api.cards.undoImport, { ...org, id: before.imports[0]._id }),
    ).rejects.toThrow(/encerrada/)
  })
  it("concilia crédito do CSV uma vez, recompõe o limite e os juros ao desfazer", async () => {
    const { owner, stock, foreign, add, card, org, list, bills, cash } = await setup()
    await owner.mutation(api.cards.add, { ...add, interest: 1000 })
    const [cycle] = await list()
    const detail = () => owner.query(api.cards.detail, { ...org, cycleId: cycle._id })
    const creditFor = (await detail()).lines[0]._id
    const row = {
      date: "2024-01-08",
      description: "Estorno da compra",
      amount: -60500,
      source: "estorno-001",
      creditFor,
      stock: false,
      separate: false,
    }
    const target = { ...card, month: cycle.month, batch: "abc", rows: [row] }
    for (const other of [foreign, stock])
      await expect(other.mutation(api.cards.reconcile, target)).rejects.toThrow()
    await expect(
      owner.mutation(api.cards.reconcile, { ...target, rows: [{ ...row, creditFor: undefined }] }),
    ).rejects.toThrow(/Vincule o crédito/)
    await expect(
      owner.mutation(api.cards.reconcile, { ...target, month: "2024-03" }),
    ).rejects.toThrow(/Compra original/)
    await expect(
      owner.mutation(api.cards.reconcile, { ...target, rows: [{ ...row, amount: -61001 }] }),
    ).rejects.toThrow(/acima/)
    expect(await owner.mutation(api.cards.reconcile, target)).toEqual({ inserted: 1, skipped: 0 })
    expect(await owner.mutation(api.cards.reconcile, { ...target, batch: "second" })).toEqual({
      inserted: 0,
      skipped: 1,
    })
    await expect(
      owner.mutation(api.cards.reconcile, { ...target, month: "2024-03" }),
    ).rejects.toThrow(/outra fatura/)
    const info = await detail()
    expect(info.lines.find((l) => l.creditFor === creditFor)).toMatchObject({
      amount: -60500,
      stock: true,
      interest: -500,
    })
    expect((await list())[0].total).toBe(500)
    expect((await bills())[0].amount).toBe(5)
    await owner.mutation(api.cards.undoImport, { ...org, id: info.imports[0]._id })
    expect((await list())[0].total).toBe(61000)
    expect((await detail()).lines[0].credited).toBeUndefined()
    expect((await bills())[0].amount).toBe(610)
    expect((await cash()).expense).toBe(0)
  })
  it("não duplica crédito sem ID ao reimportar e reverte o lote se faltar uma confirmação", async () => {
    const { owner, add, card, org, list } = await setup()
    await owner.mutation(api.cards.add, add)
    const [cycle] = await list()
    const info = () => owner.query(api.cards.detail, { ...org, cycleId: cycle._id })
    const row = {
      date: "2024-01-08",
      description: "Troca",
      amount: -2000,
      creditFor: (await info()).lines[0]._id,
      stock: false,
      separate: true,
    }
    const target = { ...card, month: cycle.month, batch: "refund", rows: [row] }
    expect(await owner.mutation(api.cards.reconcile, target)).toMatchObject({ inserted: 1 })
    expect(await owner.mutation(api.cards.reconcile, { ...target, batch: "repeat" })).toMatchObject(
      { skipped: 1 },
    )
    await expect(
      owner.mutation(api.cards.reconcile, {
        ...target,
        batch: "invalid",
        rows: [
          { ...row, description: "Outra troca", amount: -3500 },
          { ...row, description: "Outra compra", separate: false },
        ],
      }),
    ).rejects.toThrow(/mesmo valor/)
    expect((await info()).imports).toHaveLength(1)
    expect((await list())[0].total).toBe(58000)
  })
  it("vincula crédito já registrado sem repetir estorno nem criar saída", async () => {
    const { owner, add, card, org, list } = await setup()
    await owner.mutation(api.cards.add, add)
    const [cycle] = await list()
    const detail = () => owner.query(api.cards.detail, { ...org, cycleId: cycle._id })
    const id = (await detail()).lines[0]._id
    await owner.mutation(api.cards.credit, {
      ...org,
      id,
      amount: 1300,
      month: cycle.month,
      requestId: "c1",
      reason: "Devolução parcial",
    })
    const credit = (await detail()).lines.find((l) => l.creditFor === id)!
    const row = {
      date: "2024-01-08",
      description: "Já estornado",
      amount: -1300,
      lineId: credit._id,
      stock: false,
      separate: false,
    }
    const target = { ...card, month: cycle.month, batch: "estorno", rows: [row] }
    expect(await owner.mutation(api.cards.reconcile, target)).toMatchObject({ inserted: 1 })
    expect((await list())[0].total).toBe(58700)
    const info = await detail()
    expect(info.lines).toHaveLength(2)
    await owner.mutation(api.cards.undoImport, { ...org, id: info.imports[0]._id })
    expect((await list())[0].total).toBe(58700)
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

describe("Assinaturas mensais no cartão", () => {
  it("registra o agendamento e renova só as assinaturas ativas vencidas", async () => {
    expect(
      Object.values(crons.crons).some((job) => job.name === "cards:scheduleSubscriptions"),
    ).toBe(true)
    vi.useRealTimers()
    vi.useFakeTimers()
    clock(subscription.date)
    const { db, card, owner, list } = await setup()
    const id = await owner.mutation(api.cards.subscribe, { ...card, ...subscription })
    async function tick(date: string) {
      clock(date)
      await db.mutation(internal.cards.scheduleSubscriptions, {})
      await db.finishAllScheduledFunctions(vi.runAllTimers)
    }
    await tick("2024-02-04")
    expect(await list()).toHaveLength(1)
    await tick("2024-02-05")
    await tick("2024-02-05")
    expect((await list()).map((c) => c.total)).toEqual([3999, 3999])
    await owner.mutation(api.cards.cancelSubscription, { ...card, id })
    await tick("2024-03-05")
    expect(await list()).toHaveLength(2)
  })
  const subscription = {
    requestId: "mensal",
    title: "Hospedagem",
    date: "2024-01-05",
    firstDate: "2024-02-10",
    amountCents: 3999,
  }
  function clock(day: string) {
    vi.setSystemTime(new Date(day + "T15:00:00.000Z"))
  }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    clock(subscription.date)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("soma previsões à mesma fatura e troca a previsão pelo lançamento uma única vez", async () => {
    const { db, owner, card, add, org, list, cash } = await setup()
    // Two monthly services plus an existing installment in the next billing period.
    const id = await owner.mutation(api.cards.subscribe, {
      ...card,
      ...subscription,
      amountCents: 1990,
    })
    const other = await owner.mutation(api.cards.subscribe, {
      ...card,
      ...subscription,
      requestId: "outro",
      title: "Suporte",
      amountCents: 6544,
    })
    await owner.mutation(api.cards.add, { ...add, amountCents: 34933, firstDate: "2024-03-10" })
    const timeline = () => owner.query(api.cards.timeline, { ...card, from: "2024-02" })
    const due = (month: string) => owner.query(api.payables.list, { ...org, month })
    const [february, march, april] = await timeline()
    expect(february).toMatchObject({ total: 8534, forecasts: [] })
    expect(march).toMatchObject({ total: 43467, cycle: { total: 34933 } })
    expect(march.forecasts).toHaveLength(2)
    const marchBill = march.cycle!.billId!
    await expect(
      approved(owner, { ...org, billId: marchBill, paidOn: "2024-02-04", recordCash: true }),
    ).rejects.toThrow(/assinaturas previstas/)
    const agenda = await owner.query(api.payables.upcoming, { ...org, today: "2024-03-04" })
    expect(agenda.forecasts).toMatchObject([{ amount: 434.67, billId: marchBill }])
    expect(await due("2024-03")).toMatchObject({
      rows: [{ _id: marchBill, amount: 349.33 }],
      forecasts: [{ billId: marchBill, dueDate: march.dueDate, amount: 434.67 }],
    })
    expect(april).toMatchObject({ total: 8534, cycle: null })
    expect(await due("2024-04")).toMatchObject({
      rows: [],
      forecasts: [{ cardId: card.cardId, dueDate: april.dueDate, amount: 85.34 }],
    })
    expect(await list()).toHaveLength(2)
    const today = "2024-02-05"
    clock(today)
    await db.mutation(internal.cards.renewSubscription, { id, today })
    expect((await timeline())[1]).toMatchObject({
      total: 43467,
      cycle: { total: 36923 },
      forecasts: [{ id: other, amount: 6544 }],
    })
    for (let i = 0; i < 2; i++)
      await db.mutation(internal.cards.renewSubscription, { id: other, today })
    expect((await timeline())[1]).toMatchObject({
      total: 43467,
      cycle: { total: 43467 },
      forecasts: [],
    })
    expect(await due("2024-03")).toMatchObject({
      rows: [{ _id: marchBill, amount: 434.67 }],
      forecasts: [],
    })
    await owner.mutation(api.cards.cancelSubscription, { ...card, id })
    expect((await timeline())[2]).toMatchObject({ total: 6544, forecasts: [{ id: other }] })
    expect(await due("2024-04")).toMatchObject({ rows: [], forecasts: [{ amount: 65.44 }] })
    await owner.mutation(api.cards.cancelSubscription, { ...card, id: other })
    expect((await timeline()).map((c) => c.total)).toEqual([8534, 43467])
    expect(await due("2024-04")).toMatchObject({ rows: [], forecasts: [] })
    expect((await cash()).expense).toBe(0)
  })

  it("não soma previsões quando a mensalidade já consta de lançamento manual ou extrato", async () => {
    const { owner, org, card, add } = await setup()
    await owner.mutation(api.cards.subscribe, { ...card, ...subscription })
    await owner.mutation(api.cards.add, {
      ...add,
      title: " HOSPEDAGEM ",
      amountCents: 3999,
      firstDate: "2024-03-10",
    })
    clock("2024-03-05")
    await owner.mutation(api.cards.reconcile, {
      ...card,
      month: "2024-04",
      batch: "abril",
      rows: [
        {
          date: "2024-03-05",
          description: "CLOUD*SERVICES",
          amount: 3999,
          stock: false,
          separate: false,
        },
      ],
    })
    const timeline = await owner.query(api.cards.timeline, { ...card, from: "2024-03" })
    for (const line of timeline.slice(0, 2)) {
      expect(line).toMatchObject({ total: 3999, forecasts: [] })
      expect(await owner.query(api.payables.list, { ...org, month: line.month })).toMatchObject({
        rows: [{ amount: 39.99 }],
        forecasts: [],
      })
    }
    expect(timeline[2]).toMatchObject({ month: "2024-05", forecasts: [{ amount: 3999 }] })
  })

  it("separa previsões por cartão, empresa e permissão sem expor faturas pessoais em contas a pagar", async () => {
    const { owner, stock, finance, foreign, card, fields, org } = await setup()
    const second = await owner.mutation(api.cards.save, { ...fields, alias: "Serviços", due: 15 })
    const personal = await owner.mutation(api.cards.save, {
      ...fields,
      alias: "Pessoal",
      ownership: "personal",
      payer: "holder",
      mixed: true,
    })
    for (const [i, cardId] of [card.cardId, second, personal].entries()) {
      await owner.mutation(api.cards.subscribe, {
        ...card,
        ...subscription,
        cardId,
        firstDate: i === 1 ? "2024-02-15" : subscription.firstDate,
        requestId: "cartao" + i,
      })
    }
    const month = "2024-03"
    const { rows, forecasts } = await finance.query(api.payables.list, { ...org, month })
    expect(rows).toEqual([])
    expect(forecasts).toHaveLength(2)
    expect(forecasts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ cardId: second, dueDate: "2024-03-15" }),
        expect.objectContaining({ cardId: card.cardId, dueDate: "2024-03-10" }),
      ]),
    )
    expect(
      (await owner.query(api.cards.timeline, { ...org, cardId: personal, from: month }))[0],
    ).toMatchObject({ total: 3999, forecasts: [{ amount: 3999 }] })
    const organizationId = await foreign.mutation(api.organizations.createOwned, {
      name: "Outra empresa",
    })
    for (const client of [stock, foreign]) {
      await expect(client.query(api.cards.timeline, { ...card, from: month })).rejects.toThrow()
      await expect(client.query(api.payables.list, { ...org, month })).rejects.toThrow()
    }
    await expect(
      foreign.query(api.cards.timeline, { ...card, organizationId, from: month }),
    ).rejects.toThrow()
    expect(await foreign.query(api.payables.list, { organizationId, month })).toMatchObject({
      rows: [],
      forecasts: [],
    })
  })

  it("registra a primeira mensalidade uma vez e soma à fatura sem duplicar o contas a pagar", async () => {
    const { owner, card, add, bills, list, cash, org } = await setup()
    await owner.mutation(api.cards.add, add)
    const [bill] = await bills()
    const input = { ...card, ...subscription }
    const subscribe = () => owner.mutation(api.cards.subscribe, input)
    const [id, retry] = await Promise.all([subscribe(), subscribe()])
    expect(retry).toBe(id)
    await expect(
      owner.mutation(api.cards.subscribe, { ...input, amountCents: 100 }),
    ).rejects.toThrow()
    await expect(
      owner.mutation(api.cards.subscribe, { ...input, requestId: "outra" }),
    ).rejects.toThrow()
    expect(await owner.query(api.cards.subscriptions, card)).toMatchObject([
      {
        _id: id,
        title: subscription.title,
        amountCents: 3999,
        nextDate: "2024-02-05",
        nextDue: "2024-03-10",
      },
    ])
    expect(await bills()).toMatchObject([
      {
        _id: bill._id,
        type: "card",
        dueDate: subscription.firstDate,
        amount: 639.99,
        managed: true,
      },
    ])
    const cycles = await list()
    expect(cycles).toMatchObject([
      { billId: bill._id, total: 63999, stockCents: 60000, feeCents: 0 },
    ])
    const { lines } = await owner.query(api.cards.detail, { ...org, cycleId: cycles[0]._id })
    expect(lines).toHaveLength(2)
    expect(lines.find((l) => l.title === subscription.title)).toMatchObject({
      date: subscription.date,
      amount: 3999,
      installment: 1,
      count: 1,
      stock: false,
    })
    expect((await cash()).expense).toBe(0)
  })

  it.each([
    ["2024", "29"],
    ["2025", "28"],
  ])(
    "ajusta 31 de janeiro em fevereiro de %s e retoma dia 31 sem adiantar ou duplicar cobranças",
    async (year, lastDay) => {
      const { db, owner, card, list, org } = await setup()
      const date = year + "-01-31"
      const february = year + "-02-" + lastDay
      clock(date)
      const id = await owner.mutation(api.cards.subscribe, {
        ...card,
        ...subscription,
        date,
        firstDate: year + "-03-10",
      })
      const active = () => owner.query(api.cards.subscriptions, card)
      const renew = (today: string) => {
        clock(today)
        return db.mutation(internal.cards.renewSubscription, { id, today })
      }
      expect(await active()).toMatchObject([{ nextDate: february, nextDue: year + "-04-10" }])
      const preview = await owner.query(api.cards.timeline, { ...card, from: year + "-04" })
      expect(preview.slice(0, 2).map((c) => c.forecasts[0].date)).toEqual([
        february,
        year + "-03-31",
      ])
      await renew(year + "-02-27")
      expect(await list()).toHaveLength(1)
      await renew(february)
      await renew(february)
      expect(await active()).toMatchObject([
        { nextDate: year + "-03-31", nextDue: year + "-05-10" },
      ])
      await renew(year + "-03-30")
      expect(await list()).toHaveLength(2)
      await renew(year + "-03-31")
      const cycles = await list()
      expect(cycles).toHaveLength(3)
      const dates = [date, february, year + "-03-31"]
      for (const [index, cycle] of cycles.entries()) {
        const month = year + "-0" + (3 + index)
        expect(cycle).toMatchObject({ month, total: 3999 })
        const { lines } = await owner.query(api.cards.detail, { ...org, cycleId: cycle._id })
        expect(lines).toMatchObject([{ date: dates[index], amount: 3999 }])
        expect((await owner.query(api.payables.list, { ...org, month })).rows).toMatchObject([
          { _id: cycle.billId, amount: 39.99, dueDate: month + "-10" },
        ])
      }
    },
  )

  it("cancelar impede novas cobranças e preserva o pagamento e as faturas anteriores", async () => {
    const { db, owner, card, bills, list, cash, org } = await setup()
    const id = await owner.mutation(api.cards.subscribe, { ...card, ...subscription })
    const [bill] = await bills()
    clock("2024-02-05")
    await db.mutation(internal.cards.renewSubscription, { id, today: "2024-02-05" })
    clock("2024-02-10")
    await owner.mutation(
      api.payables.pay,
      await approved(owner, { ...org, billId: bill._id, paidOn: "2024-02-10", recordCash: true }),
    )
    const previous = await list()
    expect(previous).toMatchObject([{ paidCents: 3999, status: "paid" }, { total: 3999 }])
    await owner.mutation(api.cards.cancelSubscription, { ...card, id })
    expect(await owner.query(api.cards.subscriptions, card)).toEqual([])
    clock("2024-03-05")
    await db.mutation(internal.cards.renewSubscription, { id, today: "2024-03-05" })
    expect(await list()).toEqual(previous)
    expect(await cash()).toMatchObject({ expense: 39.99, dreTotals: [{ amount: 39.99 }] })
    expect(await bills()).toMatchObject([{ _id: bill._id, status: "paid", paidCents: 3999 }])
  })

  it("exige o cancelamento das assinaturas antes de arquivar e bloqueia novas no cartão arquivado", async () => {
    const { owner, org, card, bills } = await setup()
    const id = await owner.mutation(api.cards.subscribe, { ...card, ...subscription })
    const archive = async () => {
      const [current] = (await owner.query(api.cards.overview, org)).cards
      return owner.mutation(api.cards.archive, {
        ...card,
        archived: true,
        updatedAt: current.updatedAt,
      })
    }
    await expect(archive()).rejects.toThrow()
    expect(await owner.query(api.cards.subscriptions, card)).toMatchObject([{ _id: id }])
    await owner.mutation(api.cards.cancelSubscription, { ...card, id })
    await archive()
    await expect(
      owner.mutation(api.cards.subscribe, {
        ...card,
        ...subscription,
        requestId: "nova",
        title: "Suporte",
      }),
    ).rejects.toThrow()
    expect(await bills()).toMatchObject([{ amount: 39.99 }])
  })

  it("sinaliza a renovação que atingiria fatura já paga sem reabrir, somar ou duplicar", async () => {
    const { db, owner, org, card, add, list, cash } = await setup()
    await owner.mutation(api.cards.add, { ...add, firstDate: "2024-03-10" })
    const march = async () =>
      (await owner.query(api.payables.list, { ...org, month: "2024-03" })).rows
    const [bill] = await march()
    clock("2024-02-04")
    await owner.mutation(
      api.payables.pay,
      await approved(owner, { ...org, billId: bill._id, paidOn: "2024-02-04", recordCash: true }),
    )
    // The March bill was paid before the recurring plan existed.
    const id = await owner.mutation(api.cards.subscribe, { ...card, ...subscription })
    const previous = await list()
    expect(previous).toMatchObject([{ total: 3999 }, { status: "paid", paidCents: 60000 }])
    clock("2024-02-05")
    const renew = () => db.mutation(internal.cards.renewSubscription, { id, today: "2024-02-05" })
    await renew()
    await renew()
    const [active] = await owner.query(api.cards.subscriptions, card)
    expect(active.issue).toBeTruthy()
    expect(await list()).toEqual(previous)
    expect(await march()).toMatchObject([
      { _id: bill._id, amount: 600, status: "paid", paidCents: 60000 },
    ])
    expect((await cash()).expense).toBe(600)
  })

  it("evita repetir na renovação uma cobrança já importada com outro nome no extrato", async () => {
    const { db, owner, card, list } = await setup()
    const id = await owner.mutation(api.cards.subscribe, { ...card, ...subscription })
    const today = "2024-02-05"
    clock(today)
    await owner.mutation(api.cards.reconcile, {
      ...card,
      month: "2024-03",
      batch: "marco",
      rows: [
        { date: today, description: "CLOUD*SERVICES", amount: 3999, stock: false, separate: false },
      ],
    })
    await db.mutation(internal.cards.renewSubscription, { id, today })
    expect(await list()).toMatchObject([
      { month: "2024-02", total: 3999 },
      { month: "2024-03", total: 3999 },
    ])
    const [active] = await owner.query(api.cards.subscriptions, card)
    expect(active.issue).toBeTruthy()
  })

  it("não expõe assinaturas a outro titular ou empresa e valida o cartão antes de cancelar", async () => {
    const { admin, owner, finance, stock, foreign, card, fields } = await setup()
    const input = { ...card, ...subscription }
    const id = await admin.mutation(api.cards.subscribe, input)
    const organizationId = await foreign.mutation(api.organizations.createOwned, {
      name: "Segunda empresa",
    })
    for (const [client, scope] of [
      [stock, card],
      [foreign, card],
      [foreign, { ...card, organizationId }],
    ] as const) {
      await expect(client.query(api.cards.subscriptions, scope)).rejects.toThrow()
      await expect(
        client.mutation(api.cards.subscribe, {
          ...scope,
          ...subscription,
          title: "Outro",
          requestId: "outro",
        }),
      ).rejects.toThrow()
      await expect(
        client.mutation(api.cards.cancelSubscription, { ...scope, id }),
      ).rejects.toThrow()
    }
    const cardId = await owner.mutation(api.cards.save, { ...fields, alias: "Viagens" })
    await expect(
      owner.mutation(api.cards.cancelSubscription, { ...card, cardId, id }),
    ).rejects.toThrow()
    const other = await finance.mutation(api.cards.subscribe, {
      ...input,
      cardId,
      requestId: "outra",
    })
    expect(await owner.query(api.cards.subscriptions, { ...card, cardId })).toMatchObject([
      { _id: other },
    ])
    expect(await finance.query(api.cards.subscriptions, card)).toMatchObject([{ _id: id }])
    await finance.mutation(api.cards.cancelSubscription, { ...card, id })
    expect(await owner.query(api.cards.subscriptions, card)).toEqual([])
    expect(await owner.query(api.cards.subscriptions, { ...card, cardId })).toMatchObject([
      { _id: other },
    ])
  })

  it("revalida a autorização da pessoa que criou a assinatura antes de renovar", async () => {
    const { db, owner, finance, card, org, list } = await setup()
    const id = await finance.mutation(api.cards.subscribe, { ...card, ...subscription })
    await finance.run(async (ctx) => {
      const user = await ctx.auth.getUserIdentity()
      const member = await ctx.db
        .query("organizationMembers")
        .withIndex("by_organization_and_auth_user", (q) =>
          q.eq("organizationId", org.organizationId).eq("authUserId", user!.tokenIdentifier),
        )
        .unique()
      await ctx.db.patch(member!._id, { role: "stock" })
    })
    clock("2024-02-05")
    await db.mutation(internal.cards.renewSubscription, { id, today: "2024-02-05" })
    expect(await list()).toMatchObject([{ total: 3999, month: "2024-02" }])
    await expect(finance.query(api.cards.subscriptions, card)).rejects.toThrow()
    const [subscriptionIssue] = await owner.query(api.cards.subscriptions, card)
    expect(subscriptionIssue.issue).toBeTruthy()
  })

  it("permite ao titular fora do Financeiro controlar sua assinatura sem lançar a fatura pessoal no caixa", async () => {
    const { stock, owner, fields, org, bills } = await setup()
    const member = await stock.run(async (ctx) =>
      ctx.db
        .query("organizationMembers")
        .withIndex("by_organization_and_auth_user", (q) =>
          q.eq("organizationId", org.organizationId).eq("authUserId", "https://example.test|stock"),
        )
        .unique(),
    )
    const cardId = await owner.mutation(api.cards.save, {
      ...fields,
      memberId: member!._id,
      ownership: "personal",
      mixed: true,
      payer: "holder",
      alias: "Pessoal",
    })
    const card = { ...org, cardId }
    const id = await stock.mutation(api.cards.subscribe, { ...card, ...subscription })
    expect(await stock.query(api.cards.subscriptions, card)).toMatchObject([{ _id: id }])
    expect(await stock.query(api.cards.cycles, { ...card, from: "2024-01" })).toMatchObject([
      { total: 3999 },
    ])
    expect(await bills()).toEqual([])
    await stock.mutation(api.cards.cancelSubscription, { ...card, id })
    expect(await stock.query(api.cards.subscriptions, card)).toEqual([])
  })

  it("rejeita valores inválidos, vencimento anterior e início que relançaria meses já vencidos", async () => {
    const { owner, card, bills, list } = await setup()
    for (const changes of [
      { amountCents: 0 },
      { amountCents: 0.5 },
      { date: "2024-01-06" },
      { date: "2023-12-05" },
      { firstDate: "2024-01-04" },
      { firstDate: "2024-02-30" },
    ]) {
      await expect(
        owner.mutation(api.cards.subscribe, { ...card, ...subscription, ...changes }),
      ).rejects.toThrow()
    }
    expect(await list()).toEqual([])
    expect(await bills()).toEqual([])
    expect(await owner.query(api.cards.subscriptions, card)).toEqual([])
  })
})
it("move somente parcelas manuais em aberto, recalcula contas e preserva o histórico", async () => {
  const { owner, org, add, list, stock, foreign, bills } = await setup()
  await owner.mutation(api.cards.add, {
    ...add,
    installments: 10,
    alreadyPaid: 7,
    stock: false,
    firstDate: "2024-08-10",
  })
  const [cycle] = await list()
  const target = { ...org, cycleId: cycle._id }
  const [line] = (await owner.query(api.cards.detail, target)).lines
  expect(line.canReschedule).toBe(true)
  const edit = {
    ...target,
    lineId: line._id,
    updatedAt: cycle.updatedAt,
    date: "2023-07-04",
    stock: true,
    firstMonth: "2024-02",
  }
  for (const other of [stock, foreign])
    await expect(other.mutation(api.cards.reschedule, edit)).rejects.toThrow()
  await owner.mutation(api.cards.reschedule, edit)
  await expect(owner.mutation(api.cards.reschedule, edit)).rejects.toThrow()
  expect(
    (await list()).filter((c) => c.total).map((c) => [c.month, c.total, c.stockCents]),
  ).toEqual(["02", "03", "04"].map((m) => ["2024-" + m, 6000, 6000]))
  expect((await owner.query(api.cards.detail, target)).lines).toHaveLength(0)
  expect(await bills()).toHaveLength(1)
  expect(
    await owner.run(async (ctx) => (await ctx.db.query("cardLineCorrections").collect()).length),
  ).toBe(3)
})
