// Run with Node 20 against an extracted Convex export. Never logs IDs or source fields.
// Transaction months follow transaction.date. Invoice months follow bill.dueDate.
// The balance is monthly income less expenses, without a carried opening balance.
import { createReadStream } from "node:fs"
import { join, resolve } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/
const id = (value) => typeof value === "string" && !!value.trim()
const validDate = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value
function safe(value) {
  if (!Number.isSafeInteger(value)) throw new Error("Limite numérico excedido.")
  return value
}
const amountOK = (amount) =>
  Number.isFinite(amount) &&
  amount > 0 &&
  Number.isSafeInteger(Math.round(amount * 100)) &&
  Math.round(amount * 100) / 100 === amount
const bucket = () => ({ count: 0, cents: 0 })
function add(group, cents) {
  group.count++
  group.cents = safe(group.cents + cents)
}
function row(month) {
  return {
    month,
    beforeCents: 0,
    afterCents: 0,
    deltaCents: 0,
    pendingLinked: bucket(),
    pendingUnlinked: bucket(),
    paidLinked: bucket(),
    paidUnlinked: bucket(),
    unlinkedInvoices: bucket(),
    paidUnlinkedInvoices: bucket(),
    invalidRecords: 0,
    inconsistentLinks: 0,
  }
}
// Keep in sync with lib/finance/cash.ts. The CLI is dependency-free on Node 20.
function credit(tx) {
  return (
    tx.kind === "expense" &&
    (tx.paymentMethod === "credit" || (tx.paymentMethod == null && !!tx.installmentPlanId))
  )
}
export async function auditCredit(root, organizationId, start, end) {
  if (
    !id(root) ||
    !id(organizationId) ||
    !monthPattern.test(start) ||
    !monthPattern.test(end) ||
    start > end
  )
    throw new Error("Parâmetros inválidos.")
  const months = new Map()
  for (let month = start; month <= end; ) {
    if (months.size >= 1200) throw new Error("Intervalo muito longo.")
    months.set(month, row(month))
    if (month === end) break
    const [y, m] = month.split("-").map(Number)
    month =
      String(y + Number(m === 12)).padStart(4, "0") + "-" + String((m % 12) + 1).padStart(2, "0")
  }
  let unassignedInvalid = 0,
    matched = false
  const transactions = new Map(),
    bills = new Map()
  for (const [table, records, dateKey] of [
    ["transactions", transactions, "date"],
    ["bills", bills, "dueDate"],
  ]) {
    const stream = createReadStream(join(root, table, "documents.jsonl"), { encoding: "utf8" })
    const lines = createInterface({ input: stream, crlfDelay: Infinity })
    for await (const line of lines) {
      if (!line.trim()) continue
      let doc
      try {
        doc = JSON.parse(line)
      } catch {
        unassignedInvalid++
        continue
      }
      if (!id(doc?.organizationId)) {
        unassignedInvalid++
        continue
      }
      if (doc.organizationId !== organizationId) continue
      matched = true
      const date = doc[dateKey]
      const period = typeof date === "string" ? months.get(date.slice(0, 7)) : undefined
      const invalid = () => {
        if (period) period.invalidRecords++
        else unassignedInvalid++
      }
      if (!id(doc._id) || records.has(doc._id) || !validDate(date) || !amountOK(doc.amount)) {
        invalid()
        continue
      }
      if (table === "transactions") {
        if (!["expense", "income"].includes(doc.kind)) {
          invalid()
          continue
        }
        if (
          (doc.payableId != null && !id(doc.payableId)) ||
          (credit(doc) && !["paid", "pending"].includes(doc.payStatus)) ||
          (doc.paymentMethod != null &&
            !["pix", "debit", "credit", "boleto"].includes(doc.paymentMethod))
        )
          invalid()
      } else {
        if (!["payable", "receivable"].includes(doc.kind)) {
          invalid()
          continue
        }
        if (
          !["pending", "overdue", "paid"].includes(doc.status) ||
          (doc.installmentIds != null &&
            (!Array.isArray(doc.installmentIds) || !doc.installmentIds.every(id))) ||
          (doc.cashTransactionId != null && !id(doc.cashTransactionId)) ||
          (doc.paidOn != null && !validDate(doc.paidOn))
        )
          invalid()
      }
      records.set(doc._id, doc)
    }
  }
  if (!matched) throw new Error("Empresa ausente na exportação.")
  const cents = (doc) => Math.round(doc.amount * 100)
  const links = (b) => (Array.isArray(b?.installmentIds) ? b.installmentIds : [])
  const validCash = (b, t) =>
    b?.kind === "payable" &&
    b.status === "paid" &&
    t?.kind === "expense" &&
    b.cashTransactionId === t._id &&
    t.payableId === b._id &&
    b.paidOn === t.date &&
    b.amount === t.amount &&
    b.categoryId === t.categoryId &&
    !credit(t)
  const validPart = (b, t) =>
    b?.kind === "payable" &&
    b.type === "card" &&
    b.status === "paid" &&
    !!t &&
    credit(t) &&
    t.payStatus === "paid" &&
    t.payableId === b._id &&
    links(b).includes(t._id)
  for (const tx of transactions.values()) {
    const r = months.get(tx.date.slice(0, 7))
    if (!r) continue
    const value = cents(tx)
    const amount = tx.kind === "income" ? value : -value
    const part = credit(tx) && ["paid", "pending"].includes(tx.payStatus)
    r.beforeCents = safe(r.beforeCents + amount)
    if (!part || (tx.payStatus === "paid" && !tx.payableId))
      r.afterCents = safe(r.afterCents + amount)
    if (part) add(r[tx.payStatus + (tx.payableId ? "Linked" : "Unlinked")], value)
    const bill = bills.get(tx.payableId)
    if (tx.payableId && !(validCash(bill, tx) || validPart(bill, tx))) r.inconsistentLinks++
  }
  for (const b of bills.values()) {
    const r = months.get(b.dueDate.slice(0, 7))
    if (!r || b.kind !== "payable") continue
    const ids = links(b)
    if (b.type === "card" && !ids.length) {
      add(r.unlinkedInvoices, cents(b))
      if (b.status === "paid") add(r.paidUnlinkedInvoices, cents(b))
    }
    let total = 0
    const bad = ids.some((key) => {
      const entry = transactions.get(key)
      if (!validPart(b, entry)) return true
      total = safe(total + cents(entry))
      return false
    })
    if (
      bad ||
      new Set(ids).size !== ids.length ||
      total > cents(b) ||
      (b.cashTransactionId && !validCash(b, transactions.get(b.cashTransactionId)))
    )
      r.inconsistentLinks++
  }
  for (const r of months.values()) r.deltaCents = safe(r.afterCents - r.beforeCents)
  const rows = Array.from(months.values())
  return {
    unassignedInvalid,
    needsReview: !!unassignedInvalid || rows.some((r) => r.inconsistentLinks || r.invalidRecords),
    months: rows,
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 6) throw new Error()
    const result = await auditCredit(...process.argv.slice(2))
    console.log(JSON.stringify(result, null, 2))
    if (result.needsReview) process.exitCode = 2
  } catch {
    console.error(
      "Auditoria indisponível. Confira a pasta, os arquivos, a empresa e o intervalo. Uso: node scripts/audit-credit.mjs PASTA EMPRESA YYYY-MM YYYY-MM",
    )
    process.exitCode = 1
  }
}
