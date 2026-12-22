// Accept both decimal separators without interpreting a dot as a thousands separator.
export function normalizeDecimalInput(value: string, precision: number, allowNegative = false) {
  const sign = allowNegative ? "-?" : ""
  const fraction = precision > 0 ? `(?:[.,]\\d{0,${precision}})?` : ""
  if (!new RegExp(`^${sign}\\d*${fraction}$`).test(value)) return null
  return value.replace(",", ".")
}

export function decimalValidation(value: string, min?: number, max?: number) {
  if (value === "") return ""
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return "Informe um número válido."
  const n = Number(value)
  if (!Number.isFinite(n)) return "Informe um número válido."
  if (min !== undefined && n < min) return `Valor mínimo: ${min.toLocaleString("pt-BR")}.`
  if (max !== undefined && n > max) return `Valor máximo: ${max.toLocaleString("pt-BR")}.`
  return ""
}
