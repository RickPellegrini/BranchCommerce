import { expect, it } from "vitest"
import { lastDay, projectCash, valueInventory, verifiedPayouts, type CashEvent } from "./outlook"

const today = "2024-01-31"
it("conta o dia de hoje no horizonte, inclusive em ano bissexto e virada de ano", () => {
  expect(lastDay(today, 30)).toBe("2024-02-29")
  expect(lastDay(today, 60)).toBe("2024-03-30")
  expect(lastDay("2024-12-30", 90)).toBe("2025-03-29")
})

it("calcula reserva sem inventar saldo inicial e identifica falta de caixa antes da recuperação", () => {
  const rows: CashEvent[] = [
    { date: "2024-02-29", title: "Recebimento", source: "receivable", cents: 9000 },
    { date: "2024-02-01", title: "Fatura", source: "card", cents: -2100 },
    { date: "2024-02-01", title: "Assinatura", source: "subscription", cents: -300 },
    { date: "2024-01-01", title: "Atrasada", source: "bill", cents: -400 },
    { date: "2024-01-01", title: "Atrasado", source: "receivable", cents: 6000 },
    { date: "2024-03-01", title: "Fora do prazo", source: "manual", cents: -22000 },
  ]
  expect(projectCash(rows, today, 30, null)).toMatchObject({
    incoming: 9000,
    outgoing: 2800,
    subscriptions: 300,
    cards: 2400,
    overdue: 400,
    lateReceivables: 6000,
    net: 6200,
    lowDate: "2024-02-01",
    reserve: 2800,
    closing: null,
    low: null,
    firstNegative: null,
  })
  const result = projectCash(rows, today, 30, 500)
  expect(result).toMatchObject({ low: -2300, closing: 6700, firstNegative: "2024-02-01" })
  expect(result.timeline.map((d) => [d.date, d.closing])).toEqual([
    [today, 100],
    ["2024-02-01", -2300],
    ["2024-02-29", 6700],
  ])
  expect(projectCash(rows, today, 60, 0)).toMatchObject({ low: -15800, firstNegative: today })
  expect(projectCash([], today, 60, -2000)).toMatchObject({ low: -2000, firstNegative: today })
})

it("conta uma liberação por pagamento e rejeita duplicatas divergentes, datas inválidas ou passadas", () => {
  const row = { paymentId: "123", orderId: "456", date: "2024-02-29", amountCents: 5019 }
  const other = { ...row, paymentId: "777" }
  const result = verifiedPayouts(
    [
      row,
      row,
      other,
      { ...other, amountCents: 3000 },
      other,
      { ...row, paymentId: "a", date: "2024-02-31" },
      { ...row, paymentId: "b", date: "2024-01-01" },
    ],
    today,
  )
  expect(result).toMatchObject({
    partial: true,
    events: [{ source: "mp", date: row.date, cents: 5019 }],
  })
})

it("separa depósito, trânsito e Full sem somar avarias nem estimar custos pendentes", () => {
  const row = { quantity: 10, blocked: 1, full: 3, fullBlocked: 2, transit: 2, unitCost: 2.5 }
  expect(
    valueInventory([
      row,
      { ...row, quantity: 4, full: 0, fullBlocked: 0, transit: 0, blocked: 0, pendingCost: true },
    ]),
  ).toEqual({
    depot: { units: 14, cents: 2500, unpriced: 4 },
    full: { units: 5, cents: 1250, unpriced: 0 },
    transit: { units: 2, cents: 500, unpriced: 0 },
    total: { units: 21, cents: 4250, unpriced: 4 },
    damaged: 1,
    fullBlocked: 2,
  })
  expect(valueInventory([{ ...row, quantity: null }])).toBeNull()
})
