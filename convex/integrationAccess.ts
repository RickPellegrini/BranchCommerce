import { v } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import type { MutationCtx, QueryCtx } from "./_generated/server"

// The same connection is used by Settings (/users/me), orders and Full.
// Preserve the existing index order even when legacy rows are still present.
export function workspaceMlAccount(ctx: Pick<QueryCtx, "db">, organizationId: Id<"organizations">) {
  return ctx.db
    .query("mercadoLivreAccounts")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
    .first()
}

/** The existing shared backend key is required in addition to tenant authorization.
 * No provider credential may be returned to a browser Convex client.
 */
export function requireIntegrationServerKey(provided: string | undefined) {
  const expected = process.env.STORE_SERVER_KEY ?? process.env.TOKEN_ENCRYPTION_KEY
  if (!expected || !provided || provided.length !== expected.length) {
    throw new Error("Acesso de integracao restrito ao servidor.")
  }
  let difference = 0
  for (let i = 0; i < expected.length; i++) {
    difference |= expected.charCodeAt(i) ^ provided.charCodeAt(i)
  }
  if (difference !== 0) throw new Error("Acesso de integracao restrito ao servidor.")
}

// A refresh token is single-use. Both server runtimes must hold this exact
// account's lease before going to the provider, not just when persisting it.
export const refreshGuard = {
  accountId: v.id("mercadoLivreAccounts"),
  mlUserId: v.string(),
  updatedAt: v.number(),
  refreshId: v.string(),
}
type Guard = {
  accountId: Id<"mercadoLivreAccounts">
  mlUserId: string
  updatedAt: number
  refreshId: string
}
type Account = Doc<"mercadoLivreAccounts">
export async function claimRefresh(ctx: MutationCtx, account: Account | null, guard: Guard) {
  if (
    !account ||
    account._id !== guard.accountId ||
    account.mlUserId !== guard.mlUserId ||
    !guard.refreshId ||
    guard.refreshId.length > 64
  )
    return { status: "changed" } as const
  if (account.updatedAt !== guard.updatedAt)
    return account.updatedAt > guard.updatedAt && account.expiresAt > Date.now() + 30000
      ? ({ status: "updated", account } as const)
      : ({ status: "changed" } as const)
  if ((account.refreshLease?.until ?? 0) > Date.now()) return { status: "busy" } as const
  await ctx.db.patch(account._id, {
    refreshLease: { id: guard.refreshId, until: Date.now() + 30000 },
  })
  return { status: "acquired" } as const
}

type Credentials = Pick<
  Account,
  "accessToken" | "refreshToken" | "expiresIn" | "tokenType" | "scope"
>
export async function finishRefresh(
  ctx: MutationCtx,
  account: Account | null,
  guard: Guard,
  credentials?: Credentials,
) {
  if (
    !account ||
    account._id !== guard.accountId ||
    account.updatedAt !== guard.updatedAt ||
    account.mlUserId !== guard.mlUserId ||
    account.refreshLease?.id !== guard.refreshId
  )
    return false
  if (!credentials) {
    await ctx.db.patch(account._id, { refreshLease: undefined })
    return true
  }
  const { accessToken, refreshToken, expiresIn } = credentials
  if (
    account.refreshLease.until <= Date.now() ||
    !accessToken ||
    !refreshToken ||
    !Number.isSafeInteger(expiresIn) ||
    expiresIn <= 0
  )
    return false
  await ctx.db.patch(account._id, {
    accessToken,
    refreshToken,
    expiresIn,
    expiresAt: Date.now() + expiresIn * 1000,
    scope: credentials.scope ?? account.scope,
    tokenType: credentials.tokenType ?? account.tokenType,
    updatedAt: Math.max(Date.now(), account.updatedAt + 1),
    refreshLease: undefined,
  })
  return true
}
