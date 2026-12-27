import type { FinancialTransaction } from "./types"

type CashEntry = Pick<
  FinancialTransaction,
  "kind" | "paymentMethod" | "payStatus" | "installmentPlanId" | "payableId"
>

// Older installment records can have a plan ID without a payment method.
// Never infer a payment state from the date, description or amount.
export function isCreditExpense(entry: CashEntry) {
  return (
    entry.kind === "expense" &&
    (entry.paymentMethod === "credit" || (entry.paymentMethod == null && !!entry.installmentPlanId))
  )
}

export function isPendingCredit(entry: CashEntry) {
  return entry.payStatus === "pending" && isCreditExpense(entry)
}

export function isPaidCredit(entry: CashEntry) {
  return entry.payStatus === "paid" && isCreditExpense(entry)
}

export function countsInCash(entry: CashEntry) {
  // A linked installment is covered by the invoice. Only its payment can post cash.
  return !isPendingCredit(entry) && !(isPaidCredit(entry) && entry.payableId)
}
