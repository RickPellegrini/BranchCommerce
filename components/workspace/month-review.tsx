"use client"
import { useState } from "react"
import { useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { CheckCircle2, ChevronDown, Clock3, LockKeyhole, ClipboardCheck } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id, Doc } from "@/convex/_generated/dataModel"
import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import type { PaymentReconciliationReport } from "@/lib/finance/payment-reconciliation"
import { statementCsv, type SalesStatement } from "@/lib/finance/dre-statement"
import { monthAudit } from "@/lib/finance/month-audit"
import { brDate } from "@/lib/finance/payment-calendar"
import { formatCurrency } from "@/lib/finance/calculations"
import { PaymentReconciliation } from "./payment-reconciliation"
import { Button, Input } from "./primitives"
import "./month-review.css"

export type Closure = FunctionReturnType<typeof api.finance.monthClosure>
type Snapshot = Doc<"financeMonthClosures">
const display = (n: number) => formatCurrency(n / 100)
const when = (ts: number) =>
  new Date(ts).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  })
function Reveal({ id }: { id: string }) {
  return (
    <button
      className="month-jump"
      type="button"
      onClick={() => {
        const target = document.getElementById(id)
        if (target instanceof HTMLDetailsElement) {
          target.open = true
          target.querySelector("summary")?.focus()
          target.scrollIntoView({ block: "start" })
        }
      }}
    >
      Conferir
    </button>
  )
}
function Archive({ item }: { item: Snapshot }) {
  const save = () => {
    const link = document.createElement("a")
    const url = URL.createObjectURL(
      new Blob(["\ufeff", item.csv], { type: "text/csv;charset=utf-8" }),
    )
    link.href = url
    link.download = "DRE-" + item.month + "-" + item.closedAt + ".csv"
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <div className="month-archive">
      <span>
        Fechado em {when(item.closedAt)} · <b>{display(item.operatingCents)}</b>
        {item.reopenedAt && (
          <small>
            Reaberto em {when(item.reopenedAt)} · {item.reason}
          </small>
        )}
      </span>
      <Button size="sm" type="button" variant="outline" onClick={save}>
        Baixar DRE em CSV
      </Button>
    </div>
  )
}
function History({ closure }: { closure: Closure }) {
  return closure.history.length ? (
    <details className="dre-disclosure">
      <summary className="dre-summary">
        <Clock3 size={17} />
        <span>Fechamentos anteriores</span>
        <small>Recentes</small>
        <ChevronDown size={16} />
      </summary>
      <div className="dre-content">
        {closure.history.map((h) => (
          <Archive key={h._id} item={h} />
        ))}
      </div>
    </details>
  ) : null
}
export function ClosedPeriod({ closure }: { closure: Closure }) {
  const reopen = useMutation(api.finance.reopenMonth)
  const [reason, setReason] = useState("")
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const item = closure.active
  if (!item) return null
  async function submit() {
    if (!item || busy) return
    setBusy(true)
    try {
      await reopen({
        organizationId: item.organizationId,
        month: item.month,
        closureId: item._id,
        reason,
      })
    } catch {
      setNotice("Não foi possível reabrir. Atualize o histórico e confira sua permissão.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="dre-panel">
      <section className="dre-disclosure">
        <div className="dre-content">
          <h2 className="month-title">
            <LockKeyhole size={18} /> DRE fechada · {brDate(item.month)}
          </h2>
          <p>
            {item.orders} pedidos conciliados com o Mercado Pago. Os valores abaixo foram
            preservados no fechamento.
          </p>
          <dl className="month-metrics">
            {(
              [
                ["Receita entregue", item.salesCents],
                ["Custos com DAS", item.costCents],
                ["DAS incluído", item.taxCents],
                ["Ajustes", item.adjustmentCents],
                ["Resultado gerencial", item.operatingCents],
              ] as const
            ).map(([label, c]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{display(c)}</dd>
              </div>
            ))}
          </dl>
          <Archive item={item} />
          {closure.canClose && (
            <details>
              <summary className="month-jump">Reabrir mês</summary>
              <p>
                Os novos dados voltam a entrar na DRE. O fechamento atual fica salvo no histórico.
              </p>
              <label>
                Motivo da reabertura
                <Input
                  value={reason}
                  maxLength={300}
                  placeholder="Explique o ajuste necessário"
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || reason.trim().length < 8}
                onClick={submit}
              >
                Confirmar reabertura
              </Button>
              {notice && <p role="alert">{notice}</p>}
            </details>
          )}
        </div>
      </section>
      <History closure={closure} />
    </div>
  )
}
type Props = {
  organizationId: Id<"organizations">
  summary: WorkspaceSalesSummary
  statement: SalesStatement
  cash: FunctionReturnType<typeof api.finance.getWorkspaceSummary>
  draft: boolean
  closure: Closure
  guide: number | null
}
export function MonthReview({
  organizationId,
  summary,
  statement,
  cash,
  draft,
  closure,
  guide,
}: Props) {
  const [mp, setMp] = useState<PaymentReconciliationReport | null>(null)
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState(false)
  const [agreed, setAgreed] = useState("")
  const { checks, ready, operating } = monthAudit(summary, statement, cash, mp, guide)
  const month = summary.month
  const count = checks.filter((x) => x.ok).length
  const review = statementCsv(month, statement, cash)
  const audit = cash.reconciliation
  const canClose = ready && !draft && closure.canClose && !!audit
  const version = JSON.stringify([
    review,
    audit?.basis,
    audit?.revision,
    mp?.fetchedAt,
    closure.previous,
  ])
  async function close() {
    if (!canClose || busy || agreed !== version || !audit) return
    setBusy(true)
    setNotice("")
    try {
      const response = await fetch("/api/ml/close-month", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId,
          month,
          previous: closure.previous,
          revision: audit.revision,
          basis: audit.basis,
          review,
        }),
      })
      const data = await response.json()
      if (!response.ok || !data.ok) setNotice(data.error || "Atualize a DRE e tente de novo.")
      else setNotice("Fechamento registrado.")
    } catch {
      setNotice("Confira o histórico antes de tentar novamente.")
    } finally {
      setAgreed("")
      setBusy(false)
    }
  }
  return (
    <>
      <PaymentReconciliation organizationId={organizationId} month={month} onReport={setMp} />
      <details className="dre-disclosure">
        <summary className="dre-summary">
          <ClipboardCheck size={18} />
          <span>Auditoria e fechamento</span>
          <small>
            {count} de {checks.length} conferidos
          </small>
          <ChevronDown size={16} />
        </summary>
        <div className="dre-content">
          <ul className="month-checks">
            {checks.map((c) => (
              <li key={c.name} data-ok={c.ok}>
                {c.ok ? <CheckCircle2 size={17} /> : <Clock3 size={17} />}
                <div>
                  <b>{c.name}</b>
                  {!c.ok && <small>{c.hint}</small>}
                </div>
                {!c.ok && c.target && <Reveal id={c.target} />}
              </li>
            ))}
          </ul>
          {!!cash.possibleRepeats?.length && (
            <div className="bc-alert">
              <b>Possíveis repetições no caixa</b>
              <p>Confira os lançamentos abaixo antes de fechar. Nenhum valor foi removido.</p>
              {cash.possibleRepeats.map((r, i) => (
                <p key={i}>
                  {brDate(r.date)} · {r.count} × {formatCurrency(r.amount)} · {r.description}
                </p>
              ))}
            </div>
          )}
          {draft && <p>Salve a seleção do caixa para continuar.</p>}
          {canClose && (
            <label>
              <input
                type="checkbox"
                checked={agreed === version}
                onChange={(e) => setAgreed(e.target.checked ? version : "")}
              />{" "}
              Conferi os lançamentos de {brDate(month)} e o resultado de{" "}
              {formatCurrency(operating!)}. Vou congelar a DRE deste mês.
            </label>
          )}
          {closure.canClose ? (
            <Button
              type="button"
              disabled={!canClose || busy || agreed !== version}
              onClick={close}
              size="sm"
            >
              {busy ? "Revalidando vendas e repasses…" : "Fechar mês"}
            </Button>
          ) : (
            <small>Somente o proprietário ou um administrador pode fechar a DRE.</small>
          )}
          {notice && <p role="status">{notice}</p>}
        </div>
      </details>
      <History closure={closure} />
    </>
  )
}
