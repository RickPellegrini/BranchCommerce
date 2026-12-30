import { countsInCash, isCreditExpense, isPaidCredit, isPendingCredit } from "./cash"
import type { FinancialTransaction } from "./types"

type Entry = Pick<
  FinancialTransaction,
  | "categoryId"
  | "kind"
  | "amount"
  | "payableId"
  | "paymentMethod"
  | "installmentPlanId"
  | "payStatus"
> & {
  stockCents?: number
  feeCents?: number
  externalSource?: string
  taxPeriod?: string
}
type Category = { _id: string; name: string; kind: Entry["kind"] }
type Bill = { _id: string; type?: string; cardCycleId?: string }
const sources = {
  direct: "Caixa",
  payable: "Contas a pagar",
  invoice: "Fatura ou reembolso",
  credit: "Parcela paga avulsa",
  fees: "Encargos de cartão",
} as const
type Group = {
  id: string
  name: string
  kind: Entry["kind"]
  amount: number
  count: number
  source: string
}
export const excludedReasons = {
  pending: "Parcelas pendentes, sem saída de caixa",
  linked: "Parcelas já vinculadas a faturas",
  stock: "Compras de estoque, custo apurado na venda",
  marketplace: "Vendas do Mercado Livre, apuradas por pedido",
  tax: "Pagamento de tributos no caixa. Confira o DAS em Impostos e os demais em Outras despesas",
  review: "Crédito sem vínculo com fatura, conferir no caixa",
  invalid: "Lançamentos com categoria, vínculo ou valor inconsistente",
}
type Reason = keyof typeof excludedReasons
const cents = (amount: number) => Math.round(amount * 100)
const valid = (n: number) => Number.isSafeInteger(n) && n >= 0

// Only explicit references identify the source. Matching names, dates and amounts
// are not evidence that a manual payment belongs to a particular invoice.
export function reconcileDreCash(entries: Entry[], categories: Category[], bills: Bill[]) {
  const byCategory = new Map(categories.map((c) => [c._id, c]))
  const byBill = new Map<string, Bill>(bills.map((b) => [b._id, b]))
  const groups = new Map<string, Group>()
  const excluded = new Map<Reason, { reason: Reason; count: number; amount: number }>()
  function hold(reason: Reason, amount: number) {
    const row = excluded.get(reason) ?? { reason, count: 0, amount: 0 }
    row.count++
    row.amount += valid(amount) ? amount : 0
    excluded.set(reason, row)
  }
  function add(c: Category, origin: keyof typeof sources, amount: number) {
    if (!amount) return
    const id = c._id + "-" + origin
    const row = groups.get(id) ?? {
      id,
      name: c.name,
      kind: c.kind,
      source: sources[origin],
      amount: 0,
      count: 0,
    }
    row.amount += amount
    row.count++
    groups.set(id, row)
  }
  const invoice = (b?: Bill) => b?.type === "card" || !!b?.cardCycleId
  const hasInvoice = bills.some(invoice)
  for (const t of entries) {
    const amount = cents(t.amount)
    if (!countsInCash(t)) {
      hold(isPendingCredit(t) ? "pending" : "linked", amount)
      continue
    }
    const category = byCategory.get(t.categoryId)
    const bill = t.payableId ? byBill.get(t.payableId) : undefined
    const stock = t.stockCents ?? 0
    const fees = t.feeCents ?? 0
    if (
      !category ||
      category.kind !== t.kind ||
      (t.payableId && !bill) ||
      !valid(amount) ||
      !valid(stock) ||
      !valid(fees) ||
      stock + fees > amount ||
      (t.taxPeriod !== undefined &&
        (t.kind !== "expense" ||
          stock > 0 ||
          fees > 0 ||
          (bill && bill.type !== "tax") ||
          !/^20\d{2}-(0[1-9]|1[0-2])$/.test(t.taxPeriod))) ||
      (t.kind === "income" && (bill || stock || fees))
    ) {
      hold("invalid", amount)
      continue
    }
    if (t.externalSource === "mercado_livre") {
      hold("marketplace", amount)
      continue
    }
    if (bill?.type === "tax" || t.taxPeriod !== undefined) {
      hold("tax", amount)
      continue
    }
    if (stock) hold("stock", stock)
    add(category, "fees", fees)
    const residual = amount - stock - fees
    if (!residual) continue
    if (isCreditExpense(t)) {
      // A historical payment may already be in the month's invoice. Keep it
      // visible in cash and withhold it from the DRE until it is reconciled.
      if (hasInvoice || !isPaidCredit(t)) hold("review", residual)
      else add(category, "credit", residual)
      continue
    }
    add(category, invoice(bill) ? "invoice" : bill ? "payable" : "direct", residual)
  }
  return {
    groups: Array.from(groups.values(), (g) => ({ ...g, amount: g.amount / 100 })),
    excluded: Array.from(excluded.values(), (g) => ({ ...g, amount: g.amount / 100 })),
    needsReview: excluded.has("invalid") || excluded.has("review"),
  }
}
export type DreCash = ReturnType<typeof reconcileDreCash>
