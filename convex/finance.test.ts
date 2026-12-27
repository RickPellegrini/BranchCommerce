/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"

import { api } from "./_generated/api"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")

async function setup() {
  const t = convexTest(schema, modules)
  const user1 = t.withIdentity({ subject: "user1", issuer: "https://test.example" })
  const user2 = t.withIdentity({ subject: "user2", issuer: "https://test.example" })
  await user1.mutation(api.organizations.createOwned, { name: "First business" })
  await user2.mutation(api.organizations.createOwned, { name: "Second business" })
  return { user1, user2 }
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
      await user1.mutation(api.finance.updateBillStatus, {
        userId: "user1",
        billId,
        status: "paid",
      })
      const data = await user1.query(api.finance.getDashboardData, { userId: "user1" })
      expect(data.bills[0].status).toBe("paid")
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
