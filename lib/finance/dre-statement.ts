import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import { excludedReasons, type DreCash } from "./dre-reconciliation"

type Costs = { period: string; merchandise: number; taxes: number; other: number }
export function salesStatement(
  summary: WorkspaceSalesSummary | null,
  month: string,
  costs: Costs[] | undefined,
) {
  const financial = summary?.financial
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
    new Date(),
  )
  const validDays = financial?.days.filter((d) => d.date <= today) ?? []
  const recordedDays = validDays.filter(
    (d) => d.completed !== 0 || costs?.some((c) => c.period === d.date),
  )
  const monthly = costs?.find((c) => c.period === month)
  const manual =
    monthly ??
    (costs &&
    financial?.complete &&
    recordedDays.reduce((n, d) => n + (d.completed ?? 0), 0) === financial.completed &&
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
  const recordedSource = manual
    ? monthly
      ? "Total mensal informado"
      : "Soma diária informada"
    : "A confirmar"
  const autoMerchandise = summary?.productCosts?.total
  const breakdown = [
    {
      label: "Mercadorias",
      value: autoMerchandise ?? manual?.merchandise,
      source: autoMerchandise != null ? "Custos dos produtos" : recordedSource,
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
      source: summary?.productCosts?.taxes != null ? "Alíquota configurada" : recordedSource,
      color: "#8673a9",
    },
    {
      label: "Outras despesas / Ads",
      value: manual?.other,
      source: recordedSource,
      color: "#7b9290",
    },
  ]
  const known = breakdown.reduce((n, d) => n + Math.round((d.value ?? 0) * 100), 0) / 100
  const missingCosts = breakdown.filter((d) => d.value == null)
  const total = breakdown.every((d) => d.value != null) ? known : null
  const profit =
    total != null && financial?.gross != null
      ? (Math.round(financial.gross * 100) - Math.round(total * 100)) / 100
      : null
  const margin = profit != null && financial?.gross ? (profit * 100) / financial.gross : null

  const rows = [
    { label: "Receita de pedidos entregues", value: financial?.gross, source: "Mercado Livre" },
    ...breakdown.map((x) => ({
      label: x.label,
      value: x.value == null ? null : -x.value,
      source: x.source,
    })),
    { label: "Resultado das vendas", value: profit, source: "Receita menos custos" },
    { label: "Margem das vendas (%)", value: margin, source: "Resultado sobre a receita" },
  ]
  return { rows, validDays, breakdown, known, missingCosts, total, profit, margin }
}
export type SalesStatement = ReturnType<typeof salesStatement>

export function previousMonth(month: string) {
  const [y, m] = month.split("-").map(Number)
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7)
}

type Selection = DreCash & { selected: string[]; stale: boolean; revision: number }
type Cash = {
  reconciliation: Selection | null
  income: number | null
  expense: number | null
  result: number | null
}
export function reconcileStatement(statement: SalesStatement, cash: Cash, draft?: string[]) {
  const audit = cash.reconciliation
  const selected = new Set(draft ?? audit?.selected ?? [])
  const options = audit?.groups ?? []
  const included = options.filter((g) => selected.has(g.id))
  const adjustment = included.reduce(
    (n, r) => n + (r.kind === "income" ? 1 : -1) * Math.round(r.amount * 100),
    0,
  )
  const reviewed =
    !!audit && !audit.stale && !audit.needsReview && (audit.revision > 0 || options.length === 0)
  const estimate =
    statement.profit != null && audit && !audit.needsReview
      ? (Math.round(statement.profit * 100) + adjustment) / 100
      : null
  const operating = reviewed && !draft ? estimate : null
  return { included, adjustment: adjustment / 100, reviewed, operating, estimate }
}

function cell(x: string) {
  const value = /^[\s\u0000-\u001f]*[=+@\-]/u.test(x) ? "'" + x : x
  return '"' + value.replaceAll('"', '""') + '"'
}
export function statementCsv(month: string, statement: SalesStatement, cash: Cash) {
  const audit = cash.reconciliation
  const { operating } = reconcileStatement(statement, cash)
  const rows = [["Período", "Seção", "Descrição", "Valor", "Origem", "Situação"].join(";")]
  function add(
    section: string,
    label: string,
    amount: number | null | undefined,
    source: string,
    status: string,
  ) {
    rows.push(
      [
        cell(month),
        cell(section),
        cell(label),
        amount == null ? "Pendente" : amount.toFixed(2).replace(".", ","),
        cell(source),
        cell(status),
      ].join(";"),
    )
  }
  for (const r of statement.rows)
    add("Vendas", r.label, r.value, r.source, r.value == null ? "Pendente" : "Apurado")
  for (const g of audit?.groups ?? [])
    add(
      "Complementos",
      g.name,
      g.kind === "income" ? g.amount : -g.amount,
      g.source,
      audit?.stale || audit?.needsReview || !audit?.revision
        ? "A revisar"
        : audit.selected.includes(g.id)
          ? "Incluído"
          : "Fora da DRE",
    )
  add(
    "DRE",
    "Resultado gerencial",
    operating,
    "Vendas e complementos do mês",
    operating == null ? "Pendente" : "Apurado",
  )
  add("Caixa", "Entradas", cash.income, "Caixa", "Informativo")
  add("Caixa", "Saídas", cash.expense == null ? null : -cash.expense, "Caixa", "Informativo")
  add("Caixa", "Saldo do período", cash.result, "Caixa", "Informativo")
  for (const e of audit?.excluded ?? [])
    add(
      "Conferência",
      excludedReasons[e.reason],
      e.reason === "invalid" ? null : e.amount,
      e.count + " registro(s)",
      "Fora dos complementos",
    )
  rows.push(
    [
      cell(month),
      "Observação",
      cell("DRE gerencial. Repasses do marketplace e apuração fiscal não conciliados."),
      "",
      "",
      "",
    ].join(";"),
  )
  return rows.join("\r\n")
}
