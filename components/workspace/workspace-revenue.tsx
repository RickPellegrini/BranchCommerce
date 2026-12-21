"use client"
import { useEffect, useState } from "react"
import Link from "next/link"
import { RefreshCw, TrendingUp, ShoppingBag, Package, Receipt } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import { Button, Section } from "./primitives"
import { money } from "./workspace-finance"

export function WorkspaceRevenue({
  organizationId,
  month,
  home,
}: {
  organizationId: Id<"organizations">
  month: string
  home: boolean
}) {
  const [data, setData] = useState<WorkspaceSalesSummary | null>(null)
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    fetch(
      `/api/ml/workspace-sales-summary?organizationId=${encodeURIComponent(organizationId)}&month=${encodeURIComponent(month)}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const json = await response.json()
        if (
          !response.ok ||
          !json.ok ||
          json.data.organizationId !== organizationId ||
          json.data.month !== month
        )
          throw new Error(json.error ?? "Resposta inválida.")
        if (!controller.signal.aborted) setData(json.data)
      })
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : "Não foi possível consultar as vendas.")
      })
    return () => controller.abort()
  }, [organizationId, month, attempt])
  const summary = data?.month === month ? data : null
  const max = Math.max(0, ...(summary?.days.map((d) => d.amount) ?? []))
  const stats = [
    { title: "Faturamento bruto", value: money(summary?.gross), icon: TrendingUp },
    {
      title: "Pedidos pagos",
      value: summary?.paid?.toLocaleString("pt-BR") ?? "Indisponível",
      icon: ShoppingBag,
    },
    {
      title: "Unidades vendidas",
      value: summary?.units?.toLocaleString("pt-BR") ?? "Indisponível",
      icon: Package,
    },
    { title: "Ticket médio", value: money(summary?.average), icon: Receipt },
  ]
  return (
    <Section
      title="Receita de vendas · Mercado Livre"
      description="Pedidos com status pago, por data de criação no período. Antes de tarifas, fretes e impostos."
    >
      <div className="bc-row bc-between mb-4">
        <p className="bc-subtle">
          {summary
            ? `API Mercado Livre · atualizado ${new Date(summary.fetchedAt).toLocaleString("pt-BR")}`
            : "Fonte: API oficial do Mercado Livre"}
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setData(null)
            setError("")
            setAttempt((x) => x + 1)
          }}
        >
          <RefreshCw size={15} /> Atualizar
        </Button>
      </div>
      {error ? (
        <div className="bc-empty">
          <ShoppingBag size={28} />
          <strong>Vendas indisponíveis</strong>
          <p role="alert">{error}</p>
          <Link href="/organizacoes" className="bc-button bc-button-outline">
            Ver integração
          </Link>
        </div>
      ) : !summary ? (
        <p className="p-4 bc-subtle">Consultando vendas do período…</p>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {stats.map((stat) => (
              <div key={stat.title} className="rounded-xl border bg-background p-4">
                <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                  {stat.title}
                  <stat.icon size={17} />
                </div>
                <p className="mt-3 text-xl font-semibold tabular-nums">{stat.value}</p>
              </div>
            ))}
          </div>
          {(!summary.complete || !summary.monetaryComplete) && (
            <p className="bc-alert" role="status">
              A API retornou dados incompletos ou excedeu o limite de consulta. Os totais
              indisponíveis não foram estimados.
            </p>
          )}
          {summary.paid === 0 && (
            <p className="text-sm text-muted-foreground">
              Nenhum pedido pago foi retornado neste mês. Se esperava vendas, confira a conta
              conectada.
            </p>
          )}
          {!home && summary.days.length > 0 && (
            <div className="rounded-xl border bg-background p-4">
              <h3 className="font-semibold">Faturamento por dia</h3>
              <div
                className="mt-5 flex h-36 items-end gap-1"
                role="img"
                aria-label="Gráfico de faturamento diário; valores disponíveis na lista abaixo"
              >
                {summary.days.map((d) => (
                  <div
                    key={d.date}
                    className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                    title={`${d.date}: ${money(d.amount)} · ${d.orders} pedidos`}
                  >
                    <div
                      className="w-full rounded-t bg-emerald-600"
                      style={{ height: max ? `${(d.amount / max) * 88}%` : 0 }}
                    />
                    <span className="text-[10px] text-muted-foreground">
                      {Number(d.date.slice(-2)) % 5 === 0 || d.date.endsWith("-01")
                        ? d.date.slice(-2)
                        : " "}
                    </span>
                  </div>
                ))}
              </div>
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer text-muted-foreground">
                  Ver valores diários
                </summary>
                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {summary.days.map((d) => (
                    <div className="flex justify-between gap-2 border-b py-1" key={d.date}>
                      <span>{d.date.split("-").reverse().join("/")}</span>
                      <span>{money(d.amount)}</span>
                    </div>
                  ))}
                </div>
              </details>
            </div>
          )}
          {!home && summary.recent.length > 0 && (
            <div className="bc-table-wrap">
              <h3 className="mb-3 font-semibold">Últimas vendas pagas do período</h3>
              <table className="bc-table">
                <thead>
                  <tr>
                    <th>Pedido / Produto</th>
                    <th>Data</th>
                    <th>Valor bruto</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.recent.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.title}</strong>
                        <div className="bc-subtle">#{r.id}</div>
                      </td>
                      <td>
                        {new Date(r.date).toLocaleDateString("pt-BR", {
                          timeZone: "America/Sao_Paulo",
                        })}
                      </td>
                      <td>
                        {r.currency === "BRL"
                          ? money(r.amount)
                          : r.amount == null
                            ? "Indisponível"
                            : `${r.currency ?? ""} ${r.amount}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Link href="/mercado-livre" className="bc-button bc-button-outline">
            Ver pedidos do Mercado Livre
          </Link>
        </div>
      )}
    </Section>
  )
}
