import { expect, it } from "vitest"
import { forecastDas, monthsForRate, readRevenue, type TaxInput } from "./das-forecast"
const month = "2026-12"
const opening = "2020-01"
const periods = monthsForRate(month, opening)
function calc(rbt: number, input: Partial<TaxInput> = {}) {
  return forecastDas({
    month,
    opening,
    baseCents: 2500000,
    fallbackRate: 4,
    rows: periods.map((m, i) => ({ month: m, cents: i ? 0 : rbt, source: "manual" })),
    ...input,
  })
}
it("usa o faturamento anterior e a dedução do Anexo I, sem arredondar a alíquota", () => {
  expect(periods).toHaveLength(12)
  expect(periods[0]).toBe("2025-12")
  expect(periods.at(-1)).toBe("2026-11")
  expect(calc(22000000)).toMatchObject({
    rate: 4.6,
    bracket: 2,
    amountCents: 115000,
    mode: "automatic",
  })
  expect(calc(0, { baseCents: 4849634 })).toMatchObject({ rate: 4, amountCents: 193985 })
  expect(calc(36000000, { baseCents: 0 })).toMatchObject({ bracket: 2, amountCents: 0 })
})
it.each([180000, 360000, 720000, 1800000, 3600000])("respeita o limite de %i", (limit) => {
  const index = [180000, 360000, 720000, 1800000, 3600000].indexOf(limit)
  expect(calc(limit * 100).bracket).toBe(index + 1)
  expect(calc(limit * 100 + 1).bracket).toBe(index === 4 ? null : index + 2)
})
it("distingue mês sem receita de mês desconhecido ou duplicado", () => {
  expect(calc(0, { opening: null })).toMatchObject({ mode: "simulation", amountCents: 100000 })
  expect(calc(0, { rows: [], fallbackRate: null }).amountCents).toBeNull()
  expect(calc(0, { rows: [] }).missing).toHaveLength(12)
  expect(
    calc(0, { rows: [...periods, "2026-10"].map((m) => ({ month: m, cents: 0, source: "ml" })) })
      .missing,
  ).toEqual(["2026-10"])
  for (const baseCents of [null, NaN, -1, 1.5])
    expect(calc(0, { baseCents }).amountCents).toBeNull()
  expect(calc(0, { opening: "2027-01" }).amountCents).toBeNull()
  expect(calc(0, { month: "2029-01" }).amountCents).toBeNull()
})
it("proporcionaliza os meses iniciais de 2026, incluindo zeros declarados", () => {
  expect(calc(0, { opening: month })).toMatchObject({
    rbtCents: 30000000,
    bracket: 2,
    amountCents: 133000,
  })
  expect(
    calc(0, {
      opening: "2026-10",
      rows: [
        { month: "2026-10", cents: 4000000, source: "manual" },
        { month: "2026-11", cents: 0, source: "manual" },
      ],
    }),
  ).toMatchObject({ rbtCents: 24000000, bracket: 2 })
})
it("aplica a janela de 2027 só a partir de janeiro e preserva os meses antigos", () => {
  expect(monthsForRate("2027-01", opening)).toEqual(periods)
  expect(monthsForRate("2027-02", opening).at(-1)).toBe("2026-12")
  expect(calc(22000000, { month: "2027-01" }).rate).toBe(4.6)
  expect(calc(0, { month: "2027-01", opening: "2026-12" })).toMatchObject({
    rate: 4,
    rbtCents: null,
    mode: "automatic",
  })
  expect(monthsForRate("2027-03", "2027-01")).toEqual(["2027-01"])
})
it("lê valores em reais sem inventar zero", () => {
  expect(readRevenue("12.345,67")).toBe(1234567)
  expect(readRevenue("0")).toBe(0)
  for (const entry of ["", "-50", "abc", "1.123", "0,999"]) expect(readRevenue(entry)).toBeNull()
})
