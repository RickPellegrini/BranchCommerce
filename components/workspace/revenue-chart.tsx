"use client"

import { useState, type CSSProperties, type PointerEvent } from "react"
import { ChevronDown } from "lucide-react"
import type { SalesStatement } from "@/lib/finance/dre-statement"
import "./revenue-chart.css"

type Day = SalesStatement["chartDays"][number]
const metrics = { gross: "Receita", cost: "Custos", profit: "Resultado" } as const
type Metric = keyof typeof metrics
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", minimumFractionDigits: 1 })
const period = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" })
const money = (value: number | null) => (value == null ? "Pendente" : currency.format(value))
const shortDate = (day: Day) => day.date.slice(8) + "/" + day.date.slice(5, 7)
const orders = (n: number) => n.toLocaleString("pt-BR") + (n === 1 ? " pedido" : " pedidos")

function dailyTotal(values: (number | null)[]) {
  if (!values.length || !values.every((v) => v != null)) return null
  return values.reduce((sum, value) => sum + Math.round(value * 100), 0) / 100
}

function scale(values: (number | null)[]) {
  const peak = Math.max(1, ...values.map((v) => Math.abs(v ?? 0)))
  const step = 10 ** Math.floor(Math.log10(peak))
  const bound = (Math.ceil((peak / step) * 2) * step) / 2
  const low = values.some((v) => v != null && v < 0) ? -bound : 0
  const high = low === 0 || values.some((v) => v != null && v > 0) ? bound : 0
  return {
    ticks: [high, (high + low) / 2, low],
    position: (v: number) => ((high - v) / (high - low)) * 100 + "%",
    height: (v: number) => (Math.abs(v) / (high - low)) * 100 + "%",
  }
}

export function RevenueChart({ statement, month }: { statement: SalesStatement; month: string }) {
  const [metric, setMetric] = useState<Metric>("gross")
  const [selected, select] = useState<number | null>(null)
  const days = statement.chartDays
  // Keep a single basis across the entire series. Monthly entries have no daily allocation.
  const partialCosts = days.some((d) => d.cost == null)
  const field = metric === "cost" && partialCosts ? "charges" : metric
  const values = days.map((d) => d[field])
  const pending = values.filter((v) => v == null).length
  const amount =
    field === "profit" ? statement.profit : field === "cost" ? statement.total : dailyTotal(values)
  const count = days.reduce((sum, day) => sum + (day.completed ?? 0), 0)
  const label = field === "charges" ? "Tarifas e frete" : metrics[metric]
  const day = selected == null ? undefined : days[selected]
  const detail =
    day &&
    [
      shortDate(day),
      field === "charges" && label,
      money(day[field]),
      day.completed != null && orders(day.completed),
    ]
      .filter(Boolean)
      .join(" · ")
  const axis = scale(values)
  const active = days.filter((d) => d.active)
  let empty = ""
  if (!days.length || days.every((d) => d.completed == null)) {
    empty = "Aguardando a confirmação das entregas do período."
  } else if (!active.length) {
    empty = "Nenhum pedido entregue neste mês."
  } else if (active.every((d) => d[field] == null)) {
    empty =
      field === "profit" && partialCosts
        ? "Faltam custos diários. Os lançamentos mensais não são distribuídos entre os dias."
        : "Os valores diários ainda não estão disponíveis."
  }

  function selectDay(event: PointerEvent<HTMLInputElement>) {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    if (!width) return
    const index = Math.floor(((event.clientX - left) * days.length) / width)
    select(Math.min(days.length - 1, Math.max(0, index)))
  }

  return (
    <section
      className="hr-sales bc-revenue-chart"
      aria-label={"Evolução diária de " + period.format(new Date(month + "-01"))}
      data-metric={metric}
    >
      <div className="hr-row">
        <h2>Evolução diária</h2>
        <div className="hr-switch" role="group" aria-label="Indicador diário">
          {(Object.keys(metrics) as Metric[]).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={metric === key}
              onClick={() => {
                setMetric(key)
                select(null)
              }}
            >
              {metrics[key]}
            </button>
          ))}
        </div>
      </div>
      <div className="hr-amount" aria-live="polite">
        <strong data-negative={amount != null && amount < 0}>
          {amount == null ? "Em apuração" : money(amount)}
        </strong>
        {field === "charges" ? (
          <span>Apenas tarifas e frete</span>
        ) : field === "gross" ? (
          days.length > 0 &&
          days.every((d) => d.completed != null) && (
            <span>
              {orders(count)} {count === 1 ? "entregue" : "entregues"}
            </span>
          )
        ) : (
          <span>{label} do mês</span>
        )}
        {!empty && pending > 0 && (
          <span className="rc-pending">
            {pending === 1 ? "1 dia pendente" : pending + " dias pendentes"}
          </span>
        )}
      </div>
      {empty ? (
        <p className="hr-blank">{empty}</p>
      ) : (
        <div className="hr-chart">
          {axis.ticks.map((tick) => (
            <div
              className="hr-line"
              key={tick}
              style={{ top: axis.position(tick) }}
              data-zero={tick === 0}
              aria-hidden
            >
              <span>{compact.format(tick)}</span>
            </div>
          ))}
          <div
            className="hr-bars"
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse" && !e.currentTarget.matches(":focus-within"))
                select(null)
            }}
          >
            {days.map((d, i) => {
              const value = values[i]
              return (
                <div key={d.date} data-selected={selected === i} aria-hidden>
                  {value == null ? (
                    <b style={{ top: axis.position(0) }} />
                  ) : (
                    <i
                      data-negative={value < 0}
                      style={{ top: axis.position(Math.max(0, value)), height: axis.height(value) }}
                    />
                  )}
                  {(i === 0 ||
                    i === days.length - 1 ||
                    ((i + 1) % 5 === 0 && days.length - 1 - i >= 3 && days.length > 12)) && (
                    <small>{d.date.slice(-2)}</small>
                  )}
                </div>
              )
            })}
            <input
              type="range"
              style={{ "--day-width": 100 / days.length + "%" } as CSSProperties}
              min={0}
              max={days.length - 1}
              value={selected ?? days.length - 1}
              aria-label={label + " por data de criação do pedido"}
              aria-valuetext={detail || "Escolha um dia"}
              onFocus={() => select((current) => current ?? days.length - 1)}
              onBlur={() => select(null)}
              onChange={(event) => select(Number(event.currentTarget.value))}
              onPointerDown={selectDay}
              onPointerMove={(event) => {
                if (event.pointerType === "mouse") selectDay(event)
              }}
            />
            {detail && <output>{detail}</output>}
          </div>
        </div>
      )}
      {days.length > 0 && (
        <details>
          <summary className="hr-row hr-bottom">
            <span>Por data de criação do pedido</span>
            <b>
              Ver apuração diária <ChevronDown size={15} aria-hidden />
            </b>
          </summary>
          <div className="bc-table-wrap" tabIndex={0} role="region" aria-label="Apuração diária">
            <table className="bc-table">
              <thead>
                <tr>
                  <th>Dia</th>
                  <th>Receita</th>
                  {partialCosts && <th>Tarifas e frete</th>}
                  <th>Custos</th>
                  <th>Resultado</th>
                  <th>Margem diária</th>
                </tr>
              </thead>
              <tbody>
                {days.map((d) => (
                  <tr key={d.date}>
                    <th scope="row">{shortDate(d)}</th>
                    <td>{money(d.gross)}</td>
                    {partialCosts && <td>{money(d.charges)}</td>}
                    <td>{money(d.cost)}</td>
                    <td data-negative={d.profit != null && d.profit < 0}>{money(d.profit)}</td>
                    <td>
                      {d.profit != null && d.gross ? percent.format(d.profit / d.gross) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  )
}
