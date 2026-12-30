"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronDown, ListChecks, RefreshCw } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import type { PaymentReconciliationReport } from "@/lib/finance/payment-reconciliation"
import { formatCurrency } from "@/lib/finance/calculations"
import { Button, Input } from "./primitives"
import "./payment-reconciliation.css"

type Scope = {
  organizationId: Id<"organizations">
  month: string
  onReport?: (report: PaymentReconciliationReport | null) => void
}
type Row = PaymentReconciliationReport["rows"][number]
const reasonLabel: Record<Row["reason"], string> = {
  matched: "Conciliado",
  noCharge: "Cancelado sem cobrança",
  different: "Diferença no líquido",
  sharedPayment: "Pagamento repetido ou compartilhado",
  sharedShipment: "Frete compartilhado",
  missingPayment: "Pagamento não confirmado",
  missingCosts: "Falta tarifa ou frete",
  refund: "Reembolso",
  dispute: "Contestação",
  releaseUnknown: "Liberação a confirmar",
  unverified: "Confira os valores e a situação do pagamento",
}
const currency = (value: number | null) => (value == null ? "—" : formatCurrency(value / 100))
const day = (date: string) => date.split("-").reverse().join("/")

function PaymentRow({ row }: { row: Row }) {
  const amounts = [
    ["Valor do pedido", row.amountCents],
    ["Tarifa de venda", row.feesMlCents],
    ["Frete do vendedor", row.freightCents],
    ["Líquido esperado", row.expectedCents],
    ["Bruto no Mercado Pago", row.grossCents],
    ["Tarifas do recebedor", row.feesMpCents],
    ["Reembolso informado", row.refundedCents],
    ["Líquido informado", row.netCents],
  ] as const
  return (
    <details className="bc-repass-row">
      <summary>
        <span>Pedido #{row.orderId}</span>
        <span data-review={row.reason !== "matched" && row.reason !== "noCharge"}>
          {reasonLabel[row.reason]}
        </span>
        <strong>
          {row.deltaCents
            ? currency(row.deltaCents)
            : row.reason === "refund"
              ? currency(row.refundedCents)
              : row.reason === "matched"
                ? currency(row.netCents)
                : "Ver detalhes"}
        </strong>
        <ChevronDown size={16} aria-hidden />
      </summary>
      <dl className="bc-repass-grid">
        {amounts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{currency(value)}</dd>
          </div>
        ))}
      </dl>
      {row.reason === "refund" || row.reason === "dispute" ? (
        <p>
          Confira o estorno no extrato. O líquido informado pode ser anterior ao ajuste e fica fora
          dos repasses.
        </p>
      ) : (
        row.deltaCents !== null && (
          <p>
            Diferença entre o líquido informado e o esperado{" "}
            <strong>{currency(row.deltaCents)}</strong>
          </p>
        )
      )}
      {row.releases.length
        ? row.releases.map((p) => (
            <p key={p.paymentId}>
              Pagamento #{p.paymentId} · {currency(p.amountCents)} ·{" "}
              {p.pending ? "Previsto" : p.released ? "Liberado" : "Liberação não confirmada"}
              {p.date && (p.pending || p.released) ? " em " + day(p.date) : ""}
            </p>
          ))
        : row.paymentIds.length > 0 && <p>Pagamentos vinculados · {row.paymentIds.join(", ")}</p>}
    </details>
  )
}

function Results({ report }: { report: PaymentReconciliationReport }) {
  const [filter, setFilter] = useState("")
  const [onlyAttention, setOnlyAttention] = useState(false)
  const [limit, setLimit] = useState(8)
  const total = report.rows.length
  if (!total) return <p>Nenhum pedido criado neste mês foi encontrado no Mercado Livre.</p>
  const matched = report.rows.filter((o) => o.reason === "matched").length
  const noCharge = report.rows.filter((o) => o.reason === "noCharge").length
  const visible = report.rows.filter(
    (row) =>
      (!onlyAttention || (row.reason !== "matched" && row.reason !== "noCharge")) &&
      [row.orderId, ...row.paymentIds].some((id) => id.includes(filter.trim())),
  )
  return (
    <>
      <dl className="bc-repass-grid">
        <div>
          <dt>Pedidos conciliados</dt>
          <dd>
            {matched} de {total - noCharge}
            {noCharge > 0 && <small> · {noCharge} sem cobrança</small>}
          </dd>
        </div>
        <div>
          <dt>Líquido liberado</dt>
          <dd>{currency(report.releasedCents)}</dd>
        </div>
        <div>
          <dt>A liberar com data</dt>
          <dd>{currency(report.pendingCents)}</dd>
        </div>
        <div>
          <dt>Reembolsos informados</dt>
          <dd>{currency(report.refundedCents)}</dd>
        </div>
      </dl>
      {!report.complete && (
        <p className="bc-alert">
          Conferência parcial. Os subtotais incluem apenas valores confirmados. O traço indica falta
          de dados.
          {report.detailLimit &&
            " A consulta detalha até " +
              report.detailLimit +
              " pagamentos e " +
              report.detailLimit +
              " envios, a partir dos pedidos mais recentes."}
        </p>
      )}
      <p className="bc-subtle">
        O líquido esperado desconta a tarifa de venda e o frete do vendedor. As tarifas do Mercado
        Pago são exibidas para conferência, sem novo desconto. Uma diferença não comprova um crédito
        de frete.
      </p>
      <div className="bc-repass-tools">
        <Input
          type="search"
          inputMode="numeric"
          placeholder="Pedido ou pagamento"
          aria-label="Buscar pedido ou pagamento"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value)
            setLimit(8)
          }}
        />
        <label>
          <input
            type="checkbox"
            checked={onlyAttention}
            onChange={(e) => {
              setOnlyAttention(e.target.checked)
              setLimit(8)
            }}
          />{" "}
          Só para revisar ({total - matched - noCharge})
        </label>
      </div>
      <div>
        {!visible.length && <p role="status">Nenhum pedido com esse filtro.</p>}
        {visible.slice(0, limit).map((row) => (
          <PaymentRow key={row.orderId} row={row} />
        ))}
      </div>
      {visible.length > limit && (
        <Button type="button" variant="outline" size="sm" onClick={() => setLimit(limit + 20)}>
          Mostrar mais pedidos ({limit} de {visible.length})
        </Button>
      )}
    </>
  )
}

function Lookup({ organizationId, month, onReport }: Scope) {
  const [report, setReport] = useState<PaymentReconciliationReport>()
  const [error, setError] = useState("")
  const [connect, setConnect] = useState(false)
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => onReport?.(report ?? null), [onReport, report])
  async function load() {
    if (controller.current) return
    const request = new AbortController()
    controller.current = request
    setConnect(false)
    setBusy(true)
    setReport(undefined)
    setError("")
    try {
      const params = new URLSearchParams({ organizationId, month })
      const response = await fetch("/api/mp/workspace-reconciliation?" + params, {
        cache: "no-store",
        signal: request.signal,
      })
      const body = await response.json()
      if (request.signal.aborted) return
      if (!response.ok && body.ok === false && typeof body.error === "string") {
        setConnect(body.details?.code === "MP_RECONNECT")
        setError(body.error)
        return
      }
      const data: PaymentReconciliationReport = body.data
      if (
        !response.ok ||
        body.ok !== true ||
        data?.organizationId !== organizationId ||
        data?.month !== month ||
        !Number.isFinite(Date.parse(data.fetchedAt)) ||
        !Array.isArray(data.rows) ||
        !data.rows.every(
          (row) =>
            Object.hasOwn(reasonLabel, row.reason) &&
            Array.isArray(row.paymentIds) &&
            Array.isArray(row.releases),
        )
      )
        throw Error()
      setReport(data)
    } catch {
      if (!request.signal.aborted)
        setError("Não foi possível conferir os repasses desta empresa. Tente novamente.")
    } finally {
      controller.current = null
      if (!request.signal.aborted) setBusy(false)
    }
  }
  return (
    <details
      id="mp-check"
      className="dre-disclosure"
      onToggle={(event) => {
        if (event.currentTarget.open && !report && !error) void load()
      }}
    >
      <summary className="dre-summary">
        <ListChecks size={18} aria-hidden />
        <span>Conciliação com o Mercado Pago</span>
        <small>
          {report
            ? report.rows.length === 1
              ? "1 pedido"
              : report.rows.length + " pedidos"
            : busy
              ? "Consultando…"
              : error
                ? "Conferência pendente"
                : "Abrir para conferir repasses"}
        </small>
        <ChevronDown size={16} aria-hidden />
      </summary>
      <div className="dre-content bc-repass">
        <div className="bc-repass-tools">
          <p className="bc-subtle">
            Pedidos criados em {month.slice(5)}/{month.slice(0, 4)} no Mercado Livre. Esta consulta
            não altera a DRE nem o caixa.
          </p>
          {!busy && (
            <Button type="button" variant="outline" size="sm" onClick={load}>
              <RefreshCw size={14} aria-hidden />
              {error ? "Tentar novamente" : "Atualizar repasses"}
            </Button>
          )}
        </div>
        {busy && <p role="status">Conferindo pagamentos e fretes do vendedor…</p>}
        {error && (
          <p className="bc-alert" role="alert">
            {error}
            {connect ? " " : ""}
            {connect && (
              <a className="underline font-semibold" href="/api/mp/connect">
                Conectar Mercado Pago
              </a>
            )}
          </p>
        )}
        {report && <Results report={report} />}
      </div>
    </details>
  )
}

export function PaymentReconciliation(props: Scope) {
  return <Lookup key={props.organizationId + "/" + props.month} {...props} />
}
