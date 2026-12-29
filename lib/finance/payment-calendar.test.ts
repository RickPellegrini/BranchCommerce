import { describe, expect, it } from "vitest"
import {
  businessDay,
  calendarSummary,
  stepMonth,
  billStatus,
  dasTitle,
  expectedDasDate,
} from "./payment-calendar"

describe("agenda da empresa", () => {
  it("separa o vencimento do DAS da competência e sugere o próximo dia útil", () => {
    expect(dasTitle(stepMonth("2027-01", -1))).toBe("DAS · Simples Nacional · 12/2026")
    expect(expectedDasDate("2027-01")).toBe("2027-01-20")
    expect(expectedDasDate("2027-02")).toBe("2027-02-22")
    expect(expectedDasDate("2026-12")).toBe("2026-12-21")
    expect(expectedDasDate("2026-11")).toBe("2026-11-23")
  })
  it("vira o dia à meia-noite em São Paulo mesmo na virada do ano", () => {
    expect(businessDay(new Date("2027-01-01T02:59:59Z"))).toBe("2026-12-31")
    expect(businessDay(new Date("2027-01-01T03:00:00Z"))).toBe("2027-01-01")
    expect(stepMonth("2026-12", 1)).toBe("2027-01")
    expect(stepMonth("2027-01", -1)).toBe("2026-12")
  })
  it("acumula em centavos, sem somar uma conta vencida duas vezes", () => {
    const totals = calendarSummary(
      [
        { dueDate: "2026-12-30", status: "pending", amount: 0.1 },
        { dueDate: "2026-12-31", status: "pending", amount: 0.2 },
        { dueDate: "2027-01-01", status: "pending", amount: 24.99 },
        { dueDate: "2026-11-01", status: "paid", amount: 100 },
      ],
      "2026-12-31",
    )
    expect(totals.late).toEqual({ count: 1, cents: 10 })
    expect(totals.today).toEqual({ count: 1, cents: 20 })
    expect(totals.pending).toEqual({ count: 1, cents: 2499 })
    expect(totals.open).toEqual({ count: 3, cents: 2529 })
    expect(totals.paid).toEqual({ count: 1, cents: 10000 })
    expect(totals.all).toEqual({ count: 4, cents: 12529 })
  })
  it("determina o atraso pelo vencimento mesmo se o status ficou desatualizado", () => {
    expect(billStatus({ dueDate: "2027-02-28", status: "overdue", amount: 1 }, "2027-02-27")).toBe(
      "pending",
    )
    expect(billStatus({ dueDate: "2027-02-28", status: "paid", amount: 1 }, "2027-03-01")).toBe(
      "paid",
    )
  })
})
