const clock = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" })

export function businessDay(now: Date = new Date()) {
  return clock.format(now)
}

export const billTypes = {
  tax: "Imposto",
  boleto: "Boleto",
  card: "Fatura de cartão",
  fixed: "Custo fixo",
  other: "Outra despesa",
}

type Payment = { dueDate: string; status: string; amount: number }

export function billStatus(row: Payment, today: string) {
  if (row.status === "paid") return "paid"
  if (row.dueDate < today) return "late"
  return row.dueDate === today ? "today" : "pending"
}

export function calendarSummary(rows: Payment[], today: string) {
  const groups = {
    all: { count: 0, cents: 0 },
    open: { count: 0, cents: 0 },
    late: { count: 0, cents: 0 },
    today: { count: 0, cents: 0 },
    pending: { count: 0, cents: 0 },
    paid: { count: 0, cents: 0 },
  }
  function add(key: keyof typeof groups, amount: number) {
    groups[key].count++
    groups[key].cents += Math.round(amount * 100)
  }
  for (const row of rows) {
    const status = billStatus(row, today)
    add("all", row.amount)
    add(status, row.amount)
    if (status !== "paid") add("open", row.amount)
  }
  return groups
}

export function stepMonth(month: string, offset: number) {
  const [year, index] = month.split("-").map(Number)
  return new Date(Date.UTC(year, index - 1 + offset, 1)).toISOString().slice(0, 7)
}

export function brDate(iso: string) {
  return iso.split("-").reverse().join("/")
}

export function dasTitle(period: string) {
  return "DAS · Simples Nacional · " + brDate(period)
}

// Only complete, recognizable descriptions identify the DAS. "Imposto das
// vendas", a reference to a parcel, or an unrelated tax is not a monthly guide.
export function dasReference(value: string) {
  const match =
    /^(?:(?:guia|pagamento|imposto|pgto)(?:\s+do)?[\s·:-]+)?(?:das(?:[\s·:-]+(?:do\s+)?simples\s+nacional)?|simples\s+nacional)(?:[\s·:-]+(?:(0?[1-9]|1[0-2])[/-](20\d\d)|(20\d\d)[/-](0[1-9]|1[0-2])))?$/i.exec(
      value.trim(),
    )
  if (!match) return null
  const period = match[1]
    ? match[2] + "-" + match[1].padStart(2, "0")
    : match[3]
      ? match[3] + "-" + match[4]
      : null
  return { period }
}

// Suggested date only. The issued guide takes precedence, including local extensions.
export function expectedDasDate(month: string) {
  const day = new Date(month + "-20T00:00:00Z")
  if (month >= "2024-11" && month.endsWith("-11")) day.setUTCDate(21)
  while ([0, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1)
  return day.toISOString().slice(0, 10)
}
