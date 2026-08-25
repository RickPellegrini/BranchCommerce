"use client"

import {
  X,
  RefreshCw,
  ExternalLink,
  Clock,
  BarChart3,
  Users,
  Package,
  DollarSign,
  Percent,
  TrendingUp,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { useProductAnalysis } from "@/features/product-analysis/hooks/use-product-analysis"
import { AnalysisLoading } from "./AnalysisLoading"
import { AnalysisEmpty } from "./AnalysisEmpty"
import { AnalysisError } from "./AnalysisError"
import { CatalogOverview } from "./CatalogOverview"
import { CompetitorSummaryCards } from "./CompetitorSummary"
import { CompetitorTable } from "./CompetitorTable"
import { AnalysisDiagnostics } from "./AnalysisDiagnostics"

const strategyLabels: Record<string, string> = {
  catalog_product_items: "Catalogo (oficial)",
}

export type AnalysisProductEconomics = {
  currentPrice: number
  cmv: number
  marketplaceFeeRate: number
  marketplaceFee: number
  shipping: number
  grossAfterMarketplace: number
  fixedCost: number
  taxRate: number
  taxes: number
  profit: number
  marginPercent: number
  idealPrice: number | null
  idealPriceGap: number | null
  status: "good" | "low_margin" | "loss" | "missing_cost"
  statusLabel: string
  statusDescription: string
  hasHistoricalCosts: boolean
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(value)
}

function formatPercent(value: number) {
  return `${value.toFixed(1)}%`
}

function economicsToneClass(status: AnalysisProductEconomics["status"]) {
  if (status === "good") return "border-emerald-300 bg-emerald-50 text-emerald-800"
  if (status === "low_margin") return "border-amber-300 bg-amber-50 text-amber-800"
  if (status === "loss") return "border-red-300 bg-red-50 text-red-800"
  return "border-slate-300 bg-slate-50 text-slate-700"
}

function ProductEconomicsPanel({ economics }: { economics?: AnalysisProductEconomics | null }) {
  if (!economics) {
    return (
      <div className="rounded-xl border border-dashed bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
        Abra a analise pela aba <strong>Mercado Livre &gt; Anuncios</strong> para trazer CMV, lucro,
        margem e preco ideal deste anuncio.
      </div>
    )
  }

  const metrics = [
    { label: "Preco atual", value: formatCurrency(economics.currentPrice), icon: DollarSign },
    {
      label: "CMV",
      value: economics.cmv > 0 ? formatCurrency(economics.cmv) : "Sem custo",
      icon: Package,
    },
    { label: "Lucro estimado", value: formatCurrency(economics.profit), icon: TrendingUp },
    { label: "Margem atual", value: formatPercent(economics.marginPercent), icon: Percent },
  ]
  const costRows = [
    {
      label: "Comissao ML",
      value: formatCurrency(economics.marketplaceFee),
      detail: formatPercent(economics.marketplaceFeeRate * 100),
    },
    {
      label: "Frete historico",
      value: formatCurrency(economics.shipping),
      detail: economics.hasHistoricalCosts ? "media por venda" : "sem historico",
    },
    {
      label: "Lucro bruto",
      value: formatCurrency(economics.grossAfterMarketplace),
      detail: "preco - taxa - frete",
    },
    {
      label: "Fixo Centralize",
      value: formatCurrency(economics.fixedCost),
      detail: "full/processamento",
    },
    {
      label: "Imposto",
      value: formatCurrency(economics.taxes),
      detail: economics.taxRate > 0 ? formatPercent(economics.taxRate * 100) : "sem historico",
    },
    {
      label: "Preco ideal",
      value: economics.idealPrice == null ? "Sem CMV" : formatCurrency(economics.idealPrice),
      detail:
        economics.idealPriceGap == null
          ? "informe custo"
          : economics.idealPriceGap >= 0
            ? `sobra ${formatCurrency(Math.abs(economics.idealPriceGap))}`
            : `falta ${formatCurrency(Math.abs(economics.idealPriceGap))}`,
    },
  ]

  return (
    <div className="space-y-4">
      <div className={`rounded-2xl border px-4 py-3 ${economicsToneClass(economics.status)}`}>
        <div className="text-xs font-semibold uppercase tracking-wide">Decisao do anuncio</div>
        <div className="mt-1 text-lg font-bold">{economics.statusLabel}</div>
        <p className="mt-1 text-sm opacity-80">{economics.statusDescription}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map((metric) => {
          const Icon = metric.icon
          return (
            <div key={metric.label} className="rounded-xl border bg-card px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <Icon className="h-3.5 w-3.5" />
                {metric.label}
              </div>
              <div className="mt-1 text-base font-bold">{metric.value}</div>
            </div>
          )
        })}
      </div>

      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {costRows.map((row) => (
          <div key={row.label} className="rounded-xl border bg-muted/15 px-3 py-2">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {row.label}
            </div>
            <div className="mt-1 font-semibold">{row.value}</div>
            <div className="text-[11px] text-muted-foreground">{row.detail}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function AnalysisModal({
  itemId,
  onClose,
  economics,
}: {
  itemId: string
  onClose: () => void
  economics?: AnalysisProductEconomics | null
}) {
  const { phase, data, error, refresh } = useProductAnalysis(itemId)

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-start justify-center overflow-y-auto p-4 md:p-8">
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-5xl relative animate-in fade-in slide-in-from-bottom-4 duration-300">
        {/* Header */}
        <div className="flex items-center justify-between border-b px-5 py-4 sticky top-0 bg-card rounded-t-2xl z-10">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 dark:bg-blue-950/30">
              <BarChart3 className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-foreground">Analise de Produto</h2>
              <span className="text-[11px] text-muted-foreground font-mono">{itemId}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {phase !== "loading" && (
              <Button
                variant="outline"
                size="sm"
                onClick={refresh}
                className="gap-1.5 text-xs rounded-lg h-8"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Atualizar
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              className="h-8 w-8 rounded-lg hover:bg-muted"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 max-h-[80vh] overflow-y-auto">
          {phase === "loading" && <AnalysisLoading />}
          {phase === "error" && (
            <AnalysisError message={error ?? "Erro desconhecido"} onRetry={refresh} />
          )}

          {(phase === "success" ||
            phase === "partial" ||
            phase === "no_competitors" ||
            phase === "not_catalog") &&
            data && (
              <>
                {/* Info bar */}
                <div className="flex items-center gap-2 mb-5 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 rounded-lg border bg-muted/50 px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                    <Clock className="h-3 w-3" />
                    {data.timings.totalMs}ms
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border bg-blue-50 dark:bg-blue-950/30 px-2.5 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300">
                    {strategyLabels[data.competitors.strategy] ?? data.competitors.strategy}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg border bg-emerald-50 dark:bg-emerald-950/30 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                    {data.competitors.totalCandidatesRaw} brutos &rarr;{" "}
                    {data.competitors.totalAfterFilters} final
                  </span>
                  <a
                    href={data.catalog.item.permalink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ml-auto inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-colors"
                  >
                    Ver no ML <ExternalLink className="h-3 w-3" />
                  </a>
                </div>

                <Tabs defaultValue="product">
                  <TabsList className="bg-muted rounded-lg p-1 h-auto">
                    <TabsTrigger
                      value="product"
                      className="rounded-md text-xs gap-1.5 data-[state=active]:bg-background data-[state=active]:shadow-sm px-4 py-2"
                    >
                      <Package className="h-3.5 w-3.5" />
                      Produto
                    </TabsTrigger>
                    <TabsTrigger
                      value="competitors"
                      className="rounded-md text-xs gap-1.5 data-[state=active]:bg-background data-[state=active]:shadow-sm px-4 py-2"
                    >
                      <Users className="h-3.5 w-3.5" />
                      Concorrentes ({data.competitors.competitors.length})
                    </TabsTrigger>
                    <TabsTrigger
                      value="diagnostics"
                      className="rounded-md text-xs gap-1.5 data-[state=active]:bg-background data-[state=active]:shadow-sm px-4 py-2"
                    >
                      Dados
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="product" className="mt-5 space-y-5">
                    <ProductEconomicsPanel economics={economics} />
                    <CatalogOverview
                      data={data.catalog}
                      priceToWinSource={data.dataSources.find(
                        (source) => source.key === "price_to_win",
                      )}
                    />
                  </TabsContent>

                  <TabsContent value="competitors" className="mt-5 space-y-5">
                    {data.competitors.competitors.length === 0 ? (
                      <AnalysisEmpty onRetry={refresh} />
                    ) : (
                      <>
                        <CompetitorSummaryCards
                          summary={data.competitors.summary}
                          myPrice={data.catalog.item.price}
                        />
                        <CompetitorTable
                          competitors={data.competitors.competitors}
                          myPrice={data.catalog.item.price}
                          winnerItemId={data.competitors.buyBoxWinnerItemId}
                        />
                      </>
                    )}
                    {(phase === "partial" ||
                      phase === "no_competitors" ||
                      phase === "not_catalog") && (
                      <div className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg px-4 py-3">
                        {phase === "partial"
                          ? "Analise carregada com algumas fontes indisponiveis."
                          : phase === "not_catalog"
                            ? "Este anuncio nao retornou vinculo de catalogo."
                            : "Catalogo encontrado, mas nenhum concorrente foi retornado."}
                      </div>
                    )}
                  </TabsContent>

                  <TabsContent value="diagnostics" className="mt-5">
                    <AnalysisDiagnostics
                      dataSources={data.dataSources}
                      logs={data.logs}
                      analysisStatus={data.analysisStatus}
                      receivedId={data.receivedId}
                      resolvedInputType={data.resolvedInputType}
                      primaryItemSource={data.primaryItemSource}
                    />
                  </TabsContent>
                </Tabs>
              </>
            )}
        </div>
      </div>
    </div>
  )
}
