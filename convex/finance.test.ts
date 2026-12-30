/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"

import { api } from "./_generated/api"
import { approved } from "../tests/cards-helper"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")

async function setup() {
  const t = convexTest(schema, modules)
  const user1 = t.withIdentity({ subject: "user1", issuer: "https://test.example" })
  const user2 = t.withIdentity({ subject: "user2", issuer: "https://test.example" })
  await user1.mutation(api.organizations.createOwned, { name: "First business" })
  await user2.mutation(api.organizations.createOwned, { name: "Second business" })
  return { user1, user2, db: t }
}

describe("finance", () => {
  // ── addCategory ───────────────────────────────────────────────────

  describe("addCategory", () => {
    it("inserts a category and returns its id", async () => {
      const { user1 } = await setup()
      const id = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Vendas",
        kind: "income",
      })
      expect(id).toBeTruthy()
    })

    it("stores name, kind, and timestamps", async () => {
      const { user1 } = await setup()
      const id = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Operacional",
        kind: "expense",
      })
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      const cat = data.categories.find((c) => c._id === id)
      expect(cat).toBeTruthy()
      expect(cat!.name).toBe("Operacional")
      expect(cat!.kind).toBe("expense")
      expect(cat!.createdAt).toBeGreaterThan(0)
    })
  })

  // ── updateCategory ────────────────────────────────────────────────

  describe("updateCategory", () => {
    it("updates category name", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Old Name",
        kind: "expense",
      })
      await user1.mutation(api.finance.updateCategory, {
        userId: "user1",
        categoryId: catId,
        name: "New Name",
      })
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      expect(data.categories[0].name).toBe("New Name")
    })

    it("throws when userId does not match", async () => {
      const { user1, user2 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Cat",
        kind: "income",
      })
      await expect(
        user2.mutation(api.finance.updateCategory, {
          userId: "user2",
          categoryId: catId,
          name: "Hack",
        }),
      ).rejects.toThrow("Categoria nao encontrada")
    })
  })

  // ── addTransaction ────────────────────────────────────────────────

  describe("addTransaction", () => {
    it("inserts a transaction linked to a valid category", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Vendas",
        kind: "income",
      })
      const txId = await user1.mutation(api.finance.addTransaction, {
        userId: "user1",
        kind: "income",
        amount: 500,
        date: "2025-06-15",
        description: "Venda #1",
        categoryId: catId,
      })
      expect(txId).toBeTruthy()
    })

    it("throws when categoryId belongs to another user", async () => {
      const { user1, user2 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Cat",
        kind: "income",
      })
      await expect(
        user2.mutation(api.finance.addTransaction, {
          userId: "user2",
          kind: "income",
          amount: 100,
          date: "2025-01-01",
          description: "test",
          categoryId: catId,
        }),
      ).rejects.toThrow("Categoria invalida")
    })

    it("accepts optional fields", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Ops",
        kind: "expense",
      })
      const txId = await user1.mutation(api.finance.addTransaction, {
        userId: "user1",
        kind: "expense",
        amount: 200,
        date: "2025-06-01",
        description: "Aluguel",
        categoryId: catId,
        origin: "Manual",
        expenseType: "fixed",
        periodicity: "monthly",
      })
      expect(txId).toBeTruthy()
    })

    it("rejects non-positive values and empty descriptions", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Vendas",
        kind: "income",
      })

      await expect(
        user1.mutation(api.finance.addTransaction, {
          userId: "user1",
          kind: "income",
          amount: 0,
          date: "2025-06-15",
          description: "Venda",
          categoryId: catId,
        }),
      ).rejects.toThrow("maior que zero")
      await expect(
        user1.mutation(api.finance.addTransaction, {
          userId: "user1",
          kind: "income",
          amount: 10,
          date: "2025-06-15",
          description: "   ",
          categoryId: catId,
        }),
      ).rejects.toThrow("Descricao")
    })
  })

  // ── addExpenseWithPayment ────────────────────────────────────────

  describe("addExpenseWithPayment", () => {
    it("sets credit installments to the first day of each month", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Compras",
        kind: "expense",
      })

      await user1.mutation(api.finance.addExpenseWithPayment, {
        userId: "user1",
        amount: 300,
        date: "2025-06-18",
        description: "Compra parcelada",
        categoryId: catId,
        paymentMethod: "credit",
        installmentCount: 3,
        firstChargeDate: "2025-07-20",
      })

      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      const dates = data.transactions
        .sort((a, b) => (a.installmentIndex ?? 0) - (b.installmentIndex ?? 0))
        .map((transaction) => transaction.date)

      expect(dates).toEqual(["2025-07-01", "2025-08-01", "2025-09-01"])
    })

    it("keeps the exact total when cents do not divide evenly", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Compras",
        kind: "expense",
      })

      await user1.mutation(api.finance.addExpenseWithPayment, {
        userId: "user1",
        amount: 100,
        date: "2025-06-18",
        description: "Compra em três vezes",
        categoryId: catId,
        paymentMethod: "credit",
        installmentCount: 3,
      })

      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      expect(data.transactions.reduce((total, transaction) => total + transaction.amount, 0)).toBe(
        100,
      )
    })
  })

  describe("Crédito e caixa", () => {
    async function creditFixture() {
      const { user1, user2, db } = await setup()
      const organizationId = (await user1.query(api.organizations.getCurrent, {}))!.organization._id
      const categoryId = await user1.mutation(api.finance.addCategory, {
        organizationId,
        kind: "expense",
        name: "Compras",
      })
      const plan = await user1.mutation(api.finance.addExpenseWithPayment, {
        organizationId,
        categoryId,
        paymentMethod: "credit",
        amount: 6000,
        installmentCount: 10,
        date: "2024-01-01",
        description: "Mercadorias",
      })
      const period = { organizationId, startDate: "2024-01-01", endDate: "2024-12-31" }
      const summary = () => user1.query(api.finance.getWorkspaceSummary, period)
      const list = (pendingCreditOnly = false) =>
        user1.query(api.finance.listWorkspaceTransactions, {
          ...period,
          pendingCreditOnly,
          paginationOpts: { numItems: 25, cursor: null },
        })
      const createInvoice = async () => {
        await user1.mutation(api.payables.create, {
          organizationId,
          title: "Fatura janeiro",
          type: "card",
          note: "",
          amount: 600,
          dueDate: "2024-01-20",
          repeatCount: 1,
          requestId: "invoice-01",
        })
        const { rows } = await user1.query(api.payables.list, { organizationId, month: "2024-01" })
        return {
          organizationId,
          billId: rows[0]._id,
          expectedUpdatedAt: rows[0].updatedAt,
          paidOn: "2024-01-21",
        }
      }
      return {
        user1,
        user2,
        organizationId,
        categoryId,
        period,
        plan,
        summary,
        list,
        createInvoice,
        db,
      }
    }

    it("separa R$ 6.000 em dez parcelas do caixa e das categorias da DRE sem alterar o histórico", async () => {
      const { user1, user2, organizationId, period, summary, list } = await creditFixture()
      const firstMonth = await user1.query(api.finance.getWorkspaceSummary, {
        ...period,
        endDate: "2024-01-31",
      })
      expect(firstMonth.pendingCredit).toEqual({ count: 1, amount: 600 })
      expect(await summary()).toMatchObject({
        pendingCredit: { count: 10, amount: 6000 },
        hasPaidCredit: false,
        expense: 0,
        result: 0,
        transactions: [],
        categoryTotals: [],
        complete: true,
      })
      expect((await list()).page).toEqual([])
      const installments = (await list(true)).page
      expect(installments).toHaveLength(10)
      expect(installments.every((t) => t.amount === 600 && t.payStatus === "pending")).toBe(true)
      const raw = await user1.query(api.finance.getDashboardData, { organizationId })
      expect(raw.transactions).toHaveLength(10)
      await expect(
        user2.query(api.finance.listWorkspaceTransactions, {
          ...period,
          pendingCreditOnly: true,
          paginationOpts: { numItems: 25, cursor: null },
        }),
      ).rejects.toThrow()
    })

    it("liquida pela fatura uma única vez, bloqueia baixa avulsa e libera só a parcela escolhida ao reabrir", async () => {
      const { user1, organizationId, categoryId, plan, summary, list, createInvoice } =
        await creditFixture()
      const invoice = await createInvoice()
      const transactionId = plan.transactionIds[0]
      const target = { organizationId, transactionId }
      const confirm = await approved(user1, {
        ...invoice,
        recordCash: true,
        installmentIds: [transactionId],
      })
      await expect(user1.mutation(api.finance.markInstallmentPaid, target)).rejects.toThrow(
        /fatura/,
      )
      await expect(
        user1.mutation(api.finance.updateTransaction, {
          ...target,
          kind: "expense",
          date: "2024-01-01",
          categoryId,
          amount: 600,
          description: "Tentativa",
          payStatus: "paid",
        }),
      ).rejects.toThrow(/fatura/)
      await Promise.all([
        user1.mutation(api.payables.pay, confirm),
        user1.mutation(api.payables.pay, confirm),
      ])
      await expect(user1.mutation(api.finance.markInstallmentPaid, target)).rejects.toThrow(
        /Contas a pagar/,
      )
      await expect(user1.mutation(api.finance.deleteTransaction, target)).rejects.toThrow(
        /Contas a pagar/,
      )
      await expect(
        user1.mutation(api.payables.pay, { ...confirm, installmentIds: [plan.transactionIds[1]] }),
      ).rejects.toThrow(/paga/)
      expect(await summary()).toMatchObject({
        expense: 600,
        result: -600,
        hasPaidCredit: false,
        pendingCredit: { count: 9, amount: 5400 },
        categoryTotals: [{ name: "Faturas de cartão", amount: 600 }],
        transactions: [{ payableId: invoice.billId, date: invoice.paidOn }],
      })
      const dre = await user1.query(api.finance.getWorkspaceSummary, {
        organizationId,
        startDate: "2024-01-01",
        endDate: "2024-01-31",
        includeDre: true,
      })
      expect(dre.reconciliation).toMatchObject({
        groups: [{ source: "Fatura ou reembolso", amount: 600 }],
        excluded: [{ reason: "linked", amount: 600, count: 1 }],
        needsReview: false,
      })
      expect((await list()).page).toHaveLength(1)
      expect((await list(true)).page).toHaveLength(9)
      const { rows } = await user1.query(api.payables.list, { organizationId, month: "2024-01" })
      expect(rows[0].installmentsPaid).toBe(1)
      await user1.mutation(api.payables.reopen, {
        reason: "Correção documentada",
        organizationId,
        billId: invoice.billId,
        expectedUpdatedAt: rows[0].updatedAt,
      })
      expect(await summary()).toMatchObject({
        expense: 0,
        pendingCredit: { count: 10, amount: 6000 },
      })
      await expect(user1.mutation(api.payables.pay, confirm)).rejects.toThrow(/alterada/)
    })

    it("baixa só na agenda com saída já registrada, sem apagar o registro manual ao reabrir", async () => {
      const { user1, organizationId, categoryId, plan, summary, list, createInvoice } =
        await creditFixture()
      const invoice = await createInvoice()
      const manual = await user1.mutation(api.finance.addTransaction, {
        organizationId,
        categoryId,
        amount: 600,
        description: "Pagamento",
        date: invoice.paidOn,
        kind: "expense",
        requestId: "payment-01",
      })
      await user1.mutation(
        api.payables.pay,
        await approved(user1, {
          ...invoice,
          recordCash: false,
          installmentIds: [plan.transactionIds[0]],
        }),
      )
      expect(await summary()).toMatchObject({
        expense: 600,
        pendingCredit: { count: 9, amount: 5400 },
      })
      await user1.mutation(api.payables.reopen, {
        reason: "Correção documentada",
        organizationId,
        billId: invoice.billId,
      })
      expect((await list()).page.map((tx) => tx._id)).toEqual([manual])
      expect((await list(true)).page).toHaveLength(10)
    })

    it("valida a empresa, a soma e a exclusividade das parcelas antes da baixa", async () => {
      const { user1, user2, plan, summary, createInvoice } = await creditFixture()
      const invoice = await createInvoice()
      const categoryId = await user2.mutation(api.finance.addCategory, {
        name: "Compras",
        kind: "expense",
      })
      const foreign = await user2.mutation(api.finance.addExpenseWithPayment, {
        categoryId,
        amount: 15,
        paymentMethod: "credit",
        description: "Outra compra",
        date: "2024-01-01",
      })
      const id = plan.transactionIds[0]
      for (const installmentIds of [
        [id, id],
        [id, plan.transactionIds[1]],
        [foreign.transactionIds[0]],
        [id, foreign.transactionIds[0]],
      ])
        await expect(
          user1.mutation(api.payables.pay, { ...invoice, recordCash: true, installmentIds }),
        ).rejects.toThrow()
      expect(await summary()).toMatchObject({
        expense: 0,
        pendingCredit: { count: 10, amount: 6000 },
      })
      expect((await user2.query(api.finance.getDashboardData, {})).transactions[0].payStatus).toBe(
        "pending",
      )
    })

    it("duas faturas recorrentes não conseguem liquidar a mesma parcela simultaneamente", async () => {
      const { user1, organizationId, plan, summary } = await creditFixture()
      const input = {
        organizationId,
        title: "Cartão",
        amount: 600,
        type: "card" as const,
        note: "",
        repeatCount: 2,
        dueDate: "2024-01-31",
        requestId: "card-repeated",
      }
      await Promise.all([
        user1.mutation(api.payables.create, input),
        user1.mutation(api.payables.create, input),
      ])
      const invoices = await Promise.all(
        ["2024-01", "2024-02"].map(async (month) => {
          const { rows } = await user1.query(api.payables.list, { organizationId, month })
          expect(rows).toHaveLength(1)
          return approved(user1, {
            organizationId,
            billId: rows[0]._id,
            expectedUpdatedAt: rows[0].updatedAt,
            paidOn: "2024-02-28",
            recordCash: true,
            installmentIds: [plan.transactionIds[0]],
          })
        }),
      )
      const results = await Promise.allSettled(
        invoices.map((invoice) => user1.mutation(api.payables.pay, invoice)),
      )
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1)
      expect(await summary()).toMatchObject({
        expense: 600,
        pendingCredit: { count: 9, amount: 5400 },
      })
      const second = invoices[results.findIndex((r) => r.status === "rejected")]
      await user1.mutation(
        api.payables.pay,
        await approved(user1, { ...second, installmentIds: [plan.transactionIds[1]] }),
      )
      expect(await summary()).toMatchObject({
        expense: 1200,
        pendingCredit: { count: 8, amount: 4800 },
      })
    })

    it("deduplica um reenvio manual, mantém pagamentos iguais distintos e não recria um lançamento excluído", async () => {
      const { user1, organizationId, categoryId, summary } = await creditFixture()
      const manual = {
        organizationId,
        categoryId,
        kind: "expense" as const,
        amount: 600,
        description: "Aluguel",
        date: "2024-02-29",
        origin: "Manual",
        requestId: "op-1",
      }
      const [first, replay] = await Promise.all([
        user1.mutation(api.finance.addTransaction, manual),
        user1.mutation(api.finance.addTransaction, manual),
      ])
      expect(first).toBe(replay)
      await expect(
        user1.mutation(api.finance.addTransaction, { ...manual, amount: 700 }),
      ).rejects.toThrow(/processada/)
      await expect(
        user1.mutation(api.finance.addTransaction, {
          ...manual,
          paymentMethod: "credit",
          payStatus: "paid",
        }),
      ).rejects.toThrow(/fatura/)
      await expect(
        user1.mutation(api.finance.addTransaction, { ...manual, date: "2024-02-30" }),
      ).rejects.toThrow(/Data/)
      const second = await user1.mutation(api.finance.addTransaction, {
        ...manual,
        requestId: "op-2",
      })
      expect(second).not.toBe(first)
      expect((await summary()).expense).toBe(1200)
      await user1.mutation(api.finance.deleteTransaction, { organizationId, transactionId: first })
      await expect(user1.mutation(api.finance.addTransaction, manual)).rejects.toThrow(/processada/)
      expect((await summary()).expense).toBe(600)
    })

    it("distingue compras parceladas iguais, protege reenvios mesmo após exclusão e mantém despesas avulsas", async () => {
      const { user1, organizationId, categoryId, summary } = await creditFixture()
      const input = {
        organizationId,
        categoryId,
        paymentMethod: "credit" as const,
        description: "Mercadorias",
        amount: 6000,
        date: "2024-01-01",
        installmentCount: 10,
        requestId: "compra-01",
      }
      const [first, replay] = await Promise.all([
        user1.mutation(api.finance.addExpenseWithPayment, input),
        user1.mutation(api.finance.addExpenseWithPayment, input),
      ])
      expect(first).toEqual(replay)
      const second = await user1.mutation(api.finance.addExpenseWithPayment, {
        ...input,
        requestId: "compra-02",
      })
      expect(first.transactionIds[0]).not.toBe(second.transactionIds[0])
      expect((await summary()).pendingCredit?.count).toBe(30)
      await user1.mutation(api.finance.deleteTransaction, {
        organizationId,
        transactionId: first.transactionIds[1],
      })
      await expect(user1.mutation(api.finance.addExpenseWithPayment, input)).rejects.toThrow(
        /processada/,
      )
      for (const paymentMethod of ["debit", "pix", "boleto"] as const) {
        const debit = {
          ...input,
          paymentMethod,
          requestId: paymentMethod,
          amount: 10,
          installmentCount: undefined,
        }
        const entry = await user1.mutation(api.finance.addExpenseWithPayment, debit)
        expect(await user1.mutation(api.finance.addExpenseWithPayment, debit)).toEqual(entry)
      }
      expect(await summary()).toMatchObject({
        expense: 30,
        pendingCredit: { count: 29, amount: 17400 },
      })
    })

    it("preserva a baixa histórica e não permite vinculá-la como pendente", async () => {
      const { db, user1, organizationId, plan, summary, createInvoice } = await creditFixture()
      const id = plan.transactionIds[0]
      await db.run((ctx) => ctx.db.patch(id, { payStatus: "paid" }))
      const invoice = await createInvoice()
      await expect(
        user1.mutation(api.payables.pay, { ...invoice, recordCash: true, installmentIds: [id] }),
      ).rejects.toThrow(/já paga/)
      await user1.mutation(api.finance.markInstallmentPaid, { organizationId, transactionId: id })
      await user1.mutation(
        api.payables.pay,
        await approved(user1, { ...invoice, recordCash: false }),
      )
      expect(await summary()).toMatchObject({
        expense: 600,
        hasPaidCredit: true,
        transactions: [{ _id: id }],
      })
    })

    it("quita várias parcelas com uma saída e protege os vínculos ao reabrir uma fatura inconsistente", async () => {
      const { db, user1, organizationId, plan, summary } = await creditFixture()
      await user1.mutation(api.payables.create, {
        organizationId,
        amount: 1234.56,
        title: "Cartão conjunto",
        type: "card",
        dueDate: "2024-02-25",
        repeatCount: 1,
        note: "",
        requestId: "card-two",
      })
      const { rows } = await user1.query(api.payables.list, { organizationId, month: "2024-02" })
      const [one, two] = plan.transactionIds
      const payment = await approved(user1, {
        organizationId,
        billId: rows[0]._id,
        expectedUpdatedAt: rows[0].updatedAt,
        recordCash: true,
        paidOn: "2024-02-25",
        installmentIds: [one, two],
      })
      await user1.mutation(api.payables.pay, payment)
      await user1.mutation(api.payables.pay, { ...payment, installmentIds: [two, one] })
      expect(await summary()).toMatchObject({
        expense: 1234.56,
        pendingCredit: { count: 8, amount: 4800 },
      })
      await db.run((ctx) => ctx.db.patch(two, { payableId: undefined }))
      await expect(
        user1.mutation(api.payables.reopen, {
          reason: "Correção documentada",
          organizationId,
          billId: rows[0]._id,
        }),
      ).rejects.toThrow(/mantido/)
      expect((await db.run((ctx) => ctx.db.get(one)))?.payableId).toBe(rows[0]._id)
      expect((await db.run((ctx) => ctx.db.get(rows[0]._id)))?.status).toBe("paid")
    })

    it("quitando pela fatura, registra a data efetiva e não altera parcelas sem vínculo", async () => {
      const { user1, summary, list, createInvoice } = await creditFixture()
      const invoice = await createInvoice()
      const target = await approved(user1, { ...invoice, recordCash: true })
      await user1.mutation(api.payables.pay, target)
      await user1.mutation(api.payables.pay, target)
      expect(await summary()).toMatchObject({
        expense: 600,
        result: -600,
        hasPaidCredit: false,
        pendingCredit: { count: 10, amount: 6000 },
        categoryTotals: [{ name: "Faturas de cartão", amount: 600 }],
      })
      expect((await list()).page).toMatchObject([
        { payableId: invoice.billId, date: invoice.paidOn, amount: 600 },
      ])
      await user1.mutation(api.payables.reopen, {
        reason: "Correção documentada",
        organizationId: invoice.organizationId,
        billId: invoice.billId,
      })
      expect((await summary()).expense).toBe(0)
      expect((await list(true)).page).toHaveLength(10)
    })

    it("preserva o cursor mesmo quando a primeira página só contém parcelas pendentes", async () => {
      const { user1, organizationId, categoryId, period, summary } = await creditFixture()
      const id = await user1.mutation(api.finance.addTransaction, {
        organizationId,
        categoryId,
        kind: "expense",
        amount: 600,
        date: "2024-01-12",
        description: "Compra avulsa",
      })
      const page = (cursor: string | null) =>
        user1.query(api.finance.listWorkspaceTransactions, {
          ...period,
          paginationOpts: { numItems: 9, cursor },
        })
      const first = await page(null)
      expect(first.page).toEqual([])
      expect(first.isDone).toBe(false)
      const last = await page(first.continueCursor)
      expect(last.page.map((t) => t._id)).toEqual([id])
      expect((await summary()).expense).toBe(600)
    })
  })

  // ── updateTransaction ─────────────────────────────────────────────

  describe("updateTransaction", () => {
    it("updates transaction fields", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Cat",
        kind: "income",
      })
      const txId = await user1.mutation(api.finance.addTransaction, {
        userId: "user1",
        kind: "income",
        amount: 100,
        date: "2025-01-01",
        description: "old",
        categoryId: catId,
      })
      await user1.mutation(api.finance.updateTransaction, {
        userId: "user1",
        transactionId: txId,
        kind: "income",
        amount: 200,
        date: "2025-02-01",
        description: "updated",
        categoryId: catId,
      })
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      expect(data.transactions[0].amount).toBe(200)
      expect(data.transactions[0].description).toBe("updated")
    })

    it("throws when transaction belongs to another user", async () => {
      const { user1, user2 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Cat",
        kind: "income",
      })
      const txId = await user1.mutation(api.finance.addTransaction, {
        userId: "user1",
        kind: "income",
        amount: 100,
        date: "2025-01-01",
        description: "test",
        categoryId: catId,
      })
      await expect(
        user2.mutation(api.finance.updateTransaction, {
          userId: "user2",
          transactionId: txId,
          kind: "income",
          amount: 999,
          date: "2025-01-01",
          description: "hacked",
          categoryId: catId,
        }),
      ).rejects.toThrow("Lancamento nao encontrado")
    })
  })

  // ── deleteTransaction ─────────────────────────────────────────────

  describe("deleteTransaction", () => {
    it("deletes a regular transaction", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Cat",
        kind: "expense",
      })
      const txId = await user1.mutation(api.finance.addTransaction, {
        userId: "user1",
        kind: "expense",
        amount: 50,
        date: "2025-01-01",
        description: "delete me",
        categoryId: catId,
      })
      await user1.mutation(api.finance.deleteTransaction, {
        userId: "user1",
        transactionId: txId,
      })
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      expect(data.transactions).toHaveLength(0)
    })

    it("blocks deletion of 'Venda online' origin transactions", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Vendas",
        kind: "income",
      })
      const txId = await user1.mutation(api.finance.addTransaction, {
        userId: "user1",
        kind: "income",
        amount: 300,
        date: "2025-06-01",
        description: "Sale",
        categoryId: catId,
        origin: "Venda online",
      })
      await expect(
        user1.mutation(api.finance.deleteTransaction, {
          userId: "user1",
          transactionId: txId,
        }),
      ).rejects.toThrow("estoque")
    })

    it("throws when transaction not found", async () => {
      const { user1, user2 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Cat",
        kind: "expense",
      })
      const txId = await user1.mutation(api.finance.addTransaction, {
        userId: "user1",
        kind: "expense",
        amount: 10,
        date: "2025-01-01",
        description: "x",
        categoryId: catId,
      })
      await expect(
        user2.mutation(api.finance.deleteTransaction, {
          userId: "user2",
          transactionId: txId,
        }),
      ).rejects.toThrow("Lancamento nao encontrado")
    })

    it("deletes only one credit installment when scope is single", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Compras",
        kind: "expense",
      })
      await user1.mutation(api.finance.addExpenseWithPayment, {
        userId: "user1",
        amount: 300,
        date: "2025-06-01",
        description: "Compra parcelada",
        categoryId: catId,
        paymentMethod: "credit",
        installmentCount: 3,
        firstChargeDate: "2025-07-01",
      })
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      const middle = data.transactions.find((tx) => tx.installmentIndex === 2)
      expect(middle).toBeTruthy()

      await user1.mutation(api.finance.deleteTransaction, {
        userId: "user1",
        transactionId: middle!._id,
        installmentScope: "single",
      })

      const after = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      expect(after.transactions).toHaveLength(2)
      expect(after.transactions.map((tx) => tx.installmentIndex).sort()).toEqual([1, 3])
    })

    it("deletes this and future credit installments when scope is this_and_future", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Compras",
        kind: "expense",
      })
      await user1.mutation(api.finance.addExpenseWithPayment, {
        userId: "user1",
        amount: 300,
        date: "2025-06-01",
        description: "Compra parcelada",
        categoryId: catId,
        paymentMethod: "credit",
        installmentCount: 3,
        firstChargeDate: "2025-07-01",
      })
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      const second = data.transactions.find((tx) => tx.installmentIndex === 2)
      expect(second).toBeTruthy()

      const result = await user1.mutation(api.finance.deleteTransaction, {
        userId: "user1",
        transactionId: second!._id,
        installmentScope: "this_and_future",
      })
      expect(result.deletedCount).toBe(2)

      const after = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      expect(after.transactions).toHaveLength(1)
      expect(after.transactions[0]?.installmentIndex).toBe(1)
    })
  })

  // ── addBill ───────────────────────────────────────────────────────

  describe("addBill", () => {
    it("inserts a bill", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Ops",
        kind: "expense",
      })
      const billId = await user1.mutation(api.finance.addBill, {
        userId: "user1",
        title: "Aluguel",
        amount: 1500,
        dueDate: "2025-06-30",
        status: "pending",
        kind: "payable",
        categoryId: catId,
      })
      expect(billId).toBeTruthy()
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      expect(data.bills).toHaveLength(1)
      expect(data.bills[0].title).toBe("Aluguel")
    })

    it("throws for invalid category", async () => {
      const { user1, user2 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Cat",
        kind: "expense",
      })
      await expect(
        user2.mutation(api.finance.addBill, {
          userId: "user2",
          title: "Bill",
          amount: 100,
          dueDate: "2025-01-01",
          status: "pending",
          kind: "payable",
          categoryId: catId,
        }),
      ).rejects.toThrow("Categoria invalida")
    })
  })

  // ── updateBillStatus ──────────────────────────────────────────────

  describe("updateBillStatus", () => {
    it("updates bill status", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Cat",
        kind: "expense",
      })
      const billId = await user1.mutation(api.finance.addBill, {
        userId: "user1",
        title: "Test",
        amount: 100,
        dueDate: "2025-01-01",
        status: "pending",
        kind: "payable",
        categoryId: catId,
      })
      await expect(
        user1.mutation(api.finance.updateBillStatus, { userId: "user1", billId, status: "paid" }),
      ).rejects.toThrow(/Contas a pagar/)
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      expect(data.bills[0].status).toBe("pending")
    })

    it("throws for wrong user", async () => {
      const { user1, user2 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Cat",
        kind: "expense",
      })
      const billId = await user1.mutation(api.finance.addBill, {
        userId: "user1",
        title: "Test",
        amount: 100,
        dueDate: "2025-01-01",
        status: "pending",
        kind: "payable",
        categoryId: catId,
      })
      await expect(
        user2.mutation(api.finance.updateBillStatus, {
          userId: "user2",
          billId,
          status: "paid",
        }),
      ).rejects.toThrow("Conta nao encontrada")
    })
  })

  // ── getDashboardData ──────────────────────────────────────────────

  describe("getDashboardData", () => {
    it("returns categories, transactions, and bills for user", async () => {
      const { user1 } = await setup()
      const catId = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Cat",
        kind: "income",
      })
      await user1.mutation(api.finance.addTransaction, {
        userId: "user1",
        kind: "income",
        amount: 100,
        date: "2025-06-15",
        description: "test",
        categoryId: catId,
      })
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      expect(data.categories).toHaveLength(1)
      expect(data.transactions).toHaveLength(1)
      expect(data.bills).toHaveLength(0)
    })

    it("filters transactions by kind", async () => {
      const { user1 } = await setup()
      const incCat = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Inc",
        kind: "income",
      })
      const expCat = await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Exp",
        kind: "expense",
      })
      await user1.mutation(api.finance.addTransaction, {
        userId: "user1",
        kind: "income",
        amount: 100,
        date: "2025-06-01",
        description: "income",
        categoryId: incCat,
      })
      await user1.mutation(api.finance.addTransaction, {
        userId: "user1",
        kind: "expense",
        amount: 50,
        date: "2025-06-01",
        description: "expense",
        categoryId: expCat,
      })
      const data = await user1.query(api.finance.getDashboardData, {
        userId: "user1",
        kind: "income",
      })
      expect(data.transactions).toHaveLength(1)
      expect(data.transactions[0].kind).toBe("income")
    })

    it("does not leak data between users", async () => {
      const { user1, user2 } = await setup()
      await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Cat",
        kind: "income",
      })
      const data = await user2.query(api.finance.getDashboardData, { userId: "user2" })
      expect(data.categories).toHaveLength(0)
    })
  })

  // ── ensureEcommerceSetup ──────────────────────────────────────────

  describe("ensureEcommerceSetup", () => {
    it("creates default e-commerce categories", async () => {
      const { user1 } = await setup()
      await user1.mutation(api.finance.ensureEcommerceSetup, { userId: "user1" })
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      const names = data.categories.map((c) => c.name)
      expect(names).toContain("Vendas de produtos")
      expect(names).toContain("Ferramentas")
      expect(names).toContain("Investimentos")
      expect(names).toContain("Saques")
      expect(names).toContain("Operacional")
      expect(names).toContain("Devolucoes e creditos")
    })

    it("is idempotent (does not duplicate categories)", async () => {
      const { user1 } = await setup()
      await user1.mutation(api.finance.ensureEcommerceSetup, { userId: "user1" })
      await user1.mutation(api.finance.ensureEcommerceSetup, { userId: "user1" })
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      expect(data.categories).toHaveLength(6)
    })

    it("does not overwrite existing categories with same name", async () => {
      const { user1 } = await setup()
      await user1.mutation(api.finance.addCategory, {
        userId: "user1",
        name: "Vendas de produtos",
        kind: "income",
      })
      await user1.mutation(api.finance.ensureEcommerceSetup, { userId: "user1" })
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      const salesCats = data.categories.filter((c) => c.name === "Vendas de produtos")
      expect(salesCats).toHaveLength(1)
    })
  })
})

describe("Recuperação de custos do estoque anterior", () => {
  async function source() {
    const { user1, db } = await setup()
    const organizationId = (await user1.query(api.organizations.getCurrent, {}))!.organization._id
    const org = { organizationId }
    const insert = (mlItemId: string, sku: string, mlItemAliases?: string[]) =>
      db.run((ctx) =>
        ctx.db.insert("stockProducts", {
          ...org,
          userId: "user1",
          name: "Produto",
          category: "Teste",
          quantity: 1,
          minStock: 0,
          unitCost: 25,
          createdAt: 1,
          updatedAt: 1,
          mlItemId,
          mlItemAliases,
          sku,
        }),
      )
    type Listing = { itemId: string; sku?: string }
    const read = async (listings: Listing[]) =>
      (await user1.query(api.finance.getListingCosts, { ...org, listings })).results
    const input = { ...org, unitCost: 25, validFrom: "2024-01-01", shareReference: false }
    const save = (listings: Listing[]) =>
      user1.mutation(api.finance.saveProductCosts, { ...input, listings, fromLegacy: true })
    const history = () => user1.query(api.finance.getProductCostHistory, org)
    return { user1, db, insert, org, input, read, save, history }
  }
  it("separa o SKU trocado do mesmo MLB e revalida o lote sem duplicar o histórico", async () => {
    const { insert, read, save, history } = await source()
    const valid = Array.from({ length: 36 }, (_, i) => ({
      itemId: "MLB" + (1000 + i),
      sku: "SKU" + i,
    }))
    const changed = { itemId: "MLB1036", sku: "SKU36-X" }
    for (const row of valid) await insert(row.itemId, row.sku)
    await insert(changed.itemId, "SKU36")
    const rows = [...valid, changed]
    const preview = await read(rows)
    expect(preview.filter((x) => x.legacy === 25)).toHaveLength(36)
    expect(preview.at(-1)).toMatchObject({ legacy: null, conflict: true, current: null })
    await expect(save(rows)).rejects.toThrow(/SKU/)
    expect(await history()).toHaveLength(0)
    await save(valid)
    const first = await history()
    expect(first).toHaveLength(36)
    await save(valid)
    expect(await history()).toEqual(first)
    expect((await read(rows)).every((x) => x.legacy === null)).toBe(true)
  })
  it("exige anúncio ou alias e SKU real, sem misturar variação, duplicata ou chave automática", async () => {
    const { insert, read, save, db, user1, org } = await source()
    await insert("MLB1000", "verde", ["MLB1001"])
    await insert("MLB1002", "MLB1002")
    await insert("MLB1003", "")
    await insert("MLB1004", "azul", ["MLB1005"])
    await insert("MLB1005", "azul")
    await insert("MLB1006", "roxo")
    await user1.mutation(api.supply.product, {
      ...org,
      sku: "roxo",
      name: "Teste",
      variation: "M",
      requestId: "variante",
    })
    const productId = (await user1.query(api.supply.inventory, org)).products[0]._id
    await db.run((ctx) =>
      ctx.db.insert("supplyCostVersions", {
        ...org,
        productId,
        actor: "user1",
        sku: "ROXO",
        itemId: "MLB1006",
        variationId: "11",
        unitCost: 20,
        effectiveAt: 10,
      }),
    )
    const alias = { itemId: "MLB1001", sku: " Verde " }
    const invalid = [
      { itemId: "MLB1000" },
      { itemId: "MLB1001", sku: "roxo" },
      { itemId: "MLB1002", sku: "MLB1002" },
      { itemId: "MLB1003", sku: "  " },
      { itemId: "MLB1005", sku: "azul" },
      { itemId: "MLB1006", sku: "roxo" },
      { itemId: "MLB9999", sku: "verde" },
    ]
    expect((await read(invalid)).every((x) => x.legacy === null)).toBe(true)
    for (const row of invalid) await expect(save([row])).rejects.toThrow(/SKU/)
    expect((await read([alias]))[0]).toMatchObject({ legacy: 25, conflict: false })
    await save([alias])
    expect((await read([alias]))[0].current?.unitCost).toBe(25)
  })
  it("preserva mudanças posteriores à prévia e permite cadastrar o custo manualmente", async () => {
    const { user1, db, insert, input, read, save } = await source()
    const listing = { itemId: "MLB1000", sku: "verde" }
    const id = await insert(listing.itemId, listing.sku)
    expect((await read([listing]))[0].legacy).toBe(25)
    await db.run((ctx) => ctx.db.patch(id, { unitCost: 29 }))
    await expect(save([listing])).rejects.toThrow(/custo anterior/)
    await user1.mutation(api.finance.saveProductCosts, {
      ...input,
      listings: [listing],
      unitCost: 30,
    })
    await db.run((ctx) => ctx.db.patch(id, { unitCost: 25 }))
    await expect(save([listing])).rejects.toThrow(/custo registrado/)
    expect((await read([listing]))[0].current?.unitCost).toBe(30)
  })
})

it("devolve o SKU registrado no custo, mesmo quando o SKU atual do anúncio mudou", async () => {
  const { user1 } = await setup()
  const org = await user1.query(api.organizations.getCurrent, {})
  const organizationId = org!.organization._id
  await user1.mutation(api.finance.saveProductCosts, {
    organizationId,
    listings: [{ itemId: "MLB1000", sku: "antes" }, { itemId: "MLB1001" }],
    unitCost: 29.5,
    validFrom: "2023-03-01",
    shareReference: false,
  })
  const { results } = await user1.query(api.finance.getListingCosts, {
    organizationId,
    listings: [
      { itemId: "MLB1000", sku: "novo" },
      { itemId: "MLB1001", sku: "novo" },
    ],
  })
  expect(results[0].current).toMatchObject({ sku: "antes", unitCost: 29.5 })
  expect(results[1].current).toMatchObject({ sku: null, unitCost: 29.5 })
})

describe("Embalagem por empresa e SKU", () => {
  const packaging = { packaging: 1.5, packagingFull: 1.5 }

  it("salva uma embalagem para todos os envios sem assumir imposto ou Flex de outra empresa", async () => {
    const { user1, user2 } = await setup()
    const organizationId = (await user1.query(api.organizations.getCurrent, {}))!.organization._id
    const otherId = (await user2.query(api.organizations.getCurrent, {}))!.organization._id
    const other = {
      validFrom: "2024-01-01",
      packaging: 2,
      packagingFull: 2,
      taxRate: 5,
      flexCost: 8,
    }
    await user2.mutation(api.finance.setMarketplaceCostDefaults, {
      organizationId: otherId,
      ...other,
    })
    const first = { validFrom: "2024-02-01", packaging: 1.5 }
    await user1.mutation(api.finance.setMarketplaceCostDefaults, { organizationId, ...first })
    await expect(
      user2.query(api.finance.getMarketplaceCostDefaults, { organizationId }),
    ).rejects.toThrow()
    await expect(
      user2.mutation(api.finance.setMarketplaceCostDefaults, { organizationId, ...other }),
    ).rejects.toThrow()
    expect(await user1.query(api.finance.getMarketplaceCostDefaults, { organizationId })).toEqual([
      { ...first, packagingFull: 1.5, taxRate: null, flexCost: null },
    ])
    expect(
      await user2.query(api.finance.getMarketplaceCostDefaults, { organizationId: otherId }),
    ).toEqual([other])
  })

  it("aceita o cliente antigo com valores iguais e rejeita divergências sem alterar a vigência", async () => {
    const { user1 } = await setup()
    const organizationId = (await user1.query(api.organizations.getCurrent, {}))!.organization._id
    const saved = { validFrom: "2024-01-01", ...packaging, taxRate: 4, flexCost: 9 }
    await user1.mutation(api.finance.setMarketplaceCostDefaults, { organizationId, ...saved })
    for (const packagingFull of [0, 0.5]) {
      await expect(
        user1.mutation(api.finance.setMarketplaceCostDefaults, {
          organizationId,
          ...saved,
          packaging: 2,
          packagingFull,
          taxRate: 5,
        }),
      ).rejects.toThrow(/recarregue/i)
    }
    expect(await user1.query(api.finance.getMarketplaceCostDefaults, { organizationId })).toEqual([
      saved,
    ])
  })

  it("mantém o custo Full histórico e aplica a embalagem única só na nova vigência", async () => {
    const { user1 } = await setup()
    const organizationId = (await user1.query(api.organizations.getCurrent, {}))!.organization._id
    const previous = {
      validFrom: "2024-01-01",
      packaging: 1.5,
      packagingFull: 0.5,
      taxRate: 4,
      flexCost: 9,
    }
    await user1.run((ctx) =>
      ctx.db.insert("marketplaceCostDefaults", { organizationId, ...previous, updatedAt: 1 }),
    )
    const next = { validFrom: "2024-02-01", packaging: 2.25 }
    await user1.mutation(api.finance.setMarketplaceCostDefaults, { organizationId, ...next })
    const record = await user1.run((ctx) =>
      ctx.db
        .query("marketplaceCostDefaults")
        .withIndex("by_org_date", (q) =>
          q.eq("organizationId", organizationId).eq("validFrom", next.validFrom),
        )
        .unique(),
    )
    expect(record).toMatchObject(next)
    expect(record).not.toHaveProperty("packagingFull")
    expect(await user1.query(api.finance.getMarketplaceCostDefaults, { organizationId })).toEqual([
      { ...next, packagingFull: 2.25, taxRate: 4, flexCost: 9 },
      previous,
    ])
  })

  it("preserva valores da mesma data ou da última vigência anterior, inclusive zeros", async () => {
    const { user1 } = await setup()
    const organizationId = (await user1.query(api.organizations.getCurrent, {}))!.organization._id
    const save = (
      validFrom: string,
      extra: { taxRate?: number; flexCost?: number; packaging?: number } = {},
    ) =>
      user1.mutation(api.finance.setMarketplaceCostDefaults, {
        organizationId,
        validFrom,
        packaging: 1.5,
        ...extra,
      })

    await save("2024-01-01", { taxRate: 6.5, flexCost: 12.75 })
    await save("2024-03-01", { taxRate: 0, flexCost: 0, packaging: 3 })
    await save("2024-03-01")
    await save("2024-04-01")
    await save("2024-02-01")
    await save("2023-12-01")
    await save("2024-05-01", { taxRate: 7 })
    await save("2024-05-01", { flexCost: 9 })
    expect(await user1.query(api.finance.getMarketplaceCostDefaults, { organizationId })).toEqual([
      { validFrom: "2024-05-01", ...packaging, taxRate: 7, flexCost: 9 },
      { validFrom: "2024-04-01", ...packaging, taxRate: 0, flexCost: 0 },
      { validFrom: "2024-03-01", ...packaging, taxRate: 0, flexCost: 0 },
      { validFrom: "2024-02-01", ...packaging, taxRate: 6.5, flexCost: 12.75 },
      { validFrom: "2024-01-01", ...packaging, taxRate: 6.5, flexCost: 12.75 },
      { validFrom: "2023-12-01", ...packaging, taxRate: null, flexCost: null },
    ])
  })

  it("substitui, zera e limpa a embalagem do SKU sem alterar o padrão da empresa", async () => {
    const { user1 } = await setup()
    const organizationId = (await user1.query(api.organizations.getCurrent, {}))!.organization._id
    const validFrom = "2024-01-01"
    const defaults = { validFrom, ...packaging, taxRate: 4, flexCost: 9 }
    await user1.mutation(api.finance.setMarketplaceCostDefaults, { organizationId, ...defaults })
    const listings = [{ itemId: "MLB1000", sku: "A" }]
    const cost = { organizationId, listings, unitCost: 20, validFrom, shareReference: false }
    for (const override of [2.75, 0, null]) {
      await user1.mutation(api.finance.saveProductCosts, {
        ...cost,
        ...(override === null ? {} : { packaging: override }),
      })
      const { results } = await user1.query(api.finance.getListingCosts, {
        organizationId,
        listings,
      })
      expect(results[0].current).toMatchObject({ sku: "A", unitCost: 20, packaging: override })
      expect(await user1.query(api.finance.getMarketplaceCostDefaults, { organizationId })).toEqual(
        [defaults],
      )
    }
  })
})

describe("Conciliação da DRE", () => {
  const month = "2024-02"
  async function sample() {
    const { user1, user2, db } = await setup()
    const organizationId = (await user1.query(api.organizations.getCurrent, {}))!.organization._id
    const categoryId = await user1.mutation(api.finance.addCategory, {
      organizationId,
      name: "Aluguel",
      kind: "expense",
    })
    const entry = {
      organizationId,
      categoryId,
      kind: "expense" as const,
      description: "Loja",
      date: "2024-02-29",
      amount: 540.09,
    }
    await user1.mutation(api.finance.addTransaction, entry)
    const period = {
      organizationId,
      startDate: month + "-01",
      endDate: month + "-29",
      includeDre: true,
    }
    const summary = () => user1.query(api.finance.getWorkspaceSummary, period)
    const { reconciliation } = await summary()
    const save = {
      organizationId,
      month,
      groups: [reconciliation!.groups[0].id],
      revision: 0,
      basis: reconciliation!.basis,
    }
    return { db, user1, user2, organizationId, period, entry, save, summary }
  }
  it("salva a seleção por mês e organização e rejeita acessos e grupos alheios", async () => {
    const { user1, user2, period, save, summary } = await sample()
    await expect(user2.mutation(api.finance.saveDreSelection, save)).rejects.toThrow()
    await expect(user2.query(api.finance.getWorkspaceSummary, period)).rejects.toThrow()
    await expect(
      user1.mutation(api.finance.saveDreSelection, { ...save, groups: ["outro"] }),
    ).rejects.toThrow(/inválida/)
    await expect(
      user1.mutation(api.finance.saveDreSelection, {
        ...save,
        groups: [...save.groups, ...save.groups],
      }),
    ).rejects.toThrow()
    await expect(
      user1.query(api.finance.getWorkspaceSummary, { ...period, endDate: "2024-02-28" }),
    ).rejects.toThrow(/completo/)
    expect(await user1.mutation(api.finance.saveDreSelection, save)).toBe(1)
    expect((await summary()).reconciliation).toMatchObject({
      revision: 1,
      stale: false,
      selected: save.groups,
    })
    expect(
      (
        await user1.query(api.finance.getWorkspaceSummary, {
          ...period,
          startDate: "2024-03-01",
          endDate: "2024-03-31",
        })
      ).reconciliation,
    ).toMatchObject({ revision: 0, selected: [] })
  })
  it("bloqueia gravações concorrentes e exige revisão quando o caixa muda", async () => {
    const { user1, save, summary, entry } = await sample()
    const results = await Promise.allSettled([
      user1.mutation(api.finance.saveDreSelection, save),
      user1.mutation(api.finance.saveDreSelection, { ...save, groups: [] }),
    ])
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1)
    await user1.mutation(api.finance.addTransaction, { ...entry, amount: 1.01 })
    const report = (await summary()).reconciliation!
    expect(report).toMatchObject({ revision: 1, stale: true, groups: [{ amount: 541.1 }] })
    await expect(
      user1.mutation(api.finance.saveDreSelection, { ...save, revision: 1 }),
    ).rejects.toThrow(/mudou/)
    await user1.mutation(api.finance.saveDreSelection, {
      ...save,
      revision: 1,
      basis: report.basis,
    })
    expect((await summary()).reconciliation).toMatchObject({
      revision: 2,
      stale: false,
      selected: save.groups,
    })
  })
})

describe("Complemento de custos históricos da DRE", () => {
  const first = { itemId: "MLB4201", sku: "A", validFrom: "2024-12-08", unitCost: 29.99 }
  async function context() {
    const { user1, user2, db } = await setup()
    const org = {
      organizationId: (await user1.query(api.organizations.getCurrent, {}))!.organization._id,
    }
    const other = {
      organizationId: (await user2.query(api.organizations.getCurrent, {}))!.organization._id,
    }
    const save = (entries: (typeof first)[]) =>
      user1.mutation(api.finance.fillMissingPurchaseCosts, { ...org, entries })
    const history = () => user1.query(api.finance.getProductCostHistory, org)
    return { user1, user2, db, org, other, save, history }
  }
  it("insere apenas antes do primeiro custo e preserva os valores manuais, exceções e referências", async () => {
    const { db, org, save, history } = await context()
    const item = { itemId: first.itemId, sku: "a" }
    await db.run(async (ctx) => {
      for (const day of ["26", "29"]) {
        await ctx.db.insert("productCostVersions", {
          ...org,
          ...item,
          validFrom: "2024-12-" + day,
          unitCost: Number(day),
          packaging: 1.25,
          taxRate: 4,
          flexCost: 11,
          updatedAt: 23,
        })
      }
      await ctx.db.insert("sharedProductCosts", {
        ...org,
        catalogId: "MLB8000",
        unitCost: 2,
        updatedAt: 1,
      })
    })
    const before = await history()
    const baseline = () => db.run((ctx) => ctx.db.query("sharedProductCosts").unique())
    const ref = await baseline()
    expect(await save([first])).toEqual({ inserted: 1, skipped: 0 })
    expect(await history()).toMatchObject([first, ...before!])
    const all = await history()
    for (const day of ["08", "10", "26", "27", "29"])
      expect(await save([{ ...first, unitCost: 50, validFrom: "2024-12-" + day }])).toEqual({
        inserted: 0,
        skipped: 1,
      })
    expect(await history()).toEqual(all)
    expect(await baseline()).toEqual(ref)
  })
  it("preserva o primeiro registro entre edições concorrentes e não usa o custo de outra empresa", async () => {
    const { db, user1, user2, org, other, save, history } = await context()
    const mutation = api.finance.fillMissingPurchaseCosts
    await expect(user2.mutation(mutation, { ...org, entries: [first] })).rejects.toThrow()
    await expect(user1.mutation(mutation, { ...other, entries: [first] })).rejects.toThrow()
    await expect(db.mutation(mutation, { ...org, entries: [first] })).rejects.toThrow()
    expect(
      await user2.mutation(mutation, { ...other, entries: [{ ...first, unitCost: 888 }] }),
    ).toEqual({ inserted: 1, skipped: 0 })
    const results = await Promise.all([save([first]), save([{ ...first, unitCost: 42 }])])
    expect(results.map((x) => x.inserted).sort()).toEqual([0, 1])
    expect(await history()).toMatchObject([
      { ...first, unitCost: results[0].inserted ? first.unitCost : 42 },
    ])
    expect(await user2.query(api.finance.getProductCostHistory, other)).toMatchObject([
      { ...first, unitCost: 888 },
    ])
    const member = await db.run((ctx) =>
      ctx.db
        .query("organizationMembers")
        .withIndex("by_organization", (q) => q.eq("organizationId", org.organizationId))
        .first(),
    )
    await db.run((ctx) => ctx.db.patch(member!._id, { role: "viewer" }))
    await expect(save([{ ...first, itemId: "MLB7777" }])).rejects.toThrow()
  })
  it("respeita a data paulista de recebimentos, variações, vínculos, pendências e divergências de SKU", async () => {
    const { db, org, save } = await context()
    const entries = Array.from({ length: 10 }, (_, i) => ({ ...first, itemId: "MLB" + (5300 + i) }))
    const productId = await db.run(async (ctx) => {
      const productId = await ctx.db.insert("supplyInventory", {
        ...org,
        sku: "A",
        name: "Teste",
        variation: "",
        quantity: 5,
        blocked: 0,
        reserved: 0,
        transit: 0,
        full: 1,
        fullBlocked: 0,
        coverageDays: 30,
        unitCost: 29,
        version: 1,
        updatedAt: 1,
      })
      const later = Date.parse("2024-12-09T03:00:00Z")
      const changes = [
        { effectiveAt: later - 1 },
        { effectiveAt: later - 2 * 86400000 },
        { pending: true },
        { variationId: "99" },
        { sku: "B" },
        { detached: true },
        {},
      ]
      for (const [i, change] of changes.entries()) {
        await ctx.db.insert("supplyCostVersions", {
          ...org,
          itemId: entries[i].itemId,
          productId,
          actor: "owner",
          sku: "A",
          unitCost: 45,
          effectiveAt: later,
          ...change,
        })
      }
      await ctx.db.insert("productCostVersions", {
        ...org,
        ...entries[7],
        sku: "B",
        validFrom: "2024-12-29",
        updatedAt: 1,
      })
      await ctx.db.insert("mercadoLivreAccounts", {
        ...org,
        appUserId: "test",
        mlUserId: "55",
        accessToken: "test",
        refreshToken: "test",
        expiresIn: 3600,
        expiresAt: 1,
        createdAt: 1,
        updatedAt: 1,
      })
      for (const i of [8, 9])
        await ctx.db.insert("fullLinks", {
          ...org,
          sellerId: "55",
          itemId: entries[i].itemId,
          productId,
          variationId: i === 8 ? "12" : "",
          createdBy: "owner",
        })
      return productId
    })
    const snapshot = () =>
      db.run(async (ctx) => ({
        product: await ctx.db.get(productId),
        automatic: await ctx.db.query("supplyCostVersions").take(12),
        links: await ctx.db.query("fullLinks").take(3),
      }))
    const before = await snapshot()
    expect(await save(entries)).toEqual({ inserted: 2, skipped: 8 })
    const rows = await db.run((ctx) => ctx.db.query("productCostVersions").take(12))
    expect(
      rows
        .filter((x) => x.validFrom === first.validFrom)
        .map((x) => x.itemId)
        .sort(),
    ).toEqual([entries[6].itemId, entries[9].itemId])
    expect(await snapshot()).toEqual(before)
  })
  it("completa a venda de um saldo inicial sem preço e deixa estoque, recibos e outros anúncios intactos", async () => {
    const { db, org, save, history } = await context()
    const itemId = "MLB50001"
    const entries = [
      { ...first, itemId, sku: "a" },
      { ...first, itemId: "MLB50002", sku: "b" },
    ]
    await db.run(async (ctx) => {
      await ctx.db.insert("mercadoLivreAccounts", {
        ...org,
        appUserId: "test",
        mlUserId: "55",
        accessToken: "test",
        refreshToken: "test",
        expiresIn: 3600,
        expiresAt: 1,
        createdAt: 1,
        updatedAt: 1,
      })
      for (const [i, entry] of entries.entries()) {
        const productId = await ctx.db.insert("supplyInventory", {
          ...org,
          sku: entry.sku.toUpperCase(),
          name: "Produto",
          variation: "",
          quantity: 1,
          blocked: 0,
          reserved: 0,
          transit: 0,
          full: 0,
          fullBlocked: 0,
          coverageDays: 30,
          version: 1,
          updatedAt: 1,
          pendingCost: true,
          ...(i === 1 ? { pendingFrom: Date.parse("2024-12-10T03:00:00Z") } : {}),
        })
        for (const code of i === 0 ? [itemId, "MLB50003"] : [entry.itemId])
          await ctx.db.insert("fullLinks", {
            ...org,
            sellerId: "55",
            itemId: code,
            productId,
            variationId: "",
            createdBy: "owner",
          })
      }
    })
    const state = () =>
      db.run(async (ctx) => ({
        inventory: await ctx.db.query("supplyInventory").take(5),
        automatic: await ctx.db.query("supplyCostVersions").take(5),
        links: await ctx.db.query("fullLinks").take(5),
      }))
    const before = await state()
    expect(await save(entries)).toEqual({ inserted: 1, skipped: 1 })
    expect(await save(entries)).toEqual({ inserted: 0, skipped: 2 })
    expect(await history()).toMatchObject([entries[0]])
    expect(await state()).toEqual(before)
  })
  it("rejeita o lote inteiro se o valor, data, anúncio, SKU ou tamanho forem inválidos", async () => {
    const { save, history } = await context()
    const second = { ...first, itemId: "MLB4202" }
    for (const change of [
      { itemId: first.itemId },
      { itemId: "MLX42" },
      { sku: "   " },
      { unitCost: 0 },
      { unitCost: -1 },
      { unitCost: 0.001 },
      { unitCost: Infinity },
      { validFrom: "2024-11-31" },
      { validFrom: "2099-12-31" },
    ])
      await expect(save([first, { ...second, ...change }])).rejects.toThrow()
    const batch = Array.from({ length: 51 }, (_, i) => ({
      ...first,
      itemId: "MLB" + (9100 + i),
      unitCost: 0.29,
    }))
    await expect(save(batch)).rejects.toThrow()
    await expect(save([])).rejects.toThrow()
    expect(await history()).toEqual([])
    expect(await save(batch.slice(0, 50))).toEqual({ inserted: 50, skipped: 0 })
  })
})

describe("Imposto pago após o mês de competência", () => {
  async function taxSetup() {
    const { user1, user2 } = await setup()
    const organizationId = (await user1.query(api.organizations.getCurrent, {}))!.organization._id
    const categoryId = await user1.mutation(api.finance.addCategory, {
      organizationId,
      name: "Imposto",
      kind: "expense",
    })
    const payment = {
      organizationId,
      categoryId,
      kind: "expense" as const,
      description: "Tributo",
      taxPeriod: "2024-12",
      date: "2025-01-15",
      amount: 28.35,
      requestId: "payment-tax",
    }
    return { user1, user2, organizationId, payment }
  }
  it("mantém o desembolso no caixa sem lançar outra despesa na DRE ou duplicar o pagamento", async () => {
    const { user1, user2, organizationId, payment } = await taxSetup()
    await expect(user2.mutation(api.finance.addTransaction, payment)).rejects.toThrow()
    await user1.mutation(api.finance.setSaleCosts, {
      organizationId,
      period: payment.taxPeriod,
      taxes: payment.amount,
      expectedUpdatedAt: null,
    })
    const a = await user1.mutation(api.finance.addTransaction, payment)
    expect(await user1.mutation(api.finance.addTransaction, payment)).toBe(a)
    await expect(
      user1.mutation(api.finance.addTransaction, { ...payment, taxPeriod: "2025-01" }),
    ).rejects.toThrow()
    const period = {
      organizationId,
      startDate: "2025-01-01",
      endDate: "2025-01-31",
      includeDre: true,
    }
    const out = await user1.query(api.finance.getWorkspaceSummary, period)
    expect(out.expense).toBe(payment.amount)
    expect(out.reconciliation).toMatchObject({
      groups: [],
      excluded: [{ reason: "tax", count: 1, amount: payment.amount }],
    })
    expect(
      await user1.query(api.finance.getSaleCosts, { organizationId, month: "2025-01" }),
    ).toEqual([])
    expect(
      await user1.query(api.finance.getSaleCosts, { organizationId, month: "2024-12" }),
    ).toMatchObject([{ taxes: payment.amount }])
    // Same category, no tax attribution. It must stay available for ordinary reconciliation.
    const plain = { ...payment, taxPeriod: undefined }
    await user1.mutation(api.finance.addTransaction, { ...plain, requestId: "other" })
    expect(
      (await user1.query(api.finance.getWorkspaceSummary, period)).reconciliation?.groups,
    ).toMatchObject([{ count: 1, amount: payment.amount }])
  })
  it("protege o DAS inclusive em reenvios, concorrência e edição sem bloquear outros tributos", async () => {
    const { user1, organizationId, payment } = await taxSetup()
    const input = { ...payment, description: "Pagamento do DAS 12/2024" }
    const attempts = await Promise.allSettled(
      ["a", "b"].map((requestId) =>
        user1.mutation(api.finance.addTransaction, { ...input, requestId }),
      ),
    )
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1)
    const index = attempts[0].status === "fulfilled" ? 0 : 1
    expect(attempts[index]).toMatchObject({
      value: await user1.mutation(api.finance.addTransaction, {
        ...input,
        requestId: index ? "b" : "a",
      }),
    })
    const transactionId = await user1.mutation(api.finance.addTransaction, payment)
    await expect(
      user1.mutation(api.finance.updateTransaction, {
        organizationId,
        transactionId,
        categoryId: payment.categoryId,
        kind: payment.kind,
        amount: payment.amount,
        date: payment.date,
        description: "DAS",
      }),
    ).rejects.toThrow(/DAS/)
    expect(
      (await user1.query(api.finance.taxHistory, { organizationId, month: payment.taxPeriod }))
        .guideCents,
    ).toBe(2835)
  })
  it("rejeita competência inválida e pagamentos futuros ou pendentes", async () => {
    const { user1, payment } = await taxSetup()
    for (const change of [
      { taxPeriod: "2025-02" },
      { taxPeriod: "2024-02-29" },
      { taxPeriod: "" },
      { payStatus: "pending" as const },
      { date: "2099-01-01" },
    ]) {
      await expect(
        user1.mutation(api.finance.addTransaction, { ...payment, ...change }),
      ).rejects.toThrow()
    }
  })
})
