export const prices = { hunter: 1990, gestao: 5990, mentoria: 75000 } as const

// Calendar anniversaries at the same local time in São Paulo (UTC−3).
export function plusMonths(ms: number, months: number) {
  const offset = 10800000
  const d = new Date(ms - offset)
  const date = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const end = new Date(d)
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  d.setUTCDate(Math.min(date, end.getUTCDate()))
  return d.getTime() + offset
}
