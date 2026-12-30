"use client"

import { useEffect, useRef, useState } from "react"
import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { PaymentReconciliationReport } from "@/lib/finance/payment-reconciliation"
import { parseCents } from "@/lib/finance/cards"
import { brDate, stepMonth } from "@/lib/finance/payment-calendar"
import { projectCash, verifiedPayouts, type Horizon } from "@/lib/finance/outlook"
import { useBusinessDay, formatReais } from "./payable-notice"
import { Button, Input } from "./primitives"
import styles from "./outlook.module.css"

type Props = { organizationId: Id<"organizations"> }
type Schedule = FunctionReturnType<typeof api.outlook.cash>
type Projection = ReturnType<typeof projectCash>
const money = (cents: number) => formatReais(cents / 100)
const label = {
  card: "Cartão",
  bill: "Conta a pagar",
  subscription: "Assinatura prevista",
  receivable: "A receber",
  manual: "Lançamento futuro",
  mp: "Repasse previsto",
}

function readBalance(value: string) {
  try {
    return parseCents(value)
  } catch {
    return null
  }
}

function CashLine({
  projection,
  today,
  opening,
  days,
}: {
  projection: Projection
  today: string
  days: Horizon
  opening: number | null
}) {
  const { timeline, until } = projection
  const values = [opening ?? 0, ...timeline.map((day) => day.closing ?? day.net)]
  const bottom = Math.min(0, ...values),
    top = Math.max(0, ...values)
  if (bottom === top) return null
  const y = (n: number) => 88 - (80 * (n - bottom)) / (top - bottom)
  let path = "M0 " + y(values[0])
  for (const [i, day] of timeline.entries()) {
    const elapsed = (Date.parse(day.date) - Date.parse(today)) / 86400000
    path += " H" + (600 * (elapsed + 0.5)) / days + " V" + y(values[i + 1])
  }
  path += " H600"
  return (
    <figure className={styles.plot}>
      <figcaption>
        {opening === null ? "Variação acumulada" : "Saldo projetado"} · de{" "}
        {money(Math.min(...values))} a {money(Math.max(...values))}
      </figcaption>
      <svg aria-hidden viewBox="0 0 600 96" preserveAspectRatio="none">
        <path d={path + " V" + y(0) + " H0 Z"} fill="currentColor" opacity=".09" />
        <path
          d={"M0 " + y(0) + " H600"}
          stroke="var(--bc-muted)"
          strokeDasharray="4 4"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className={styles.row}>
        <span>{brDate(today)}</span>
        <span>{brDate(until)}</span>
      </div>
    </figure>
  )
}

type Report = Pick<
  PaymentReconciliationReport,
  "organizationId" | "month" | "complete" | "receivables" | "fetchedAt"
>
async function readMonth(organizationId: string, month: string, signal: AbortSignal) {
  const params = new URLSearchParams({ organizationId, month })
  const res = await fetch("/api/mp/workspace-reconciliation?" + params, {
    cache: "no-store",
    signal,
  })
  if (!res.ok) return null
  const { ok, data }: { ok: boolean; data: Report } = await res.json()
  if (
    ok !== true ||
    data?.organizationId !== organizationId ||
    data.month !== month ||
    !Number.isFinite(Date.parse(data.fetchedAt)) ||
    !Array.isArray(data.receivables)
  )
    return null
  return data
}

function Capital({ schedule, forecast }: { schedule: Schedule; forecast: Projection }) {
  const { inventory, stockStatus } = schedule
  const { incoming, outgoing, cards, closing, subscriptions } = forecast
  const valued = inventory && !inventory.total.unpriced
  return (
    <div className={styles.capital}>
      <h3>Capital de giro</h3>
      <dl className={styles.metrics}>
        <div>
          <dt>Estoque a custo</dt>
          <dd>{valued ? money(inventory.total.cents) : "—"}</dd>
          {inventory ? (
            <small>
              {inventory.total.units} un. ·{" "}
              {inventory.total.unpriced
                ? inventory.total.unpriced + " sem custo confirmado"
                : "Full " + money(inventory.full.cents)}
            </small>
          ) : (
            <small>
              {stockStatus === "restricted"
                ? "Acesso da administração"
                : stockStatus === "partial"
                  ? "Mais de 500 produtos"
                  : "Sem inventário"}
            </small>
          )}
        </div>
        <div>
          <dt>Cartões a pagar</dt>
          <dd>{money(cards)}</dd>
          <small>
            {subscriptions
              ? "Inclui " + money(subscriptions) + " em assinaturas previstas"
              : "Incluídos nas saídas"}
          </small>
        </div>
        <div>
          <dt>Demais saídas</dt>
          <dd>{money(outgoing - cards)}</dd>
        </div>
        <div>
          <dt>Giro líquido estimado</dt>
          <dd>{valued && closing !== null ? money(closing + inventory.total.cents) : "—"}</dd>
          <small>Estoque atual + saldo final</small>
        </div>
      </dl>
      <details>
        <summary>Como a projeção é calculada</summary>
        <p>
          O giro estimado soma o estoque de hoje e o saldo informado às entradas de{" "}
          {money(incoming)} e desconta as saídas de {money(outgoing)}. Considera só o prazo
          escolhido e mantém o estoque constante. Mercadoria não é dinheiro disponível.
        </p>
        <p>
          Entram os saldos das contas em aberto, as repetições já agendadas, as assinaturas ativas
          previstas na fatura e os lançamentos manuais após hoje. Não entram vendas futuras,
          parcelas sem fatura, itens só para conciliação, lembretes sem saída nem impostos sem guia
          lançada.
        </p>
        <p>
          As saídas vencidas entram hoje. Recebimentos vencidos ficam fora até a confirmação. A
          reserva mínima cobre o pior saldo acumulado no fechamento de cada dia.
        </p>
      </details>
    </div>
  )
}

function Scenario({ organizationId, today }: Props & { today: string }) {
  const [days, setDays] = useState<Horizon>(30)
  const [expanded, setExpanded] = useState(false)
  const [balance, setBalance] = useState("")
  const [mp, setMp] = useState<
    (ReturnType<typeof verifiedPayouts> & { time: string }) | "loading" | "failed" | null
  >(null)
  const [include, setInclude] = useState(false)
  const reader = useRef<AbortController | null>(null)
  useEffect(() => () => reader.current?.abort(), [])
  const schedule = useQuery(api.outlook.cash, { organizationId, today, days })
  const opening = readBalance(balance)
  const month = today.slice(0, 7)
  async function loadPayouts() {
    reader.current?.abort()
    const request = new AbortController()
    reader.current = request
    setMp("loading")
    setInclude(false)
    const reports: Report[] = []
    for (const period of [month, stepMonth(month, -1)]) {
      const result = await readMonth(organizationId, period, request.signal).catch(() => null)
      if (request.signal.aborted) return
      if (result) reports.push(result)
    }
    if (!reports.length) return setMp("failed")
    const result = verifiedPayouts(
      reports.flatMap((report) => report.receivables),
      today,
    )
    setMp({
      ...result,
      time: new Date(reports[0].fetchedAt).toLocaleTimeString("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "America/Sao_Paulo",
      }),
      partial: result.partial || reports.length !== 2 || reports.some((report) => !report.complete),
    })
  }
  const ready = schedule?.organizationId === organizationId && schedule.today === today
  const payouts =
    mp && typeof mp === "object"
      ? mp.events.filter((event) => event.date <= (schedule?.until ?? ""))
      : []
  const forecast =
    ready && schedule.events
      ? projectCash(
          include ? [...schedule.events, ...payouts] : schedule.events,
          today,
          days,
          opening,
        )
      : null
  const invalid = !!balance.trim() && opening === null
  return (
    <section className={"bc-panel " + styles.panel} aria-label="Fluxo de caixa projetado">
      <div className={styles.row}>
        <div>
          <h2>Fluxo de caixa projetado</h2>
          <small>A partir de hoje · {brDate(today)}</small>
        </div>
        <div role="group" aria-label="Horizonte da projeção" className={styles.range}>
          {([30, 60, 90] as const).map((n) => (
            <button
              type="button"
              key={n}
              aria-pressed={n === days}
              onClick={() => {
                if (days !== n) setInclude(false)
                setDays(n)
              }}
            >
              {n} dias
            </button>
          ))}
        </div>
      </div>
      {!ready ? (
        <p role="status">Consultando compromissos…</p>
      ) : !forecast ? (
        <p role="status">
          Volume acima do limite de leitura. Totais indisponíveis. Consulte as contas e os cartões.
        </p>
      ) : (
        <>
          <dl className={styles.metrics} aria-live="polite">
            <div>
              <dt>A receber</dt>
              <dd>{money(forecast.incoming)}</dd>
            </div>
            <div>
              <dt>A pagar</dt>
              <dd>{money(forecast.outgoing)}</dd>
            </div>
            <div>
              <dt>Variação prevista</dt>
              <dd>{money(forecast.net)}</dd>
            </div>
            <div>
              <dt>
                {!expanded && forecast.closing === null
                  ? "Reserva mínima"
                  : "Saldo em " + brDate(forecast.until).slice(0, 5)}
              </dt>
              <dd className={(forecast.closing ?? 0) < 0 ? styles.risk : undefined}>
                {forecast.closing === null
                  ? expanded
                    ? "—"
                    : money(forecast.reserve)
                  : money(forecast.closing)}
              </dd>
            </div>
          </dl>
          <div className={styles.row}>
            <Button
              type="button"
              variant="outline"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "Recolher projeção" : "Simular saldo e capital de giro"}
            </Button>
            {!expanded && (
              <small>
                {include
                  ? "Inclui repasses " +
                    (mp && typeof mp === "object" && mp.partial ? "parciais " : "") +
                    "do Mercado Pago"
                  : "Sem repasses do Mercado Pago"}
              </small>
            )}
          </div>
          {!expanded && forecast.firstNegative && (
            <small className={styles.risk}>
              Caixa negativo em {brDate(forecast.firstNegative)}
            </small>
          )}
          {expanded && (
            <>
              <div className={styles.tools}>
                <label>
                  Saldo disponível agora (R$)
                  <Input
                    value={balance}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="Informe o saldo"
                    aria-invalid={invalid}
                    onChange={(e) => setBalance(e.target.value)}
                  />
                </label>
                <small>
                  {invalid
                    ? "Use um valor como 1.250,00 ou -100,50."
                    : "Simulação temporária. O saldo não é salvo nem consultado no banco."}
                </small>
              </div>
              {forecast.timeline.length || (opening !== null && opening < 0) ? (
                <>
                  <p className={forecast.firstNegative ? styles.risk : styles.note} role="status">
                    {forecast.firstNegative ? (
                      <>
                        Caixa negativo em {brDate(forecast.firstNegative)}. Déficit máximo de{" "}
                        {money(-forecast.low!)}
                        {forecast.lowDate !== forecast.firstNegative &&
                          " em " + brDate(forecast.lowDate)}
                        .
                      </>
                    ) : forecast.low !== null ? (
                      <>
                        Menor saldo de {money(forecast.low)} em {brDate(forecast.lowDate)}.
                      </>
                    ) : (
                      <>
                        Reserva inicial mínima de {money(forecast.reserve)} para cobrir os
                        vencimentos.
                      </>
                    )}
                  </p>
                  <CashLine projection={forecast} opening={opening} days={days} today={today} />
                  <details>
                    <summary>Movimentações por dia · {forecast.timeline.length}</summary>
                    <div className={styles.timeline}>
                      {forecast.timeline.map((day) => (
                        <div key={day.date}>
                          <div className={styles.row}>
                            <strong>{brDate(day.date)}</strong>
                            <strong>
                              {day.closing === null
                                ? "Acumulado " + money(day.net)
                                : "Saldo " + money(day.closing)}
                            </strong>
                          </div>
                          {day.rows.map((row, i) => (
                            <div className={styles.row} key={i}>
                              <span>
                                {row.title}
                                <small>
                                  {label[row.source]}
                                  {row.date < today ? " · venceu em " + brDate(row.date) : ""}
                                </small>
                              </span>
                              <span>{money(row.cents)}</span>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </details>
                </>
              ) : (
                <p>Nenhuma movimentação elegível no período.</p>
              )}
              {forecast.overdue > 0 && (
                <small>Contas vencidas de {money(forecast.overdue)} incluídas hoje.</small>
              )}
              {forecast.lateReceivables > 0 && (
                <small>
                  Recebíveis vencidos de {money(forecast.lateReceivables)} fora da projeção.
                </small>
              )}
              <div className={styles.row}>
                <small>
                  Mercado Pago · vendas do mês atual e anterior{!include && " fora da projeção"}
                </small>
                <Button
                  variant="outline"
                  type="button"
                  disabled={mp === "loading"}
                  onClick={loadPayouts}
                >
                  {mp === "loading" ? "Consultando…" : "Consultar repasses"}
                </Button>
              </div>
              {mp === "failed" && (
                <p role="status">
                  Não foi possível consultar os repasses. A projeção segue sem Mercado Pago.
                </p>
              )}
              {mp && typeof mp === "object" && (
                <div>
                  <small>Consulta às {mp.time} · horário de Brasília</small>
                  {mp.partial && (
                    <small>Consulta parcial. Podem faltar repasses de um ou dos dois meses.</small>
                  )}
                  {!!payouts.length && (
                    <details>
                      <summary>
                        Conferir {payouts.length} {payouts.length === 1 ? "repasse" : "repasses"}{" "}
                        antes de incluir
                      </summary>
                      <div className={styles.timeline}>
                        {payouts.map((p, i) => (
                          <div key={i}>
                            <span>
                              {brDate(p.date)} · {p.title} · {money(p.cents)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                  {payouts.length ? (
                    <label className={styles.check}>
                      <input
                        type="checkbox"
                        checked={include}
                        onChange={(e) => setInclude(e.target.checked)}
                      />
                      <span>
                        Incluir {money(payouts.reduce((n, p) => n + p.cents, 0))} em repasses
                        líquidos previstos
                        <small>
                          Marque apenas se esses repasses ainda não estiverem nos lançamentos
                          manuais ou nas contas a receber.
                        </small>
                      </span>
                    </label>
                  ) : (
                    <small>Nenhum repasse elegível identificado para o prazo escolhido.</small>
                  )}
                </div>
              )}
              <Capital schedule={schedule} forecast={forecast} />
            </>
          )}
        </>
      )}
    </section>
  )
}

export function CashOutlook({ organizationId }: Props) {
  const today = useBusinessDay()
  return <Scenario key={organizationId + today} organizationId={organizationId} today={today} />
}
