/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"
import { api } from "./_generated/api"
import { approved } from "../tests/cards-helper"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const month = "2025-01"
const guide = {
  title: "DAS · Simples Nacional · 12/2024",
  amount: 450.12,
  type: "tax" as const,
  dueDate: "2025-01-21",
  note: "",
}

async function setup() {
  const db = convexTest(schema, modules)
  const as = (subject: string) => db.withIdentity({ issuer: "https://test.example", subject })
  const owner = as("owner")
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Empresa A" })
  const query = (value = month) =>
    owner.query(api.payables.dasReminder, { organizationId, month: value })
  const set = (startMonth: string | null) =>
    owner.mutation(api.payables.setDasReminder, { organizationId, startMonth })
  const request = {
    organizationId,
    ...guide,
    requestId: "das-1",
    repeatCount: 1,
    dasPeriod: "2024-12",
  }
  const bills = async () => (await owner.query(api.payables.list, { organizationId, month })).rows
  return { db, as, owner, organizationId, query, set, request, bills }
}

describe("Lembrete de DAS por empresa", () => {
  it("é opcional, preserva os avisos e não cria compromissos nem movimentos", async () => {
    const { owner, organizationId, query, set, bills } = await setup()
    const prefs = { reviewAdjustments: false, alertDays: [4, 2] }
    expect(await query()).toEqual({ startMonth: null, covered: false, partial: false })
    await owner.mutation(api.ops.configure, { organizationId, ...prefs })
    await set(month)
    await set(month)
    expect(await query("2024-12")).toEqual({ startMonth: month, covered: false, partial: false })
    expect(await query("2026-01")).toEqual({ startMonth: month, covered: false, partial: false })
    expect(await bills()).toEqual([])
    const entries = await owner.run(async (ctx) =>
      Promise.all([
        ctx.db.query("transactions").first(),
        ctx.db.query("categories").first(),
        ctx.db.query("opsTasks").first(),
      ]),
    )
    expect(entries).toEqual([null, null, null])
    expect(await owner.query(api.ops.preferences, { organizationId })).toEqual(prefs)
    await owner.mutation(api.ops.configure, { organizationId, ...prefs, alertDays: [1] })
    expect((await query()).startMonth).toEqual(month)
    await set(null)
    expect((await query()).startMonth).toBeNull()
    expect(await owner.query(api.ops.preferences, { organizationId })).toEqual({
      ...prefs,
      alertDays: [1],
    })
  })

  it("exige empresa ativa e permissão financeira na leitura, ativação e criação", async () => {
    const { db, as, owner, organizationId, set, query, request } = await setup()
    const foreign = as("another")
    const otherId = await foreign.mutation(api.organizations.createOwned, { name: "Empresa B" })
    const role = (value: "finance" | "viewer") =>
      owner.run(async (ctx) => {
        const member = await ctx.db
          .query("organizationMembers")
          .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
          .unique()
        await ctx.db.patch(member!._id, { role: value })
      })
    await role("finance")
    await set(month)
    expect((await query()).startMonth).toBe(month)
    await owner.mutation(api.payables.create, request)
    await foreign.mutation(api.payables.setDasReminder, {
      organizationId: otherId,
      startMonth: month,
    })
    expect(
      (await foreign.query(api.payables.dasReminder, { organizationId: otherId, month })).covered,
    ).toBe(false)
    await role("viewer")
    for (const user of [db, owner, foreign]) {
      await expect(
        user.query(api.payables.dasReminder, { organizationId, month }),
      ).rejects.toThrow()
      await expect(
        user.mutation(api.payables.setDasReminder, { organizationId, startMonth: null }),
      ).rejects.toThrow()
      await expect(user.mutation(api.payables.create, request)).rejects.toThrow()
    }
  })

  it("confere vencimento, competência anterior, valor positivo, tipo e repetição", async () => {
    const { owner, request, set, query, bills } = await setup()
    for (const invalid of ["", "2025-13", "2025-1", "2025-01-15", "2100-01"]) {
      await expect(query(invalid)).rejects.toThrow()
      await expect(set(invalid)).rejects.toThrow()
    }
    await expect(set("2000-01")).rejects.toThrow()
    await expect(owner.mutation(api.payables.create, request)).rejects.toThrow(/ativo/)
    await set("2025-02")
    await expect(owner.mutation(api.payables.create, request)).rejects.toThrow(/ativo/)
    await set(month)
    for (const override of [
      { dasPeriod: "2025-01" },
      { dasPeriod: "" },
      { title: "DAS 2025" },
      { dueDate: "2025-02-20" },
      { type: "fixed" as const },
      { repeatCount: 2 },
      { amount: 0 },
    ]) {
      await expect(
        owner.mutation(api.payables.create, { ...request, ...override }),
      ).rejects.toThrow()
    }
    expect(await bills()).toEqual([])
  })

  it("cadastra uma única guia, inclusive com concorrência e reenvio após desativação", async () => {
    const { owner, organizationId, request, query, set, bills } = await setup()
    await set(month)
    const attempts = await Promise.allSettled(
      ["a", "b"].map((requestId) => owner.mutation(api.payables.create, { ...request, requestId })),
    )
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1)
    const sent = { ...request, requestId: attempts[0].status === "fulfilled" ? "a" : "b" }
    expect(await owner.mutation(api.payables.create, sent)).toBe(1)
    await expect(owner.mutation(api.payables.create, { ...sent, amount: 300 })).rejects.toThrow(
      /processada/,
    )
    await expect(
      owner.mutation(api.payables.create, { ...sent, dasPeriod: undefined }),
    ).rejects.toThrow(/processada/)
    expect(await bills()).toMatchObject([{ ...guide, dasPeriod: "2024-12", recordedCash: false }])
    expect((await query()).covered).toBe(true)
    expect((await query("2025-02")).covered).toBe(false)
    await set(null)
    expect(await owner.mutation(api.payables.create, sent)).toBe(1)
    const target = { organizationId, billId: (await bills())[0]._id }
    await owner.mutation(api.payables.edit, {
      ...target,
      ...guide,
      amount: 500,
      dueDate: "2025-01-20",
    })
    for (const override of [
      { type: "other" as const },
      { title: "Outra" },
      { dueDate: "2025-02-20" },
    ]) {
      await expect(
        owner.mutation(api.payables.edit, { ...target, ...guide, ...override }),
      ).rejects.toThrow(/DAS/)
    }
    await set(month)
    await owner.mutation(api.payables.remove, target)
    expect((await query()).covered).toBe(false)
    await expect(owner.mutation(api.payables.create, sent)).rejects.toThrow(/processada/)
  })

  it("reconhece contas manuais, inclusive pagas, sem confundir a preposição ou outra competência", async () => {
    const { owner, organizationId, request, query, set, bills } = await setup()
    await set(month)
    const manual = (title: string, requestId: string) =>
      owner.mutation(api.payables.create, {
        ...guide,
        organizationId,
        title,
        repeatCount: 1,
        requestId,
      })
    await manual("IMPOSTO DAS VENDAS", "tax")
    await manual("DAS 11/2024", "old")
    await manual("Simples Nacional 2024-10", "older")
    expect((await query()).covered).toBe(false)
    await manual("Guia do DAS 12/2024", "manual")
    expect((await query()).covered).toBe(true)
    const billId = (await bills()).find((row) => row.title.startsWith("Guia"))!._id
    await owner.run((ctx) => ctx.db.patch(billId, { status: "paid" }))
    expect((await query()).covered).toBe(true)
    await expect(owner.mutation(api.payables.create, request)).rejects.toThrow(/Já existe/)
  })

  it("confirma a competência de uma conta avulsa sem criar outra guia nem registrar pagamento", async () => {
    const { owner, organizationId, bills, request } = await setup()
    await owner.mutation(api.payables.create, {
      ...request,
      title: "Guia do DAS 12/2024",
      dasPeriod: undefined,
    })
    const billId = (await bills())[0]._id
    const read = () =>
      owner.query(api.finance.taxHistory, { organizationId, month: request.dasPeriod })
    expect((await read()).guideCents).toBeNull()
    const edit = { organizationId, billId, ...guide, confirmDasPeriod: request.dasPeriod }
    await expect(
      owner.mutation(api.payables.edit, { ...edit, confirmDasPeriod: "2024-11" }),
    ).rejects.toThrow()
    await owner.mutation(api.payables.edit, edit)
    expect((await read()).guideCents).toBe(45012)
    expect(await bills()).toMatchObject([
      { _id: billId, dasPeriod: request.dasPeriod, recordedCash: false },
    ])
  })

  it("consulta pagamentos do DAS pela competência mesmo quando pagos com atraso", async () => {
    const { owner, organizationId, request, query, set } = await setup()
    await set(month)
    const categoryId = await owner.mutation(api.finance.addCategory, {
      organizationId,
      name: "Impostos",
      kind: "expense",
    })
    const add = (description: string, taxPeriod: string) =>
      owner.mutation(api.finance.addTransaction, {
        organizationId,
        description,
        taxPeriod,
        categoryId,
        kind: "expense",
        amount: guide.amount,
        date: "2025-03-10",
      })
    await add("IPTU", "2024-12")
    await add("DAS", "2024-11")
    expect((await query()).covered).toBe(false)
    await add("Pagamento DAS 12/2024", "2024-12")
    expect((await query()).covered).toBe(true)
    expect(
      (await owner.query(api.finance.taxHistory, { organizationId, month: "2024-12" })).guideCents,
    ).toBe(45012)
    await expect(add("DAS - Simples Nacional", "2024-12")).rejects.toThrow(/DAS/)
    await expect(owner.mutation(api.payables.create, request)).rejects.toThrow(/Já existe/)
  })

  it("mantém a competência na saída após aprovação e não duplica a baixa", async () => {
    const { owner, organizationId, request, set, bills, query } = await setup()
    await set(month)
    await owner.mutation(api.payables.create, request)
    const billId = (await bills())[0]._id
    const payment = await approved(owner, {
      organizationId,
      billId,
      recordCash: true,
      paidOn: "2025-01-20",
    })
    await expect(
      owner.mutation(api.payables.pay, { ...payment, paidOn: "2024-11-30" }),
    ).rejects.toThrow(/competência/)
    await owner.mutation(api.payables.pay, payment)
    await owner.mutation(api.payables.pay, payment)
    const categoryId = (await owner.run((ctx) => ctx.db.get(billId)))!.categoryId
    await expect(
      owner.mutation(api.finance.addTransaction, {
        organizationId,
        categoryId,
        kind: "expense",
        date: "2025-01-21",
        description: "DAS",
        taxPeriod: request.dasPeriod,
        amount: guide.amount,
      }),
    ).rejects.toThrow(/DAS/)
    await expect(
      owner.mutation(api.payables.create, {
        ...request,
        requestId: "manual",
        dasPeriod: undefined,
        title: "DAS",
      }),
    ).rejects.toThrow(/DAS/)
    await expect(
      owner.mutation(api.finance.addBill, {
        organizationId,
        categoryId,
        kind: "payable",
        status: "pending",
        dueDate: guide.dueDate,
        amount: guide.amount,
        title: "DAS",
      }),
    ).rejects.toThrow(/DAS/)
    expect(await owner.run((ctx) => ctx.db.query("transactions").take(2))).toMatchObject([
      {
        payableId: billId,
        taxPeriod: request.dasPeriod,
        date: payment.paidOn,
        amount: guide.amount,
      },
    ])
    expect((await query()).covered).toBe(true)
  })

  it("concilia a saída lançada entre o cadastro e a baixa sem duplicar o caixa", async () => {
    const { owner, organizationId, request, set, bills } = await setup()
    await set(month)
    await owner.mutation(api.payables.create, request)
    const billId = (await bills())[0]._id
    const payment = await approved(owner, {
      organizationId,
      billId,
      recordCash: true,
      paidOn: "2025-01-20",
    })
    const bill = await owner.run((ctx) => ctx.db.get(billId))
    const add = (taxPeriod: string) =>
      owner.mutation(api.finance.addTransaction, {
        organizationId,
        description: guide.title,
        taxPeriod,
        categoryId: bill!.categoryId,
        kind: "expense",
        amount: guide.amount,
        date: payment.paidOn,
      })
    const wrongPeriod = await add("2024-11")
    const transactionId = await add(request.dasPeriod)
    await expect(owner.mutation(api.payables.pay, payment)).rejects.toThrow(/concilie/)
    const link = { ...payment, recordCash: false, transactionId }
    await expect(
      owner.mutation(api.payables.pay, { ...link, transactionId: wrongPeriod }),
    ).rejects.toThrow(/divergente/)
    await owner.mutation(api.payables.pay, link)
    expect(await owner.run((ctx) => ctx.db.query("transactions").take(3))).toHaveLength(2)
    expect((await owner.run((ctx) => ctx.db.get(transactionId)))?.payableId).toBe(billId)
    expect((await owner.run((ctx) => ctx.db.get(wrongPeriod)))?.payableId).toBeUndefined()
  })

  it("recusa cadastrar se a consulta do mês estiver incompleta", async () => {
    const { owner, organizationId, request, set, query } = await setup()
    await set(month)
    const categoryId = await owner.mutation(api.finance.addCategory, {
      organizationId,
      name: "Outros",
      kind: "expense",
    })
    await owner.run(async (ctx) => {
      for (let i = 0; i < 1001; i++) {
        await ctx.db.insert("bills", {
          organizationId,
          userId: "owner",
          categoryId,
          kind: "payable",
          status: "pending",
          title: "Aluguel",
          amount: 1,
          dueDate: guide.dueDate,
          createdAt: 0,
          updatedAt: 0,
        })
      }
    })
    expect(await query()).toEqual({ startMonth: month, covered: false, partial: true })
    await expect(owner.mutation(api.payables.create, request)).rejects.toThrow(/incompleta/)
  })
})
