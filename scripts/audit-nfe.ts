// Run locally after npm ci with the TypeScript runner already in the lockfile.
// npx --no-install jiti scripts/audit-nfe.ts <arquivo.zip> <CNPJ> [série número]
// Exit 0 = batch checked, 2 = review missing documents, 1 = invalid input.
// Never print filenames, customer data, invoice keys, protocols or raw XML.
import { readFileSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { InvalidUpload, parseFiscalUpload, type ParsedFiscal } from "../lib/fiscal/parse"

const usage = "Uso: npx --no-install jiti scripts/audit-nfe.ts <arquivo.zip> <CNPJ> [série número]"

type RecordFields = Pick<
  ParsedFiscal,
  "kind" | "issuer" | "key" | "series" | "number" | "date" | "amountCents" | "software"
>
type Target = { series: number; number: number }

function range(series: number, numbers: number[]) {
  numbers.sort((a, b) => a - b)
  // Keep gaps as intervals. Two XMLs can be almost a billion numbers apart.
  const missing: { de: number; ate: number }[] = []
  for (let i = 1; i < numbers.length; i++) {
    const de = numbers[i - 1] + 1,
      ate = numbers[i] - 1
    if (de <= ate) missing.push({ de, ate })
  }
  return {
    serie: series,
    quantidade: numbers.length,
    primeira: numbers[0],
    ultima: numbers.at(-1),
    lacunas: missing,
  }
}

// parseFiscalUpload already validates each XML, requires one issuer, checks
// protocols and deduplicates identical originals before this batch-level check.
export function summarizeBatch(
  docs: RecordFields[],
  expectedIssuer: string,
  duplicates: number,
  target?: Target,
) {
  const issuer = expectedIssuer.replace(/[.\s/-]/g, "").toUpperCase()
  if (!docs.length || docs.some((d) => d.issuer !== issuer))
    throw new InvalidUpload("O CNPJ informado diverge do emitente do lote.")
  const canceled = new Map<string, string>()
  for (const d of docs) {
    if (d.kind !== "cancel") continue
    if (canceled.has(d.key))
      throw new InvalidUpload("Há eventos de cancelamento diferentes para a mesma nota.")
    canceled.set(d.key, d.date)
  }
  const series = new Map<number, number[]>()
  const origins = { tinyERP: 0, olist: 0, mercadoLivre: 0, outros: 0 }
  let active = 0,
    activeCents = 0,
    canceledCents = 0,
    cancelCount = 0
  let status = "ausente do lote"
  for (const d of docs) {
    if (d.kind !== "invoice") continue
    const s = Number(d.series),
      n = Number(d.number)
    const numbers = series.get(s) ?? []
    if (numbers.includes(n))
      throw new InvalidUpload("Há chaves diferentes para a mesma série e número.")
    numbers.push(n)
    series.set(s, numbers)
    // verProc is untrusted free text. Only count recognized labels.
    if (/^tiny erp$/i.test(d.software)) origins.tinyERP++
    else if (/^olist$/i.test(d.software)) origins.olist++
    else if (/^mercado ?(livre|libre)$/i.test(d.software)) origins.mercadoLivre++
    else origins.outros++
    const event = canceled.get(d.key)
    if (event) {
      if (event < d.date) throw new InvalidUpload("Há cancelamento anterior à emissão.")
      canceledCents += d.amountCents
      cancelCount++
      canceled.delete(d.key)
    } else {
      activeCents += d.amountCents
      active++
    }
    if (!Number.isSafeInteger(activeCents + canceledCents))
      throw new InvalidUpload("O total do lote excede o limite permitido.")
    if (target?.series === s && target.number === n) status = event ? "cancelada" : "ativa no lote"
  }
  if (canceled.size)
    throw new InvalidUpload(
      "Há cancelamento sem a nota original. Confira o histórico antes de importar.",
    )
  const ranges = [...series].sort(([a], [b]) => a - b).map(([s, ns]) => range(s, ns))
  return {
    escopo: "Somente os XMLs deste lote. Sem consulta à SEFAZ ou ao histórico da empresa.",
    revisar: ranges.some((r) => r.lacunas.length > 0) || (!!target && status === "ausente do lote"),
    cnpjConfere: true,
    xmls: docs.length + duplicates,
    copiasIdenticas: duplicates,
    notas: active + cancelCount,
    ativas: active,
    canceladas: cancelCount,
    totalCentavos: activeCents + canceledCents,
    ativasCentavos: activeCents,
    canceladasCentavos: canceledCents,
    aplicativosDeclarados: origins,
    series: ranges,
    consulta: target ? { serie: target.series, numero: target.number, situacao: status } : null,
  }
}

function run(args: string[]) {
  const [file, issuer, series, number] = args
  if (args.length !== 2 && args.length !== 4) throw new InvalidUpload(usage)
  if (
    args.length === 4 &&
    (!/^\d{1,3}$/.test(series) || !/^\d{1,9}$/.test(number) || !Number(number))
  )
    throw new InvalidUpload(usage)
  const info = statSync(file)
  if (!info.isFile() || info.size > 2 * 1024 * 1024)
    throw new InvalidUpload("Informe um XML ou ZIP de até 2 MiB.")
  let copies = 0
  const documents = parseFiscalUpload(readFileSync(file), () => copies++)
  const target = series ? { series: Number(series), number: Number(number) } : undefined
  const result = summarizeBatch(documents, issuer, copies, target)
  console.log(JSON.stringify(result, null, 2))
  if (result.revisar) process.exitCode = 2
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    run(process.argv.slice(2))
  } catch (error) {
    console.error(
      error instanceof InvalidUpload ? error.message : "Não foi possível ler o arquivo fiscal.",
    )
    process.exitCode = 1
  }
}
