"use client"

import { useState } from "react"
import { useMutation, usePaginatedQuery, useQuery } from "convex/react"
import { CloudDownload, RefreshCw } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { FullDifference } from "@/lib/fiscal/reconcile-full"
import { formatReais } from "./payable-notice"
import { Button } from "./primitives"

const date = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
})
const reasons = {
  pending: "Aguardando a nota do Mercado Livre",
  retry: "Nova tentativa automática",
  review: "Confira o pedido e o XML",
  canceled: "Confira o evento de cancelamento no emissor",
  linked: "Vinculado",
  queued: "Na fila",
  other: "Fora da importação",
}

const checks: Record<string, string> = {
  shipment_direction: "Confira se o envio é uma saída",
  shipment_pack_id: "O pacote do envio difere do pedido",
  shipment_pack_unexpected: "Pacote ausente no pedido",
  order_stopped: "Confira a situação da venda",
  shipment_canceled: "Envio cancelado",
  pack_canceled: "Pacote cancelado",
  pack_missing: "Pacote não localizado",
  pack_order_count: "O pacote não identifica uma venda única",
  pack_shipment: "O envio do pacote difere da venda",
  invoice_item_seller: "O vendedor do item difere da conta",
  invoice_item_invoice: "A referência da nota no item difere da capa",
  invoice_item_external_order: "O pedido externo do item difere da venda",
  invoice_item_order: "O número interno do item difere da venda",
  invoice_order_missing: "A nota do envio não identifica a venda",
  invoice_cancel_date: "Confira a data de cancelamento",
  invoice_cancel_protocol: "Confira o protocolo de cancelamento",
  invoice_status: "Confira a autorização no Faturador",
  invoice_transaction: "A natureza fiscal não confirma uma venda",
  invoice_transaction_status: "A transação ainda não foi autorizada",
  invoice_cnpj: "Confira o CNPJ do emitente",
  xml_location: "Confira o local do XML no Faturador",
  xml_invalid_upload: "Confira a assinatura e o conteúdo do XML",
  xml_validation: "Confira a chave e o protocolo do XML",
  archive_conflict: "Confira possíveis duplicidades, a série e o vínculo no histórico",
  invoice_difference: "Nota vinculada com divergência",
}
function explainReview(reason: string) {
  if (Object.hasOwn(checks, reason)) return checks[reason]
  if (reason.includes("seller") || reason.includes("sender"))
    return "Confira o vendedor e o remetente"
  if (reason.startsWith("pack_")) return "Confira o vínculo entre pacote e pedido"
  if (reason.startsWith("shipment_")) return "Confira o envio e a modalidade"
  if (reason.startsWith("invoice_")) return "Confira o emitente e a identificação da nota"
  return reasons.review
}

const situations = {
  review: "Em revisão",
  canceled: "Cancelamento",
  retry: "Nova tentativa",
  pending: "Aguardando nota",
}
type Situation = keyof typeof situations
type Props = {
  organizationId: Id<"organizations">
  onInspect: (id: string) => void
  onImport: (id?: string) => void
}
type Issue = {
  orderId: string
  state: keyof typeof reasons
  reason?: string
  difference?: FullDifference
}
function Difference({ value: d }: { value: FullDifference }) {
  const delta = d.orderCents != null ? d.invoiceCents - d.orderCents : null
  return (
    <div className="nf-sync-difference">
      <b>
        NF-e nº {d.number} · Série {d.series}
      </b>
      {delta != null && delta !== 0 && (
        <span>
          Pedido {formatReais(d.orderCents! / 100)} · Nota {formatReais(d.invoiceCents / 100)} ·{" "}
          {formatReais(Math.abs(delta) / 100)} a {delta > 0 ? "mais" : "menos"} na nota. Confira
          descontos, frete e outros ajustes.
        </span>
      )}
      {d.invoiceUnits != null && d.orderUnits != null && d.invoiceUnits !== d.orderUnits && (
        <span>
          Pedido com {d.orderUnits} un. · Nota com{" "}
          {d.invoiceUnits.toLocaleString("pt-BR", { maximumFractionDigits: 4 })} un.
        </span>
      )}
      {d.codes && <span>Confira os códigos dos produtos e as quantidades por SKU no XML.</span>}
    </div>
  )
}
function IssueList({
  rows,
  onInspect,
  onImport,
}: Pick<Props, "onInspect" | "onImport"> & { rows: Issue[] }) {
  return (
    <ul>
      {rows.map(({ orderId, state, reason, difference }) => (
        <li key={orderId} className="nf-sync-issue">
          <div title={reason ? "Referência para suporte · " + reason : undefined}>
            <b>#{orderId}</b> · {reason ? explainReview(reason) : reasons[state]}
            {difference && <Difference value={difference} />}
          </div>
          <div className="bc-row">
            <Button size="sm" variant="outline" onClick={() => onInspect(orderId)}>
              Ver histórico
            </Button>
            {(state === "pending" || state === "retry") && (
              <Button size="sm" variant="outline" onClick={() => onImport(orderId)}>
                Ver prévia do XML
              </Button>
            )}
            {state === "canceled" && (
              <Button size="sm" variant="outline" onClick={() => onImport()}>
                Importar evento
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}
function AllIssues({ state, ...props }: Props & { state: Situation }) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.fiscalSync.issuesPage,
    { organizationId: props.organizationId, state },
    { initialNumItems: 20 },
  )
  if (status === "LoadingFirstPage") return <p role="status">Carregando pedidos…</p>
  return (
    <>
      <IssueList {...props} rows={results} />
      {!results.length && <small role="status">Nenhum pedido nesta situação.</small>}
      {status !== "Exhausted" && (
        <Button
          size="sm"
          variant="outline"
          disabled={status === "LoadingMore"}
          onClick={() => loadMore(20)}
        >
          Carregar mais pedidos
        </Button>
      )}
    </>
  )
}

export function FiscalSyncPanel(props: Props) {
  const { organizationId } = props
  const [state, setState] = useState<Situation | "">("")
  const data = useQuery(api.fiscalSync.status, { organizationId })
  const refresh = useMutation(api.fiscalSync.refresh)
  const [waiting, setWaiting] = useState(false)
  const [feedback, setFeedback] = useState("")
  if (!data) return null
  const { enabled, report, issues } = data
  const counts = report?.counts
  const pending = counts ? counts.pending + counts.retry : 0
  const review = counts ? counts.review + counts.canceled : 0
  const title = !enabled
    ? "Conexão pendente"
    : report?.error
      ? "Aguardando nova tentativa"
      : report?.reviewing
        ? "Revendo pendências"
        : report?.history
          ? "Buscando histórico"
          : report?.running || report?.scanning
            ? "Atualizando"
            : "Automática"
  async function request(recheck = false) {
    setWaiting(true)
    setFeedback("")
    try {
      if (!(await refresh({ organizationId, ...(recheck ? { recheck: true } : {}) })))
        setFeedback("Já existe uma consulta recente. Aguarde a próxima atualização.")
    } catch {
      setFeedback("Não foi possível iniciar a busca. Tente novamente.")
    } finally {
      setWaiting(false)
    }
  }
  return (
    <section className="bc-panel nf-sync" aria-label="Importação automática do Full">
      <div className="nf-sync-main">
        <CloudDownload size={23} aria-hidden />
        <div>
          <div className="bc-row">
            <h2>Notas do Full</h2>
            <small className="nf-sync-state" data-warning={!enabled || !!report?.error}>
              {title}
            </small>
          </div>
          <small>
            {!enabled
              ? "Confira a conexão do vendedor e o CNPJ do histórico fiscal."
              : report?.error ||
                (report?.history
                  ? "Buscando até 12 meses de vendas, das mais recentes às mais antigas."
                  : report?.lastScan
                    ? "Vendas consultadas até " +
                      date.format(report.lastScan) +
                      " · Horário de Brasília"
                    : "A primeira busca começará automaticamente.")}
          </small>
        </div>
        {enabled && (
          <Button
            variant="outline"
            onClick={() => void request()}
            disabled={waiting || report?.running}
          >
            <RefreshCw size={15} aria-hidden />
            Atualizar agora
          </Button>
        )}
      </div>
      {feedback && <small role="status">{feedback}</small>}
      {counts && (
        <div className="nf-sync-counts" aria-live="polite">
          <span>
            <b>{counts.linked}</b> {counts.linked === 1 ? "venda vinculada" : "vendas vinculadas"}{" "}
            sem alerta
          </span>
          {counts.queued > 0 && (
            <span>
              <b>{counts.queued}</b> na fila
            </span>
          )}
          {pending > 0 && (
            <span>
              <b>{pending}</b> em espera
            </span>
          )}
          {review > 0 && (
            <span className="nf-sync-warning">
              <b>{review}</b> para conferir
            </span>
          )}
        </div>
      )}
      {!!issues.length && (
        <details>
          <summary>Ver pedidos pendentes</summary>
          <small>
            O Full compara o total, a quantidade e os códigos quando o pedido e o XML informam esses
            dados. Diferenças vão para revisão e preservam o vínculo. Cancelamentos exigem o XML do
            evento.
          </small>
          {counts &&
            (state || Object.keys(situations).some((key) => counts[key as Situation] > 10)) && (
              <div className="bc-row">
                <select
                  aria-label="Pendências do Full"
                  value={state}
                  onChange={(event) => setState(event.target.value as Situation | "")}
                >
                  <option value="">Até 10 por situação</option>
                  {(Object.keys(situations) as Situation[]).map((key) => (
                    <option key={key} value={key}>
                      {situations[key]} ({counts[key]})
                    </option>
                  ))}
                </select>
              </div>
            )}
          {state ? <AllIssues {...props} state={state} /> : <IssueList {...props} rows={issues} />}
          {!!counts?.review && (
            <Button
              size="sm"
              variant="outline"
              disabled={waiting || report?.running || report?.reviewing}
              onClick={() => void request(true)}
            >
              <RefreshCw size={14} aria-hidden />
              Rever pendências
            </Button>
          )}
        </details>
      )}
    </section>
  )
}
