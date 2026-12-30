import { sumMoney } from "@/lib/mercadolivre/outcomes"
export type Totals = { orders: number; amount: number | null; units: number | null }
export type Report = {
  organizationId: string
  month: string
  fetchedAt: string
  total: Totals
  byStatus: (Totals & { status: string })[]
}
export function consistent({ total, byStatus }: Report) {
  if (
    !Array.isArray(byStatus) ||
    new Set(byStatus.map((row) => row.status)).size !== byStatus.length
  )
    return false
  return (
    byStatus.every(
      ({ status, orders, amount, units }) =>
        typeof status === "string" &&
        /^[a-z][a-z_]{0,63}$/.test(status) &&
        Number.isSafeInteger(orders) &&
        orders > 0 &&
        (amount === null || (Number.isFinite(amount) && amount >= 0)) &&
        (units === null || (Number.isSafeInteger(units) && units > 0)),
    ) &&
    total.orders === byStatus.reduce((n, row) => n + row.orders, 0) &&
    total.amount === sumMoney(byStatus.map((row) => row.amount)) &&
    total.units ===
      (byStatus.some((row) => row.units === null)
        ? null
        : byStatus.reduce((n, row) => n + (row.units ?? 0), 0))
  )
}

export function paidRevenue(data: Report, organizationId: string, month: string) {
  if (
    data?.organizationId !== organizationId ||
    data.month !== month ||
    !Number.isFinite(Date.parse(data.fetchedAt)) ||
    !data.total ||
    !consistent(data)
  )
    return null
  const paid = data.byStatus.find((r) => r.status === "paid")
  if (!paid) return 0
  if (paid.amount === null) return null
  const cents = Math.round(paid.amount * 100)
  return cents / 100 === paid.amount && cents <= 100_000_000_000 ? cents : null
}
