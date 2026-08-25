"use client"

import { useState } from "react"
import {
  CheckCircle2,
  Copy,
  FileSearch,
  FileText,
  Link2,
  Loader2,
  ScanSearch,
  Store,
  Upload,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { formatBrl } from "@/features/product-analysis/utils/money"
import type { PrePurchaseDecision } from "@/lib/mercadolivre/intelligence"
import {
  createDefaultBranchHunterOperationSettings,
  type BranchHunterListingType,
} from "@/features/product-analysis/utils/branch-hunter-profit"

type SupplierRow = {
  code: string
  name: string
  gtin: string
  cost: number
}

type SupplierWinner = {
  supplierCode: string | null
  supplierName: string
  supplierCost: number
  gtin: string
  catalogName: string
  catalogProductId: string
  salePrice: number
  feePercent: number
  feeAmount: number
  shippingCostUsed: number
  centralizeFixedCosts: number
  fullCosts: number
  fullUnitCost: number
  fullCollectionUnitCost: number
  additionalCosts: number
  totalCosts: number
  netProfit: number
  netMargin: number
  grossMargin: number
  prePurchaseDecision: PrePurchaseDecision
  offers: number
  catalogLink: string
  itemLink: string
}

type ServerSettingsUsed = {
  centralizeEnabled?: boolean
  fullEnabled?: boolean
  fullShipmentUnits?: number
  fullCollectionCost?: number
  forceManualShipping?: boolean
  freeShippingEnabled?: boolean
  shippingFallback?: number
  listingType?: string
}

type SupplierScanResponse = {
  ok: boolean
  error?: string
  data?: {
    scanned: number
    matched: number
    minMargin: number
    settingsUsed?: ServerSettingsUsed
    allResults?: SupplierWinner[]
    winners: SupplierWinner[]
  }
}

type AnalysisSettingsSnapshot = {
  listingType: BranchHunterListingType
  freeShippingEnabled: boolean
  forceManualShipping: boolean
  shippingFallback: number
  centralizeEnabled: boolean
  fullEnabled: boolean
  fullShipmentUnits: number
  fullCollectionCost: number
}

type SupplierImportResponse = {
  ok: boolean
  error?: string
  data?: {
    fileName: string
    rows: SupplierRow[]
    rawText: string
    sourceType: "pdf" | "text"
  }
}

type LoadingPhase = "idle" | "importing" | "scanning"

const SUPPLIER_IMPORT_MAX_FILE_BYTES = 4 * 1024 * 1024

function parseJsonResponse<T>(rawResponse: string) {
  try {
    return JSON.parse(rawResponse) as T
  } catch {
    return null
  }
}

function buildApiErrorMessage(response: Response, fallbackMessage: string, rawResponse: string) {
  const preview = rawResponse.trim().slice(0, 120)
  if (preview.startsWith("<")) {
    return `${fallbackMessage} A API respondeu HTML em vez de JSON (HTTP ${response.status}).`
  }
  if (response.status === 413) {
    return `${fallbackMessage} O arquivo excede o limite aceito pelo deploy (HTTP 413).`
  }
  return `${fallbackMessage} HTTP ${response.status}.`
}

function parseLocaleNumber(value: string) {
  const sanitized = String(value ?? "")
    .trim()
    .replace(/\s/g, "")
    .replace(/[R$r$]/gi, "")
  if (!sanitized) return null
  const normalized = sanitized.includes(",")
    ? sanitized.replace(/\./g, "").replace(",", ".")
    : sanitized
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? parsed : null
}

function parseSupplierRowsFromText(rawText: string): SupplierRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  if (lines.length === 0) return []

  const maybeHeader = lines[0]?.toLowerCase() ?? ""
  const dataLines =
    maybeHeader.includes("codigo") &&
    maybeHeader.includes("descricao") &&
    maybeHeader.includes("gtin") &&
    maybeHeader.includes("custo")
      ? lines.slice(1)
      : lines

  return dataLines
    .map((line) => {
      const tabParts = line.split("\t").map((part) => part.trim())
      const parts = tabParts.length >= 4 ? tabParts : line.split(/\s+/).filter(Boolean)

      if (parts.length < 4) return null

      const code = parts[0] ?? ""
      const costText = parts.at(-1) ?? ""
      const gtin = parts.at(-2) ?? ""
      const name = parts.slice(1, -2).join(" ")
      const cost = parseLocaleNumber(costText)

      return {
        code: code.trim(),
        name: name.trim(),
        gtin: gtin.replace(/\D/g, "").trim(),
        cost,
      }
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .filter((row): row is SupplierRow => Boolean(row.name && row.gtin) && row.cost !== null)
    .map((row) => ({
      code: row.code,
      name: row.name,
      gtin: row.gtin,
      cost: row.cost,
    }))
}

function formatPercent(value: number) {
  return `${value.toFixed(1)}%`
}

function formatDecisionMoney(value: number) {
  return Number.isFinite(value) ? formatBrl(value) : "Inviavel"
}

function SummaryMetric({
  label,
  value,
  tone = "neutral",
}: {
  label: string
  value: string
  tone?: "neutral" | "success"
}) {
  return (
    <div className="rounded-2xl border px-4 py-3">
      <div className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground">{label}</div>
      <div
        className={
          tone === "success"
            ? "mt-2 text-2xl font-semibold text-emerald-700"
            : "mt-2 text-2xl font-semibold text-foreground"
        }
      >
        {value}
      </div>
    </div>
  )
}

export function SupplierAnalysisPanel() {
  const defaultSettings = createDefaultBranchHunterOperationSettings()
  const [rawTable, setRawTable] = useState("")
  const [minMargin, setMinMargin] = useState("15")
  const [listingType, setListingType] = useState<BranchHunterListingType>(
    defaultSettings.listingType,
  )
  const [freeShippingEnabled, setFreeShippingEnabled] = useState(
    defaultSettings.freeShippingEnabled,
  )
  const [forceManualShipping, setForceManualShipping] = useState(
    defaultSettings.forceManualShipping,
  )
  const [shippingFallback, setShippingFallback] = useState(String(defaultSettings.shippingFallback))
  const [centralizeEnabled, setCentralizeEnabled] = useState(defaultSettings.centralizeEnabled)
  const [fullEnabled, setFullEnabled] = useState(defaultSettings.fullEnabled)
  const [fullShipmentUnits, setFullShipmentUnits] = useState(
    String(defaultSettings.fullShipmentUnits),
  )
  const [fullCollectionCost, setFullCollectionCost] = useState(
    String(defaultSettings.fullCollectionCost),
  )
  const [status, setStatus] = useState(
    "Importe a tabela do fornecedor e eu ja cruzo tudo com o Mercado Livre.",
  )
  const [loadingPhase, setLoadingPhase] = useState<LoadingPhase>("idle")
  const [importedRows, setImportedRows] = useState<SupplierRow[]>([])
  const [results, setResults] = useState<SupplierWinner[]>([])
  const [allResults, setAllResults] = useState<SupplierWinner[]>([])
  const [importedFileName, setImportedFileName] = useState<string | null>(null)
  const [summary, setSummary] = useState<{
    scanned: number
    matched: number
    minMargin: number
  } | null>(null)
  const [serverSettingsUsed, setServerSettingsUsed] = useState<ServerSettingsUsed | null>(null)
  const [analysisSettings, setAnalysisSettings] = useState<AnalysisSettingsSnapshot | null>(null)
  const [showAllResults, setShowAllResults] = useState(false)

  const extractedRows = importedRows.length > 0 ? importedRows : parseSupplierRowsFromText(rawTable)
  const isBusy = loadingPhase !== "idle"
  const hasImport = extractedRows.length > 0
  const visibleResults = showAllResults ? allResults : results
  const currentSettingsSnapshot: AnalysisSettingsSnapshot = {
    listingType,
    freeShippingEnabled,
    forceManualShipping,
    shippingFallback: parseLocaleNumber(shippingFallback) ?? defaultSettings.shippingFallback,
    centralizeEnabled,
    fullEnabled,
    fullShipmentUnits: parseLocaleNumber(fullShipmentUnits) ?? defaultSettings.fullShipmentUnits,
    fullCollectionCost: parseLocaleNumber(fullCollectionCost) ?? defaultSettings.fullCollectionCost,
  }
  const hasPendingSettingsChange =
    analysisSettings !== null &&
    JSON.stringify(analysisSettings) !== JSON.stringify(currentSettingsSnapshot)

  async function runSupplierScan(rows: SupplierRow[]) {
    if (rows.length === 0) {
      setResults([])
      setAllResults([])
      setSummary(null)
      setStatus("Nenhuma linha valida foi retornada pela extracao OpenAI.")
      return
    }

    setLoadingPhase("scanning")
    setResults([])
    setAllResults([])
    setSummary(null)
    setStatus(`Analisando ${rows.length} itens no catalogo do Mercado Livre...`)
    const requestSettings = currentSettingsSnapshot

    try {
      const response = await fetch("/api/branch-hunter/supplier-scan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          rows,
          minMargin: parseLocaleNumber(minMargin) ?? 15,
          settings: {
            listingType: requestSettings.listingType,
            freeShippingEnabled: requestSettings.freeShippingEnabled,
            forceManualShipping: requestSettings.forceManualShipping,
            shippingFallback: requestSettings.shippingFallback,
            defaultShippingCost: defaultSettings.defaultShippingCost,
            freeShippingMinPrice: defaultSettings.freeShippingMinPrice,
            freeShippingSubsidyPercent: defaultSettings.freeShippingSubsidyPercent,
            centralizeEnabled: requestSettings.centralizeEnabled,
            fullEnabled: requestSettings.fullEnabled,
            fullShipmentUnits: requestSettings.fullShipmentUnits,
            fullCollectionCost: requestSettings.fullCollectionCost,
            packagingCost: 0,
            otherFixedCosts: 0,
            adsPercent: 0,
            riskPercent: 0,
          },
        }),
      })

      const rawResponse = await response.text()
      const payload = parseJsonResponse<SupplierScanResponse>(rawResponse)
      if (!response.ok || !payload?.ok || !payload.data) {
        throw new Error(
          payload?.error ||
            buildApiErrorMessage(response, "Erro ao analisar a lista do fornecedor.", rawResponse),
        )
      }

      setResults(payload.data.winners)
      setAllResults(payload.data.allResults ?? payload.data.winners)
      setAnalysisSettings(requestSettings)
      setServerSettingsUsed(payload.data.settingsUsed ?? null)
      setSummary({
        scanned: payload.data.scanned,
        matched: payload.data.matched,
        minMargin: payload.data.minMargin,
      })
      setStatus(
        `${payload.data.winners.length} produtos aprovados com margem minima de ${formatPercent(payload.data.minMargin)}.`,
      )
    } catch (error) {
      setResults([])
      setAllResults([])
      setSummary(null)
      setAnalysisSettings(null)
      setServerSettingsUsed(null)
      setStatus(error instanceof Error ? error.message : "Erro ao analisar a lista do fornecedor.")
    } finally {
      setLoadingPhase("idle")
    }
  }

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return

    if (file.size > SUPPLIER_IMPORT_MAX_FILE_BYTES) {
      setImportedFileName(file.name)
      setImportedRows([])
      setRawTable("")
      setResults([])
      setAllResults([])
      setSummary(null)
      setAnalysisSettings(null)
      setServerSettingsUsed(null)
      setLoadingPhase("idle")
      setStatus(
        `Arquivo muito grande para a extracao online (${(file.size / (1024 * 1024)).toFixed(1)} MB). Limite atual: 4 MB para evitar HTTP 413 no deploy.`,
      )
      event.target.value = ""
      return
    }

    setImportedFileName(file.name)
    setImportedRows([])
    setRawTable("")
    setResults([])
    setAllResults([])
    setSummary(null)
    setAnalysisSettings(null)
    setServerSettingsUsed(null)
    setLoadingPhase("importing")
    setStatus("Extraindo produtos do arquivo com OpenAI...")

    try {
      const formData = new FormData()
      formData.append("file", file)
      const response = await fetch("/api/branch-hunter/supplier-import", {
        method: "POST",
        body: formData,
      })
      const rawResponse = await response.text()
      const payload = parseJsonResponse<SupplierImportResponse>(rawResponse)
      if (!response.ok || !payload?.ok || !payload.data) {
        throw new Error(
          payload?.error ||
            buildApiErrorMessage(
              response,
              "Erro ao importar o arquivo na extracao OpenAI.",
              rawResponse,
            ),
        )
      }

      const normalizedRows =
        payload.data.rows.length > 0
          ? payload.data.rows
          : parseSupplierRowsFromText(payload.data.rawText)

      setImportedRows(normalizedRows)
      setRawTable(payload.data.rawText)
      setStatus(`${normalizedRows.length} itens extraidos. Iniciando analise automatica...`)

      await runSupplierScan(normalizedRows)
    } catch (error) {
      setImportedRows([])
      setRawTable("")
      setResults([])
      setAllResults([])
      setSummary(null)
      setLoadingPhase("idle")
      setStatus(
        error instanceof Error ? error.message : "Erro ao importar arquivo na extracao OpenAI.",
      )
    }
  }

  async function handleCopySummary() {
    if (visibleResults.length === 0) return
    const text = visibleResults
      .map(
        (row) =>
          `${row.supplierName} | ${row.prePurchaseDecision.label} | custo ${formatBrl(row.supplierCost)} | venda ${formatBrl(row.salePrice)} | lucro ${formatBrl(row.netProfit)} | margem ${formatPercent(row.netMargin)} | max fornecedor ${formatDecisionMoney(row.prePurchaseDecision.maxSupplierCost)} | preco minimo ${formatDecisionMoney(row.prePurchaseDecision.minSalePrice)} | ${row.catalogLink}`,
      )
      .join("\n")
    await navigator.clipboard.writeText(text)
    setStatus("Resumo copiado para a area de transferencia.")
  }

  return (
    <Card className="border-emerald-200/80 bg-gradient-to-b from-white via-white to-emerald-50/30">
      <CardHeader className="space-y-3 border-b border-emerald-100/80 pb-5">
        <div className="flex items-center gap-2">
          <div className="rounded-2xl bg-emerald-100 p-2 text-emerald-700">
            <Store className="size-5" />
          </div>
          <div>
            <CardTitle className="text-lg">Analise de Fornecedor</CardTitle>
            <p className="text-sm text-muted-foreground">
              A extracao da OpenAI vira insumo. O que manda aqui e a margem final calculada com base
              no catalogo do Mercado Livre.
            </p>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5 pt-5">
        <div className="grid gap-5 xl:grid-cols-[320px_minmax(0,1fr)]">
          <div className="space-y-4 rounded-3xl border bg-white p-4 shadow-sm">
            <div className="space-y-1">
              <div className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
                Parametros
              </div>
              <h3 className="text-base font-semibold">Importar e analisar</h3>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium">Margem minima (%)</label>
              <Input value={minMargin} onChange={(event) => setMinMargin(event.target.value)} />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium">Tipo de anuncio</label>
              <Select
                value={listingType}
                onValueChange={(value) => setListingType(value as BranchHunterListingType)}
              >
                <SelectTrigger className="h-10 w-full rounded-2xl px-3 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="gold_special">Classico</SelectItem>
                  <SelectItem value="premium">Premium</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-3 rounded-2xl border bg-muted/20 p-3">
              <div className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                Calculadora
              </div>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={freeShippingEnabled}
                  onChange={(event) => setFreeShippingEnabled(event.target.checked)}
                />
                Frete gratis
              </label>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={forceManualShipping}
                  onChange={(event) => setForceManualShipping(event.target.checked)}
                />
                Frete manual
              </label>

              <div className="space-y-2">
                <label className="text-sm font-medium">Frete manual / fallback (R$)</label>
                <Input
                  value={shippingFallback}
                  onChange={(event) => setShippingFallback(event.target.value)}
                  disabled={!forceManualShipping}
                />
              </div>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={centralizeEnabled}
                  onChange={(event) => {
                    const checked = event.target.checked
                    setCentralizeEnabled(checked)
                    if (checked) setFullEnabled(false)
                  }}
                />
                Centralize
              </label>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={fullEnabled}
                  onChange={(event) => {
                    const checked = event.target.checked
                    setFullEnabled(checked)
                    if (checked) setCentralizeEnabled(false)
                  }}
                />
                Full
              </label>

              {fullEnabled && (
                <>
                  <div className="space-y-2">
                    <label className="text-sm font-medium">Qtd. enviada ao Full</label>
                    <Input
                      value={fullShipmentUnits}
                      onChange={(event) => setFullShipmentUnits(event.target.value)}
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-sm font-medium">Custo coleta Full (R$)</label>
                    <Input
                      value={fullCollectionCost}
                      onChange={(event) => setFullCollectionCost(event.target.value)}
                    />
                  </div>
                </>
              )}
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium">Arquivo do fornecedor</label>
              <Input
                type="file"
                accept=".pdf,.csv,.txt,.xlsx,.xls,application/pdf,text/csv,text/plain,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={handleFileChange}
                disabled={isBusy}
              />
            </div>

            {importedFileName && (
              <div className="flex items-center gap-2 rounded-2xl border bg-muted/20 px-3 py-3 text-sm text-muted-foreground">
                <FileText className="size-4 shrink-0" />
                <span className="truncate">{importedFileName}</span>
              </div>
            )}

            <Button
              onClick={() => runSupplierScan(extractedRows)}
              disabled={isBusy || !hasImport}
              className="h-11 w-full gap-2 rounded-2xl bg-emerald-600 text-white hover:bg-emerald-700"
            >
              {loadingPhase === "importing" && <Loader2 className="size-4 animate-spin" />}
              {loadingPhase === "scanning" && <Loader2 className="size-4 animate-spin" />}
              {loadingPhase === "idle" && <ScanSearch className="size-4" />}
              {loadingPhase === "importing"
                ? "Extraindo com OpenAI..."
                : loadingPhase === "scanning"
                  ? "Calculando margem..."
                  : "Reprocessar analise"}
            </Button>

            <div className="rounded-2xl border bg-emerald-50 px-4 py-3">
              <div className="text-[11px] uppercase tracking-[0.16em] text-emerald-700/80">
                Status
              </div>
              <p className="mt-2 text-sm text-foreground">{status}</p>
              {serverSettingsUsed && (
                <p className="mt-2 text-xs text-emerald-900/80">
                  Ultimo scan:{" "}
                  {serverSettingsUsed.centralizeEnabled ? "Centralize on" : "Centralize off"} |{" "}
                  {serverSettingsUsed.fullEnabled ? "Full on" : "Full off"} | qtd full{" "}
                  {serverSettingsUsed.fullShipmentUnits ?? 0} | coleta{" "}
                  {formatBrl(serverSettingsUsed.fullCollectionCost ?? 0)}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <SummaryMetric label="Itens extraidos" value={String(extractedRows.length)} />
              <SummaryMetric label="Catalogos encontrados" value={String(summary?.matched ?? 0)} />
              <SummaryMetric
                label={showAllResults ? "Produtos visiveis" : "Produtos aprovados"}
                value={String(visibleResults.length)}
                tone="success"
              />
              <SummaryMetric
                label="Margem alvo"
                value={formatPercent(summary?.minMargin ?? parseLocaleNumber(minMargin) ?? 15)}
              />
            </div>

            <div className="rounded-3xl border bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold">
                      {showAllResults ? "Todos os catalogos encontrados" : "Produtos aprovados"}
                    </h3>
                    {visibleResults.length > 0 && (
                      <Badge className="rounded-full bg-emerald-100 text-emerald-800 hover:bg-emerald-100">
                        <CheckCircle2 className="mr-1 size-3.5" />
                        {visibleResults.length} encontrados
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {showAllResults
                      ? "Mostrando todos os itens encontrados no catalogo, inclusive margens negativas."
                      : "Mostrando apenas os itens que passaram pela margem minima definida."}
                  </p>
                  {hasPendingSettingsChange && (
                    <p className="mt-1 text-xs font-medium text-amber-700">
                      Os filtros/custos foram alterados depois do ultimo processamento. Clique em
                      &quot;Reprocessar analise&quot; para atualizar os valores.
                    </p>
                  )}
                </div>

                <div className="flex gap-2">
                  <Button
                    variant={showAllResults ? "default" : "outline"}
                    size="sm"
                    onClick={() => setShowAllResults((current) => !current)}
                    disabled={allResults.length === 0}
                    className="rounded-full"
                  >
                    {showAllResults ? "So aprovados" : "Ver tudo"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleCopySummary}
                    disabled={visibleResults.length === 0}
                    className="gap-2 rounded-full"
                  >
                    <Copy className="size-4" />
                    Copiar resumo
                  </Button>
                </div>
              </div>

              {visibleResults.length > 0 ? (
                <div className="space-y-3 px-4 py-4 sm:px-5">
                  {visibleResults.map((row) => (
                    <div
                      key={`${row.catalogProductId}-${row.gtin}`}
                      className="rounded-2xl border bg-white p-4"
                    >
                      <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="font-medium leading-snug">{row.supplierName}</div>
                          <div className="text-sm text-muted-foreground">{row.catalogName}</div>
                          <div className="text-xs text-muted-foreground">GTIN {row.gtin}</div>
                        </div>

                        <div className="flex shrink-0 items-start xl:justify-end">
                          <div className="flex flex-wrap justify-start gap-2 xl:justify-end">
                            <Badge
                              className={
                                row.prePurchaseDecision.status === "buy"
                                  ? "rounded-full bg-emerald-100 px-3 py-1 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
                                  : "rounded-full bg-rose-100 px-3 py-1 text-sm font-semibold text-rose-800 hover:bg-rose-100"
                              }
                            >
                              {row.prePurchaseDecision.label}
                            </Badge>
                            <span
                              className={
                                row.netMargin >=
                                (summary?.minMargin ?? parseLocaleNumber(minMargin) ?? 15)
                                  ? "rounded-full bg-emerald-100 px-3 py-1 text-sm font-semibold text-emerald-800"
                                  : row.netMargin >= 0
                                    ? "rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-800"
                                    : "rounded-full bg-rose-100 px-3 py-1 text-sm font-semibold text-rose-800"
                              }
                            >
                              {formatPercent(row.netMargin)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                        <div className="rounded-xl bg-muted/30 px-3 py-2">
                          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                            Custo
                          </div>
                          <div className="mt-1 font-semibold">{formatBrl(row.supplierCost)}</div>
                        </div>
                        <div className="rounded-xl bg-muted/30 px-3 py-2">
                          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                            Venda
                          </div>
                          <div className="mt-1 font-semibold">{formatBrl(row.salePrice)}</div>
                        </div>
                        <div className="rounded-xl bg-muted/30 px-3 py-2">
                          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                            Taxa ML
                          </div>
                          <div className="mt-1 font-semibold">{formatBrl(row.feeAmount)}</div>
                        </div>
                        <div className="rounded-xl bg-muted/30 px-3 py-2">
                          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                            Lucro
                          </div>
                          <div className="mt-1 font-semibold">{formatBrl(row.netProfit)}</div>
                        </div>
                        <div className="rounded-xl bg-muted/30 px-3 py-2">
                          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                            Custos extras
                          </div>
                          <div className="mt-1 font-semibold">
                            {formatBrl(
                              row.shippingCostUsed +
                                row.centralizeFixedCosts +
                                row.fullCosts +
                                row.additionalCosts,
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <div className="rounded-xl bg-muted/20 px-3 py-2 text-sm">
                          Frete: <strong>{formatBrl(row.shippingCostUsed)}</strong>
                        </div>
                        <div className="rounded-xl bg-muted/20 px-3 py-2 text-sm">
                          Centralize: <strong>{formatBrl(row.centralizeFixedCosts)}</strong>
                        </div>
                        <div className="rounded-xl bg-muted/20 px-3 py-2 text-sm">
                          Full: <strong>{formatBrl(row.fullCosts)}</strong>
                        </div>
                        <div className="rounded-xl bg-muted/20 px-3 py-2 text-sm">
                          Total custos: <strong>{formatBrl(row.totalCosts)}</strong>
                        </div>
                      </div>

                      <div className="mt-3 rounded-2xl border border-emerald-100 bg-emerald-50/70 px-4 py-3">
                        <div className="flex flex-col gap-2 lg:flex-row lg:items-start lg:justify-between">
                          <div>
                            <div className="text-[11px] uppercase tracking-wide text-emerald-700/80">
                              Decisao pre-compra
                            </div>
                            <p className="mt-1 text-sm font-medium text-emerald-950">
                              {row.prePurchaseDecision.recommendation}
                            </p>
                          </div>
                          <div className="grid gap-2 text-sm sm:grid-cols-3 lg:min-w-[520px]">
                            <div className="rounded-xl bg-white/80 px-3 py-2">
                              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                                Max fornecedor
                              </div>
                              <div className="mt-1 font-semibold">
                                {formatDecisionMoney(row.prePurchaseDecision.maxSupplierCost)}
                              </div>
                            </div>
                            <div className="rounded-xl bg-white/80 px-3 py-2">
                              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                                Preco minimo
                              </div>
                              <div className="mt-1 font-semibold">
                                {formatDecisionMoney(row.prePurchaseDecision.minSalePrice)}
                              </div>
                            </div>
                            <div className="rounded-xl bg-white/80 px-3 py-2">
                              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                                Folga
                              </div>
                              <div
                                className={
                                  row.prePurchaseDecision.safetyGap >= 0
                                    ? "mt-1 font-semibold text-emerald-700"
                                    : "mt-1 font-semibold text-rose-700"
                                }
                              >
                                {formatDecisionMoney(row.prePurchaseDecision.safetyGap)}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>

                      {analysisSettings?.fullEnabled && (
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                          <div className="rounded-xl bg-muted/20 px-3 py-2 text-sm">
                            Full por unidade: <strong>{formatBrl(row.fullUnitCost)}</strong>
                          </div>
                          <div className="rounded-xl bg-muted/20 px-3 py-2 text-sm">
                            Coleta diluida/un:{" "}
                            <strong>{formatBrl(row.fullCollectionUnitCost)}</strong>
                          </div>
                        </div>
                      )}

                      <div className="mt-3 rounded-xl bg-muted/30 px-3 py-2">
                        <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                          Links
                        </div>
                        <div className="mt-1 flex flex-col gap-1.5">
                          <a
                            href={row.catalogLink}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:underline"
                          >
                            <Link2 className="size-4" />
                            catalogo
                          </a>
                          <a
                            href={row.itemLink}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:underline"
                          >
                            <Upload className="size-4" />
                            anuncio
                          </a>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex min-h-56 flex-col items-center justify-center px-6 py-10 text-center">
                  <div className="rounded-2xl bg-muted/40 p-4">
                    <FileSearch className="size-8 text-muted-foreground" />
                  </div>
                  <h4 className="mt-4 text-base font-semibold">Nenhum aprovado ainda</h4>
                  <p className="mt-1 max-w-xl text-sm text-muted-foreground">
                    Assim que a extracao terminar, o sistema cruza os itens com o Mercado Livre e
                    mostra aqui apenas os produtos acima da margem minima.
                  </p>
                </div>
              )}
            </div>

            <details className="rounded-3xl border bg-white px-5 py-4 shadow-sm">
              <summary className="cursor-pointer list-none text-sm font-medium">
                Ver saida bruta da OpenAI ({extractedRows.length} itens)
              </summary>
              <p className="mt-2 text-xs text-muted-foreground">
                Essa area fica secundaria porque o foco principal e a aprovacao por margem.
              </p>
              <Textarea
                className="mt-4 min-h-72 font-mono text-xs"
                value={rawTable}
                readOnly
                placeholder="A extracao bruta vai aparecer aqui."
              />
            </details>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
