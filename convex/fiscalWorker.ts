"use node"

import { v, type Infer } from "convex/values"
import { internalAction } from "./_generated/server"
import { internal } from "./_generated/api"
import { archiveFullInvoice } from "./fiscalImport"
import { accessToken } from "./fullSync"
import type { checkState } from "./fiscalSyncSchema"
import type { FullDifference } from "../lib/fiscal/reconcile-full"
import { createFullSource } from "../lib/fiscal/full-source"
import { SyncIssue } from "../lib/mercadolivre/full-reader"

type Result = {
  orderId: string
  state: Infer<typeof checkState>
  canceledKey?: string
  reason?: string
  difference?: FullDifference
}
type Failure = "access" | "limit" | "source" | "timeout" | "archive"

function blocked(e: unknown): Failure | undefined {
  if (e instanceof SyncIssue) {
    if (e.status === 429) return "limit"
    if (e.status === 401 || e.status === 403) return "access"
    if (e.status && e.status >= 500) return "source"
  }
  if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) return "timeout"
}

// Search returns only order references. Resolve each one against the current
// account, transaction and authorized XML. Never request issuance from this job.
export const run = internalAction({
  args: { jobId: v.id("fiscalSyncJobs"), lease: v.number() },
  returns: v.null(),
  handler: async (ctx, ticket): Promise<null> => {
    const work = await ctx.runQuery(internal.fiscalSync.work, ticket)
    if (!work) return null
    const { account, issuer, page } = work
    const scope = { sellerId: account.mlUserId, issuer }
    const results: Result[] = []
    let error: Failure | undefined
    const signal = AbortSignal.timeout(115000)
    try {
      const token = await accessToken(ctx, ticket, account)
      const reasons = new Map<string, string>()
      const source = createFullSource(token, signal, scope, (id, reason) => reasons.set(id, reason))
      if (page) {
        const fetched = await source.page({
          ...page,
          from: new Date(page.from).toISOString(),
          to: new Date(page.to).toISOString(),
          limit: 24,
        })
        if (
          !(await ctx.runMutation(internal.fiscalSync.enqueue, { ...ticket, ...page, ...fetched }))
        )
          return null
      }
      const orders = await ctx.runQuery(internal.fiscalSync.pending, ticket)
      // Limit outbound concurrency, and serialize writes to the same profile.
      for (let i = 0; i < orders.length && !error; i += 3) {
        if (signal.aborted || Date.now() + 25000 >= ticket.lease) {
          error = "timeout"
          break
        }
        const batch = orders.slice(i, i + 3)
        const values = await Promise.allSettled(batch.map((id) => source.read(id)))
        for (const [index, row] of values.entries()) {
          const orderId = batch[index]
          if (row.status === "rejected") {
            // A single shipment, pack or document can have more restrictive
            // permissions than the account and search endpoints.
            if (row.reason instanceof SyncIssue && row.reason.status === 403) {
              results.push({ orderId, state: "retry" })
              continue
            }
            const failure = blocked(row.reason)
            if (failure) error = failure
            else results.push({ orderId, state: "retry" })
            continue
          }
          const record = row.value
          if (record.orderId !== orderId) {
            results.push({ orderId, state: "review" })
            continue
          }
          if (record.status !== "authorized") {
            results.push({
              orderId,
              state: record.status,
              reason: reasons.get(orderId),
              canceledKey: record.status === "canceled" ? record.key : undefined,
            })
            continue
          }
          try {
            const saved = await archiveFullInvoice(ctx, {
              ...ticket,
              ...scope,
              organizationId: account.organizationId,
              accountId: account._id,
              orderId,
              packId: record.packId,
              key: record.key,
              bytes: record.bytes,
            })
            // A verified identity link and the XML are preserved even if the
            // financial values need attention. Reuse the regular review queue.
            if (saved === "review")
              results.push({ orderId, state: "review", reason: "archive_conflict" })
            else if (saved === "canceled") results.push({ orderId, state: "canceled" })
            else if (record.difference)
              results.push({
                orderId,
                state: "review",
                reason: "invoice_difference",
                difference: record.difference,
              })
            else results.push({ orderId, state: "linked" })
          } catch {
            // Preserve the queue on a lost acknowledgement. Archive replay is idempotent.
            error = "archive"
            break
          }
        }
      }
    } catch (e) {
      error = blocked(e) ?? "source"
    }
    await ctx.runMutation(internal.fiscalSync.complete, { ...ticket, results, error })
    return null
  },
})
