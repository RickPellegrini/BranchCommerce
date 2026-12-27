import type { Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"
import { workspaceMlAccount } from "./integrationAccess"

const maxSellerLinks = 10
const conflict = { account: null, conflict: true } as const
const missing = { account: null, conflict: false } as const

export async function fullAccount(
  ctx: Pick<QueryCtx, "db">,
  scope: { organizationId: Id<"organizations"> } | { sellerId: string },
) {
  // Never select a credential from a webhook or a secondary legacy connection.
  const primary =
    "organizationId" in scope ? await workspaceMlAccount(ctx, scope.organizationId) : null
  if ("organizationId" in scope && !primary) return missing
  const sellerId = "sellerId" in scope ? scope.sellerId : primary?.mlUserId
  if (!sellerId || !/^\d{1,20}$/.test(sellerId)) return conflict

  // Duplicates within the same company are harmless. Reject an incomplete scan
  // or a seller shared across tenants even if the first two rows look identical.
  const links = await ctx.db
    .query("mercadoLivreAccounts")
    .withIndex("by_ml_user", (q) => q.eq("mlUserId", sellerId))
    .take(maxSellerLinks + 1)
  if (!links.length) return missing
  const org = primary?.organizationId ?? links[0].organizationId
  if (links.length > maxSellerLinks || links.some((l) => l.organizationId !== org)) return conflict
  const account = primary ?? (await workspaceMlAccount(ctx, org))
  if (!account || account.mlUserId !== sellerId || !links.some((l) => l._id === account._id))
    return conflict

  // A disconnection or a relink must never retarget an existing stock automation.
  const cfg = await ctx.db
    .query("fullConfig")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", org))
    .take(2)
  if (cfg.length > 1 || (cfg[0] && cfg[0].sellerId !== sellerId)) return conflict
  return { account, conflict: false }
}
