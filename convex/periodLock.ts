import { ConvexError } from "convex/values"
import type { Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"
export function latestClose(ctx: QueryCtx, organizationId: Id<"organizations">, month: string) {
  return ctx.db
    .query("financeMonthClosures")
    .withIndex("by_org_month", (q) => q.eq("organizationId", organizationId).eq("month", month))
    .order("desc")
    .first()
}
export async function assertOpen(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
  ...dates: (string | undefined)[]
) {
  for (const month of new Set(dates.flatMap((d) => (d ? [d.slice(0, 7)] : [])))) {
    const last = await latestClose(ctx, organizationId, month)
    if (last && !last.reopenedAt)
      throw new ConvexError(
        "Mês fechado. Reabra a DRE de " + month + " antes de alterar este lançamento.",
      )
  }
}
