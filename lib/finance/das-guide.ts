import { stepMonth } from "./payment-calendar"
import { readRevenue } from "./das-forecast"

const names =
  "janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro".split(
    " ",
  )
function single(values: string[], message: string) {
  const unique = [...new Set(values)]
  if (unique.length !== 1) throw new Error(message)
  return unique[0]
}
// Read only a standard single-period DAS. Never infer a payable from the sum
// of individual tax items, a simulation, a receipt or the PDF filename.
export function parseDasGuide(raw: string, expectedIssuer: string, month: string) {
  const text = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
  if (
    !text.includes("documento de arrecadacao do simples nacional") ||
    !text.includes("periodo de apuracao") ||
    /parcelamento|simulacao|extrato do simples|das-mei/.test(text)
  )
    throw new Error("Use a guia mensal do Simples Nacional em PDF com texto selecionável.")
  const issuer = single(
    Array.from(text.matchAll(/\b[a-z0-9]{2}\.?\w{3}\.?\w{3}\/?\w{4}-?\d{2}\b/g), (m) =>
      m[0].replace(/[^a-z0-9]/g, "").toUpperCase(),
    ),
    "Não foi possível identificar um único CNPJ.",
  )
  if (!expectedIssuer || issuer !== expectedIssuer)
    throw new Error("O CNPJ do DAS não corresponde à empresa ativa.")
  const periods = Array.from(
    text.matchAll(/(?<![\d/])\b([a-z]+|0[1-9]|1[0-2])\s*(?:\/| de )\s*(20\d\d)\b/g),
  ).flatMap(([, name, y]) => {
    const m = names.indexOf(name) + 1 || Number(name)
    return m ? [y + "-" + String(m).padStart(2, "0")] : []
  })
  if (single(periods, "Confira a competência. Selecione uma guia de um único mês.") !== month)
    throw new Error("Abra a DRE do mês de apuração indicado na guia.")
  // On SENDA forms the original date appears beside the period, after the
  // document total in text order. A reissued PDF can also carry a later pay-by.
  function collect(pattern: RegExp) {
    return Array.from(text.matchAll(pattern), ([, d, m, y]) => y + "-" + m + "-" + d)
  }
  const original = [
    ...collect(/\b(?:data (?:de |do )?)?vencimento\s*:?\s*(\d\d)\/(\d\d)\/(20\d\d)/g),
    ...collect(/\b[a-z]+\/20\d\d\s+(\d\d)\/(\d\d)\/(20\d\d)/g),
  ]
  const limits = collect(/pagar (?:este documento )?ate\s*:?\s*(\d\d)\/(\d\d)\/(20\d\d)/g)
  const dueDate = single(
    original.length ? original : limits,
    "Não foi possível identificar o vencimento original.",
  )
  const payUntil = limits.length
    ? single(limits, "Confira a validade desta guia com o contador.")
    : dueDate
  if (
    !dueDate.startsWith(stepMonth(month, 1) + "-") ||
    [dueDate, payUntil].some(
      (d) => !Number.isFinite(Date.parse(d)) || !new Date(d).toISOString().startsWith(d),
    ) ||
    payUntil < dueDate
  )
    throw new Error("Confira o vencimento em Contas a pagar.")
  const amounts = Array.from(
    text.matchAll(/valor total do documento\s*:?\s*(?:r\$\s*)?(\d[\d.]*,\d\d)(?!\d)/g),
    (m) => m[1],
  )
  const cents = readRevenue(single(amounts, "Confira o valor total da guia em Contas a pagar."))
  if (!cents) throw new Error("Valor total inválido.")
  for (const [line] of text.matchAll(/\b85[68]\d{8}[- ]?\d(?:\s+\d{11}[- ]?\d){3}\b/g)) {
    const code = line.replace(/\D/g, "").replace(/(\d{11})\d/g, "$1")
    if (Number(code.slice(4, 15)) !== cents)
      throw new Error("Valor diferente do código de barras. Confira com o contador.")
  }
  const totals = text
    .match(/\btotais\s+((?:[\d.]+,\d\d\s*){1,4})(?!\d)/)?.[1]
    .trim()
    .split(/\s+/)
    .map(readRevenue)
  if (
    totals?.length &&
    (totals.at(-1) !== cents ||
      totals.some((t) => t === null) ||
      (totals.length > 1 &&
        totals.slice(0, -1).reduce<number>((a, b) => a + (b ?? 0), 0) !== cents))
  )
    throw new Error("O total não confere com a composição do DAS.")
  if (payUntil !== dueDate && !totals) throw new Error("Confira os encargos da guia reemitida.")
  const principal = totals?.length && totals.length > 1 ? totals[0] : null
  return { issuer, period: month, dueDate, cents, payUntil, principal }
}

export async function readDasPdf(file: File) {
  if (!file.size || file.size > 5 * 1024 * 1024) throw new Error("Use um PDF de até 5 MB.")
  const { getDocumentProxy } = await import("unpdf")
  const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()), {
    stopAtErrors: true,
  })
  try {
    if (pdf.numPages !== 1) throw new Error("Importe uma guia de uma página por vez.")
    const page = await pdf.getPage(1)
    const content = await page.getTextContent()
    return content.items.flatMap((item) => ("str" in item ? [item.str] : [])).join(" ")
  } finally {
    await pdf.loadingTask.destroy()
  }
}
