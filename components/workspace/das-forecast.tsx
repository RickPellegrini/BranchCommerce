"use client"
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ChevronDown, Landmark } from "lucide-react"
import { useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { brDate, businessDay, stepMonth } from "@/lib/finance/payment-calendar"
import { formatCurrency } from "@/lib/finance/calculations"
import { forecastDas, monthsForRate, readRevenue, type TaxRow } from "@/lib/finance/das-forecast"
import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import { consistent, type Report } from "./order-audit"
import { Button, Input } from "./primitives"
import "./das-forecast.css"

type Props = {
  organizationId: Id<"organizations">
  month: string
  summary: Pick<
    WorkspaceSalesSummary,
    "complete" | "monetaryComplete" | "gross" | "organizationId" | "month"
  >
  canConfigure: boolean
  initiallyOpen?: boolean
}
type Fields = Record<string, { text: string; source: TaxRow["source"] }>
type History = {
  opening: string | null
  rows: TaxRow[]
  revision: number
  guideCents: number | null
}
const brl = (cents: number | null) => (cents === null ? "—" : formatCurrency(cents / 100))
const decimal = (cents: number) => (cents / 100).toFixed(2).replace(".", ",")
const rateLabel = (rate: number) => rate.toLocaleString("pt-BR", { maximumFractionDigits: 4 }) + "%"

async function paidMonth(organizationId: string, month: string, signal: AbortSignal) {
  const params = new URLSearchParams({ organizationId, month })
  const response = await fetch("/api/ml/workspace-order-audit?" + params, {
    signal,
    cache: "no-store",
  })
  if (!response.ok) return null
  const { data, ok }: { data: Report; ok: boolean } = await response.json()
  if (
    ok !== true ||
    data?.organizationId !== organizationId ||
    data.month !== month ||
    !Number.isFinite(Date.parse(data.fetchedAt)) ||
    !consistent(data)
  )
    return null
  const paid = data.byStatus.find((r) => r.status === "paid")
  if (!paid) return 0
  if (paid.amount === null) return null
  const cents = Math.round(paid.amount * 100)
  return cents / 100 === paid.amount && cents <= 100_000_000_000 ? cents : null
}

export function DasForecast(props: Props) {
  const { organizationId, month } = props
  const data = useQuery(api.finance.taxHistory, { organizationId, month })
  const defaults = useQuery(api.finance.getMarketplaceCostDefaults, { organizationId })
  const today = businessDay()
  const last = month < today.slice(0, 7) ? month + "-31" : today
  const fallbackRate = defaults?.find((r) => r.validFrom <= last)?.taxRate ?? null
  if (!data)
    return (
      <p className="dre-hint" role="status">
        Consultando histórico do DAS…
      </p>
    )
  return (
    <Estimate key={organizationId + month} {...props} history={data} fallbackRate={fallbackRate} />
  )
}

function Estimate({
  organizationId,
  month,
  summary,
  canConfigure,
  initiallyOpen,
  history,
  fallbackRate,
}: Props & { history: History; fallbackRate: number | null }) {
  const save = useMutation(api.finance.saveTaxHistory)
  const [draft, setDraft] = useState<{ revision: number; opening: string; fields: Fields } | null>(
    null,
  )
  const [custom, setCustom] = useState("")
  const [feedback, setFeedback] = useState("")
  const [busy, setBusy] = useState(false)
  const [allowAuto, setAllowAuto] = useState(true)
  const reader = useRef<AbortController | null>(null)
  const panel = useRef<HTMLDetailsElement>(null)
  const savedRows = new Map(history.rows.map((r) => [r.month, r]))
  const opening = draft?.opening ?? history.opening ?? ""
  const validOpening = /^(19|20)\d{2}-(0[1-9]|1[0-2])$/.test(opening) && opening <= month
  const periods = monthsForRate(month, opening)
  const fields: Fields = draft?.fields ?? {}
  const stale = !!draft && draft.revision !== history.revision && !busy
  const entries = periods.map((period) => {
    const row = savedRows.get(period)
    const field = fields[period]
    const text = field?.text ?? (row ? decimal(row.cents) : "")
    const cents = readRevenue(text)
    const source = field?.source ?? row?.source
    return {
      month: period,
      text,
      cents,
      source,
      invalid: cents === null && (!!text.trim() || !!row),
    }
  })
  const rows: TaxRow[] = entries.flatMap(({ month, cents, source }) =>
    cents !== null && source ? [{ month, cents, source }] : [],
  )
  const changes = rows.filter(
    (r) => r.cents !== savedRows.get(r.month)?.cents || r.source !== savedRows.get(r.month)?.source,
  )
  const pending = entries
    .filter((x) => !x.text.trim() && !savedRows.has(x.month))
    .map((x) => x.month)
  const canSave =
    canConfigure &&
    validOpening &&
    !stale &&
    !busy &&
    !entries.some((e) => e.invalid) &&
    (!history.opening || changes.length > 0)
  const gross =
    summary.organizationId === organizationId &&
    summary.month === month &&
    summary.complete &&
    summary.monetaryComplete &&
    summary.gross != null
      ? Math.round(summary.gross * 100)
      : null
  const baseCents = custom.trim() ? readRevenue(custom) : gross
  const result = forecastDas({ month, opening: opening || null, baseCents, rows, fallbackRate })
  const guide = history.guideCents
  const rate = result.rate === null ? "" : rateLabel(result.rate)
  const heading =
    guide !== null
      ? "DAS registrado"
      : custom.trim()
        ? "Simulação do DAS"
        : result.mode === "automatic"
          ? "Previsão do DAS"
          : "Simulação do DAS"
  const next = stepMonth(month, 1)
  const short =
    guide !== null
      ? brl(guide)
      : result.amountCents === null
        ? "Conferir dados"
        : rate + " · " + brl(result.amountCents)
  const savedMonths = monthsForRate(month, history.opening)
    .filter((p) => !savedRows.has(p))
    .join(",")
  useEffect(() => {
    if (initiallyOpen) panel.current?.scrollIntoView?.({ block: "start" })
  }, [initiallyOpen])
  useEffect(() => () => reader.current?.abort(), [])
  // On rollover keep calculating from new completed months, without saving
  // provisional ML totals or overwriting any reviewed revenue.
  useEffect(() => {
    if (!allowAuto || !savedMonths || !history.opening || guide !== null || draft) return
    const request = new AbortController()
    const periods = savedMonths.split(",")
    const initialOpening = history.opening
    const run = async () => {
      const fields: Fields = {}
      for (const period of periods) {
        if (request.signal.aborted) return
        const cents = await paidMonth(organizationId, period, request.signal).catch(() => null)
        if (cents !== null) fields[period] = { text: decimal(cents), source: "ml" }
      }
      if (!request.signal.aborted && Object.keys(fields).length) {
        setDraft(
          (existing) => existing ?? { revision: history.revision, opening: initialOpening, fields },
        )
      }
    }
    const timer = setTimeout(() => void run(), 200)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [organizationId, history.opening, history.revision, savedMonths, guide, draft, allowAuto])

  function change(value: string, values: Fields) {
    setDraft({ opening: value, fields: values, revision: draft?.revision ?? history.revision })
    setFeedback("")
  }
  async function lookup() {
    if (reader.current || busy || !canConfigure || stale || !pending.length) return
    const request = new AbortController()
    setAllowAuto(false)
    reader.current = request
    setBusy(true)
    const found: Fields = {}
    for (const period of pending) {
      setFeedback("Consultando " + brDate(period) + "…")
      const cents = await paidMonth(organizationId, period, request.signal).catch(() => null)
      if (request.signal.aborted) return
      if (cents !== null) found[period] = { text: decimal(cents), source: "ml" }
    }
    change(opening, { ...fields, ...found })
    const count = Object.keys(found).length
    setFeedback(
      count === pending.length
        ? "Valores preenchidos. Confira antes de salvar."
        : "Há meses sem cobertura. Complete os campos em branco com o contador.",
    )
    reader.current = null
    setBusy(false)
  }
  async function persist() {
    if (!canSave) return
    setBusy(true)
    try {
      await save({
        organizationId,
        month,
        opening,
        revision: draft?.revision ?? history.revision,
        rows: changes,
      })
      setDraft(null)
      setFeedback("Histórico salvo. A previsão acompanha o mês selecionado.")
    } catch {
      setFeedback("Não foi possível salvar. Confira os valores e atualize a página.")
    } finally {
      setBusy(false)
    }
  }
  const imported = rows.some((r) => r.source === "ml")
  return (
    <details className="dre-disclosure das-panel" open={initiallyOpen} ref={panel}>
      <summary className="dre-summary">
        <Landmark size={18} aria-hidden />
        <span>{heading}</span>
        <small>{short}</small>
        <ChevronDown size={16} aria-hidden />
      </summary>
      <div className="dre-content">
        {guide !== null && (
          <p>
            Guia de {brDate(month)} registrada em <b>{brl(guide)}</b>. A simulação abaixo é apenas
            para comparação.
          </p>
        )}
        <div className="das-figures" aria-live="polite">
          <div>
            <span>{custom.trim() ? "Receita informada" : "Pedidos pagos · ML"}</span>
            <strong>{brl(baseCents)}</strong>
          </div>
          <div>
            <span>
              {result.bracket
                ? "Faixa " + result.bracket + " · alíquota efetiva"
                : "Taxa configurada"}
            </span>
            <strong>{rate || "—"}</strong>
          </div>
          <div>
            <span>
              {result.mode === "automatic" && !custom.trim() ? "DAS estimado" : "Valor simulado"}
            </span>
            <strong>{brl(result.amountCents)}</strong>
          </div>
        </div>
        <div className="das-copy">
          {result.reason && <p className="das-note">{result.reason}</p>}
          {result.mode === "automatic" && (
            <p>
              {result.rbtCents === null ? (
                "Primeiros dois meses de atividade na primeira faixa."
              ) : (
                <>
                  Receita para a faixa{periods.length < 12 ? " (proporcional)" : ""}{" "}
                  <b>{brl(result.rbtCents)}</b>
                  {periods.length > 0
                    ? " · " + brDate(periods[0]) + " a " + brDate(periods[periods.length - 1])
                    : " · mês inicial × 12"}
                  .
                </>
              )}{" "}
              {imported && "Inclui meses estimados por pedidos pagos."}
            </p>
          )}
          <p>
            {custom.trim()
              ? "Você está simulando uma receita diferente. O valor digitado não será salvo."
              : "A base usa os pedidos pagos criados no mês, antes de taxas e inclusive em trânsito. A DRE considera apenas os entregues."}{" "}
            A previsão não altera a DRE nem o caixa.
          </p>
        </div>
        <div className="das-tools">
          <label>
            Simular outro faturamento (R$)
            <Input
              inputMode="decimal"
              value={custom}
              placeholder={gross === null ? "Ex. 25.000,00" : decimal(gross)}
              aria-invalid={!!custom.trim() && baseCents === null}
              onChange={(e) => setCustom(e.target.value)}
            />
          </label>
          {custom.trim() && (
            <Button type="button" size="sm" variant="outline" onClick={() => setCustom("")}>
              Usar pedidos pagos
            </Button>
          )}
          <Link href={"/financeiro?tab=payables&month=" + next}>
            Contas a pagar · {brDate(next)} →
          </Link>
        </div>
        <details className="das-settings">
          <summary>
            {!history.opening ? "Configurar cálculo automático" : "Conferir histórico da receita"}
            {draft ? " · Não salvo" : ""}
          </summary>
          <div className="das-copy">
            <p>
              Use a receita bruta de todos os canais por competência. Inclua meses sem vendas com
              zero. O Mercado Livre preenche só meses em branco. Confira com o extrato do Simples
              antes de salvar.
            </p>
            {history.opening ? (
              <p>Abertura do CNPJ em {brDate(history.opening)}.</p>
            ) : canConfigure ? (
              <label>
                Abertura do CNPJ
                <Input
                  type="month"
                  value={opening}
                  aria-label="Abertura do CNPJ"
                  min="1900-01"
                  max={month}
                  disabled={busy || stale}
                  onChange={(e) => change(e.target.value, fields)}
                />
                <small>Confira a data. Depois de salvar, a abertura fica fixa.</small>
              </label>
            ) : (
              <p>Peça a um administrador para configurar a abertura do CNPJ.</p>
            )}
            {opening && !validOpening && (
              <p role="alert">Use uma data de abertura até {brDate(month)}.</p>
            )}
            {periods.length > 0 && (
              <>
                {canConfigure && pending.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    type="button"
                    disabled={busy || stale}
                    onClick={lookup}
                  >
                    Buscar vendas do Mercado Livre
                  </Button>
                )}
                <div className="das-grid">
                  {entries.map((r) => (
                    <label key={r.month}>
                      <span>
                        {brDate(r.month)}{" "}
                        <small>
                          {r.source === "manual"
                            ? "Manual"
                            : r.source === "ml"
                              ? "Mercado Livre"
                              : "A informar"}
                        </small>
                      </span>
                      <Input
                        inputMode="decimal"
                        aria-label={"Receita de " + brDate(r.month)}
                        aria-invalid={r.invalid}
                        value={r.text}
                        placeholder="R$"
                        readOnly={!canConfigure}
                        disabled={busy || stale}
                        onChange={(e) =>
                          change(opening, {
                            ...fields,
                            [r.month]: { text: e.target.value, source: "manual" },
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              </>
            )}
            {entries.some((r) => r.invalid) && (
              <p role="alert">
                Informe valores a partir de zero com até duas casas decimais. Mantenha os meses já
                salvos preenchidos.
              </p>
            )}
            {stale && (
              <p role="alert">O histórico mudou. Descarte o rascunho e confira os novos valores.</p>
            )}
            {canConfigure && (
              <div className="das-tools">
                <Button size="sm" type="button" disabled={!canSave} onClick={persist}>
                  Salvar histórico
                </Button>
                {draft && (
                  <Button
                    size="sm"
                    type="button"
                    disabled={busy}
                    variant="outline"
                    onClick={() => {
                      setAllowAuto(false)
                      setDraft(null)
                      setFeedback("")
                    }}
                  >
                    Descartar rascunho
                  </Button>
                )}
              </div>
            )}
            {feedback && <p role="status">{feedback}</p>}
          </div>
        </details>
        <p className="dre-hint">
          Simples Nacional · revenda comum no Anexo I. A mudança de faixa não altera as vendas
          anteriores. Regime de caixa, ICMS-ST, tributação monofásica e outras atividades podem
          mudar o valor. Confirme a guia no PGDAS-D.
        </p>
      </div>
    </details>
  )
}
