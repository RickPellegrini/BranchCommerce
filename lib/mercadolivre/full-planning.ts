const day = 86400000
export const localDay = (ms: number) => new Date(ms - 3 * 3600000).toISOString().slice(0, 10)
export const earlier = (date: string, days: number) =>
  new Date(Date.parse(date) - days * day).toISOString().slice(0, 10)
export function replenish({
  today,
  available,
  full,
  transit,
  orders,
  units,
  days = 60,
}: {
  today: string
  available: number
  full: number
  transit: number
  orders: { pending: number; dueDate?: string }[]
  units: number | null
  days?: number
}) {
  const horizon = earlier(today, -days)
  let incoming = 0,
    unconfirmed = 0,
    late = false,
    gap = false
  const stock = Math.max(available, 0) + full
  for (const line of [...orders].sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""))) {
    if (line.pending <= 0) continue
    if (!line.dueDate || line.dueDate < today) {
      unconfirmed += line.pending
      continue
    }
    if (line.dueDate > horizon) {
      late = true
      continue
    }
    if (
      units &&
      (stock + incoming) * 30 < units * ((Date.parse(line.dueDate) - Date.parse(today)) / day)
    )
      gap = true
    incoming += line.pending
  }
  const valid = units !== null && units > 0
  return {
    incoming,
    unconfirmed,
    late,
    gap,
    coverage: valid ? Math.floor((stock * 30) / units) : null,
    buy: valid ? Math.max(0, Math.ceil((units * days) / 30) - stock - transit - incoming) : null,
  }
}
export function transfer(
  lines: { quantity: number; received: number; blocked: number; returned: number }[],
  input: { received: number; blocked: number; returned: number }[],
  final: boolean,
) {
  if (input.length !== lines.length) throw Error("Confira todos os produtos.")
  return lines.map((line, i) => {
    const { received, blocked, returned } = input[i]
    const remaining = line.quantity - received - blocked - returned
    if (
      ![received, blocked, returned].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      remaining < 0 ||
      received < line.received ||
      blocked < line.blocked ||
      returned < line.returned
    )
      throw Error(
        "Quantidade inválida. Informe totais acumulados sem reduzir a conferência anterior.",
      )
    const available = received - line.received
    const held = blocked - line.blocked
    const back = returned - line.returned
    const missing = final ? remaining : 0
    return { available, held, back, missing, moved: available + held + back + missing }
  })
}
