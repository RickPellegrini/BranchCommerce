import type { Doc } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"
import { cycleDay } from "../lib/finance/cards"
import { findCycle, cycleBill } from "./cardsCore"
export function monthNumber(date: string) {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7))
}
export function matchesCharge(l: Doc<"cardLines">, date: string, titleKey: string, amount: number) {
  return (
    !l.voided &&
    !l.creditFor &&
    l.amount === amount &&
    (subscriptionName(l.title) === titleKey ||
      (l.date === date && /^(csv|import):/.test(l.requestId)))
  )
}
export function activeSubscriptions(ctx: QueryCtx, card: Doc<"paymentCards">) {
  return ctx.db
    .query("cardSubscriptions")
    .withIndex("by_card_active_title", (q) =>
      q.eq("organizationId", card.organizationId).eq("cardId", card._id).eq("active", true),
    )
}
export function subscriptionName(title: string) {
  return title.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()
}

// Shared read budget for the timeline and payable summaries, including month boundaries.
export function forecastBudget() {
  return { remaining: 8000, truncated: false }
}
export function forecastDue(
  card: Doc<"paymentCards">,
  month: string,
  lines: { date: string; dueDate: string }[],
) {
  const earliest = lines.reduce<(typeof lines)[number] | undefined>(
    (best, line) => (!best || line.date < best.date ? line : best),
    undefined,
  )
  return earliest?.dueDate ?? cycleDay(month, card.due)
}
export async function forecastLines(
  ctx: QueryCtx,
  card: Doc<"paymentCards">,
  month: string,
  cycle: Doc<"cardCycles"> | undefined,
  subs: Doc<"cardSubscriptions">[],
  budget = forecastBudget(),
) {
  const candidates = subs.filter((s) => s.nextDue.slice(0, 7) <= month)
  const limit = Math.min(budget.remaining, 501)
  const recorded =
    cycle && candidates.length && limit
      ? await ctx.db
          .query("cardLines")
          .withIndex("by_organization_and_cycle", (q) =>
            q.eq("organizationId", card.organizationId).eq("cycleId", cycle._id),
          )
          .take(limit)
      : []
  budget.remaining -= recorded.length
  if (cycle && candidates.length && recorded.length === limit) {
    budget.truncated = true
    return []
  }
  const forecasts = candidates.flatMap((s) => {
    const offset = monthNumber(month) - monthNumber(s.nextDue)
    const date = cycleDay(s.nextDate.slice(0, 7), Number(s.date.slice(8)), offset)
    if (recorded.some((l) => matchesCharge(l, date, s.titleKey, s.amountCents))) return []
    return [
      {
        id: s._id,
        date,
        dueDate: cycleDay(month, s.dueDay),
        title: s.title,
        amount: s.amountCents,
      },
    ]
  })

  return forecasts
}

export async function projectedBills(
  ctx: QueryCtx,
  organizationId: Doc<"organizations">["_id"],
  months: string[],
) {
  const budget = forecastBudget()
  const cards = await ctx.db
    .query("paymentCards")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
    .take(201)
  const forecasts = []
  for (const card of cards.slice(0, 200)) {
    if (card.archived || card.payer !== "company") continue
    if (budget.remaining < 100) {
      budget.truncated = true
      break
    }
    const active = await activeSubscriptions(ctx, card).take(100)
    budget.remaining -= active.length
    for (const month of months) {
      const subs = active.filter((s) => !s.issue && s.runOn && s.nextDue.slice(0, 7) <= month)
      if (!subs.length) continue
      const cycle = await findCycle(ctx, card, month)
      const bill = cycle && (await cycleBill(ctx, cycle))
      if (cycle?.claimant || bill?.paidCents || bill?.approvalId || bill?.status === "paid")
        continue
      const lines = await forecastLines(ctx, card, month, cycle ?? undefined, subs, budget)
      if (!lines.length) continue
      const amount = (cycle?.total ?? 0) + lines.reduce((n, l) => n + l.amount, 0)
      if (amount > 0)
        forecasts.push({
          cardId: card._id,
          billId: bill?._id,
          title: "Fatura · " + card.alias + " · " + month,
          dueDate: cycle?.dueDate ?? forecastDue(card, month, lines),
          amount: amount / 100,
          description: lines.map((l) => l.title).join(", "),
        })
    }
  }
  return { forecasts, truncated: budget.truncated || cards.length > 200 }
}
