import type { Id } from "./_generated/dataModel"
import type { QueryCtx } from "./_generated/server"

// Legacy imports can leave multiple connections for the same tenant or seller.
// A Full operation needs an unambiguous match in both directions.
export async function fullAccount(
  ctx: Pick<QueryCtx, "db">,
  scope: { organizationId: Id<"organizations"> } | { sellerId: string },
) {
  const forOrg = (org: Id<"organizations">) =>
    ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_organization", (q) => q.eq("organizationId", org))
      .take(2)
  const forSeller = (id: string) =>
    ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_ml_user", (q) => q.eq("mlUserId", id))
      .take(2)
  const matches =
    "organizationId" in scope ? await forOrg(scope.organizationId) : await forSeller(scope.sellerId)
  if (!matches.length) return { account: null, conflict: false }
  const [candidate] = matches
  if (matches.length !== 1 || !candidate.mlUserId) return { account: null, conflict: true }
  const reverse =
    "organizationId" in scope
      ? await forSeller(candidate.mlUserId)
      : await forOrg(candidate.organizationId)
  if (reverse.length !== 1 || reverse[0]._id !== candidate._id)
    return { account: null, conflict: true }
  return { account: candidate, conflict: false }
}
