// Homologação offline. A saída nunca inclui linhas de origem, nomes, IDs nem caminhos.
import { createReadStream } from "node:fs"
import { join, resolve } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import { auditCredit } from "../audit-credit.mjs"

const validMonth = /^20\d{2}-(0[1-9]|1[0-2])$/
const isDate = (s) =>
  typeof s === "string" &&
  /^20\d{2}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s
const cents = (d) => Math.round(d.amount * 100)
const validValue = (d) =>
  Number.isFinite(d.amount) &&
  d.amount > 0 &&
  Number.isSafeInteger(cents(d)) &&
  cents(d) / 100 === d.amount
const nonempty = (s) => typeof s === "string" && !!s.trim()
const credit = (t) =>
  t.kind === "expense" &&
  (t.paymentMethod === "credit" || (t.paymentMethod == null && !!t.installmentPlanId))
const num = (n) => {
  if (!Number.isSafeInteger(n)) throw Error()
  return n
}
const bucket = () => ({ quantidade: 0, centavos: 0 })
function add(group, doc) {
  group.quantidade++
  group.centavos = num(group.centavos + cents(doc))
}
const pack = (s) => ({ quantidade: s.count, centavos: s.cents })
const token = (s) =>
  typeof s === "string" &&
  /(?:^|[^a-z0-9])branch(?:commerce(?:hub)?|hub)?(?:$|[^a-z0-9])/.test(
    s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase(),
  )
async function* read(root, table) {
  const stream = createReadStream(join(root, table, "documents.jsonl"), {
    encoding: "utf8",
  })
  for await (const line of createInterface({
    input: stream,
    crlfDelay: Infinity,
  })) {
    if (!line.trim()) continue
    try {
      yield JSON.parse(line)
    } catch {
      if (table === "organizations") throw Error()
    }
  }
}
async function detect(root) {
  let found
  for await (const o of read(root, "organizations")) {
    if (
      !nonempty(o?._id) ||
      !nonempty(o.name) ||
      !["active", "archived", "suspended"].includes(o.status)
    )
      throw Error()
    if (o.status !== "active" || (!token(o.name) && !token(o.slug))) continue
    if (found) throw Error("ambiguous")
    found = o._id
  }
  if (!found) throw Error("ambiguous")
  return found
}

function base(a) {
  return {
    mes: a.month,
    saldoAnteriorCentavos: a.beforeCents,
    saldoNovoCentavos: a.afterCents,
    variacaoCentavos: a.deltaCents,
    pendentesSemVinculo: pack(a.pendingUnlinked),
    pendentesComVinculo: pack(a.pendingLinked),
    quitadasSemVinculo: pack(a.paidUnlinked),
    quitadasComVinculo: pack(a.paidLinked),
    faturasEmAberto: bucket(),
    faturasPagasSemParcelas: pack(a.paidUnlinkedInvoices),
    faturasSemSaidaAutomatica: bucket(),
    faturasComSaidaConferida: bucket(),
    faturasComSomaVinculadaExata: bucket(),
    restanteFaturaCentavos: 0,
    hipoteses: {
      mesmoValorParcelaPaga: bucket(),
      mesmoValorAvulsoNoDia: bucket(),
      mesmoValorParcelaPendente: bucket(),
    },
    registrosInvalidos: a.invalidRecords,
    vinculosInconsistentes: a.inconsistentLinks,
    divergenciasAdicionais: 0,
  }
}
const refNow = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date()).slice(0, 7)
export async function conferir(root, mes = refNow()) {
  if (!nonempty(root) || !validMonth.test(mes)) throw Error()
  const organizationId = await detect(root)
  const [year, month] = mes.split("-").map(Number)
  const inicio = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7)
  let fim = mes
  const pendentes = new Set(),
    quitadas = new Set(),
    avulsos = new Set(),
    txs = new Map(),
    faturas = new Map()
  const futuros = new Set()
  function open(date) {
    const key = date.slice(0, 7)
    if (key > mes) {
      futuros.add(key)
      if (key > fim) fim = key
    }
  }
  // Resolve cross-month links against the entire organization's export.
  for await (const tx of read(root, "transactions")) {
    if (
      tx?.organizationId !== organizationId ||
      !nonempty(tx._id) ||
      !isDate(tx.date) ||
      !validValue(tx) ||
      txs.has(tx._id)
    )
      continue
    txs.set(tx._id, tx)
    if (tx.kind !== "expense") continue
    const key = tx.date.slice(0, 7) + ":" + cents(tx)
    if (credit(tx)) {
      if (tx.payStatus === "pending") {
        open(tx.date)
        if (!tx.payableId) pendentes.add(key)
      }
      if (!tx.payableId && tx.payStatus === "paid") quitadas.add(key)
    } else if (
      !tx.payableId &&
      !tx.externalSource &&
      !tx.linkedSourceTransactionId &&
      (!tx.origin || tx.origin === "Manual")
    ) {
      avulsos.add(tx.date + ":" + cents(tx))
    }
  }
  for await (const bill of read(root, "bills")) {
    if (
      bill?.organizationId !== organizationId ||
      bill.kind !== "payable" ||
      bill.type !== "card" ||
      !nonempty(bill._id) ||
      !isDate(bill.dueDate) ||
      !validValue(bill) ||
      faturas.has(bill._id)
    )
      continue
    faturas.set(bill._id, bill)
    if (["pending", "overdue"].includes(bill.status)) open(bill.dueDate)
  }
  const audit = await auditCredit(root, organizationId, inicio, fim)
  const rows = new Map(audit.months.map((a) => [a.month, base(a)]))
  let outside = 0
  for (const bill of faturas.values()) {
    const due = bill.dueDate.slice(0, 7)
    const paid = isDate(bill.paidOn) ? bill.paidOn.slice(0, 7) : null
    const r = rows.get(due)
    if (r && ["pending", "overdue"].includes(bill.status)) add(r.faturasEmAberto, bill)
    if (bill.status !== "paid") continue
    const m = r ?? rows.get(paid)
    if (!m) continue
    if (!r) outside++
    const cash = txs.get(bill.cashTransactionId)
    const confirmed =
      cash &&
      cash.payableId === bill._id &&
      cash.kind === "expense" &&
      !credit(cash) &&
      cash.date === bill.paidOn &&
      cash.amount === bill.amount &&
      nonempty(bill.categoryId) &&
      cash.categoryId === bill.categoryId &&
      cash.payStatus === "paid"
    if (confirmed) add(m.faturasComSaidaConferida, bill)
    else if (!bill.cashTransactionId) add(m.faturasSemSaidaAutomatica, bill)
    else if (!r || cash?.payStatus !== "paid" || !nonempty(bill.categoryId))
      m.divergenciasAdicionais++
    if (!paid) m.divergenciasAdicionais++
    const ids = Array.isArray(bill.installmentIds) ? bill.installmentIds : []
    let linked = 0,
      valid = !!ids.length && new Set(ids).size === ids.length
    for (const key of ids) {
      const tx = txs.get(key)
      if (!tx || tx.payableId !== bill._id || !credit(tx) || tx.payStatus !== "paid") {
        valid = false
        break
      }
      linked = num(linked + cents(tx))
    }
    if (valid && linked === cents(bill)) add(m.faturasComSomaVinculadaExata, bill)
    if (valid && linked < cents(bill))
      m.restanteFaturaCentavos = num(m.restanteFaturaCentavos + cents(bill) - linked)
    if (!r && ids.length && (!valid || linked > cents(bill))) m.divergenciasAdicionais++
    // Count an invoice no more than once per hypothesis. No inferred matches.
    const equal = (set) => [due, paid].some((month) => month && set.has(month + ":" + cents(bill)))
    if (confirmed && equal(quitadas)) add(m.hipoteses.mesmoValorParcelaPaga, bill)
    if (confirmed && avulsos.has(bill.paidOn + ":" + cents(bill)))
      add(m.hipoteses.mesmoValorAvulsoNoDia, bill)
    if (!ids.length && equal(pendentes)) add(m.hipoteses.mesmoValorParcelaPendente, bill)
  }
  const prioridades = []
  const flag = (nivel, periodo, acao) => prioridades.push({ nivel, periodo, acao })
  if (audit.unassignedInvalid)
    flag(1, null, "Validar linhas sem referência de empresa ou período e gerar nova exportação.")
  const meses = []
  for (const r of rows.values()) {
    if (r.registrosInvalidos || r.vinculosInconsistentes || r.divergenciasAdicionais)
      flag(
        1,
        r.mes,
        "Revisar dados inválidos e referências nos dois sentidos entre fatura, parcelas e saída antes de usar os totais.",
      )
    if (
      r.hipoteses.mesmoValorParcelaPaga.quantidade ||
      r.hipoteses.mesmoValorAvulsoNoDia.quantidade
    )
      flag(
        2,
        r.mes,
        "Comparar o extrato à saída da fatura e às despesas do mesmo valor. Só corrigir se for a mesma cobrança.",
      )
    if (r.hipoteses.mesmoValorParcelaPendente.quantidade)
      flag(
        2,
        r.mes,
        "Conferir se a fatura já paga inclui a parcela ainda aberta. Não pagar novamente sem verificar o extrato.",
      )
    if (
      r.faturasPagasSemParcelas.quantidade ||
      r.faturasSemSaidaAutomatica.quantidade ||
      r.quitadasSemVinculo.quantidade ||
      r.restanteFaturaCentavos
    )
      flag(
        3,
        r.mes,
        "Conferir parcelas avulsas, compras externas e pagamentos só na agenda. Ausência de vínculo pode ser legítima.",
      )
    if (r.mes <= mes || futuros.has(r.mes) || prioridades.at(-1)?.periodo === r.mes) meses.push(r)
  }
  prioridades.sort((a, b) => a.nivel - b.nivel)
  return {
    inicio,
    referencia: mes,
    fim,
    invalidosSemMes: audit.unassignedInvalid,
    faturasVencidasForaDoRecorte: outside,
    classificacao:
      prioridades[0]?.nivel === 1
        ? "dados_inconsistentes"
        : prioridades.length
          ? "conferir"
          : "sem_alertas",
    aviso:
      "Hipóteses podem se sobrepor. Valores iguais não comprovam duplicidade. Uma fatura e suas parcelas não devem ser somadas.",
    prioridades,
    meses,
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length < 3 || process.argv.length > 4) throw Error()
    const data = await conferir(...process.argv.slice(2))
    console.log(JSON.stringify(data, null, 2))
    if (data.prioridades.length) process.exitCode = 2
  } catch (e) {
    console.error(
      e.message === "ambiguous"
        ? "Seleção indisponível. Exige uma única empresa Branch ativa."
        : "Não foi possível conferir os dados. Verifique pasta, arquivos, período e existência de lançamentos.",
    )
    process.exitCode = 1
  }
}
