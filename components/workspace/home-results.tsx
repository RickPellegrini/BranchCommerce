"use client"

import { useState, type ReactNode, type CSSProperties } from "react"
import Link from "next/link"
import {
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  CircleAlert,
  PackageCheck,
  RefreshCw,
  ReceiptText,
  TrendingUp,
  Percent,
  ShoppingBag,
} from "lucide-react"
import type { SalesStatement } from "@/lib/finance/dre-statement"
import { formatCurrency } from "@/lib/finance/calculations"
import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import { settingsHref } from "@/lib/tenant/navigation"
import { useBusinessDay } from "./payable-notice"
import "./home-results.css"

const clock = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Sao_Paulo",
})
const monthName = new Intl.DateTimeFormat("pt-BR", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
})
const shortValue = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 })
const money = (v: number | null) => (v == null ? "—" : formatCurrency(v))

function SalesChart({ summary, today }: { summary: WorkspaceSalesSummary; today: string }) {
  const [paid, setPaid] = useState(true)
  const [selected, select] = useState<number | null>(null)
  const { financial } = summary
  const amount = paid ? summary.gross : financial.gross
  const count = paid ? summary.paid : financial.completed
  const days = (
    paid
      ? summary.days.map((d) => ({ date: d.date, value: d.amount, orders: d.orders }))
      : financial.days.map((d) => ({ date: d.date, value: d.gross, orders: d.completed }))
  ).filter((d) => d.date <= today)
  const day = selected != null ? days[selected] : undefined
  const highest = Math.max(1, ...days.map((d) => d.value ?? 0))
  const step = 10 ** Math.floor(Math.log10(highest))
  const ceiling = (Math.ceil((highest / step) * 2) * step) / 2
  const detail = day
    ? day.date.slice(-2) +
      "/" +
      day.date.slice(5, 7) +
      " · " +
      money(day.value) +
      " · " +
      day.orders +
      (day.orders === 1 ? " pedido" : " pedidos")
    : ""
  return (
    <section className="hr-sales" aria-label="Vendas do mês">
      <div className="hr-row">
        <h2>Vendas do mês</h2>
        <div className="hr-switch" role="group" aria-label="Base das vendas">
          {[true, false].map((p) => (
            <button
              type="button"
              key={String(p)}
              aria-pressed={paid === p}
              onClick={() => {
                setPaid(p)
                select(null)
              }}
            >
              {p ? "Pagos" : "Entregues"}
            </button>
          ))}
        </div>
      </div>
      <div className="hr-amount">
        <strong>{money(amount)}</strong>
        {count != null && (
          <span>
            {count.toLocaleString("pt-BR")} {count === 1 ? "pedido" : "pedidos"}
          </span>
        )}
      </div>
      {amount == null || !days.length || days.some((d) => d.value == null) ? (
        <p className="hr-blank">Ainda faltam dados para mostrar as vendas deste período.</p>
      ) : !count ? (
        <p className="hr-blank">Nenhum pedido {paid ? "pago" : "entregue"} neste mês.</p>
      ) : (
        <div className="hr-chart">
          {[1, 0.5, 0].map((t) => (
            <div className="hr-line" key={t} style={{ top: (1 - t) * 100 + "%" }}>
              <span>{shortValue.format(ceiling * t)}</span>
            </div>
          ))}
          <div
            className="hr-bars"
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse" && !e.currentTarget.matches(":focus-within"))
                select(null)
            }}
          >
            {days.map((d, i) => (
              <div key={d.date} data-selected={selected === i}>
                <i style={{ height: ((d.value ?? 0) / ceiling) * 100 + "%" }} />
                {(i === 0 ||
                  i === days.length - 1 ||
                  ((i + 1) % 5 === 0 && days.length - 1 - i >= 3 && days.length > 12)) && (
                  <small>{d.date.slice(-2)}</small>
                )}
              </div>
            ))}
            <input
              type="range"
              style={{ "--day-width": `${100 / days.length}%` } as CSSProperties}
              min={0}
              max={days.length - 1}
              value={selected ?? days.length - 1}
              aria-label="Vendas por dia de criação do pedido"
              aria-valuetext={detail || "Escolha um dia"}
              onFocus={() => select(selected ?? days.length - 1)}
              onBlur={() => select(null)}
              onChange={(e) => select(Number(e.currentTarget.value))}
              onPointerMove={(e) => {
                if (e.pointerType !== "mouse") return
                const bounds = e.currentTarget.getBoundingClientRect()
                select(
                  Math.max(
                    0,
                    Math.min(
                      days.length - 1,
                      Math.floor(((e.clientX - bounds.left) * days.length) / bounds.width),
                    ),
                  ),
                )
              }}
            />
            {day && <output>{detail}</output>}
          </div>
        </div>
      )}
      <div className="hr-row hr-bottom">
        <span>
          {summary.outcomes &&
          summary.complete &&
          financial.complete &&
          summary.outcomes.pendingOrders > 0
            ? summary.outcomes.pendingOrders + " aguardando entrega"
            : "Por data de criação do pedido"}
        </span>
        <Link href={"/financeiro?month=" + summary.month}>
          Ver pedidos <ArrowUpRight size={15} aria-hidden />
        </Link>
      </div>
      {!!summary.outcomes?.losses.length && (
        <details className="hr-loss">
          <summary>
            <span>
              {summary.outcomes.losses.length === 1
                ? "1 anúncio com prejuízo"
                : summary.outcomes.losses.length + " anúncios com prejuízo"}
            </span>
            <ChevronDown size={15} aria-hidden />
          </summary>
          {summary.outcomes.losses.map((r) => (
            <div className="hr-row" key={r.id}>
              <span>
                {r.title} · {r.id}
              </span>
              <b>{money(r.profit)}</b>
            </div>
          ))}
          <p>
            Entregas com custos completos e sem rateio entre produtos, antes das demais despesas.
          </p>
        </details>
      )}
    </section>
  )
}

function OrderHighlights({ summary }: { summary: WorkspaceSalesSummary }) {
  const { outcomes } = summary
  if (!outcomes) return null
  const count = outcomes.pendingOrders
  const losses = outcomes.losses.length
  return (
    <>
      {count > 0 && (
        <details className="hr-review rv-pending">
          <summary>
            <ShoppingBag aria-hidden size={15} />
            {count} aguardando entrega <ChevronDown aria-hidden size={15} />
          </summary>
          <p>
            Essas vendas entram no resultado após a entrega.
            {outcomes.pending != null &&
              " Resultado estimado de " + money(outcomes.pending) + " antes das demais despesas."}
          </p>
        </details>
      )}
      {losses > 0 && (
        <details className="hr-review rv-losses">
          <summary>
            <CircleAlert aria-hidden size={15} />
            {losses === 1 ? "1 anúncio com prejuízo" : losses + " anúncios com prejuízo"}{" "}
            <ChevronDown aria-hidden size={15} />
          </summary>
          {outcomes.losses.map((row) => (
            <div className="hr-row" key={row.id}>
              <span>
                {row.title} · {row.id}
              </span>
              <b>{money(row.profit)}</b>
            </div>
          ))}
          <p>
            Somente entregas com custos completos, sem rateio entre produtos e antes das demais
            despesas.
          </p>
        </details>
      )}
    </>
  )
}

type Props = {
  summary: WorkspaceSalesSummary | null
  statement: SalesStatement
  month: string
  refresh: () => void
  onMonthChange?: (date: string) => void
  error: string
  canConfigure: boolean
  finance?: boolean
  children: ReactNode
}
export function ResultsOverview({
  finance = false,
  summary,
  statement,
  month,
  refresh,
  onMonthChange,
  error,
  canConfigure,
  children,
}: Props) {
  const today = useBusinessDay()
  const loading = !summary && !error
  const result = statement.beforeCredit ?? statement
  const waitingForDas = !!summary?.das && summary.das.guideCents == null
  const partial = result.total == null
  const cost =
    partial && statement.breakdown.some((r) => r.value != null) ? statement.known : result.total
  const { financial, productCosts } = summary ?? {}
  const missing = productCosts ? productCosts.delivered - productCosts.covered : 0
  const prompt = statement.beforeCredit
    ? "Frete a confirmar"
    : !financial?.complete || !summary?.monetaryComplete
      ? "Vendas em conferência"
      : missing > 0
        ? missing === 1
          ? "1 pedido sem custo"
          : missing + " pedidos sem custo"
        : statement.conflicts.length
          ? "Custos divergentes"
          : "Custos a conferir"
  const stats = [
    {
      label: statement.beforeCredit || waitingForDas ? "Resultado parcial" : "Resultado",
      value: result.profit == null ? "Em apuração" : money(result.profit),
      icon: TrendingUp,
    },
    {
      label: "Margem",
      value:
        result.margin == null
          ? "—"
          : result.margin.toLocaleString("pt-BR", {
              maximumFractionDigits: 1,
              minimumFractionDigits: 1,
            }) + "%",
      icon: Percent,
    },
    { label: "Receita entregue", value: money(financial?.gross ?? null), icon: ShoppingBag },
    { label: partial ? "Custos parciais" : "Custos", value: money(cost), icon: ReceiptText },
  ]
  const controls = (
    <div className="hr-controls">
      {summary && <small>Atualizado às {clock.format(new Date(summary.fetchedAt))}</small>}
      <button
        type="button"
        disabled={loading}
        aria-label="Atualizar vendas"
        title="Atualizar vendas"
        onClick={refresh}
      >
        <RefreshCw size={16} aria-hidden />
      </button>
      <label>
        <CalendarDays size={16} aria-hidden />
        {monthName.format(new Date(month + "-01T00:00:00Z")).replace(" de ", " ")}
        <ChevronDown size={15} aria-hidden />
        <input
          aria-label="Período"
          type="month"
          value={month}
          min="2000-01"
          max={today.slice(0, 7)}
          onChange={(e) => {
            if (e.target.value && e.target.validity.valid) onMonthChange?.(e.target.value)
          }}
        />
      </label>
    </div>
  )
  return (
    <>
      {finance ? (
        controls
      ) : (
        <header className="hr-head hr-row">
          <h1>Visão geral</h1>
          {controls}
        </header>
      )}
      {error ? (
        <div className="hr-unavailable">
          <strong>Vendas indisponíveis</strong>
          <p role="alert">{error}</p>
          {finance && (
            <Link className="mr-4" href="/mercado-livre?tab=listings">
              Configurar custos em Anúncios
            </Link>
          )}
          {canConfigure && <Link href={settingsHref("integracao")}>Ver integração</Link>}
        </div>
      ) : (
        <section className="bc-home-result" aria-label="Resultados do mês" aria-busy={loading}>
          <div className="hr-stats">
            {stats.map(({ label, value, icon: Icon }, index) => (
              <div key={index} className="hr-stat">
                <div>
                  <Icon size={16} aria-hidden />
                  {label}
                </div>
                <strong data-negative={index <= 1 && (result.profit ?? 0) < 0}>
                  {loading ? "—" : value}
                </strong>
              </div>
            ))}
          </div>
          {loading ? (
            <p role="status" className="hr-status">
              Consultando vendas do período…
            </p>
          ) : (
            <div className="hr-status">
              <span>
                <PackageCheck size={16} aria-hidden />
                {financial?.completed == null
                  ? "Entregas em conferência"
                  : financial.completed === 1
                    ? "1 pedido entregue"
                    : financial.completed + " pedidos entregues"}
              </span>
              {waitingForDas && <span>Aguardando guia do DAS</span>}
              {finance && summary && <OrderHighlights summary={summary} />}
              {statement.profit == null ? (
                <details className="hr-review">
                  <summary>
                    <CircleAlert size={15} aria-hidden />
                    {prompt} <ChevronDown size={15} aria-hidden />
                  </summary>
                  {children}
                </details>
              ) : (
                <span className="sr-only">
                  {waitingForDas ? "Resultado parcial" : "Resultado apurado"}
                </span>
              )}
              <Link href={"/financeiro?tab=dre&month=" + month}>
                Ver DRE <ArrowUpRight size={15} aria-hidden />
              </Link>
            </div>
          )}
        </section>
      )}
      {!finance &&
        !error &&
        (summary ? (
          <SalesChart summary={summary} today={today} />
        ) : (
          <div className="hr-sales hr-loading" aria-hidden />
        ))}
    </>
  )
}
