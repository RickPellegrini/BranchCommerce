import type { summarizeSales } from "./workspace-sales-summary"

export type ShipmentFacts = {
  status: string | null
  cost: number | null
  logisticType?: string | null
  mode?: string | null
}
type Summary = ReturnType<typeof summarizeSales>
const dayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" })
const sum = (values: (number | null)[]) =>
  values.some((v) => v === null)
    ? null
    : values.reduce<number>((t, v) => t + Math.round((v ?? 0) * 100), 0) / 100

export function summarizeCompleted(summary: Summary, shipments: Map<string, ShipmentFacts>) {
  const facts = summary.recent.map((r) => ({
    ...r,
    shipment: r.shipmentId ? shipments.get(r.shipmentId) : undefined,
    day: dayFormat.format(new Date(r.date)),
  }))
  const unknown = facts.filter((r) => !r.shipment?.status).length
  const complete = summary.complete && unknown === 0
  const delivered = facts.filter((r) => r.shipment?.status === "delivered")
  const grouped = new Map<string, typeof delivered>()
  for (const r of delivered) {
    const id = r.shipmentId!
    grouped.set(id, [...(grouped.get(id) ?? []), r])
  }
  const freight = (rows: typeof delivered, daily = false) => {
    const ids = [...new Set(rows.map((r) => r.shipmentId!))]
    return sum(
      ids.map((id) =>
        daily && new Set(grouped.get(id)?.map((r) => r.day)).size > 1
          ? null
          : (shipments.get(id)?.cost ?? null),
      ),
    )
  }
  const gross = (rows: typeof delivered) =>
    sum(rows.map((r) => (r.currency === "BRL" ? r.amount : null)))
  const fees = (rows: typeof delivered) => sum(rows.map((r) => r.fee))
  const days = summary.days.map((d) => {
    const rows = delivered.filter((r) => r.day === d.date)
    return {
      date: d.date,
      completed: complete ? rows.length : null,
      gross: complete ? gross(rows) : null,
      fees: complete ? fees(rows) : null,
      freight: complete ? freight(rows, true) : null,
    }
  })
  return {
    completed: complete ? delivered.length : null,
    verified: delivered.length,
    unknown,
    complete,
    gross: complete ? gross(delivered) : null,
    fees: complete ? fees(delivered) : null,
    freight: complete ? freight(delivered) : null,
    days,
    orders: Object.fromEntries(
      facts.map((r) => [
        r.id,
        {
          status: r.shipment?.status ?? null,
          freight: r.shipment?.cost ?? null,
          logisticType: r.shipment?.logisticType ?? null,
          mode: r.shipment?.mode ?? null,
          shared: Boolean(
            r.shipmentId && facts.filter((x) => x.shipmentId === r.shipmentId).length > 1,
          ),
        },
      ]),
    ),
  }
}
export type CompletedSalesSummary = ReturnType<typeof summarizeCompleted>
