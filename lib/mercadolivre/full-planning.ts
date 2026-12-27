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

type FullSnapshot = {
  inventoryId?: string
  verifiedAt?: number
  checkedAt?: number
  issue?: string
  available?: number
  unavailable?: number
}

// A premium and a classic listing may refer to the same physical inventory.
// Never make one of two conflicting readings authoritative by iteration order.
export function reviewFullBalance(
  links: FullSnapshot[],
  product: { full: number; fullBlocked: number; transit: number; updatedAt: number },
  now: number,
) {
  const unavailable = (reason: string) => ({ reason, totals: null, canReconcile: false })
  if (links.length > 100)
    return unavailable("Há mais de 100 vínculos. Confira os anúncios antes de repor.")
  const seen = new Map<string, { free: number; blocked: number }>()
  let recent = !product.transit
  for (const link of links) {
    if (link.issue || !link.verifiedAt)
      return unavailable("Confira os vínculos pendentes antes de repor.")
    if (!link.checkedAt || now - link.checkedAt >= 86400000)
      return unavailable("Sincronize os anúncios para atualizar os saldos.")
    if (link.checkedAt <= product.updatedAt || now - link.checkedAt >= 3600000) recent = false
    if (!link.inventoryId) continue
    const free = link.available,
      blocked = link.unavailable
    if (
      free === undefined ||
      blocked === undefined ||
      !Number.isSafeInteger(free) ||
      !Number.isSafeInteger(blocked) ||
      free < 0 ||
      blocked < 0
    )
      return unavailable("O Mercado Livre ainda não informou os dois saldos do Full.")
    const prev = seen.get(link.inventoryId)
    if (prev && (prev.free !== free || prev.blocked !== blocked))
      return unavailable(
        "Os anúncios do mesmo inventário mostram saldos diferentes. Sincronize novamente.",
      )
    seen.set(link.inventoryId, { free, blocked })
  }
  if (!seen.size)
    return unavailable(
      product.full || product.fullBlocked
        ? "Há saldo Full sem inventário confirmado. Revise os vínculos."
        : "",
    )
  const totals = { available: 0, unavailable: 0, inventories: seen.size }
  for (const { free, blocked } of seen.values()) {
    totals.available += free
    totals.unavailable += blocked
  }
  const differs = totals.available !== product.full || totals.unavailable !== product.fullBlocked
  return {
    totals,
    reason: !differs
      ? ""
      : product.transit
        ? "Finalize as remessas em trânsito antes de conciliar o Full."
        : recent
          ? "Os saldos do Full divergem. Confira disponíveis e bloqueados."
          : "Sincronize o estoque novamente antes de conciliar o Full.",
    canReconcile: recent && differs,
  }
}
