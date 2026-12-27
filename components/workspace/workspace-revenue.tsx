"use client"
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
  Wallet,
  Download,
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
  dre?: boolean
}
export function WorkspaceRevenue(props: RevenueProps) {
  return (
    <RevenuePeriod
      key={[props.organizationId, props.month, props.home, props.dre].join("/")}
      {...props}
    />
  )
}
function RevenuePeriod({ organizationId, month, home, dre = false }: RevenueProps) {
  const saveCredit = useMutation(api.finance.saveFlexCredit)
  const [creditStatus, setCreditStatus] = useState("")
  const [data, setData] = useState<WorkspaceSalesSummary | null>(null)
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [filter, setFilter] = useState("")
  const [page, setPage] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [view, setView] = useState<"sales" | "ranking">("sales")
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
  }, [organizationId, month, attempt, home])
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
  const validDays =
    financial?.days.filter(
      (d) =>
        d.date <=
        new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date()),
    ) ?? []
  const recordedDays = validDays.filter(
    (d) => d.completed !== 0 || costs?.some((c) => c.period === d.date),
  )
  const monthly = costs?.find((c) => c.period === month)
  const manual =
    monthly ??
    (costs &&
    financial?.complete &&
    recordedDays.every((d) => costs.some((c) => c.period === d.date))
      ? {
          merchandise: recordedDays.reduce(
            (n, d) => n + (costs.find((c) => c.period === d.date)?.merchandise ?? 0),
            0,
          ),
          taxes: recordedDays.reduce(
            (n, d) => n + (costs.find((c) => c.period === d.date)?.taxes ?? 0),
            0,
          ),
          other: recordedDays.reduce(
            (n, d) => n + (costs.find((c) => c.period === d.date)?.other ?? 0),
            0,
          ),
        }
      : null)
  const [dreCategories, setDreCategories] = useState<string[]>([])
  const cash = useQuery(
    api.finance.getWorkspaceSummary,
    dre
      ? {
          organizationId,
          startDate: month + "-01",
          endDate:
            month + "-" + new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate(),
        }
      : "skip",
  )
  const autoMerchandise = summary?.productCosts?.total
  const breakdown = [
    {
      label: "Mercadorias",
      value: autoMerchandise ?? manual?.merchandise,
      source: autoMerchandise != null ? "Custos dos produtos" : "Registro manual",
      color: "#b38b47",
    },
    {
      label: "Tarifas Mercado Livre",
      value: financial?.fees,
      source: "Mercado Livre",
      color: "#b76c54",
    },
    {
      label: "Frete do vendedor",
      value: financial?.freight,
      source: "Mercado Livre",
      color: "#668bb1",
    },
    {
      label: "Embalagens",
      value: summary?.productCosts?.packaging,
      source: "Custos cadastrados",
      color: "#b98b70",
    },
    {
      label: "Logística própria Flex / Turbo",
      value: summary?.productCosts?.flex,
      source: "Custos cadastrados",
      color: "#668bb1",
    },
    {
      label: "Impostos",
      value: summary?.productCosts?.taxes ?? manual?.taxes,
      source: summary?.productCosts?.taxes != null ? "Alíquota configurada" : "Registrado",
      color: "#8673a9",
    },
    {
      label: "Outras despesas / Ads",
      value: manual?.other,
      source: "Registrado",
      color: "#7b9290",
    },
  ]
  const known = breakdown.reduce((n, d) => n + (d.value ?? 0), 0)
  const missingCosts = breakdown.filter((d) => d.value == null)
  const total = breakdown.every((d) => d.value != null) ? known : null
  const profit = total != null && financial?.gross != null ? financial.gross - total : null
  const margin = profit != null && financial?.gross ? (profit / financial.gross) * 100 : null
  const chartDays = validDays.map((d) => {
    const input = costs?.find((c) => c.period === d.date)
    const charges = d.fees != null && d.freight != null ? d.fees + d.freight : null
    const auto = summary?.productCosts?.dailyTotals[d.date]
    const values = [
      charges,
      auto?.merchandise ?? input?.merchandise,
      auto?.packaging,
      auto?.flex,
      auto?.taxes ?? input?.taxes,
      input?.other,
    ]
    const cost = values.every((v) => v != null)
      ? values.reduce<number>((a, b) => a + (b ?? 0), 0)
      : d.completed === 0 && !input
        ? 0
        : null
    return { ...d, charges, cost, profit: cost != null && d.gross != null ? d.gross - cost : null }
  })
  const peak = Math.max(
    1,
    ...chartDays.flatMap((d) => [d.cost ?? d.charges ?? 0, Math.abs(d.profit ?? 0)]),
  )
  const day = chartDays.find((d) => d.date === selectedDay)
  const filteredSales = sales.filter(
    (r) =>
      statusFilter === "all" ||
      (statusFilter === "delivered"
        ? financial?.orders[r.id]?.status === "delivered"
        : financial?.orders[r.id]?.status !== "delivered"),
  )
  const images = useProductImages(organizationId, [
    ...filteredSales
      .slice(page * 20, page * 20 + 20)
      .flatMap((r) => r.items?.map((x) => x.item.id) ?? []),
    ...((rankingMode === "abc" ? summary?.abc : summary?.ranking)
      ?.slice(0, home ? 1 : 10)
      .map((r) => r.id) ?? []),
  ])
  const stats = [
    { title: "Resultado das vendas", value: money(profit), icon: TrendingUp },
    {
      title: "Margem das vendas",
      value: margin == null ? "Indisponível" : margin.toFixed(1).replace(".", ",") + "%",
      icon: TrendingUp,
    },
    {
      title: total == null ? "Custos conhecidos (parcial)" : "Custos totais",
      value: breakdown.some((d) => d.value != null) ? money(total ?? known) : "Indisponível",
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
    const lines = [
      { label: "Receita de pedidos entregues", value: financial?.gross, source: "Mercado Livre" },
      ...breakdown.map((x) => ({
        label: x.label,
        value: x.value == null ? null : -x.value,
        source: x.source,
      })),
      {
        label: "Resultado das vendas",
        value: profit,
        source: "Receita menos custos conhecidos, somente quando completos",
      },
      { label: "Margem das vendas (%)", value: margin, source: "Resultado / receita" },
    ]
    const selected = cash?.dreTotals?.filter((c) => dreCategories.includes(c.id)) ?? []
    const operating =
      profit != null && cash?.complete && !cash.categoriesTruncated
        ? profit + selected.reduce((n, c) => n + (c.kind === "income" ? c.amount : -c.amount), 0)
        : null
    const exportLines = [
      ...lines,
      ...selected.map((c) => ({
        label: c.name,
        value: c.kind === "income" ? c.amount : -c.amount,
        source: "Movimentação selecionada",
      })),
      {
        label: "Resultado gerencial com movimentações selecionadas",
        value: operating,
        source: "Exclui transações não selecionadas",
      },
    ]
    const exportCsv = () => {
      const csv = [
        "Período;Descrição;Valor;Origem",
        ...exportLines.map((x) =>
          [
            month,
            '"' +
              (/^[=+@\-]/.test(x.label.trim()) ? "'" : "") +
              x.label.replaceAll('"', '""') +
              '"',
            x.value == null ? "Pendente" : x.value.toFixed(2).replace(".", ","),
            x.source,
          ].join(";"),
        ),
        "Observação;DRE gerencial parcial - não conciliada fiscalmente nem com o repasse do marketplace;;",
      ].join("\r\n")
      const url = URL.createObjectURL(
        new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }),
      )
      const a = document.createElement("a")
      a.href = url
      a.download = "DRE-gerencial-" + month + ".csv"
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
    return (
      <section className="bc-panel bc-stack">
        <div className="bc-row bc-between">
          <div>
            <div className="bc-help-title">
              <h2 className="text-xl font-semibold">DRE gerencial</h2>
              <HelpHint label="DRE gerencial">
                Organiza receitas e despesas do período para acompanhar o resultado gerencial.
                Revise os dados com seu contador.
              </HelpHint>
            </div>
            <p className="bc-subtle">Demonstrativo mensal do resultado das vendas</p>
          </div>
          <Button disabled={!summary} onClick={exportCsv}>
            <Download size={16} /> Exportar CSV
          </Button>
        </div>
        {error ? (
          <p className="bc-alert error">{error}</p>
        ) : !summary ? (
          <p>Carregando demonstrativo…</p>
        ) : (
          <>
            <div className="bc-table-wrap">
              <table className="bc-table">
                <thead>
                  <tr>
                    <th>Conta</th>
                    <th>Origem</th>
                    <th>Valor</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((x, i) => (
                    <tr key={x.label}>
                      <td>
                        <strong>{x.label}</strong>
                      </td>
                      <td className="bc-subtle">{x.source}</td>
                      <td
                        className={
                          i === lines.length - 2
                            ? profit != null && profit < 0
                              ? "bc-value-negative"
                              : "bc-value-positive"
                            : ""
                        }
                      >
                        {x.value == null
                          ? "Pendente"
                          : i === lines.length - 1
                            ? x.value.toFixed(2).replace(".", ",") + "%"
                            : money(x.value)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="bc-alert">
              {profit == null
                ? "Apuração pendente. Existem informações de custo ou vendas não confirmadas. "
                : ""}
              Relatório gerencial para revisão do contador, sem conciliação dos repasses,
              devoluções, despesas gerais e tributos que não foram registrados. As movimentações de
              caixa não são somadas para evitar duplicidade.
            </p>
            <div className="bc-panel bc-stack">
              <h3 className="font-semibold">Movimentações complementares</h3>
              <p className="bc-subtle">
                Selecione apenas categorias de receitas e despesas que não foram contabilizadas
                acima. Não inclua aportes, retiradas, repasses ou mercadorias já registradas.
              </p>
              {cash?.hasPaidCredit && (
                <p role="status" className="bc-alert">
                  Há parcelas de cartão pagas no caixa. Para evitar duplicidade, escolha apenas uma
                  das categorias se a fatura incluir as mesmas compras.
                </p>
              )}
              {cash?.complete ? (
                cash.dreTotals.map((c) => (
                  <label className="bc-row bc-between" key={c.id}>
                    <span>
                      <input
                        type="checkbox"
                        checked={dreCategories.includes(c.id)}
                        onChange={(e) =>
                          setDreCategories((prev) =>
                            e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id),
                          )
                        }
                      />{" "}
                      {c.name}
                    </span>
                    <strong>{money(c.kind === "expense" ? -c.amount : c.amount)}</strong>
                  </label>
                ))
              ) : (
                <p className="bc-subtle">Movimentações ainda não disponíveis ou incompletas.</p>
              )}
              <div className="bc-row bc-between">
                <strong>Resultado gerencial com movimentações selecionadas</strong>
                <strong>{money(operating)}</strong>
              </div>
            </div>
            <SaleCostPanel organizationId={organizationId} month={month} costs={costs ?? []} />
          </>
        )}
      </section>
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
            setError("")
            setAttempt((x) => x + 1)
          }}
        >
          <RefreshCw size={15} /> Atualizar
        </Button>
      </div>
      {!home && (
        <div className="bc-panel flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <strong>Custos dos produtos</strong>
            <p className="bc-subtle">
              {summary?.productCosts
                ? `${summary.productCosts.covered} de ${summary.productCosts.delivered} pedidos entregues com custo cadastrado.`
                : "Cadastre o custo unitário dos produtos para calcular seu resultado."}
            </p>
            {summary && missingCosts.length > 0 && (
              <div className="mt-3 space-y-1 text-sm">
                <strong>Apuração pendente: {missingCosts.map((d) => d.label).join(", ")}.</strong>
                <p className="bc-subtle">
                  Cadastre custos com vigência desde a data real da venda. Registre despesas
                  adicionais abaixo (zero somente se não houve despesa) e configure embalagens,
                  impostos e logística em Configurações. Tarifas e frete dependem da confirmação do
                  Mercado Livre.
                </p>
              </div>
            )}
          </div>
          <Link className="bc-button bc-button-default" href="/mercado-livre?tab=listings">
            Configurar custos em Anúncios <ChevronRight size={15} />
          </Link>
        </div>
      )}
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
          {(!summary.complete || !summary.monetaryComplete) && (
            <p className="bc-alert" role="status">
              A sincronização não foi concluída. Os totais indisponíveis não foram estimados.
            </p>
          )}
          {summary.paid === 0 && (
            <p className="text-sm text-muted-foreground">
              Nenhum pedido pago foi retornado neste mês. Se esperava vendas, confira a conta
              conectada.
            </p>
          )}
          {home ? (
            <div className="bc-result-hero bc-row bc-between">
              <div>
                <h2 className="font-semibold bc-section-heading">
                  <span className="bc-section-icon">
                    <CircleCheck size={17} />
                  </span>
                  Situação da operação
                </h2>
                <p className="bc-subtle">
                  {profit == null
                    ? "Apuração pendente: confira os custos e a sincronização no financeiro."
                    : "Resultado das vendas entregues, com os custos registrados."}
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
                    {breakdown.map((d) => (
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
                      <span>Subtotal conhecido</span>
                      <strong>
                        {breakdown.some((d) => d.value != null) ? money(known) : "Indisponível"}
                      </strong>
                    </div>
                    <div className="bc-cost-result">
                      <span>Resultado das vendas</span>
                      <strong>{money(profit)}</strong>
                      <p className="bc-subtle">
                        Não é conciliação de repasses nem DRE. Inclui somente custos informados e
                        valores confirmados pelo Mercado Livre.
                      </p>
                    </div>
                  </div>
                </section>
              </div>
              <SaleCostPanel organizationId={organizationId} month={month} costs={costs ?? []} />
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
                </select>
                <span className="bc-subtle">{filteredSales.length} pedidos encontrados</span>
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
