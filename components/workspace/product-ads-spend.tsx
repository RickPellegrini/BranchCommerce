"use client"

import { useState } from "react"
import { Megaphone } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import { formatCurrency } from "@/lib/finance/calculations"
import { brDate } from "@/lib/finance/payment-calendar"
import { Button } from "./primitives"

type Scope = { organizationId: Id<"organizations">; month: string }
type Report = Scope & {
  from: string
  to: string
  cost: number
  clicks: number | null
  revenue: number | null
}

export function ProductAdsSpend(props: Scope) {
  return <SpendLookup key={props.organizationId + "/" + props.month} {...props} />
}

function SpendLookup({ organizationId, month }: Scope) {
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState("")
  const unavailable = "Não foi possível conferir o investimento. Tente novamente."
  async function check() {
    setBusy(true)
    setReport(null)
    setError("")
    try {
      const query = new URLSearchParams({ organizationId, month })
      const response = await fetch("/api/ml/workspace-ads?" + query, { cache: "no-store" })
      const json = await response.json()
      if (!response.ok || !json.ok) {
        setError(typeof json.error === "string" ? json.error : unavailable)
        return
      }
      const data = json.data as Report
      if (
        data?.organizationId !== organizationId ||
        data.month !== month ||
        data.from !== month + "-01" ||
        !data.to?.startsWith(month + "-") ||
        data.to < data.from ||
        !Number.isFinite(data.cost) ||
        data.cost < 0
      ) {
        setError(unavailable)
        return
      }
      setReport(data)
    } catch {
      setError(unavailable)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-3 border-t border-[var(--bc-line)] pt-3 text-sm">
      <div className="bc-row bc-between">
        <div>
          <h3 className="font-semibold">Product Ads</h3>
          <p className="bc-subtle">Confira o investimento do mês antes de registrar as despesas.</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={check} disabled={busy}>
          <Megaphone size={15} aria-hidden />
          {busy ? "Consultando…" : "Consultar Mercado Ads"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-2">
          {error}
        </p>
      )}
      {report && (
        <div role="status" className="mt-3 space-y-1 rounded-lg bg-[var(--bc-soft)] p-3">
          <p>
            De {brDate(report.from)} a {brDate(report.to)} ·{" "}
            <strong>Investimento de {formatCurrency(report.cost)}</strong>
          </p>
          <p>
            {[
              report.clicks != null ? report.clicks.toLocaleString("pt-BR") + " cliques" : "",
              report.revenue != null
                ? formatCurrency(report.revenue) + " em receita atribuída"
                : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <p className="bc-subtle">
            A consulta não modifica a DRE. Inclua o investimento em Outras despesas / Ads somente se
            ele ainda não estiver no total. A receita atribuída já faz parte das vendas do Mercado
            Livre.
          </p>
        </div>
      )}
    </div>
  )
}
