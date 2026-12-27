/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"
import { api } from "./_generated/api"
import { approved } from "../tests/cards-helper"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const bill = {
  title: "Aluguel",
  amount: 1400.07,
  type: "fixed" as const,
  dueDate: "2024-01-31",
  note: "Depósito",
}
const request = { ...bill, requestId: "first", repeatCount: 1 }
const payment = { paidOn: "2024-02-02", recordCash: true }
async function setup() {
  const db = convexTest(schema, modules)
  const as = (subject: string) => db.withIdentity({ issuer: "https://test.example", subject })
  const owner = as("owner")
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Empresa A" })
  const save = (
    data: Partial<Omit<typeof request, "type">> & {
      type?: "card" | "fixed" | "boleto" | "tax" | "other"
    } = {},
  ) => owner.mutation(api.payables.create, { organizationId, ...request, ...data })
  const month = async (month = "2024-01") =>
    (await owner.query(api.payables.list, { organizationId, month, today: "2024-01-31" })).rows
  const reminders = async (today = "2024-01-31") =>
    (await owner.query(api.payables.upcoming, { organizationId, today })).rows
  const cash = async () =>
    owner.query(api.finance.getWorkspaceSummary, {
      organizationId,
      startDate: "2024-02-01",
      endDate: "2024-02-29",
    })
  return { db, owner, organizationId, as, save, month, reminders, cash }
}

describe("Contas a pagar", () => {
  it("repete o valor integral no dia original, inclusive após fevereiro e virada de ano", async () => {
    const { save, month, cash } = await setup()
    const repeat = { repeatCount: 4, dueDate: "2023-12-31" }
    expect(await save(repeat)).toBe(4)
    expect(await save(repeat)).toBe(4)
    const dates = ["2023-12-31", "2024-01-31", "2024-02-29", "2024-03-31"]
    for (const [i, dueDate] of dates.entries()) {
      const rows = await month(dueDate.slice(0, 7))
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        ...bill,
        dueDate,
        repeatIndex: i + 1,
        repeatCount: 4,
        paidOn: null,
        recordedCash: false,
        canReopen: false,
      })
    }
    expect(await cash()).toMatchObject({ expense: 0, categories: [{ name: "Custos fixos" }] })
    await expect(save({ ...repeat, amount: 99 })).rejects.toThrow(/processada/)
    await save({ requestId: "new", dueDate: "2025-01-31", repeatCount: 2 })
    expect((await month("2025-02"))[0].dueDate).toBe("2025-02-28")
  })

  it("mostra vencidas, hoje e D+7 sem incluir pagas, recebíveis ou D+8", async () => {
    const { owner, organizationId, save, month, reminders } = await setup()
    const dates = ["2023-09-14", "2023-12-30", "2023-12-31", "2024-01-07", "2024-01-08"]
    for (const dueDate of dates) await save({ requestId: dueDate, dueDate, type: "tax" })
    const categoryId = await owner.mutation(api.finance.addCategory, {
      organizationId,
      name: "Receita",
      kind: "income",
    })
    await owner.mutation(api.finance.addBill, {
      organizationId,
      title: "Entrada",
      amount: 55,
      kind: "receivable",
      status: "pending",
      categoryId,
      dueDate: "2023-12-31",
    })
    const december = await month("2023-12")
    expect(december).toHaveLength(2)
    await owner.mutation(
      api.payables.pay,
      await approved(owner, { organizationId, billId: december[0]._id, ...payment }),
    )
    const open = await reminders("2023-12-31")
    expect(open.map((b) => [b.dueDate, b.status])).toEqual([
      [dates[0], "overdue"],
      [dates[2], "pending"],
      [dates[3], "pending"],
    ])
    expect((await reminders("2024-01-01")).map((b) => b.dueDate)).toEqual([
      dates[0],
      dates[2],
      dates[3],
      dates[4],
    ])
  })

  it("baixa uma única vez na data efetiva e reabre removendo apenas o movimento vinculado", async () => {
    const { owner, organizationId, save, month, reminders, cash } = await setup()
    await save()
    const source = (await month())[0]
    const target = { organizationId, billId: source._id }
    const payload = await approved(owner, {
      ...target,
      ...payment,
      expectedUpdatedAt: source.updatedAt,
    })
    await owner.mutation(api.payables.pay, payload)
    await owner.mutation(api.payables.pay, payload)
    expect(await reminders()).toEqual([])
    expect((await month())[0]).toMatchObject({
      status: "paid",
      recordedCash: true,
      paidOn: payment.paidOn,
      canReopen: true,
    })
    const summary = await cash()
    expect(summary.expense).toBe(bill.amount)
    const tx = summary.transactions[0]
    expect(tx).toMatchObject({ date: payment.paidOn, payableId: source._id, expenseType: "fixed" })
    await expect(
      owner.mutation(api.payables.pay, { ...payload, recordCash: false }),
    ).rejects.toThrow()
    await expect(owner.mutation(api.payables.remove, target)).rejects.toThrow()
    await expect(owner.mutation(api.payables.edit, { ...target, ...bill })).rejects.toThrow()
    await expect(
      owner.mutation(api.finance.updateBillStatus, { ...target, status: "pending" }),
    ).rejects.toThrow()
    const manual = {
      organizationId,
      description: tx.description,
      date: tx.date,
      amount: tx.amount,
      categoryId: tx.categoryId,
      kind: "expense" as const,
    }
    const manualId = await owner.mutation(api.finance.addTransaction, manual)
    await owner.mutation(api.payables.reopen, { ...target, reason: "Correção documentada" })
    expect((await cash()).transactions.map((t) => t._id)).toEqual([manualId])
    expect(await reminders()).toHaveLength(1)
    await owner.mutation(
      api.payables.pay,
      await approved(owner, { ...target, ...payment, recordCash: false }),
    )
    expect((await month())[0]).toMatchObject({
      status: "paid",
      recordedCash: false,
      canReopen: true,
    })
    await owner.mutation(api.payables.reopen, { ...target, reason: "Correção documentada" })
    expect((await cash()).transactions.map((t) => t._id)).toEqual([manualId])
  })

  it("bloqueia alterações avulsas da baixa nas rotas antigas", async () => {
    const { owner, organizationId, save, month, cash } = await setup()
    await save()
    const target = { organizationId, billId: (await month())[0]._id }
    await owner.mutation(api.payables.pay, await approved(owner, { ...target, ...payment }))
    const tx = (await cash()).transactions[0]
    const entry = { organizationId, transactionId: tx._id }
    await expect(owner.mutation(api.finance.deleteTransaction, entry)).rejects.toThrow(
      /Contas a pagar/,
    )
    const fields = {
      organizationId,
      description: tx.description,
      date: tx.date,
      amount: 1,
      categoryId: tx.categoryId,
      kind: "expense" as const,
    }
    await expect(
      owner.mutation(api.finance.updateTransaction, { ...fields, ...entry }),
    ).rejects.toThrow(/Contas a pagar/)
    await expect(
      owner.mutation(api.finance.addTransaction, { ...fields, linkedSourceTransactionId: tx._id }),
    ).rejects.toThrow(/Contas a pagar/)
    await expect(owner.mutation(api.finance.markInstallmentPaid, entry)).rejects.toThrow(
      /Contas a pagar/,
    )
    await expect(
      owner.mutation(api.finance.startReturnForTransaction, {
        organizationId,
        sourceTransactionId: tx._id,
        reason: "other",
        note: "",
        creditAmount: 100,
      }),
    ).rejects.toThrow(/Contas a pagar/)
    await expect(
      owner.mutation(api.finance.registerTransactionAttachment, {
        ...entry,
        storageId: "blob",
        fileName: "test.pdf",
        byteSize: 10,
        mimeType: "application/pdf",
      }),
    ).rejects.toThrow(/Contas a pagar/)
    expect((await cash()).expense).toBe(bill.amount)
  })

  it("edita ou remove só a parcela selecionada e detecta formulário desatualizado", async () => {
    const { owner, organizationId, save, month, cash } = await setup()
    const repeat = { repeatCount: 3 }
    await save(repeat)
    const before = (await month("2024-02"))[0]
    const target = { organizationId, billId: before._id }
    await owner.mutation(api.payables.edit, {
      ...target,
      ...bill,
      dueDate: "2024-02-10",
      amount: 10.01,
      type: "boleto",
    })
    expect((await month())[0]).toMatchObject(bill)
    expect((await month("2024-02"))[0]).toMatchObject({
      amount: 10.01,
      dueDate: "2024-02-10",
      type: "boleto",
      repeatIndex: 2,
    })
    const stale = { ...target, expectedUpdatedAt: before.updatedAt }
    await expect(owner.mutation(api.payables.pay, { ...stale, ...payment })).rejects.toThrow(
      /alterada/,
    )
    await expect(owner.mutation(api.payables.remove, stale)).rejects.toThrow(/alterada/)
    expect((await cash()).expense).toBe(0)
    await owner.mutation(api.payables.remove, target)
    await expect(save(repeat)).rejects.toThrow(/processada/)
    expect(await month("2024-02")).toEqual([])
    expect((await month("2024-03"))[0]).toMatchObject({ repeatIndex: 3, dueDate: "2024-03-31" })
  })

  it("preserva as contas antigas e não desfaz uma baixa sem vínculo histórico", async () => {
    const { owner, organizationId, month, reminders, cash } = await setup()
    const categoryId = await owner.mutation(api.finance.addCategory, {
      organizationId,
      name: "Fornecedor",
      kind: "expense",
    })
    const data = {
      organizationId,
      categoryId,
      kind: "payable" as const,
      amount: 23.33,
      dueDate: "2024-01-04",
      title: "Antiga",
    }
    await expect(
      owner.mutation(api.finance.addBill, { ...data, status: "pending", amount: -20 }),
    ).rejects.toThrow()
    await expect(owner.mutation(api.finance.addBill, { ...data, status: "paid" })).rejects.toThrow(
      /aprovação/,
    )
    const paid = await owner.mutation(api.finance.addBill, { ...data, status: "pending" })
    await owner.run((ctx) => ctx.db.patch(paid, { status: "paid" }))
    const pending = await owner.mutation(api.finance.addBill, { ...data, status: "overdue" })
    expect((await month()).find((r) => r._id === paid)).toMatchObject({
      canReopen: false,
      paidOn: null,
    })
    await expect(
      owner.mutation(api.payables.reopen, { organizationId, billId: paid }),
    ).rejects.toThrow()
    expect(await reminders()).toMatchObject([{ _id: pending, status: "overdue", type: "other" }])
    const target = { organizationId, billId: pending }
    await owner.mutation(api.payables.pay, await approved(owner, { ...target, ...payment }))
    expect((await cash()).transactions[0].categoryId).toBe(categoryId)
    await expect(
      owner.mutation(api.finance.updateBillStatus, { ...target, status: "pending" }),
    ).rejects.toThrow()
  })

  it("isola empresas e rejeita leituras e baixas de usuários sem permissão financeira", async () => {
    const { db, as, owner, organizationId, save, month } = await setup()
    await save()
    const id = (await month())[0]._id
    const foreign = as("foreign")
    const otherId = await foreign.mutation(api.organizations.createOwned, { name: "Empresa B" })
    const viewer = as("viewer")
    const viewerId = await viewer.mutation(api.organizations.createOwned, { name: "Empresa C" })
    await db.run(async (ctx) => {
      const membership = await ctx.db
        .query("organizationMembers")
        .withIndex("by_organization", (q) => q.eq("organizationId", viewerId))
        .unique()
      await ctx.db.patch(membership!._id, { role: "viewer" })
    })
    for (const [user, org] of [
      [foreign, organizationId],
      [viewer, viewerId],
      [db, organizationId],
    ] as const) {
      await expect(
        user.query(api.payables.list, { organizationId: org, month: "2024-01" }),
      ).rejects.toThrow()
      await expect(
        user.query(api.payables.upcoming, { organizationId: org, today: "2024-01-31" }),
      ).rejects.toThrow()
      await expect(
        user.mutation(api.payables.create, { organizationId: org, ...request }),
      ).rejects.toThrow()
      await expect(
        user.mutation(api.payables.pay, { organizationId: org, billId: id, ...payment }),
      ).rejects.toThrow()
    }
    const wrongTarget = { organizationId: otherId, billId: id }
    await expect(
      foreign.mutation(api.payables.pay, { ...wrongTarget, ...payment }),
    ).rejects.toThrow(/não encontrada/)
    await expect(foreign.mutation(api.payables.edit, { ...wrongTarget, ...bill })).rejects.toThrow(
      /não encontrada/,
    )
    await expect(foreign.mutation(api.payables.remove, wrongTarget)).rejects.toThrow(
      /não encontrada/,
    )
    await foreign.mutation(api.payables.create, { organizationId: otherId, ...request })
    await owner.mutation(
      api.payables.pay,
      await approved(owner, { organizationId, billId: id, ...payment }),
    )
    await expect(foreign.mutation(api.payables.reopen, wrongTarget)).rejects.toThrow(
      /não encontrada/,
    )
    expect((await month())[0].status).toBe("paid")
  })

  it("recusa valores fracionários de centavo, datas impossíveis e pagamentos futuros", async () => {
    const { owner, organizationId, save, month } = await setup()
    for (const invalid of [
      { title: "  " },
      { note: "x".repeat(501) },
      { amount: 0 },
      { amount: -1 },
      { amount: 1.011 },
      { amount: NaN },
      { amount: Infinity },
      { repeatCount: 1.5 },
      { repeatCount: 13 },
      { repeatCount: 0 },
      { dueDate: "2023-02-29" },
      { dueDate: "2099-12-30", repeatCount: 2 },
      { dueDate: "2024-02-31" },
      { requestId: "" },
    ])
      await expect(save(invalid)).rejects.toThrow()
    await expect(
      owner.query(api.payables.upcoming, { organizationId, today: "2024-02-30" }),
    ).rejects.toThrow()
    await expect(
      owner.query(api.payables.list, { organizationId, month: "2024-14" }),
    ).rejects.toThrow()
    expect(await month()).toHaveLength(0)
    await save({ type: "card", amount: 0.29 })
    await expect(
      owner.mutation(api.payables.pay, {
        organizationId,
        billId: (await month())[0]._id,
        paidOn: "2099-12-31",
        recordCash: true,
      }),
    ).rejects.toThrow(/futura/)
    expect((await month())[0].status).toBe("pending")
  })

  it("não exclui um lançamento manual quando a referência ao caixa está inconsistente", async () => {
    const { db, owner, organizationId, month, save, cash } = await setup()
    await save()
    const target = { organizationId, billId: (await month())[0]._id }
    await owner.mutation(api.payables.pay, await approved(owner, { ...target, ...payment }))
    const tx = (await cash()).transactions[0]
    const manualId = await owner.mutation(api.finance.addTransaction, {
      organizationId,
      description: tx.description,
      date: tx.date,
      amount: tx.amount,
      categoryId: tx.categoryId,
      kind: "expense",
    })
    await db.run((ctx) => ctx.db.patch(target.billId, { cashTransactionId: manualId }))
    await expect(
      owner.mutation(api.payables.reopen, { ...target, reason: "Correção documentada" }),
    ).rejects.toThrow(/mantido/)
    expect((await cash()).transactions).toHaveLength(2)
    expect((await month())[0].status).toBe("paid")
  })

  it("informa truncamento sem preencher a lista com contas pagas e sem omitir as mais antigas", async () => {
    const { db, owner, organizationId } = await setup()
    const categoryId = await owner.mutation(api.finance.addCategory, {
      name: "Aluguel",
      kind: "expense",
      organizationId,
    })
    await db.run(async (ctx) => {
      const base = {
        organizationId,
        categoryId,
        userId: "fixture",
        kind: "payable" as const,
        amount: 1.01,
        title: "Luz",
        createdAt: 0,
        updatedAt: 0,
      }
      for (let i = 0; i < 1001; i++) {
        await ctx.db.insert("bills", { ...base, dueDate: "2024-01-25", status: "pending" })
      }
      await ctx.db.insert("bills", { ...base, dueDate: "2023-12-10", status: "overdue" })
      await ctx.db.insert("bills", { ...base, dueDate: "2023-10-09", status: "paid" })
    })
    const upcoming = await owner.query(api.payables.upcoming, {
      organizationId,
      today: "2024-01-26",
    })
    const month = await owner.query(api.payables.list, { organizationId, month: "2024-01" })
    expect(upcoming.truncated).toBe(true)
    expect(upcoming.rows[0].dueDate).toBe("2023-12-10")
    expect(month.truncated).toBe(true)
    expect(month.rows).toHaveLength(1000)
  })
})
