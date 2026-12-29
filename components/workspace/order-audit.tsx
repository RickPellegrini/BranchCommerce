"use client"

import { useEffect, useRef, useState } from "react"
import { formatCurrency } from "@/lib/finance/calculations"
import { sumMoney } from "@/lib/mercadolivre/outcomes"
import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import { Button } from "./primitives"

type Totals = { orders: number; amount: number | null; units: number | null }
export type Report = {
  organizationId: string
  month: string
  fetchedAt: string
  total: Totals
  byStatus: (Totals & { status: string })[]
}
const labels = new Map([
  ["paid", "Pagos"],
  ["confirmed", "Confirmados"],
  ["cancelled", "Cancelados"],
  ["payment_required", "Aguardando pagamento"],
  ["payment_in_process", "Em análise"],
  ["partially_paid", "Parcialmente pagos"],
  ["partially_refunded", "Estorno parcial"],
  ["refunded", "Estornados"],
  ["invalid", "Inválidos"],
  ["pending_cancel", "Cancelamento pendente"],
])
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

function Values({ row }: { row: Totals }) {
  return (
    <>
      <td>{row.orders}</td>
      <td>{row.units ?? "—"}</td>
      <td>{row.amount === null ? "—" : formatCurrency(row.amount)}</td>
    </>
  )
}

export function OrderAudit({ summary }: { summary: WorkspaceSalesSummary }) {
  return (
    <Lookup
      key={[summary.organizationId, summary.month, summary.fetchedAt].join("/")}
      summary={summary}
    />
  )
}

function Lookup({ summary }: { summary: WorkspaceSalesSummary }) {
  const { organizationId, month } = summary
  const controller = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [report, setReport] = useState<Report | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  async function check() {
    if (controller.current) return
    const request = new AbortController()
    controller.current = request
    setBusy(true)
    setError("")
    setReport(null)
    try {
      const params = new URLSearchParams({ organizationId, month })
      const res = await fetch(`/api/ml/workspace-order-audit?${params}`, {
        cache: "no-store",
        signal: request.signal,
      })
      if (request.signal.aborted) return
      if (res.status === 401 || res.status === 403) {
        setError("Acesso indisponível. Confira sua sessão e a empresa ativa.")
        return
      }
      const { ok, data } = await res.json()
      if (
        !res.ok ||
        ok !== true ||
        data?.organizationId !== organizationId ||
        data.month !== month ||
        !Number.isFinite(Date.parse(data.fetchedAt)) ||
        Date.parse(data.fetchedAt) < Date.parse(summary.fetchedAt) ||
        !consistent(data)
      ) {
        throw new Error()
      }
      if (!request.signal.aborted) setReport(data)
    } catch {
      if (!request.signal.aborted)
        setError("Não foi possível conferir todos os pedidos. Consulte novamente.")
    } finally {
      controller.current = null
      if (!request.signal.aborted) setBusy(false)
    }
  }
  const paid = report?.byStatus.find((row) => row.status === "paid") ?? { orders: 0, amount: 0 }
  const changed =
    (summary.paid != null && summary.paid !== paid.orders) ||
    (summary.gross != null && paid.amount != null && summary.gross !== paid.amount)
  return (
    <section
      className="min-w-0 space-y-2 border-t pt-3 text-sm tabular-nums"
      aria-label="Todos os pedidos do mês"
    >
      <Button size="sm" variant="outline" type="button" disabled={busy} onClick={check}>
        {busy ? "Consultando…" : "Consultar todos os status"}
      </Button>
      {error && <p role="alert">{error}</p>}
      {report && (
        <>
          <p className="bc-subtle">
            Todos os pedidos criados no mês, inclusive cancelados. Só os pagos e entregues entram no
            resultado.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs sm:text-sm">
              <caption className="sr-only">Pedidos por status no Mercado Livre</caption>
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="text-left">Status</th>
                  <th>Pedidos</th>
                  <th className="px-2">
                    <abbr title="Unidades">Un.</abbr>
                  </th>
                  <th>Valor bruto</th>
                </tr>
              </thead>
              <tbody>
                {report.byStatus.map((row) => (
                  <tr key={row.status} className="border-b">
                    <th scope="row" className="py-2 pr-2 text-left font-normal">
                      {labels.get(row.status) ?? "Outro status"}
                    </th>
                    <Values row={row} />
                  </tr>
                ))}
              </tbody>
              <tfoot className="font-semibold">
                <tr>
                  <th scope="row" className="py-2 text-left">
                    Total
                  </th>
                  <Values row={report.total} />
                </tr>
              </tfoot>
            </table>
          </div>
          {(report.total.amount === null || report.total.units === null) && (
            <p className="bc-subtle">O traço indica um dado que o Mercado Livre não confirmou.</p>
          )}
          {changed && (
            <p role="status" className="text-amber-800 dark:text-amber-300">
              Os pedidos pagos diferem do resumo. Atualize as vendas para comparar.
            </p>
          )}
        </>
      )}
    </section>
  )
}
