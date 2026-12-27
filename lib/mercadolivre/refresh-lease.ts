// Only Node server code runs the waits. The lock itself is a Convex mutation.
import { randomUUID } from "node:crypto"
import { setTimeout as pause } from "node:timers/promises"
import type { Doc } from "../../convex/_generated/dataModel"
import { SyncIssue } from "./full-reader"
type Account = Doc<"mercadoLivreAccounts">
type Guard = Pick<Account, "mlUserId" | "updatedAt"> & {
  accountId: Account["_id"]
  refreshId: string
}
type Claim = { status: "acquired" | "changed" | "busy" } | { status: "updated"; account: Account }
export async function withRefreshLease<T>(
  account: Account,
  claim: (guard: Guard) => Promise<Claim>,
  reuseCurrent: (account: Account) => T,
  rotate: (guard: Guard) => Promise<T>,
  release: (guard: Guard) => Promise<unknown>,
): Promise<T> {
  const guard = {
    accountId: account._id,
    mlUserId: account.mlUserId,
    updatedAt: account.updatedAt,
    refreshId: randomUUID(),
  }
  for (const wait of [0, 200, 400, 800, 1600, 2500, 3000, 3000]) {
    if (wait) await pause(wait)
    const state = await claim(guard)
    if (state.status === "updated") return reuseCurrent(state.account)
    if (state.status === "changed")
      throw new SyncIssue("A conta mudou durante a renovação. Confira a conexão.")
    if (state.status === "busy") continue
    try {
      return await rotate(guard)
    } catch (error) {
      await release(guard).catch(() => null)
      throw error
    }
  }
  throw new SyncIssue("Já existe uma renovação em andamento. Aguarde e tente novamente.")
}
