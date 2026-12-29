import { stepMonth } from "./payment-calendar"
import { parseCents } from "./cards"

export type TaxRow = { month: string; cents: number; source: "ml" | "manual" }
export type TaxInput = {
  month: string
  opening: string | null
  baseCents: number | null
  fallbackRate: number | null
  rows: TaxRow[]
}

// Revenda comum, mercado interno, sem segregações. LC 123, Anexo I.
// Até o sublimite do ICMS. Excedentes exigem avaliar a situação fiscal da empresa.
const bands = [
  [180_000, 400, 0],
  [360_000, 730, 5940],
  [720_000, 950, 13860],
  [1_800_000, 1070, 22500],
  [3_600_000, 1430, 87300],
] as const
const calendar = /^(19|20)\d{2}-(0[1-9]|1[0-2])$/
function valid(cents: number | null): cents is number {
  return cents !== null && Number.isSafeInteger(cents) && cents >= 0 && cents <= 100_000_000_000
}
export function readRevenue(text: string) {
  try {
    const cents = parseCents(text)
    return valid(cents) ? cents : null
  } catch {
    return null
  }
}

// Res. CGSN 140, arts. 21–22, alterada pela Res. 190 para PA a partir de 2027.
export function monthsForRate(month: string, opening: string | null) {
  if (!opening || !calendar.test(opening) || !calendar.test(month) || opening > month) return []
  const lag = month >= "2027-01" ? 1 : 0
  return Array.from({ length: 12 }, (_, i) => stepMonth(month, i - 12 - lag)).filter(
    (m) => m >= opening,
  )
}

function roundedRatio(cents: number, numerator: number, denominator: number) {
  const d = BigInt(denominator)
  return Number((BigInt(cents) * BigInt(numerator) + d / BigInt(2)) / d)
}

export function forecastDas({ month, opening, baseCents, fallbackRate, rows }: TaxInput) {
  const periods = monthsForRate(month, opening)
  const monthly = new Map<string, number>()
  for (const row of rows) {
    if (!periods.includes(row.month)) continue
    monthly.set(row.month, monthly.has(row.month) ? NaN : row.cents)
  }
  const missing = periods.filter((p) => !valid(monthly.get(p) ?? null))
  const unavailable = (reason: string) => ({
    mode: "unavailable" as const,
    rate: null,
    amountCents: null,
    bracket: null,
    rbtCents: null,
    missing,
    reason,
  })
  if (!calendar.test(month) || month < "2018-01" || month > "2028-12")
    return unavailable("Período fora das regras disponíveis.")
  if (opening && (!calendar.test(opening) || opening > month))
    return unavailable("Confira a data de abertura do CNPJ.")
  if (!valid(baseCents)) return unavailable("Informe o faturamento do mês ou confira as vendas.")
  const exceeds = "Confira com o contador se o ICMS deve ser apurado à parte."
  if (baseCents > 360_000_000) return unavailable(exceeds)
  if (!opening || missing.length) {
    const reason = !opening
      ? "Informe a abertura do CNPJ para calcular a faixa."
      : missing.length === 1
        ? "Falta um mês do histórico para calcular a faixa."
        : "Faltam " + missing.length + " meses do histórico para calcular a faixa."
    if (
      fallbackRate === null ||
      !Number.isFinite(fallbackRate) ||
      fallbackRate < 0 ||
      fallbackRate > 100
    )
      return unavailable(reason)
    return {
      mode: "simulation" as const,
      rate: fallbackRate,
      amountCents: roundedRatio(baseCents, Math.round(fallbackRate * 1e6), 1e8),
      bracket: null,
      rbtCents: null,
      missing,
      reason,
    }
  }
  const total = periods.reduce((n, m) => n + monthly.get(m)!, 0)
  // Keep the proportional revenue as a fraction, including on bracket boundaries.
  const initial = periods.length === 0
  const sum = initial && month < "2027-01" ? baseCents : total
  const count = Math.max(periods.length, 1)
  const annual = sum * 12
  const index = bands.findIndex(([limit]) => annual <= limit * 100 * count)
  if (index < 0) return unavailable(exceeds)
  const [, bps, deduction] = bands[index]
  const numerator = annual === 0 ? bps : annual * bps - deduction * 100 * count * 10000
  const denominator = annual === 0 ? 10000 : annual * 10000
  return {
    mode: "automatic" as const,
    rate: (numerator * 100) / denominator,
    amountCents: roundedRatio(baseCents, numerator, denominator),
    bracket: index + 1,
    rbtCents: initial && month >= "2027-01" ? null : Math.round(annual / count),
    missing,
    reason: "",
  }
}
