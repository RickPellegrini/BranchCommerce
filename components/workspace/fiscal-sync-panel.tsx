"use client"

import { useState } from "react"
import { useMutation, useQuery } from "convex/react"
import { CloudDownload, RefreshCw } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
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

export function FiscalSyncPanel({ organizationId }: { organizationId: Id<"organizations"> }) {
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
      : report?.history
        ? "Buscando histórico"
        : report?.running || report?.scanning
          ? "Atualizando"
          : "Automática"
  async function request() {
    setWaiting(true)
    setFeedback("")
    try {
      if (!(await refresh({ organizationId })))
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
          <Button variant="outline" onClick={request} disabled={waiting || report?.running}>
            <RefreshCw size={15} aria-hidden />
            Atualizar agora
          </Button>
        )}
      </div>
      {feedback && <small role="status">{feedback}</small>}
      {counts && (
        <div className="nf-sync-counts" aria-live="polite">
          <span>
            <b>{counts.linked}</b> {counts.linked === 1 ? "venda vinculada" : "vendas vinculadas"}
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
            Até 10 exemplos por situação. Use o número da venda para conferir no Faturador.
            Cancelamentos exigem o XML do evento.
          </small>
          <ul>
            {issues.map(({ orderId, state }) => (
              <li key={orderId}>
                <b>#{orderId}</b> · {reasons[state]}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
