import { normalizeMercadoLibreItemId } from "@/lib/mercadolivre/item-id"

export type IssueTone = "danger" | "warning" | "info" | "success"
export type ListingDiagnosticSeverity = "danger" | "warning" | "info"
export type MlIntelligenceTargetSection = "overview" | "anuncios" | "catalogo" | "orders"
export type OrderMarginStatus = "healthy" | "low_margin" | "loss" | "missing_cost"

export type DataQualityIssue = {
  id:
    | "products_without_cost"
    | "orders_without_product_link"
    | "listings_without_sku"
    | "full_divergence"
  title: string
  count: number
  description: string
  tone: IssueTone
}

export type OrderMarginClassification = {
  status: OrderMarginStatus
  label: string
  tone: Exclude<IssueTone, "info">
  recommendation: string
}

export type ListingDiagnostic = {
  id:
    | "listings-without-stock"
    | "paused-with-stock"
    | "listings-without-sku"
    | "listings-without-cost"
    | "above-winner"
    | "below-average"
    | "high-sales-low-stock"
    | "no-alerts"
  title: string
  description: string
  severity: ListingDiagnosticSeverity
  actionLabel: string
  targetSection: MlIntelligenceTargetSection
}

export type ListingDiagnosticListing = {
  id: string
  title: string
  status: string
  price: number
  availableQuantity: number
  soldQuantity: number
  sku?: string | null
  catalogProductId?: string | null
}

export type ListingDiagnosticCatalogRow = {
  itemId: string
  title: string
  status: string
  price: number
  winnerPrice: number | null
}

export type ListingDiagnosticProduct = {
  quantity: number
  minStock: number
  unitCost: number
}

export type SkuMarginSummaryStatus = OrderMarginStatus

export type SkuMarginSummary = {
  productId: string
  productName: string
  sku: string
  mlbId: string
  revenue: number
  quantitySold: number
  cogs: number
  feesAndShipping: number
  totalCost: number
  profit: number
  marginPercent: number
  roi: number
  status: SkuMarginSummaryStatus
}

export type SkuMarginSummaryInput = Omit<SkuMarginSummary, "roi" | "status">

export type PrePurchaseDecisionStatus = "buy" | "avoid"

export type PrePurchaseDecision = {
  status: PrePurchaseDecisionStatus
  label: string
  recommendation: string
  targetMargin: number
  maxSupplierCost: number
  minSalePrice: number
  safetyGap: number
}

const LOW_MARGIN_THRESHOLD = 12

function roundMoney(value: number) {
  if (!Number.isFinite(value)) return value
  return Math.round(value * 100) / 100
}

function normalizePercent(value: number) {
  if (!Number.isFinite(value)) return 0
  return Math.min(99, Math.max(0, value))
}

function percentile75(values: number[]) {
  if (values.length === 0) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.max(0, Math.floor(sorted.length * 0.75) - 1)] ?? 0
}

export function classifyOrderMargin({
  netProfit,
  contributionMargin,
  productCost,
}: {
  netProfit: number
  contributionMargin: number
  productCost: number
}): OrderMarginClassification {
  if (productCost <= 0) {
    return {
      status: "missing_cost",
      label: "Custo ausente",
      tone: "danger",
      recommendation: "Cadastre ou vincule o custo do produto antes de confiar na margem.",
    }
  }

  if (netProfit < 0) {
    return {
      status: "loss",
      label: "Prejuizo",
      tone: "danger",
      recommendation: "Revise preco, taxa, frete e CMV; este pedido destruiu caixa.",
    }
  }

  if (contributionMargin < LOW_MARGIN_THRESHOLD) {
    return {
      status: "low_margin",
      label: "Margem baixa",
      tone: "warning",
      recommendation: `Margem abaixo de ${LOW_MARGIN_THRESHOLD}%; acompanhe antes de escalar.`,
    }
  }

  return {
    status: "healthy",
    label: "Lucro saudavel",
    tone: "success",
    recommendation: "Pedido dentro de uma faixa saudavel de lucro e retorno.",
  }
}

export function buildDataQualityIssues({
  productsWithoutCostCount,
  ordersWithoutProductLinkCount,
  listingsWithoutSkuCount,
  stockDivergenceCount,
  hasListings,
}: {
  productsWithoutCostCount: number
  ordersWithoutProductLinkCount: number
  listingsWithoutSkuCount: number
  stockDivergenceCount: number
  hasListings: boolean
}): DataQualityIssue[] {
  return [
    {
      id: "products_without_cost",
      title: "Produtos sem custo",
      count: productsWithoutCostCount,
      description: "Margem, DRE e ABC dependem deste custo.",
      tone: productsWithoutCostCount > 0 ? "danger" : "success",
    },
    {
      id: "orders_without_product_link",
      title: "Pedidos ML sem vinculo",
      count: ordersWithoutProductLinkCount,
      description: "Itens vendidos sem produto encontrado no estoque.",
      tone: ordersWithoutProductLinkCount > 0 ? "warning" : "success",
    },
    {
      id: "listings_without_sku",
      title: "Anuncios sem SKU",
      count: listingsWithoutSkuCount,
      description: hasListings
        ? "Amostra carregada dos anuncios ML."
        : "Carregue anuncios para validar.",
      tone: listingsWithoutSkuCount > 0 ? "warning" : "success",
    },
    {
      id: "full_divergence",
      title: "Full divergente",
      count: stockDivergenceCount,
      description: "Comparacao entre estoque Convex e quantidade ML carregada.",
      tone: stockDivergenceCount > 0 ? "danger" : "success",
    },
  ]
}

export function buildListingDiagnostics({
  listings,
  catalogRows,
  resolveProduct,
}: {
  listings: ListingDiagnosticListing[]
  catalogRows: ListingDiagnosticCatalogRow[]
  resolveProduct: (listing: ListingDiagnosticListing) => ListingDiagnosticProduct | undefined
}): ListingDiagnostic[] {
  const alerts: ListingDiagnostic[] = []

  const activeWithoutStock = listings.filter(
    (listing) => listing.status === "active" && listing.availableQuantity <= 0,
  )
  if (activeWithoutStock.length > 0) {
    alerts.push({
      id: "listings-without-stock",
      title: `${activeWithoutStock.length} anuncio(s) ativo(s) sem estoque ML`,
      description: "Revise estoque e pausa para evitar venda sem disponibilidade.",
      severity: "danger",
      actionLabel: "Ver anuncios",
      targetSection: "anuncios",
    })
  }

  const pausedWithStock = listings.filter((listing) => {
    const product = resolveProduct(listing)
    return listing.status === "paused" && (product?.quantity ?? listing.availableQuantity) > 0
  })
  if (pausedWithStock.length > 0) {
    alerts.push({
      id: "paused-with-stock",
      title: `${pausedWithStock.length} anuncio(s) pausado(s) com estoque`,
      description: "Pode haver venda parada por anuncio pausado com produto disponivel.",
      severity: "warning",
      actionLabel: "Ver anuncios",
      targetSection: "anuncios",
    })
  }

  const listingsWithoutSku = listings.filter((listing) => !listing.sku?.trim())
  if (listingsWithoutSku.length > 0) {
    alerts.push({
      id: "listings-without-sku",
      title: `${listingsWithoutSku.length} anuncio(s) sem SKU`,
      description: "Sem SKU, vinculo com estoque e margem por anuncio ficam menos confiaveis.",
      severity: "warning",
      actionLabel: "Corrigir SKU",
      targetSection: "anuncios",
    })
  }

  const withoutCostOrProduct = listings.filter((listing) => {
    const product = resolveProduct(listing)
    return !product || product.unitCost <= 0
  })
  if (withoutCostOrProduct.length > 0) {
    alerts.push({
      id: "listings-without-cost",
      title: `${withoutCostOrProduct.length} anuncio(s) sem produto/custo vinculado`,
      description: "Vincule ao estoque ou cadastre CMV para liberar margem real.",
      severity: "danger",
      actionLabel: "Vincular custo",
      targetSection: "anuncios",
    })
  }

  const aboveWinner = catalogRows.filter((row) => {
    if (row.winnerPrice === null || row.winnerPrice <= 0) return false
    const difference = row.price - row.winnerPrice
    return difference > 1 || difference / row.winnerPrice > 0.02
  })
  if (aboveWinner.length > 0) {
    alerts.push({
      id: "above-winner",
      title: `${aboveWinner.length} item(ns) acima do menor preco encontrado`,
      description: "Compare margem antes de ajustar preco para recuperar buy box.",
      severity: "warning",
      actionLabel: "Ver catalogo",
      targetSection: "catalogo",
    })
  }

  const activeCatalogRows = catalogRows.filter((row) => row.price > 0)
  const averageCatalogPrice =
    activeCatalogRows.length > 0
      ? activeCatalogRows.reduce((sum, row) => sum + row.price, 0) / activeCatalogRows.length
      : 0
  const farBelowAverage = activeCatalogRows.filter(
    (row) => averageCatalogPrice > 0 && row.price < averageCatalogPrice * 0.8,
  )
  if (farBelowAverage.length > 0) {
    alerts.push({
      id: "below-average",
      title: `${farBelowAverage.length} item(ns) muito abaixo da media`,
      description: "Valide custo e margem; pode haver preco agressivo demais.",
      severity: "warning",
      actionLabel: "Ver catalogo",
      targetSection: "catalogo",
    })
  }

  const highSalesThreshold = percentile75(
    listings.map((listing) => listing.soldQuantity).filter((quantity) => quantity > 0),
  )
  const highSalesLowStock = listings.filter((listing) => {
    if (listing.soldQuantity < highSalesThreshold || highSalesThreshold <= 0) return false
    const product = resolveProduct(listing)
    const stock = product?.quantity ?? listing.availableQuantity
    const minStock = product?.minStock ?? 1
    return stock <= minStock
  })
  if (highSalesLowStock.length > 0) {
    alerts.push({
      id: "high-sales-low-stock",
      title: `${highSalesLowStock.length} campeao(oes) com estoque baixo`,
      description: "Produtos com venda alta e estoque no minimo merecem reposicao primeiro.",
      severity: "danger",
      actionLabel: "Ver anuncios",
      targetSection: "anuncios",
    })
  }

  if (alerts.length === 0) {
    alerts.push({
      id: "no-alerts",
      title: "Nenhum alerta acionavel no momento",
      description: "Os dados carregados nao mostram riscos simples de preco, catalogo ou estoque.",
      severity: "info",
      actionLabel: "Ver visao geral",
      targetSection: "overview",
    })
  }

  return alerts.sort((left, right) => {
    const score: Record<ListingDiagnosticSeverity, number> = { danger: 0, warning: 1, info: 2 }
    return score[left.severity] - score[right.severity]
  })
}

export function buildSkuMarginSummaries(rows: SkuMarginSummaryInput[]): SkuMarginSummary[] {
  return rows
    .map((row) => {
      const marginPercent = row.revenue > 0 ? (row.profit / row.revenue) * 100 : 0
      const status = classifyOrderMargin({
        netProfit: row.profit,
        contributionMargin: marginPercent,
        productCost: row.cogs,
      }).status

      return {
        ...row,
        mlbId: normalizeMercadoLibreItemId(row.mlbId) || row.mlbId,
        marginPercent,
        roi: row.cogs > 0 ? (row.profit / row.cogs) * 100 : 0,
        status,
      }
    })
    .sort((left, right) => right.profit - left.profit)
}

export function buildPrePurchaseDecision({
  supplierCost,
  salePrice,
  totalCosts,
  netProfit,
  netMargin,
  targetMargin,
  feePercent = 0,
}: {
  supplierCost: number
  salePrice: number
  totalCosts: number
  netProfit: number
  netMargin: number
  targetMargin: number
  feePercent?: number
}): PrePurchaseDecision {
  const safeTargetMargin = normalizePercent(targetMargin)
  const targetRatio = safeTargetMargin / 100
  const feeRatio = normalizePercent(feePercent) / 100
  const currentVariableFee = Math.max(0, salePrice * feeRatio)
  const fixedCostsExcludingSupplier = Math.max(0, totalCosts - supplierCost - currentVariableFee)
  const maxSupplierCost =
    salePrice * (1 - targetRatio) - currentVariableFee - fixedCostsExcludingSupplier
  const minimumSaleDenominator = 1 - targetRatio - feeRatio
  const minSalePrice =
    minimumSaleDenominator > 0
      ? (supplierCost + fixedCostsExcludingSupplier) / minimumSaleDenominator
      : Number.POSITIVE_INFINITY
  const safetyGap = maxSupplierCost - supplierCost
  const isApproved = netProfit > 0 && netMargin >= safeTargetMargin

  return {
    status: isApproved ? "buy" : "avoid",
    label: isApproved ? "Compensa comprar" : "Nao compensa comprar",
    targetMargin: safeTargetMargin,
    maxSupplierCost: roundMoney(maxSupplierCost),
    minSalePrice: roundMoney(minSalePrice),
    safetyGap: roundMoney(safetyGap),
    recommendation: isApproved
      ? "Compra aprovada pela margem alvo; negocie para manter folga no custo."
      : "Nao compre neste custo/preco sem renegociar fornecedor ou revisar preco de venda.",
  }
}
