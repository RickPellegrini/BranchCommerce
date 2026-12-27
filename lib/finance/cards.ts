// Monetary amounts in this module are always integers in cents.
export function divideCents(amount: number, count: number) {
  if (
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 60
  )
    throw Error("Confira o valor e a quantidade de parcelas.")
  const part = Math.floor(amount / count)
  return Array.from({ length: count }, (_, i) => part + Number(i < amount % count))
}

export function cardDate(value: string) {
  const d = new Date(value)
  if (
    !/^20\d\d-\d\d-\d\d$/.test(value) ||
    !Number.isFinite(d.valueOf()) ||
    d.toISOString().slice(0, 10) !== value
  )
    throw Error("Data inválida. Use uma data entre 2000 e 2099.")
  return d
}

export function cycleDay(month: string, day: number, offset = 0) {
  if (!Number.isInteger(day) || day < 1 || day > 31) throw Error("Dia inválido.")
  const first = cardDate(month + "-01")
  const d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + offset + 1, 0))
  d.setUTCDate(Math.min(d.getUTCDate(), day))
  return cardDate(d.toISOString().slice(0, 10)).toISOString().slice(0, 10)
}

export function firstDue(date: string, closes: number, due: number) {
  cardDate(date)
  const month = date.slice(0, 7)
  const closing = cycleDay(month, closes, date > cycleDay(month, closes) ? 1 : 0)
  const cycle = closing.slice(0, 7)
  return cycleDay(cycle, due, cycleDay(cycle, due) <= closing ? 1 : 0)
}

export function parseCents(value: string) {
  const raw = value.trim().replace(/^R\$\s*/, "")
  const normalized = /^-?\d{1,3}(?:\.\d{3})+,\d\d$/.test(raw) ? raw.replaceAll(".", "") : raw
  if (!/^-?\d+(?:[,.]\d{1,2})?$/.test(normalized)) throw Error("Valor de moeda inválido.")
  const result = Math.round(Number(normalized.replace(",", ".")) * 100)
  if (!Number.isSafeInteger(result) || Math.abs(result) > 99999999999)
    throw Error("Valor fora do limite.")
  return result
}

// Read CSV entirely in the browser. Do not persist unselected rows, even temporarily.
export function readStatement(raw: string) {
  if (raw.length > 2000000 || raw.includes("\0")) throw Error("Use um CSV de até 2 MB.")
  raw = raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim()
  const delimiter = raw.split("\n", 1)[0].includes(";") ? ";" : ","
  const rows: string[][] = []
  let line: string[] = [],
    value = "",
    quoted = false
  for (let i = 0; i <= raw.length; i++) {
    const c = raw[i] ?? "\n"
    if (c === '"') {
      if (quoted && raw[i + 1] === '"') {
        value += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (c === delimiter || c === "\n")) {
      line.push(value.trim())
      value = ""
      if (c === "\n") {
        if (line.some(Boolean)) rows.push(line)
        line = []
      }
    } else value += c
    if (rows.length > 2001 || line.length > 80 || value.length > 4000)
      throw Error("Divida o extrato em arquivos menores.")
  }
  if (
    quoted ||
    rows.length < 2 ||
    rows[0].length < 3 ||
    rows.some((r) => r.length !== rows[0].length)
  )
    throw Error("Confira o cabeçalho e as colunas do CSV.")
  return { columns: rows[0], rows: rows.slice(1) }
}

export function statementDate(raw: string) {
  const date = raw.replace(/^(\d{2})\/(\d{2})\/(20\d{2})$/, "$3-$2-$1")
  cardDate(date)
  return date
}

export function matchKey(row: {
  date: string
  description: string
  amount: number
  source?: string
}) {
  return row.source
    ? "id:" + row.source.trim()
    : [
        row.date,
        row.amount,
        row.description.trim().normalize("NFC").toLowerCase().replace(/\s+/g, " "),
      ].join("|")
}
