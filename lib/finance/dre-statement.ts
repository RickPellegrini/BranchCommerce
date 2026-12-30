import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import { excludedReasons, type DreCash } from "./dre-reconciliation"

type Costs = { period: string; merchandise?: number; taxes?: number; other?: number }
const toCents = (x: number) => Math.round(x * 100)
function sumMoney(values: (number | null | undefined)[]) {
  return values.every((v) => v != null) ? values.reduce((n, v) => n + toCents(v), 0) / 100 : null
}
export function salesStatement(
  summary: WorkspaceSalesSummary | null,
  month: string,
  costs: Costs[] | undefined,
) {
  const financial = summary?.financial
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
    new Date(),
  )
  const byDate = new Map(
    costs
      ?.filter((c) => c.merchandise != null || c.taxes != null || c.other != null)
      .map((c) => [c.period, c]),
  )
  const monthly = byDate.get(month)
  const pending = new Set(summary?.productCosts?.pendingDays ?? [])
  const validDays = financial?.days.filter((d) => d.date <= today) ?? []
  const invalidDaily = new Set<"merchandise" | "taxes">()
  function floor(date: string, field: keyof Omit<Costs, "period">) {
    const totals = summary?.productCosts?.dailyTotals[date]
    return field === "other" ? 0 : toCents(totals?.[`${field}Floor`] ?? 0)
  }
  // The chart and the statement must use the same fallback on each date.
  const chartDays = validDays.map((d) => {
    const input = byDate.get(d.date)
    const auto = summary?.productCosts?.dailyTotals[d.date]
    const active = d.completed !== 0 || !!input
    function dailyValue(field: "merchandise" | "taxes") {
      if (auto?.[field] != null) return auto[field]
      const manual = input?.[field]
      if (manual != null && toCents(manual) < floor(d.date, field)) {
        invalidDaily.add(field)
        return null
      }
      return manual
    }
    const merchandise = pending.has(d.date) ? null : dailyValue("merchandise")
    const taxes = dailyValue("taxes")
    const charges = sumMoney([d.fees, d.freight])
    const cost = active
      ? sumMoney([charges, merchandise, auto?.packaging, auto?.flex, taxes, input?.other])
      : 0
    const profit = cost != null && d.gross != null ? (toCents(d.gross) - toCents(cost)) / 100 : null
    return { ...d, active, merchandise, taxes, other: input?.other, charges, cost, profit }
  })
  const activeDays = chartDays.filter((d) => d.active)
  const fullPeriod =
    !!costs &&
    financial?.complete &&
    activeDays.reduce((n, d) => n + (d.completed ?? 0), 0) === financial.completed
  const conflicts: string[] = []
  function consolidate(
    field: keyof Omit<Costs, "period">,
    label: string,
    autoTotal?: number | null,
    autoSource?: string,
  ) {
    if (field === "merchandise" && pending.size > 0)
      return { value: null, source: "Recebimento a conferir" }
    if (autoTotal != null) return { value: autoTotal, source: autoSource! }
    if (field !== "other" && invalidDaily.has(field)) {
      conflicts.push(label)
      return { value: null, source: "Total diário abaixo dos custos conhecidos" }
    }
    // Each cost is reconciled independently. A monthly tax entry leaves daily
    // Ads intact, and an empty set of daily entries never confirms zero.
    const daily = fullPeriod && activeDays.length ? sumMoney(activeDays.map((d) => d[field])) : null
    const monthlyValue = monthly?.[field]
    if (monthlyValue != null) {
      const knownCents = activeDays.reduce(
        (n, d) => n + Math.max(toCents(d[field] ?? 0), floor(d.date, field)),
        0,
      )
      const monthlyCents = toCents(monthlyValue)
      if (knownCents > monthlyCents || (daily != null && monthlyCents !== toCents(daily))) {
        conflicts.push(label)
        return { value: null, source: "Divergência entre mês e dias" }
      }
      return { value: monthlyValue, source: "Total mensal informado" }
    }
    const mixed =
      field !== "other" &&
      activeDays.some(
        (d) =>
          summary?.productCosts?.dailyTotals[d.date]?.[field] != null && (d.completed ?? 0) > 0,
      )
    return {
      value: daily,
      source:
        daily == null
          ? "A confirmar"
          : mixed
            ? "Cálculo diário e valores informados"
            : "Soma diária informada",
    }
  }
  const breakdown = [
    {
      label: "Mercadorias",
      ...consolidate(
        "merchandise",
        "Mercadorias",
        summary?.productCosts?.total,
        "Custos dos produtos",
      ),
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
      ...(summary?.das?.guideCents != null
        ? { value: summary.das.guideCents / 100, source: "DAS registrado · competência" }
        : consolidate(
            "taxes",
            "Impostos",
            summary?.productCosts?.taxes,
            summary?.das ? "Provisão nas vendas · aguarda guia" : "Alíquota configurada",
          )),
      color: "#8673a9",
    },
    {
      label: "Outras despesas / Ads",
      ...consolidate("other", "Outras despesas / Ads"),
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

  // For on-screen previews only. Never post unverified freight to the closed statement.
  const logistics = summary?.productCosts?.flexBeforeCredit
  let beforeCredit = null
  if (
    financial?.complete &&
    financial.gross != null &&
    summary?.flexCreditsAvailable === true &&
    missingCosts.length === 1 &&
    missingCosts[0].label === "Logística própria Flex / Turbo" &&
    logistics != null
  ) {
    const costCents = toCents(known) + toCents(logistics)
    const interim = (toCents(financial.gross) - costCents) / 100
    beforeCredit = {
      logistics,
      total: costCents / 100,
      profit: interim,
      margin: financial.gross ? (interim * 100) / financial.gross : null,
    }
  }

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
  return {
    rows,
    beforeCredit,
    validDays,
    chartDays,
    conflicts,
    breakdown,
    known,
    missingCosts,
    total,
    profit,
    margin,
  }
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
  // Only combine the freight preview with an already reviewed and saved selection.
  // The export and monthly comparison continue to read operating.
  const partialOperating =
    statement.beforeCredit && reviewed && !draft && included.length === selected.size
      ? (toCents(statement.beforeCredit.profit) + adjustment) / 100
      : null
  return { included, adjustment: adjustment / 100, reviewed, operating, estimate, partialOperating }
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
