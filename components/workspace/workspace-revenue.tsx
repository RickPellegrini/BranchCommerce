"use client"
import { Fragment, useEffect, useState } from "react"
import Link from "next/link"
import {
  RefreshCw,
  TrendingUp,
  ShoppingBag,
  Package,
  Receipt,
  ChevronDown,
  ChevronRight,
} from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import { normalizeItemId } from "@/lib/mercadolivre/item-images"
import { OrderProduct, ProductCell, useProductImages } from "./product-image"
import { Button, Input, Section } from "./primitives"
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
  const [filter, setFilter] = useState("")
  const [page, setPage] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [rankingMode, setRankingMode] = useState<"units" | "abc">("units")
  useEffect(() => {
    const controller = new AbortController()
    fetch(
      `/api/ml/workspace-sales-summary?organizationId=${encodeURIComponent(organizationId)}&month=${encodeURIComponent(month)}&detail=${!home}`,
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
  }, [organizationId, month, attempt, home])
  const summary = data?.month === month ? data : null
  const sales =
    summary?.recent.filter((r) =>
      `${r.title} ${r.items.map((x) => x.item.seller_sku ?? "").join(" ")}`
        .toLowerCase()
        .includes(filter.toLowerCase()),
    ) ?? []
  const images = useProductImages(organizationId, [
    ...sales.slice(page * 20, page * 20 + 20).flatMap((r) => r.items?.map((x) => x.item.id) ?? []),
    ...((rankingMode === "abc" ? summary?.abc : summary?.ranking)
      ?.slice(0, home ? 1 : 10)
      .map((r) => r.id) ?? []),
  ])
  const max = Math.max(0, ...(summary?.days.map((d) => d.amount) ?? []))
  const stats = [
    {
      title: "Faturamento bruto",
      value: money(summary?.gross),
      tone: "text-emerald-700 dark:text-emerald-400",
      icon: TrendingUp,
    },
    {
      title: "Pedidos pagos",
      value: summary?.paid?.toLocaleString("pt-BR") ?? "Indisponível",
      tone: "text-violet-700 dark:text-violet-400",
      icon: ShoppingBag,
    },
    {
      title: "Unidades vendidas",
      value: summary?.units?.toLocaleString("pt-BR") ?? "Indisponível",
      tone: "text-amber-700 dark:text-amber-400",
      icon: Package,
    },
    {
      title: "Ticket médio",
      value: money(summary?.average),
      tone: "text-teal-700 dark:text-teal-400",
      icon: Receipt,
    },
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
            {stats.map((stat, index) => (
              <div
                key={stat.title}
                className={`bc-kpi tone-${["green", "teal", "purple", "amber"][index]}`}
              >
                <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                  {stat.title}
                  <span className="bc-kpi-icon">
                    <stat.icon size={19} />
                  </span>
                </div>
                <strong className="mt-3 block tabular-nums">{stat.value}</strong>
              </div>
            ))}
          </div>
          {!home && (
            <div className="bc-row bc-between rounded-xl border bg-background p-4">
              <div>
                <strong>Tarifas de venda dos itens</strong>
                <p className="bc-subtle">
                  Comissão unitária × quantidade, informada pelo Mercado Livre.
                </p>
              </div>
              <strong className="text-lg tabular-nums">{money(summary.fees)}</strong>
            </div>
          )}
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
          {summary.days.length > 0 && (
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
          {summary.ranking.length > 0 && (
            <div className="rounded-xl border bg-background p-4">
              <div className="bc-row bc-between">
                <h3 className="font-semibold">
                  {home ? "Produto destaque" : "Ranking de produtos"}
                </h3>
                {!home && (
                  <div className="bc-row">
                    <Button
                      size="sm"
                      variant={rankingMode === "units" ? "default" : "outline"}
                      onClick={() => setRankingMode("units")}
                    >
                      Unidades
                    </Button>
                    <Button
                      size="sm"
                      variant={rankingMode === "abc" ? "default" : "outline"}
                      onClick={() => setRankingMode("abc")}
                    >
                      Curva ABC
                    </Button>
                  </div>
                )}
              </div>
              {rankingMode === "abc" && !home ? (
                <div className="bc-table-wrap mt-4">
                  <p className="bc-subtle">
                    Classes por receita dos produtos: A até 80%, B até 95%, C restante.
                    Classificação considera o período completo.
                  </p>
                  {summary.abc.length === 0 ? (
                    <p className="bc-alert">
                      Valores unitários completos não disponíveis para classificar os produtos.
                    </p>
                  ) : (
                    <table className="bc-table">
                      <thead>
                        <tr>
                          <th>Produto / SKU</th>
                          <th>Classe</th>
                          <th>Unidades</th>
                          <th>Receita dos itens</th>
                          <th>Participação</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary.abc.slice(0, 10).map((r) => (
                          <tr key={r.id}>
                            <td>
                              <ProductCell
                                title={r.title}
                                src={images[normalizeItemId(r.id) ?? ""]}
                              />
                              {r.sku && <span className="bc-subtle">{r.sku}</span>}
                            </td>
                            <td>
                              <span
                                className={`bc-tag ${r.group === "A" ? "good" : r.group === "B" ? "warn" : ""}`}
                              >
                                {r.group}
                              </span>
                            </td>
                            <td>{r.units}</td>
                            <td>{money(r.revenue)}</td>
                            <td>{r.share.toFixed(1)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              ) : (
                <div className="mt-3 space-y-3">
                  {summary.ranking.slice(0, home ? 1 : 10).map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-4 border-b pb-2 text-sm"
                    >
                      <ProductCell title={r.title} src={images[normalizeItemId(r.id) ?? ""]} />
                      <strong className="shrink-0">{r.units} un.</strong>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {!home && summary.recent.length > 0 && (
            <div className="bc-table-wrap">
              <h3 className="mb-3 font-semibold">Vendas pagas do período</h3>
              <div className="bc-row mb-3">
                <Input
                  value={filter}
                  onChange={(e) => {
                    setFilter(e.target.value)
                    setPage(0)
                  }}
                  placeholder="Buscar produto ou SKU"
                  aria-label="Buscar vendas"
                />
                <span className="bc-subtle">{sales.length} pedidos encontrados</span>
              </div>
              <table className="bc-table">
                <thead>
                  <tr>
                    <th aria-label="Detalhar venda" />
                    <th>Produto</th>
                    <th>Data</th>
                    <th>Tarifa</th>
                    <th>Valor bruto</th>
                  </tr>
                </thead>
                <tbody>
                  {sales.slice(page * 20, page * 20 + 20).map((r) => (
                    <Fragment key={r.id}>
                      <tr>
                        <td>
                          <Button
                            size="sm"
                            variant="outline"
                            aria-label="Detalhes da venda"
                            aria-expanded={expanded === r.id}
                            onClick={() => setExpanded(expanded === r.id ? null : r.id)}
                          >
                            {expanded === r.id ? (
                              <ChevronDown size={16} />
                            ) : (
                              <ChevronRight size={16} />
                            )}
                          </Button>
                        </td>
                        <td>
                          <OrderProduct items={r.items} images={images} />
                        </td>
                        <td>
                          {new Date(r.date).toLocaleDateString("pt-BR", {
                            timeZone: "America/Sao_Paulo",
                          })}
                        </td>
                        <td>{money(r.fee)}</td>
                        <td>
                          {r.currency === "BRL"
                            ? money(r.amount)
                            : r.amount == null
                              ? "Indisponível"
                              : `${r.currency ?? ""} ${r.amount}`}
                        </td>
                      </tr>
                      {expanded === r.id && (
                        <tr>
                          <td colSpan={5}>
                            <div className="rounded-xl border bg-background p-4 space-y-4">
                              <div className="bc-row bc-between">
                                <strong>Itens da venda</strong>
                                <span className="bc-tag good">Pago</span>
                              </div>
                              {r.items.map((line, i) => (
                                <div key={i} className="bc-row bc-between border-b pb-3">
                                  <div>
                                    <ProductCell
                                      title={line.item.title ?? "Produto"}
                                      src={images[normalizeItemId(line.item.id) ?? ""]}
                                    />
                                    {line.item.seller_sku && (
                                      <p className="bc-subtle">SKU: {line.item.seller_sku}</p>
                                    )}
                                  </div>
                                  <div className="text-right">
                                    <p>
                                      {line.quantity ?? "—"} un. ×{" "}
                                      {r.currency === "BRL"
                                        ? money(line.unit_price)
                                        : "Indisponível"}
                                    </p>
                                    <p className="bc-subtle">
                                      Tarifa unitária:{" "}
                                      {r.currency === "BRL" ? money(line.sale_fee) : "Indisponível"}
                                    </p>
                                  </div>
                                </div>
                              ))}
                              <div className="grid gap-3 sm:grid-cols-3">
                                <div className="bc-kpi tone-green">
                                  <p className="bc-subtle">Valor do pedido</p>
                                  <strong>
                                    {r.currency === "BRL" ? money(r.amount) : "Indisponível"}
                                  </strong>
                                </div>
                                <div className="bc-kpi tone-amber">
                                  <p className="bc-subtle">Tarifas dos itens</p>
                                  <strong>{money(r.fee)}</strong>
                                </div>
                                <div className="bc-kpi tone-teal">
                                  <p className="bc-subtle">Frete, custo e lucro líquido</p>
                                  <strong className="!text-sm">Sem conciliação</strong>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
              <div className="bc-row bc-between mt-4">
                <Button
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Anterior
                </Button>
                <Button
                  variant="outline"
                  disabled={(page + 1) * 20 >= sales.length}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Próxima
                </Button>
              </div>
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
