import { v } from "convex/values"
import { cardDate } from "../lib/finance/cards"
import { isCreditExpense } from "../lib/finance/cash"
import { lastDay, valueInventory, type CashEvent } from "../lib/finance/outlook"
import { stepMonth } from "../lib/finance/payment-calendar"
import { localDay } from "../lib/mercadolivre/full-planning"
import { query } from "./_generated/server"
import { projectedBills } from "./cardForecast"
import { forecast } from "./full"
import { fullAccount } from "./fullAccount"
import { hasOrgPermission, requireOrgPermission } from "./tenant"

const organizationId = v.id("organizations")

export const cash = query({
  args: {
    organizationId,
    today: v.string(),
    days: v.union(v.literal(30), v.literal(60), v.literal(90)),
  },
  handler: async (ctx, { organizationId, today, days }) => {
    const org = await requireOrgPermission(ctx, "finance:manage", organizationId)
    cardDate(today)
    const until = lastDay(today, days)
    const months: string[] = []
    for (let m = today.slice(0, 7); m <= until.slice(0, 7) && m <= "2099-12"; m = stepMonth(m, 1))
      months.push(m)
    const limit = 400
    const open = (kind: "receivable" | "payable", status: "pending" | "overdue") =>
      ctx.db
        .query("bills")
        .withIndex("by_organization_and_kind_and_status_and_dueDate", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("kind", kind)
            .eq("status", status)
            .lte("dueDate", until),
        )
        .take(limit + 1)
    const [batches, future, stock, estimates] = await Promise.all([
      Promise.all([
        open("payable", "pending"),
        open("payable", "overdue"),
        open("receivable", "pending"),
        open("receivable", "overdue"),
      ]),
      ctx.db
        .query("transactions")
        .withIndex("by_organization_date", (q) =>
          q.eq("organizationId", organizationId).gt("date", today).lte("date", until),
        )
        .take(1001),
      hasOrgPermission(org.role, "stock:manage")
        ? ctx.db
            .query("supplyInventory")
            .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
            .take(501)
        : null,
      projectedBills(ctx, organizationId, months),
    ])
    const inventory =
      stock && stock.length <= 500 && stock.length > 0 ? valueInventory(stock) : null
    const stockStatus = !stock
      ? "restricted"
      : stock.length > 500
        ? "partial"
        : !stock.length
          ? "empty"
          : "ready"
    const summary = { organizationId, today, until, inventory, stockStatus }
    if (
      batches.some((batch) => batch.length > limit) ||
      future.length > 1000 ||
      estimates.truncated
    )
      return { ...summary, events: null }

    const events: CashEvent[] = []
    const linked = new Set<string>()
    const billed = new Map<string, number>()
    for (const bill of batches.flat()) {
      if (bill.cashTransactionId) linked.add(bill.cashTransactionId)
      for (const id of bill.approvedInstallments ?? []) linked.add(id)
      if (bill.recognitionOnly || bill.agendaOnly || bill.reimbursementOnHold) continue
      const cents = Math.round(bill.amount * 100) - (bill.paidCents ?? 0)
      if (cents <= 0) continue
      const receive = bill.kind === "receivable"
      const card = bill.type === "card" || !!bill.cardCycleId
      if (card && !receive) billed.set(bill._id, cents)
      events.push({
        title: bill.title.slice(0, 140),
        date: bill.dueDate,
        source: receive ? "receivable" : card ? "card" : "bill",
        cents: receive ? cents : -cents,
      })
    }
    // projectedBills returns the WHOLE cycle (posted plus forecast). Only the
    // incremental subscription is new when a real invoice is already present.
    for (const estimate of estimates.forecasts) {
      if (estimate.dueDate < today || estimate.dueDate > until) continue
      const posted = estimate.billId ? billed.get(estimate.billId) : 0
      if (posted === undefined) continue
      const extra = Math.round(estimate.amount * 100) - posted
      if (extra > 0)
        events.push({
          title: estimate.title + " · " + estimate.description.slice(0, 120),
          date: estimate.dueDate,
          source: "subscription",
          cents: -extra,
        })
    }
    // Future manual entries only. A marketplace sale isn't a cash release.
    // Installments use the invoice due date, never their purchase date.
    for (const tx of future) {
      if (
        tx.payableId ||
        linked.has(tx._id) ||
        tx.externalSource ||
        tx.externalOrderId ||
        tx.linkedSourceTransactionId ||
        tx.payStatus === "paid" ||
        isCreditExpense(tx)
      )
        continue
      events.push({
        title: tx.description.slice(0, 140),
        date: tx.date,
        source: "manual",
        cents: Math.round(tx.amount * 100) * (tx.kind === "income" ? 1 : -1),
      })
    }
    return { ...summary, events }
  },
})

// Reuse the exact validation and reservation rules of Full. Return only the
// calculations for the stock page, never credentials, raw orders or documents.
export const stock = query({
  args: { organizationId, today: v.string() },
  handler: async (ctx, { organizationId, today }) => {
    const org = await requireOrgPermission(ctx, "stock:manage", organizationId)
    if (!hasOrgPermission(org.role, "finance:manage"))
      throw Error("Acesso restrito à administração.")
    const { account, conflict } = await fullAccount(ctx, { organizationId })
    if (!account || today !== localDay(Date.now()))
      return { available: false, conflict, products: [] }
    const rows = await forecast(ctx, organizationId, account.mlUserId, true)
    return {
      available: true,
      conflict,
      products: rows.map((p) => ({
        productId: p.productId,
        version: p.version,
        units: p.units ?? null,
        available: p.available,
        full: p.full,
        transit: p.transit,
        days: p.days,
        suggest: p.suggest ?? null,
        transferQty: p.transferQty,
        plan: p.plan ?? null,
        reason: p.review?.reason || (p.countReview ? "Conferência em aberto." : ""),
      })),
    }
  },
})
