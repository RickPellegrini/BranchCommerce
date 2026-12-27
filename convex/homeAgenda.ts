import { ConvexError, v } from "convex/values"
import { query, type QueryCtx } from "./_generated/server"
import { hasOrgPermission, requireActiveOrg, type ActiveOrg } from "./tenant"
import { stockSyncStale } from "../lib/mercadolivre/sync-health"
import { earlier } from "../lib/mercadolivre/full-planning"

const limit = 5
const stages = ["approval", "reserved", "packed"] as const

async function fullAgenda(ctx: QueryCtx, { organizationId }: ActiveOrg, today: string) {
  const through = earlier(today, -7)
  // Keep a large backlog from hiding today's pickups. Look ahead past the normal
  // window only if there are no active reminders.
  const groups = await Promise.all(
    stages.map(async (stage) => {
      const [past, upcoming] = await Promise.all([
        ctx.db
          .query("fullRemittances")
          .withIndex("by_organizationId_and_stage_and_date", (q) =>
            q.eq("organizationId", organizationId).eq("stage", stage).lt("date", today),
          )
          .order("desc")
          .take(limit + 1),
        ctx.db
          .query("fullRemittances")
          .withIndex("by_organizationId_and_stage_and_date", (q) =>
            q.eq("organizationId", organizationId).eq("stage", stage).gte("date", today),
          )
          .take(limit + 1),
      ])
      return {
        past: past.map((row) => ({ ...row, stage })),
        upcoming: upcoming.map((row) => ({ ...row, stage })),
      }
    }),
  )
  const past = groups.flatMap((g) => g.past).sort((a, b) => b.date.localeCompare(a.date))
  const upcoming = groups.flatMap((g) => g.upcoming).sort((a, b) => a.date.localeCompare(b.date))
  const soon = upcoming.filter((row) => row.date <= through)
  const future = past.length || soon.length ? soon : upcoming.slice(0, 1)
  const lateCount = Math.min(past.length, Math.max(2, limit - future.length))
  const selected = [...past.slice(0, lateCount).reverse(), ...future.slice(0, limit - lateCount)]
  const items = await Promise.all(
    selected.map(async (row) => {
      const task = row.stage === "approval" && row.taskId ? await ctx.db.get(row.taskId) : null
      const approval = task?.organizationId === organizationId ? task.status : null
      const stageLabel =
        row.stage === "packed"
          ? "Separado"
          : row.stage === "reserved"
            ? "Reservado"
            : approval === "approved"
              ? "Reserva autorizada"
              : approval === "returned"
                ? "Devolvido"
                : approval === "rejected"
                  ? "Rejeitado"
                  : "Em aprovação"
      return {
        id: row._id,
        name: row.name,
        date: row.date,
        stage: row.stage,
        stageLabel,
        units: row.items.reduce((n, i) => n + i.quantity, 0),
      }
    }),
  )
  return { items, truncated: past.length + soon.length > limit }
}

async function receiptsToday(ctx: QueryCtx, org: ActiveOrg, today: string) {
  const ownOnly = org.role === "purchasing"
  const scanLimit = ownOnly ? 100 : limit + 1
  const rows = await ctx.db
    .query("supplyReceipts")
    .withIndex("by_organizationId_and_date", (q) =>
      q.eq("organizationId", org.organizationId).eq("date", today),
    )
    .order("desc")
    .take(scanLimit)
  const items = []
  for (const row of rows) {
    const order = await ctx.db.get(row.purchaseId)
    if (
      !order ||
      order.organizationId !== org.organizationId ||
      (ownOnly && order.buyer !== org.authUserId)
    )
      continue
    if (items.length === limit) return { items, truncated: true }
    const invoice = await ctx.db.get(row.invoiceId)
    if (
      !invoice ||
      invoice.organizationId !== org.organizationId ||
      invoice.purchaseId !== order._id
    )
      continue
    items.push({
      id: row._id,
      purchaseId: row.purchaseId,
      date: row.date,
      invoice: invoice.number,
      units: row.lines.reduce((n, l) => n + l.good + l.damaged, 0),
      damaged: row.lines.reduce((n, l) => n + l.damaged, 0),
      discrepancy: row.discrepancy,
    })
  }
  return { items, truncated: rows.length === scanLimit }
}

export const list = query({
  args: { organizationId: v.id("organizations"), today: v.string() },
  handler: async (ctx, { organizationId, today }) => {
    const org = await requireActiveOrg(ctx)
    if (org.organizationId !== organizationId) throw new ConvexError("Confira a empresa ativa.")
    if (
      !/^20\d\d-\d\d-\d\d$/.test(today) ||
      !Number.isFinite(Date.parse(today)) ||
      new Date(today).toISOString().slice(0, 10) !== today
    )
      throw new ConvexError("Data inválida.")
    const stock = hasOrgPermission(org.role, "stock:manage")
    const purchasing = hasOrgPermission(org.role, "purchases:manage")
    const [full, receipts] = await Promise.all([
      stock ? fullAgenda(ctx, org, today) : null,
      stock || purchasing ? receiptsToday(ctx, org, today) : null,
    ])
    // The queue counts human approvals only. Surface sync failures independently,
    // without exposing seller IDs, provider responses or credentials to the home page.
    if (org.role === "owner" || org.role === "admin") {
      const settings = await ctx.db
        .query("fullConfig")
        .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
        .take(2)
      const current = settings[0]
      const watch =
        current?.enabled && settings.length === 1
          ? {
              simulation: !current.liveAt,
              since: current.lastSuccessAt ?? current.lastSync ?? current.updatedAt,
            }
          : undefined
      if (settings.length > 1 || watch) {
        const issue =
          settings.length > 1 || !!current?.lastError || stockSyncStale(watch?.since, Date.now())
        return {
          full,
          receipts,
          stockSyncWatch: watch,
          stockSyncIssue: issue ? { simulation: watch?.simulation ?? false } : undefined,
        }
      }
    }
    return { full, receipts }
  },
})
