"use client"
import { routes, settingsHref } from "@/lib/tenant/navigation"
import { FlexCostNotice } from "./flex-cost-notice"
import { DrePanel } from "./dre-panel"
import { salesStatement, type SalesStatement } from "@/lib/finance/dre-statement"
import { HelpHint } from "./help-hint"
import { Fragment, useEffect, useState } from "react"
import Link from "next/link"
import {
  RefreshCw,
  TrendingUp,
  ShoppingBag,
  Receipt,
  ChevronDown,
  ChevronRight,
  ChartNoAxesCombined,
  ChartPie,
  Trophy,
  CircleCheck,
  CircleAlert,
  Wallet,
} from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import { useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import { SaleCostPanel } from "./sale-cost-panel"
import { ShippingValidation } from "./shipping-validation"
import { normalizeItemId } from "@/lib/mercadolivre/item-images"
import { OrderProduct, ProductCell, useProductImages } from "./product-image"
import { Button, Input } from "./primitives"
import { money } from "./workspace-finance"
import { ShipmentStatus, LogisticsBadge } from "./marketplace-badges"

type RevenueProps = {
  organizationId: Id<"organizations">
  month: string
  home: boolean
  canConfigure: boolean
  dre?: boolean
  showListingCosts?: boolean
}
function RevenueNotice({
  summary,
  statement,
  home,
  canConfigure,
}: {
  summary: WorkspaceSalesSummary
  statement: SalesStatement
  home: boolean
  canConfigure: boolean
}) {
  const { financial, productCosts: coverage, month } = summary
  const { missingCosts, conflicts, profit } = statement
  const gaps = coverage?.missingByListing ?? []
  // One listing can have many variations. An order may contain more than one listing.
  const listings = new Set(gaps.map((item) => item.itemId)).size
  const uncovered = coverage ? coverage.delivered - coverage.covered : 0
  const sync = !summary.complete || !summary.monetaryComplete || !financial.complete
  const pending = profit == null
  if (home && !pending) return null
  const otherCosts = missingCosts
    .map((item) => item.label)
    .filter((label) => !(label === "Mercadorias" && uncovered > 0) && !conflicts.includes(label))
  const link = routes.finance + "?tab=dre&month=" + month + (listings ? "&custos=1" : "")
  return (
    <section
      className="bc-panel flex flex-wrap items-center justify-between gap-3"
      aria-label="Conferência do resultado"
    >
      <div className="min-w-0 flex-1 basis-72 space-y-1" role="status">
        <h2 className="flex items-center gap-2 font-semibold">
          {pending ? (
            <CircleAlert
              aria-hidden
              size={17}
              className="shrink-0 text-amber-700 dark:text-amber-400"
            />
          ) : (
            <CircleCheck aria-hidden size={17} />
          )}
          {pending ? "Resultado em apuração" : "Custos dos produtos"}
        </h2>
        {sync && (
          <p>
            {financial.unknown > 0
              ? financial.unknown === 1
                ? "Falta confirmar o envio de 1 pedido no Mercado Livre."
                : `Falta confirmar o envio de ${financial.unknown} pedidos no Mercado Livre.`
              : "A consulta das vendas está incompleta."}{" "}
            Atualize para conferir os totais.
          </p>
        )}
        {coverage && uncovered > 0 ? (
          <>
            <p className="font-medium">
              {uncovered} de {coverage.delivered} pedidos entregues sem custo de compra confirmado
              {listings > 0 && (listings === 1 ? " · 1 anúncio" : ` · ${listings} anúncios`)}
            </p>
            <p className="bc-subtle">
              Confira a vigência nos anúncios ativos e pausados. Cada venda usa o custo válido na
              data do pedido.
            </p>
          </>
        ) : (
          coverage &&
          !sync &&
          (!home || pending) && (
            <p className="bc-subtle">
              {coverage.covered} de {coverage.delivered} pedidos entregues com custo de compra
              confirmado.
            </p>
          )
        )}
        {!!coverage?.pendingDays?.length && (
          <p>Valide o preço das compras recebidas para atualizar o custo médio.</p>
        )}
        {conflicts.length > 0 && (
          <p>Confira as diferenças entre os totais mensais e diários de {conflicts.join(", ")}.</p>
        )}
        {!sync && otherCosts.length > 0 && (
          <p className="bc-subtle">A conferir · {otherCosts.join(" · ")}</p>
        )}
        {!sync && <FlexCostNotice summary={summary} statement={statement} />}
        {!sync && otherCosts.includes("Outras despesas / Ads") && (
          <p className="bc-subtle">
            Em Custos complementares, informe as despesas do mês. Use zero só se não houve despesas.
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-stretch">
        {(pending || listings > 0) && (
          <Link className="bc-button bc-button-default bc-button-size-sm" href={link}>
            {listings ? "Ver anúncios na DRE" : "Conferir DRE"}{" "}
            <ChevronRight size={15} aria-hidden />
          </Link>
        )}
        {!home && (
          <Link
            className="bc-button bc-button-outline bc-button-size-sm"
            href="/mercado-livre?tab=listings"
          >
            Configurar custos em Anúncios
          </Link>
        )}
        {home && (
          <Link className="bc-button bc-button-outline bc-button-size-sm" href={routes.finance}>
            Abrir financeiro
          </Link>
        )}
        {canConfigure &&
          !sync &&
          (coverage?.packaging == null || coverage.taxes == null || coverage.flex == null) && (
            <Link
              className="bc-button bc-button-outline bc-button-size-sm"
              href={settingsHref("custos")}
            >
              Ver custos padrão
            </Link>
          )}
      </div>
    </section>
  )
}

export function WorkspaceRevenue(props: RevenueProps) {
  return (
    <RevenuePeriod
      key={[props.organizationId, props.month, props.home, props.dre].join("/")}
      {...props}
    />
  )
}
function RevenuePeriod({
  organizationId,
  month,
  home,
  canConfigure,
  dre = false,
  showListingCosts,
}: RevenueProps) {
  const saveCredit = useMutation(api.finance.saveFlexCredit)
  const [creditStatus, setCreditStatus] = useState("")
  const [data, setData] = useState<WorkspaceSalesSummary | null>(null)
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [costReceipt, setCostReceipt] = useState("")
  const [filter, setFilter] = useState("")
  const [page, setPage] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [view, setView] = useState<"sales" | "ranking">("sales")
  const [rankingMode, setRankingMode] = useState<"units" | "abc">("units")
  useEffect(() => {
    const controller = new AbortController()
    fetch(
      `/api/ml/workspace-sales-summary?organizationId=${encodeURIComponent(organizationId)}&month=${encodeURIComponent(month)}&detail=${!home && !dre}`,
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
        if (!controller.signal.aborted) {
          setError("")
          setData(json.data)
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : "Não foi possível consultar as vendas.")
      })
    return () => controller.abort()
  }, [organizationId, month, attempt, home, dre])
  const summary =
    data?.month === month && data.organizationId === organizationId && !error ? data : null
  const sales =
    summary?.recent.filter((r) =>
      `${r.title} ${r.items.map((x) => x.item.seller_sku ?? "").join(" ")}`
        .toLowerCase()
        .includes(filter.toLowerCase()),
    ) ?? []
  const costs = useQuery(api.finance.getSaleCosts, { organizationId, month })
  const [statusFilter, setStatusFilter] = useState("all")
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const financial = summary?.financial
  const statement = salesStatement(summary, month, costs)
  const { chartDays, breakdown, known, total, profit, margin, beforeCredit } = statement
  const displayedCosts = beforeCredit
    ? breakdown.map((row) =>
        row.value == null
          ? { ...row, value: beforeCredit.logistics, source: "Antes do crédito Flex" }
          : row,
      )
    : breakdown
  const shownMargin = beforeCredit?.margin ?? margin
  const shownProfit = beforeCredit?.profit ?? profit
  const peak = Math.max(
    1,
    ...chartDays.flatMap((d) => [d.cost ?? d.charges ?? 0, Math.abs(d.profit ?? 0)]),
  )
  const day = chartDays.find((d) => d.date === selectedDay)
  const filteredSales = sales.filter(
    (r) =>
      statusFilter === "all" ||
      (statusFilter === "flex-credit"
        ? summary?.flexCreditsAvailable === true &&
          financial?.orders[r.id]?.status === "delivered" &&
          financial.orders[r.id].logisticType === "self_service" &&
          summary.productCosts?.details[r.id]?.credit === null
        : statusFilter === "delivered"
          ? financial?.orders[r.id]?.status === "delivered"
          : financial?.orders[r.id]?.status !== "delivered"),
  )
  const images = useProductImages(
    organizationId,
    dre
      ? []
      : [
          ...filteredSales
            .slice(page * 20, page * 20 + 20)
            .flatMap((r) => r.items?.map((x) => x.item.id) ?? []),
          ...((rankingMode === "abc" ? summary?.abc : summary?.ranking)
            ?.slice(0, home ? 1 : 10)
            .map((r) => r.id) ?? []),
        ],
  )
  const stats = [
    {
      title: beforeCredit ? "Resultado antes do crédito Flex" : "Resultado das vendas",
      value: money(shownProfit),
      icon: TrendingUp,
    },
    {
      title: beforeCredit ? "Margem antes do crédito Flex" : "Margem das vendas",
      value: shownMargin == null ? "Indisponível" : shownMargin.toFixed(1).replace(".", ",") + "%",
      icon: TrendingUp,
    },
    {
      title: beforeCredit
        ? "Custos antes do crédito Flex"
        : total == null
          ? "Custos conhecidos (parcial)"
          : "Custos totais",
      value: breakdown.some((d) => d.value != null)
        ? money(beforeCredit?.total ?? total ?? known)
        : "Indisponível",
      icon: Receipt,
    },
    {
      title: "Pedidos completos",
      value: financial?.completed?.toLocaleString("pt-BR") ?? "Indisponível",
      icon: ShoppingBag,
    },
    ...(!home
      ? [{ title: "Faturamento (entregues)", value: money(financial?.gross), icon: Receipt }]
      : []),
  ]
  if (dre) {
    return error ? (
      <p className="bc-alert error">{error}</p>
    ) : summary && costs ? (
      <div className="bc-stack">
        {costReceipt && (
          <p role="status" className="bc-alert">
            {costReceipt}
          </p>
        )}
        <DrePanel
          onCostsSaved={
            canConfigure
              ? (message) => {
                  setCostReceipt(message)
                  setAttempt((n) => n + 1)
                }
              : undefined
          }
          organizationId={organizationId}
          month={month}
          statement={statement}
          summary={summary}
          showListingCosts={showListingCosts}
        />
        <SaleCostPanel
          productCosts={summary.productCosts}
          organizationId={organizationId}
          month={month}
          costs={costs}
        />
      </div>
    ) : (
      <p>Carregando demonstrativo…</p>
    )
  }
  return (
    <div className="bc-stack">
      <div className="bc-row bc-between">
        <p className="bc-subtle">
          {summary
            ? `Mercado Livre · atualizado ${new Date(summary.fetchedAt).toLocaleString("pt-BR")}`
            : "Mercado Livre"}
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setData(null)
            setPage(0)
            setError("")
            setAttempt((x) => x + 1)
          }}
        >
          <RefreshCw size={15} /> Atualizar
        </Button>
      </div>
      {summary && costs !== undefined && (
        <RevenueNotice
          summary={summary}
          statement={statement}
          home={home}
          canConfigure={canConfigure}
        />
      )}
      {error ? (
        <div className="bc-empty">
          <ShoppingBag size={28} />
          <strong>Vendas indisponíveis</strong>
          <p role="alert">{error}</p>
          {!home && (
            <Link className="bc-button bc-button-outline" href="/mercado-livre?tab=listings">
              Configurar custos em Anúncios
            </Link>
          )}
          {canConfigure ? (
            <Link href={settingsHref("integracao")} className="bc-button bc-button-outline">
              Ver integração
            </Link>
          ) : (
            <p>Peça ao administrador da empresa que confira a integração com o Mercado Livre.</p>
          )}
        </div>
      ) : !summary ? (
        <p className="p-4 bc-subtle">Consultando vendas do período…</p>
      ) : (
        <div className="space-y-5">
          <div className={home ? "bc-home-result" : "bc-revenue-kpis"}>
            {stats.map((stat, index) => (
              <div
                key={stat.title}
                className={`bc-kpi bc-overview-kpi tone-${["green", "teal", "rose", "amber", "purple"][index]}`}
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
          {summary.outcomes &&
            (summary.outcomes.pendingOrders > 0 || summary.outcomes.losses.length > 0) && (
              <section className="bc-panel space-y-3">
                {summary.outcomes.pendingOrders > 0 && (
                  <div>
                    <div className="bc-help-title">
                      <h2 className="font-semibold">
                        Aguardando entrega ({summary.outcomes.pendingOrders})
                      </h2>
                      <HelpHint label="Aguardando entrega">
                        O resultado desses pedidos só entra no realizado após a entrega.
                      </HelpHint>
                    </div>
                    <p>
                      {summary.outcomes.pending == null
                        ? "Estimativa pendente de custos ou sincronização."
                        : "Resultado estimado de " + money(summary.outcomes.pending)}
                    </p>
                    <p className="bc-subtle">
                      Esses pedidos ficam fora do resultado realizado até a entrega.
                    </p>
                  </div>
                )}
                {summary.outcomes.losses.length > 0 && (
                  <details open={!home}>
                    <summary className="cursor-pointer font-semibold text-red-700 dark:text-red-400">
                      Anúncios com prejuízo nas entregas ({summary.outcomes.losses.length})
                    </summary>
                    {summary.outcomes.losses.map((loss) => (
                      <div key={loss.id} className="bc-row bc-between py-2 gap-3">
                        <span className="min-w-0 break-words">
                          {loss.title} · {loss.id}
                        </span>
                        <strong className="shrink-0 text-red-700 dark:text-red-400">
                          {money(loss.profit)}
                        </strong>
                      </div>
                    ))}
                  </details>
                )}
                <p className="bc-subtle">
                  Valores antes de outras despesas. Os alertas consideram anúncios com custos
                  completos e sem rateio entre produtos.
                </p>
              </section>
            )}
          {summary.paid === 0 && (
            <p className="text-sm text-muted-foreground">
              Nenhum pedido pago foi retornado neste mês. Se esperava vendas, confira a conta
              conectada.
            </p>
          )}
          {home ? (
            profit != null && (
              <div className="bc-result-hero bc-row bc-between">
                <div>
                  <h2 className="font-semibold bc-section-heading">
                    <span className="bc-section-icon">
                      <CircleCheck size={17} />
                    </span>
                    Situação da operação
                  </h2>
                  <p className="bc-subtle">
                    Resultado das vendas entregues, com os custos registrados.
                  </p>
                  <p className="bc-subtle mt-2">
                    {summary.paid ?? "—"} pedidos pagos · {financial?.verified ?? "—"} entregas
                    verificadas
                  </p>
                </div>
                <Link href="/financeiro" className="bc-button bc-button-outline">
                  Abrir financeiro <ChevronRight size={16} />
                </Link>
              </div>
            )
          ) : (
            <>
              <div className="bc-overview-grid">
                <section className="bc-panel">
                  <h2 className="font-semibold bc-section-heading">
                    <span className="bc-section-icon">
                      <ChartNoAxesCombined size={17} />
                    </span>
                    Evolução de custos e resultado
                  </h2>
                  <p className="bc-subtle">
                    Por dia de criação do pedido entregue. Verde: resultado positivo; vermelho:
                    prejuízo.
                  </p>
                  <div
                    className="bc-finance-chart"
                    aria-label="Gráfico de custos e resultado diário"
                  >
                    {chartDays.map((d) => (
                      <button
                        type="button"
                        key={d.date}
                        onClick={() => setSelectedDay(d.date)}
                        title={
                          d.date + ": custo " + money(d.cost) + ", resultado " + money(d.profit)
                        }
                        aria-label={d.date + ": " + money(d.profit)}
                      >
                        <div className="bar-pair">
                          <span
                            style={{
                              height: ((d.cost ?? d.charges ?? 0) / peak) * 100 + "%",
                              background: d.cost === null ? "#9aa4a3" : "#b38b47",
                            }}
                          />
                          <span
                            style={{
                              height: (Math.abs(d.profit ?? 0) / peak) * 100 + "%",
                              background: (d.profit ?? 0) < 0 ? "#bc5757" : "#61964c",
                            }}
                          />
                        </div>
                        <small className="bc-subtle">
                          {Number(d.date.slice(8)) % 5 === 1 ? d.date.slice(8) : ""}
                        </small>
                      </button>
                    ))}
                  </div>
                  <p className="bc-subtle mt-3">
                    O cinza indica apenas tarifas + frete conhecidos. Resultado diário exige custos
                    diários registrados.
                  </p>
                  {day && (
                    <div className="bc-row bc-between mt-3">
                      <strong>
                        {day.date.slice(8)}/{day.date.slice(5, 7)}
                      </strong>
                      <span>Custos {money(day.cost)}</span>
                      <span>Resultado {money(day.profit)}</span>
                    </div>
                  )}
                  <details className="mt-4">
                    <summary className="cursor-pointer">Ver apuração diária</summary>
                    <div className="bc-table-wrap">
                      <table className="bc-table">
                        <thead>
                          <tr>
                            <th>Dia</th>
                            <th>Custos</th>
                            <th>Resultado</th>
                            <th>Margem</th>
                          </tr>
                        </thead>
                        <tbody>
                          {chartDays.map((d) => (
                            <tr key={d.date}>
                              <td>
                                {d.date.slice(8)}/{d.date.slice(5, 7)}
                              </td>
                              <td>{money(d.cost)}</td>
                              <td>{money(d.profit)}</td>
                              <td>
                                {d.profit != null && d.gross
                                  ? ((d.profit / d.gross) * 100).toFixed(1).replace(".", ",") + "%"
                                  : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </details>
                </section>
                <section className="bc-panel bc-cost-card">
                  <div className="bc-panel-title">
                    <h2 className="bc-section-heading">
                      <span className="bc-section-icon">
                        <ChartPie size={17} />
                      </span>
                      Composição dos custos
                    </h2>
                    <p>Pedidos pagos e entregues</p>
                  </div>
                  <div className="bc-cost-list">
                    {displayedCosts.map((d) => (
                      <div key={d.label}>
                        <div className="bc-row bc-between">
                          <span>
                            {d.label} <small className="bc-subtle">· {d.source}</small>
                          </span>
                          <strong>{money(d.value)}</strong>
                        </div>
                        {d.value != null && financial?.gross ? (
                          <div className="bc-cost-track">
                            <div
                              style={{
                                width: Math.min(100, (d.value / financial.gross) * 100) + "%",
                                background: d.color,
                              }}
                            />
                          </div>
                        ) : null}
                      </div>
                    ))}
                    <div className="bc-row bc-between">
                      <span>
                        {beforeCredit ? "Subtotal antes do crédito Flex" : "Subtotal conhecido"}
                      </span>
                      <strong>
                        {breakdown.some((d) => d.value != null)
                          ? money(beforeCredit?.total ?? known)
                          : "Indisponível"}
                      </strong>
                    </div>
                    <div className="bc-cost-result">
                      <span>
                        {beforeCredit ? "Resultado antes do crédito Flex" : "Resultado das vendas"}
                      </span>
                      <strong>{money(shownProfit)}</strong>
                      <p className="bc-subtle">
                        Não é conciliação de repasses nem DRE. Inclui somente custos informados e
                        valores confirmados pelo Mercado Livre.
                      </p>
                    </div>
                  </div>
                </section>
              </div>
              <SaleCostPanel
                productCosts={summary.productCosts}
                organizationId={organizationId}
                month={month}
                costs={costs ?? []}
              />
            </>
          )}
          {!home && (
            <ShippingValidation
              key={organizationId + month}
              organizationId={organizationId}
              month={month}
            />
          )}
          {financial && !financial.complete && (
            <p className="bc-alert">
              Não foi possível verificar todos os envios. {financial.verified} entregas confirmadas;
              totais completos não estimados.
            </p>
          )}
          <p className="bc-subtle">
            Pedidos completos = pagos e entregues. Um pedido pode conter várias unidades.{" "}
            {summary.units != null
              ? `Pedidos pagos: ${summary.paid} · Unidades dos pedidos pagos: ${summary.units}.`
              : ""}
          </p>
          {!home && (
            <div className="bc-tabs">
              <button
                type="button"
                aria-pressed={view === "sales"}
                onClick={() => setView("sales")}
              >
                <ShoppingBag size={17} /> Vendas detalhadas
              </button>
              <button
                type="button"
                aria-pressed={view === "ranking"}
                onClick={() => setView("ranking")}
              >
                <TrendingUp size={17} /> Ranking e Curva ABC
              </button>
            </div>
          )}
          {(home || view === "ranking") && (
            <div className="bc-panel">
              <div className="bc-row bc-between">
                <h3 className="font-semibold bc-section-heading">
                  <span className="bc-section-icon">
                    <Trophy size={17} />
                  </span>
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
                            <td>{r.share.toFixed(1).replace(".", ",")}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              ) : (
                <div className="mt-3 space-y-3">
                  {summary.ranking.length === 0 && (
                    <p className="bc-subtle">Nenhum produto vendido no período.</p>
                  )}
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
          {!home && view === "sales" && (
            <div className="bc-panel bc-table-wrap">
              <h3 className="mb-3 font-semibold bc-section-heading">
                <span className="bc-section-icon">
                  <Wallet size={17} />
                </span>
                Detalhamento das vendas
              </h3>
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
                <select
                  aria-label="Situação do envio"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value)
                    setPage(0)
                  }}
                >
                  <option value="all">Todos os pagos</option>
                  <option value="delivered">Completos (entregues)</option>
                  <option value="other">Outros / não verificados</option>
                  <option value="flex-credit">Crédito Flex pendente</option>
                </select>
                <span className="bc-subtle">
                  {filteredSales.length === 1
                    ? "1 pedido encontrado"
                    : filteredSales.length + " pedidos encontrados"}
                </span>
              </div>
              <table className="bc-table">
                <thead>
                  <tr>
                    <th aria-label="Detalhar venda" />
                    <th>Produto</th>
                    <th>Data</th>
                    <th>Entrega</th>
                    <th>Tarifa</th>
                    <th>Frete vendedor</th>
                    <th>Valor bruto</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSales.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center">
                        Nenhuma venda encontrada.
                      </td>
                    </tr>
                  )}
                  {filteredSales.slice(page * 20, page * 20 + 20).map((r) => (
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
                        <td>
                          <div className="grid gap-1">
                            <ShipmentStatus status={financial?.orders[r.id]?.status} />
                            <LogisticsBadge type={financial?.orders[r.id]?.logisticType} />
                          </div>
                        </td>
                        <td>{money(r.fee)}</td>
                        <td>
                          {financial?.orders[r.id]?.shared
                            ? "Compartilhado"
                            : money(financial?.orders[r.id]?.freight)}
                        </td>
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
                          <td colSpan={7}>
                            <div className="rounded-xl border bg-background p-4 space-y-4">
                              <div className="bc-row bc-between">
                                <strong>Itens da venda</strong>
                                <span className="bc-tag good">
                                  {financial?.orders[r.id]?.status === "delivered"
                                    ? "Pago e entregue"
                                    : "Pago"}
                                </span>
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
                                  <p className="bc-subtle">Frete do vendedor</p>
                                  <strong>
                                    {financial?.orders[r.id]?.shared
                                      ? "Compartilhado"
                                      : money(financial?.orders[r.id]?.freight)}
                                  </strong>
                                  <p className="bc-subtle">
                                    Frete total do envio; não duplicado quando compartilhado.
                                  </p>
                                </div>
                              </div>
                              <div className="bc-row bc-between border-t pt-3">
                                <strong>Custo da mercadoria</strong>
                                <strong>
                                  {money(summary.productCosts?.details[r.id]?.merchandise)}
                                </strong>
                              </div>
                              <div className="bc-row bc-between">
                                <span>Embalagem</span>
                                <strong>
                                  {money(summary.productCosts?.details[r.id]?.packaging)}
                                </strong>
                              </div>
                              <div className="bc-row bc-between">
                                <span>Imposto pela alíquota cadastrada</span>
                                <strong>{money(summary.productCosts?.details[r.id]?.taxes)}</strong>
                              </div>
                              <div className="bc-row bc-between">
                                <span>Custo próprio Flex / Turbo</span>
                                <strong>
                                  {financial?.orders[r.id]?.shared
                                    ? "Compartilhado"
                                    : summary.flexCreditsAvailable &&
                                        summary.productCosts?.details[r.id]?.contract != null &&
                                        summary.productCosts.details[r.id].credit == null
                                      ? money(summary.productCosts.details[r.id].contract) +
                                        " antes do crédito"
                                      : money(summary.productCosts?.details[r.id]?.flex)}
                                </strong>
                              </div>
                              {financial?.orders[r.id]?.logisticType === "self_service" &&
                                r.shipmentId &&
                                (summary.flexCreditsAvailable ? (
                                  <form
                                    key={
                                      r.shipmentId +
                                      String(summary.productCosts?.details[r.id]?.credit)
                                    }
                                    className="grid gap-2"
                                    onSubmit={async (e) => {
                                      e.preventDefault()
                                      if (!r.shipmentId) return
                                      const raw = String(
                                        new FormData(e.currentTarget).get("credit") ?? "",
                                      ).trim()
                                      setCreditStatus("Salvando…")
                                      try {
                                        await saveCredit({
                                          organizationId,
                                          shipmentId: r.shipmentId,
                                          credit: raw === "" ? null : Number(raw),
                                        })
                                        setCreditStatus("Crédito atualizado. Recalculando…")
                                        setAttempt((n) => n + 1)
                                        setCreditStatus("")
                                      } catch {
                                        setCreditStatus(
                                          "Não foi possível salvar. Confira o valor e a permissão financeira.",
                                        )
                                      }
                                    }}
                                  >
                                    <label>
                                      Crédito Flex confirmado por envio (R$)
                                      <Input
                                        type="number"
                                        min="0"
                                        max="1000000"
                                        step="0.01"
                                        name="credit"
                                        defaultValue={
                                          summary.productCosts?.details[r.id]?.credit ?? ""
                                        }
                                      />
                                    </label>
                                    <small>
                                      Contrato bruto ·{" "}
                                      {money(summary.productCosts?.details[r.id]?.contract)}.
                                      Informe 0 se não houve crédito. Em branco mantém pendente.
                                      Aplica-se uma vez ao envio inteiro.
                                    </small>
                                    <Button type="submit" size="sm">
                                      Salvar crédito
                                    </Button>
                                    <span role="status">{creditStatus}</span>
                                  </form>
                                ) : (
                                  <p>Consulta de crédito Flex indisponível. Resultado pendente.</p>
                                ))}
                              <div className="bc-row bc-between">
                                <span>Resultado estimado antes de outras despesas</span>
                                <strong>{money(summary.outcomes?.rows[r.id]?.profit)}</strong>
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
                  disabled={(page + 1) * 20 >= filteredSales.length}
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
    </div>
  )
}
