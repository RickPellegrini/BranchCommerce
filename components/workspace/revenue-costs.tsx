"use client"
import { useState } from "react"
import { ChevronDown } from "lucide-react"
import type { SalesStatement } from "@/lib/finance/dre-statement"
import { formatCurrency } from "@/lib/finance/calculations"

const colors = ["#328662", "#7390be", "#bf8844", "#ca7270", "#579b9f", "#9882bd", "#84915b"]

export function RevenueCosts({ statement }: { statement: SalesStatement }) {
  const [sources, setSources] = useState(false)
  const { breakdown, beforeCredit, total, known } = statement
  const rows = breakdown.map((row, i) => ({
    ...row,
    color: colors[i] ?? row.color,
    ...(row.label === "Logística própria Flex / Turbo" && beforeCredit
      ? { value: beforeCredit.logistics, source: "Transportadora · repasse a confirmar" }
      : {}),
  }))
  const subtotal = beforeCredit?.total ?? total ?? known
  const hasAmount = rows.some((row) => row.value != null)
  return (
    <section className="hr-sales rv-costs" aria-label="Composição dos custos">
      <div className="hr-row">
        <h2>Composição dos custos</h2>
        <button
          type="button"
          className="rv-sources"
          aria-expanded={sources}
          onClick={() => setSources(!sources)}
        >
          {sources ? "Ocultar origens" : "Ver origens"} <ChevronDown size={14} aria-hidden />
        </button>
      </div>
      <div className="hr-amount">
        <strong>{hasAmount ? formatCurrency(subtotal) : "Em apuração"}</strong>
        <span>{total == null ? "Parcial" : "Pedidos entregues"}</span>
      </div>
      <div className="rv-strip" aria-hidden>
        {subtotal > 0 &&
          rows.map((row) =>
            row.value != null && row.value > 0 ? (
              <i
                key={row.label}
                style={{ background: row.color, flexGrow: row.value / subtotal }}
              />
            ) : null,
          )}
      </div>
      <dl>
        {rows.map((row) => (
          <div key={row.label}>
            <dt>
              <i style={{ background: row.color }} aria-hidden />
              <span>
                {row.label === "Logística própria Flex / Turbo" ? "Entrega própria" : row.label}
                {sources && <small>{row.source}</small>}
              </span>
            </dt>
            <dd data-pending={row.value == null}>
              {row.value == null ? "A confirmar" : formatCurrency(row.value)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
