"use client"

import type { ReactNode } from "react"
import { ChevronDown, Download } from "lucide-react"
import { formatCurrency } from "@/lib/finance/calculations"
import { sumMoney } from "@/lib/mercadolivre/outcomes"
import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import { Button } from "./primitives"

const labels = {
  confirmed: "Entregues",
  pending: "Aguardando entrega",
  unknown: "Outros envios",
}
type Stage = keyof typeof labels
const gross = (orders: WorkspaceSalesSummary["recent"]) =>
  sumMoney(orders.map((row) => (row.currency === "BRL" ? row.amount : null)))

function downloadPaid(summary: WorkspaceSalesSummary) {
  const date = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" })
  const rows = summary.recent.map((row) => {
    // Preserve long order numbers in spreadsheets. Only allow digits and ML status codes.
    const status = summary.financial.orders[row.id].status!
    return [
      "#" + row.id,
      date.format(new Date(row.date)),
      row.amount!.toFixed(2).replace(".", ","),
      status,
      row.packId && /^\d+$/.test(row.packId) ? "#" + row.packId : "",
      row.paidAmount != null && Number.isFinite(row.paidAmount) && row.paidAmount >= 0
        ? row.paidAmount.toFixed(2).replace(".", ",")
        : "",
    ].join(";")
  })
  const csv =
    "\uFEFFPedido;Criação (São Paulo);Valor bruto (R$);Status do envio;Pacote;Valor pago informado pelo ML (R$)\r\n" +
    rows.join("\r\n")
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }))
  const link = document.createElement("a")
  link.href = url
  link.download = "pedidos-pagos-" + summary.month + ".csv"
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function CostComparison({
  summary,
  delivered,
}: {
  summary: WorkspaceSalesSummary
  delivered: WorkspaceSalesSummary["recent"]
}) {
  const { recent, financial, productCosts } = summary
  if (!productCosts) return null
  const costs = productCosts.details
  function amounts(rows: typeof recent) {
    const details = rows.map((r) => costs[r.id])
    function byShipment(value: (id: string) => number | null | undefined) {
      const amounts = new Map<string, number>()
      for (const { id, shipmentId } of rows) {
        const amount = value(id)
        if (
          !shipmentId ||
          amount == null ||
          (amounts.has(shipmentId) && amounts.get(shipmentId) !== amount)
        )
          return null
        amounts.set(shipmentId, amount)
      }
      return sumMoney([...amounts.values()])
    }
    return {
      Mercadorias: sumMoney(details.map((d) => d?.merchandise)),
      "Tarifas ML": sumMoney(rows.map((row) => row.fee)),
      "Frete ML": byShipment((id) => financial.orders[id]?.freight),
      Embalagens: sumMoney(details.map((d) => d?.packaging)),
      "Impostos por item": sumMoney(details.map((d) => d?.taxes)),
      "Flex / Turbo (contrato)": byShipment((id) => costs[id]?.contract),
    }
  }
  const paidCosts = amounts(recent)
  const deliveredCosts = amounts(delivered)
  const missing = recent.filter((r) => productCosts.details[r.id]?.merchandise == null)
  const currency = (n: number | null) => (n == null ? "—" : formatCurrency(n))
  return (
    <details className="border-t pt-3">
      <summary className="cursor-pointer font-medium">Comparar custos de pagos e entregues</summary>
      <div className="overflow-x-auto">
        <table className="mt-2 w-full text-right text-xs sm:text-sm">
          <caption className="sr-only">Custos calculados por conjunto de pedidos</caption>
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="text-left">Custo</th>
              <th className="px-2">Pagos</th>
              <th>Entregues</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(paidCosts).map(([label, paid]) => (
              <tr key={label} className="border-b">
                <th scope="row" className="py-2 text-left font-normal">
                  {label}
                </th>
                <td className="px-2 whitespace-nowrap">{currency(paid)}</td>
                <td className="whitespace-nowrap">
                  {currency(deliveredCosts[label as keyof typeof deliveredCosts])}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {missing.length > 0 && (
        <p className="mt-2 text-sm">
          Sem custo de compra confirmado · {missing.length} de {recent.length} pedidos pagos (
          {currency(gross(missing))} em vendas). Em Vendas detalhadas, selecione “Sem custo de
          compra” e confira a vigência de cada custo na data do pedido.
        </p>
      )}
      <p className="bc-subtle mt-2">
        Entregues já fazem parte dos pagos. O frete e o contrato entram uma vez por envio. A
        comparação usa os custos dos itens, sem ajustes mensais, Ads ou créditos Flex. O traço
        indica custo incompleto.
      </p>
    </details>
  )
}

export function SalesReconciliation({
  summary,
  children,
}: {
  summary: WorkspaceSalesSummary
  children?: ReactNode
}) {
  const { recent, financial, outcomes, paid } = summary
  // Only the detailed report returns every paid order.
  if (!summary.complete || paid !== recent.length || new Set(recent.map((r) => r.id)).size !== paid)
    return (
      <>
        <p className="bc-subtle">Atualize as vendas para conferir a lista completa de pedidos.</p>
        {children}
      </>
    )
  if (!paid) return children ?? null

  const groups: Record<Stage, typeof recent> = { confirmed: [], pending: [], unknown: [] }
  for (const row of recent) {
    const stage = outcomes?.rows[row.id]?.stage
    if (stage) groups[stage].push(row)
  }
  const split =
    financial.complete &&
    groups.confirmed.length === financial.completed &&
    groups.pending.length === outcomes?.pendingOrders &&
    groups.confirmed.length + groups.pending.length + groups.unknown.length === paid
  const amounts =
    summary.monetaryComplete && summary.gross != null && gross(recent) === summary.gross
  const balanced = split && amounts && gross(groups.confirmed) === financial.gross
  const exportable =
    balanced &&
    recent.every(
      (r) =>
        /^\d+$/.test(r.id) && /^[a-z][a-z0-9_]{0,63}$/.test(financial.orders[r.id]?.status ?? ""),
    )
  return (
    <details className="group rounded-xl border bg-card text-sm tabular-nums">
      <summary className="flex cursor-pointer items-center gap-3 rounded-xl px-4 py-3 hover:bg-muted focus-visible:outline-2">
        <span className="flex flex-1 flex-wrap items-center gap-x-6 gap-y-1">
          <strong>Conferir pedidos</strong>
          <span>
            Pagos · {paid}
            {amounts && " · " + formatCurrency(summary.gross!)}
          </span>
          <span>
            Entregues · {split ? financial.completed : "A confirmar"}
            {balanced && " · " + formatCurrency(financial.gross!)}
          </span>
        </span>
        <ChevronDown size={16} aria-hidden className="shrink-0 group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t p-4">
        <p className="bc-subtle">
          Pedidos pagos criados no mês, pelo horário de São Paulo. Só os entregues entram no
          resultado. Os valores são brutos, antes dos custos.
        </p>
        {split ? (
          <table className="w-full text-right">
            <caption className="sr-only">Pedidos pagos por situação do envio</caption>
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="text-left">Situação</th>
                <th>Pedidos</th>
                <th>Valor bruto</th>
              </tr>
            </thead>
            <tbody>
              {(Object.keys(groups) as Stage[]).map((stage) => (
                <tr key={stage} className="border-b">
                  <th scope="row" className="py-2 text-left font-normal">
                    {labels[stage]}
                  </th>
                  <td>{groups[stage].length}</td>
                  <td>{balanced ? formatCurrency(gross(groups[stage])!) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>Falta confirmar a situação dos envios para separar os pedidos.</p>
        )}
        {(!amounts || (split && !balanced)) && (
          <p>Confira os valores em reais antes de comparar os totais.</p>
        )}
        <div className="bc-row bc-between">
          <p className="bc-subtle">
            Unidades pagas · {summary.units ?? "A confirmar"}
            {" · "}
            Ticket médio dos pagos ·{" "}
            {amounts && summary.average != null ? formatCurrency(summary.average) : "A confirmar"}
          </p>
          {exportable && (
            <Button type="button" size="sm" variant="outline" onClick={() => downloadPaid(summary)}>
              <Download size={15} aria-hidden /> Baixar pedidos pagos (CSV)
            </Button>
          )}
        </div>
        {balanced && <CostComparison summary={summary} delivered={groups.confirmed} />}
        {children}
      </div>
    </details>
  )
}
