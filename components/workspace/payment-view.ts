import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"

type Period = FunctionReturnType<typeof api.payables.list>
export const cardHref = (card: string, date: string) =>
  "/cartoes#card=" + encodeURIComponent(card) + "&month=" + date.slice(0, 7)

// Keep posted values on action rows. Only read-only lists and totals include projected charges.
export function paymentView(data?: Period) {
  const forecasts = data?.forecasts ?? []
  const byBill = new Map(forecasts.filter((f) => f.billId).map((f) => [f.billId, f]))
  const rows = (data?.rows ?? []).map((row) => ({ ...row, forecast: byBill.get(row._id) }))
  const onlyForecast = forecasts
    .filter((f) => !f.billId)
    .map((f) => ({
      ...f,
      type: "card" as const,
      status: "pending" as const,
      forecastOnly: true as const,
    }))
  const projected = rows.map((r) => ({ ...r, amount: r.forecast?.amount ?? r.amount }))
  return { forecasts, rows, onlyForecast, projected }
}
export function upcomingRows(data?: Period) {
  const { projected, onlyForecast } = paymentView(data)
  return [
    ...projected.filter((r) => r.status !== "paid" && !r.recognitionOnly),
    ...onlyForecast,
  ].sort((a, b) => a.dueDate.localeCompare(b.dueDate))
}
export function dayGap(date: string, today: string) {
  return (Date.parse(date) - Date.parse(today)) / 86400000
}
