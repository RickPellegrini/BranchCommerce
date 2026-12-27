import { afterEach, describe, expect, it, vi } from "vitest"
import type { FinancialTransaction } from "./types"
import { countsInCash } from "./cash"
import {
  calculateCostBreakdown,
  cashFlowByPeriod,
  expensesByCategory,
  monthlyEvolution,
  summarizeTransactions,
} from "./calculations"
import { exportTransactionsToCsv } from "./export-csv"

const pending: FinancialTransaction = {
  id: "first",
  categoryId: "suppliers",
  description: "Parcela pendente",
  date: "2024-02-01",
  kind: "expense",
  paymentMethod: "credit",
  payStatus: "pending",
  amount: 600,
}
const paid: FinancialTransaction = {
  ...pending,
  id: "second",
  description: "Parcela paga",
  payStatus: "paid",
}
const linked = { ...paid, id: "third", description: "Parcela vinculada", payableId: "invoice" }
const entries = [pending, paid, linked]

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("Movimentações de caixa", () => {
  it("retira apenas despesas de crédito explicitamente pendentes", () => {
    expect(countsInCash(pending)).toBe(false)
    expect(
      countsInCash({ ...pending, paymentMethod: undefined, installmentPlanId: "legacy" }),
    ).toBe(false)
    expect(countsInCash(paid)).toBe(true)
    expect(countsInCash({ ...pending, payStatus: undefined })).toBe(true)
    expect(countsInCash({ ...pending, payStatus: "none", paymentMethod: "pix" })).toBe(true)
    expect(countsInCash({ ...pending, kind: "income" })).toBe(true)
  })

  it("usa apenas a parcela paga nos totais e na evolução", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2024-02-15T12:00:00Z"))
    expect(summarizeTransactions(entries)).toMatchObject({ expense: 600, balance: -600 })
    expect(expensesByCategory(entries, [])).toMatchObject([{ total: 600 }])
    expect(monthlyEvolution(entries, 1)).toMatchObject([{ expense: 600, result: -600 }])
    expect(cashFlowByPeriod(entries, "month")).toMatchObject([{ expense: 600, net: -600 }])
    expect(calculateCostBreakdown(entries, []).operationalCost).toBe(600)
  })

  it("exporta somente a parcela paga no CSV sem remover a pendente do histórico", async () => {
    const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:cash")
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    vi.stubGlobal("document", { createElement: () => ({ click: vi.fn() }) })
    exportTransactionsToCsv(entries, new Map())
    const csv = await (download.mock.calls[0][0] as Blob).text()
    expect(csv).toContain("Parcela paga;600")
    expect(csv).not.toContain("Parcela pendente")
    expect(csv).not.toContain("Parcela vinculada")
    expect(entries).toHaveLength(3)
  })
})
