import { paginationOptsValidator } from "convex/server"
import { v, type Infer } from "convex/values"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import {
  internalMutation,
  internalQuery,
  query,
  mutation,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server"
import { getBranchOrganizationId } from "./branchOrganization"
import { fullAccount } from "./fullAccount"
import { billingAccess } from "./billingAccess"
import { requireOrgPermission } from "./tenant"
import { claimRefresh, refreshGuard } from "./integrationAccess"
import { checkState, syncCounts, fullDifferenceFields } from "./fiscalSyncSchema"
import schema from "./schema"

type Job = Doc<"fiscalSyncJobs">
type Scope = Pick<Job, "organizationId" | "accountId" | "sellerId" | "issuer">
const minute = 60000,
  day = 1440 * minute,
  span = 28 * day
const orgArgs = { organizationId: v.id("organizations") }
const leaseArgs = { jobId: v.id("fiscalSyncJobs"), lease: v.number() }
type Ticket = { jobId: Id<"fiscalSyncJobs">; lease: number }
const empty = () => ({
  queued: 0,
  linked: 0,
  other: 0,
  pending: 0,
  retry: 0,
  review: 0,
  canceled: 0,
})
const byOrg = (ctx: QueryCtx, org: Id<"organizations">) =>
  ctx.db
    .query("fiscalSyncJobs")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", org))
    .unique()
const byOrder = (ctx: QueryCtx, jobId: Job["_id"], id: string) =>
  ctx.db
    .query("fiscalSyncOrders")
    .withIndex("by_jobId_and_orderId", (q) => q.eq("jobId", jobId).eq("orderId", id))
    .unique()
const due = (ctx: QueryCtx, jobId: Job["_id"]) =>
  ctx.db
    .query("fiscalSyncOrders")
    .withIndex("by_jobId_and_due", (q) => q.eq("jobId", jobId).lte("due", Date.now()))
const same = (a: Scope, b: Scope) =>
  a.organizationId === b.organizationId &&
  a.sellerId === b.sellerId &&
  a.issuer === b.issuer &&
  a.accountId === b.accountId
async function live(ctx: QueryCtx) {
  const organizationId = getBranchOrganizationId()
  if (
    !organizationId ||
    (await ctx.db.get(organizationId))?.status !== "active" ||
    !(await billingAccess(ctx, organizationId)).gestao
  )
    return null
  const profile = await ctx.db
    .query("fiscalProfiles")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
    .unique()
  if (!profile || !/^[A-Z0-9]{12}\d{2}$/.test(profile.issuer)) return null
  const { account } = await fullAccount(ctx, { organizationId })
  if (!account || !account.accessToken) return null
  return {
    account,
    scope: {
      organizationId,
      accountId: account._id,
      sellerId: account.mlUserId,
      issuer: profile.issuer,
    },
  }
}
async function checked(ctx: QueryCtx, args: Ticket) {
  const job = await ctx.db.get(args.jobId)
  if (!job || !args.lease || job.lease !== args.lease || job.lease <= Date.now()) return null
  const current = await live(ctx)
  return current && same(job, current.scope) ? { job, ...current } : null
}
export async function validJob(ctx: QueryCtx, a: Ticket & Scope) {
  const current = await checked(ctx, a)
  return !!current && same(current.scope, a)
}
const period = (now: number) => {
  const start = new Date(now)
  start.setUTCFullYear(start.getUTCFullYear() - 1)
  return {
    since: start.getTime(),
    from: now - span,
    to: now,
    firstScan: now,
    history: true,
    offset: 0,
  }
}
const scanning = (job: Job) => job.history || job.to > (job.lastScan ?? 0)

async function launch(ctx: MutationCtx, manual: boolean, recheck = false) {
  const current = await live(ctx)
  if (!current) return false
  const { scope } = current
  const now = Date.now()
  let job = await byOrg(ctx, scope.organizationId)
  if (!job) {
    const id = await ctx.db.insert("fiscalSyncJobs", {
      ...scope,
      ...period(now),
      lease: 0,
      failures: 0,
      counts: empty(),
      nextAt: now,
    })
    job = await ctx.db.get(id)
  }
  if (!job || job.lease > now) return false
  // A reconnect creates a fresh credential document. Never migrate a cursor to
  // another seller, issuer or tenant. Invalidate every old worker first.
  if (!same({ ...job, accountId: scope.accountId }, scope)) return false
  if (job.accountId !== scope.accountId) await ctx.db.patch(job._id, { accountId: scope.accountId })
  if (manual && now - (job.lastManual ?? 0) < minute) return false
  if (job.error && job.nextAt > now && (!manual || job.error.startsWith("Limite"))) return false
  if (
    recheck &&
    (job.recheckBefore || now - (job.lastReview ?? 0) < 5 * minute || !job.counts.review)
  )
    return false
  // A fixed cutoff prevents a persistent mismatch being picked up twice in
  // one replay. Preserve all linked orders and all outstanding rate limits.
  let recheckBefore = recheck ? now : job.recheckBefore
  if (manual && !recheck && !recheckBefore && job.counts.review > 0) {
    const sample = await ctx.db
      .query("fiscalSyncOrders")
      .withIndex("by_jobId_and_state", (q) => q.eq("jobId", job._id).eq("state", "review"))
      .take(10)
    for (const row of sample) if (!row.reason) await ctx.db.patch(row._id, { due: 0 })
  }
  if (recheckBefore && (job.nextAt <= now || manual)) {
    const cutoff = recheckBefore
    const batch = await ctx.db
      .query("fiscalSyncOrders")
      .withIndex("by_jobId_and_state_and_checkedAt", (q) =>
        q.eq("jobId", job._id).eq("state", "review").lt("checkedAt", cutoff),
      )
      .take(25)
    for (const row of batch.slice(0, 24)) await ctx.db.patch(row._id, { due: 0 })
    if (batch.length <= 24) recheckBefore = undefined
  }
  const newScan = !scanning(job) && (manual || now - (job.lastScan ?? 0) >= 15 * minute)
  if (
    !manual &&
    (job.nextAt > now ||
      (!recheckBefore && !scanning(job) && !newScan && !(await due(ctx, job._id).first())))
  )
    return false
  const lease = now + 180000
  await ctx.db.patch(job._id, {
    lease,
    recheckBefore,
    ...(recheck ? { lastReview: now } : {}),
    ...(manual ? { lastManual: now } : {}),
    ...(newScan
      ? {
          from: Math.max(job.since, (job.lastScan ?? job.firstScan) - 60 * minute),
          to: Math.min(now, (job.lastScan ?? job.firstScan) + span),
          offset: 0,
          expected: undefined,
        }
      : {}),
  })
  await ctx.scheduler.runAfter(0, internal.fiscalWorker.run, { jobId: job._id, lease })
  return true
}
export const tick = internalMutation({
  args: {},
  returns: v.boolean(),
  handler: (ctx) => launch(ctx, false),
})
export const refresh = mutation({
  args: { ...orgArgs, recheck: v.optional(v.boolean()) },
  returns: v.boolean(),
  handler: async (ctx, { organizationId, recheck }) => {
    await requireOrgPermission(ctx, "integrations:manage", organizationId)
    if (organizationId !== getBranchOrganizationId()) return false
    return launch(ctx, true, recheck)
  },
})
const accountFields = v.object({
  ...schema.tables.mercadoLivreAccounts.validator.fields,
  _id: v.id("mercadoLivreAccounts"),
  _creationTime: v.number(),
})
export const beginRefresh = internalMutation({
  args: { ...leaseArgs, ...refreshGuard },
  returns: v.union(
    v.object({ status: v.union(v.literal("acquired"), v.literal("changed"), v.literal("busy")) }),
    v.object({ status: v.literal("updated"), account: accountFields }),
  ),
  handler: async (ctx, a) => claimRefresh(ctx, (await checked(ctx, a))?.account ?? null, a),
})
const pageShape = { from: v.number(), to: v.number(), offset: v.number(), history: v.boolean() }
export const work = internalQuery({
  args: leaseArgs,
  returns: v.union(
    v.null(),
    v.object({
      account: accountFields,
      issuer: v.string(),
      page: v.union(v.null(), v.object(pageShape)),
    }),
  ),
  handler: async (ctx, a) => {
    const c = await checked(ctx, a)
    if (!c) return null
    const { from, to, offset, history } = c.job
    return {
      account: c.account,
      issuer: c.job.issuer,
      page: scanning(c.job) ? { from, to, offset, history } : null,
    }
  },
})

// Save the queue and the next offset in one transaction. If the worker is killed,
// the next lease will resume with all unprocessed orders still present.
export const enqueue = internalMutation({
  args: {
    ...leaseArgs,
    ...pageShape,
    orderIds: v.array(v.string()),
    total: v.number(),
    nextOffset: v.union(v.null(), v.number()),
  },
  returns: v.boolean(),
  handler: async (ctx, a) => {
    const c = await checked(ctx, a)
    if (!c) return false
    const j = c.job,
      ids = new Set(a.orderIds)
    if (
      j.from !== a.from ||
      j.to !== a.to ||
      j.offset !== a.offset ||
      j.history !== a.history ||
      !scanning(j) ||
      ids.size !== a.orderIds.length ||
      ids.size > 50 ||
      a.orderIds.some((id) => !/^\d{1,24}$/.test(id)) ||
      !Number.isSafeInteger(a.total) ||
      a.total < 0 ||
      (a.nextOffset !== null &&
        (!ids.size || a.nextOffset !== a.offset + ids.size || a.nextOffset >= a.total)) ||
      (a.nextOffset === null && a.total > a.offset + ids.size)
    )
      throw Error("Página inválida.")
    // Split dense periods before reaching the search offset ceiling. Adjacent
    // windows overlap at their boundary. The per-order index absorbs repeats.
    if (a.total > 950 && j.to - j.from > 3600000) {
      const mid = Math.floor((j.from + j.to) / 2)
      await ctx.db.patch(j._id, {
        ...(j.history
          ? { from: mid }
          : j.lastScan && j.from < j.lastScan
            ? { from: j.lastScan }
            : { to: mid }),
        offset: 0,
        expected: undefined,
      })
      return true
    }
    const counts = { ...j.counts }
    for (const orderId of ids) {
      const record = await byOrder(ctx, j._id, orderId)
      if (!record) {
        await ctx.db.insert("fiscalSyncOrders", {
          jobId: j._id,
          orderId,
          state: "queued",
          attempts: 0,
          due: 0,
        })
        counts.queued++
      } else if (
        !j.history &&
        record.state !== "queued" &&
        record.state !== "other" &&
        (record.checkedAt ?? 0) < Date.now() - 14 * minute
      ) {
        await ctx.db.patch(record._id, { due: Date.now() })
      }
    }
    const cursor: Partial<Job> = { counts, offset: 0, expected: undefined }
    if (j.expected !== undefined && j.expected !== a.total) {
      // A result disappeared while paging. Re-read the window before advancing.
      cursor.expected = a.total
    } else if (a.nextOffset !== null) {
      cursor.expected = a.total
      cursor.offset = a.nextOffset
    } else if (j.history && j.from > j.since) {
      cursor.to = j.from
      cursor.from = Math.max(j.since, j.from - span)
    } else {
      const end = j.history ? j.firstScan : j.to
      cursor.history = false
      cursor.lastScan = end
      cursor.to = end
    }
    await ctx.db.patch(j._id, cursor)
    return true
  },
})
export const pending = internalQuery({
  args: leaseArgs,
  returns: v.array(v.string()),
  handler: async (ctx, a) =>
    (await checked(ctx, a)) ? (await due(ctx, a.jobId).take(24)).map((r) => r.orderId) : [],
})
const result = v.object({
  orderId: v.string(),
  state: checkState,
  canceledKey: v.optional(v.string()),
  reason: v.optional(v.string()),
  difference: v.optional(fullDifferenceFields),
})
export const complete = internalMutation({
  args: {
    ...leaseArgs,
    results: v.array(result),
    error: v.optional(
      v.union(
        v.literal("access"),
        v.literal("limit"),
        v.literal("source"),
        v.literal("timeout"),
        v.literal("archive"),
      ),
    ),
  },
  returns: v.null(),
  handler: async (ctx, a) => {
    const c = await checked(ctx, a)
    if (!c) return null
    const j = c.job,
      now = Date.now(),
      counts = { ...j.counts }
    if (a.results.length > 24) throw Error("Lote inválido.")
    for (const r of a.results) {
      const old = await byOrder(ctx, j._id, r.orderId)
      if (!old || old.due > now || r.state === "queued") continue
      const attempts = old.state === r.state ? old.attempts + 1 : 1
      let state: Infer<typeof checkState> = r.state
      if (state === "retry" && attempts >= 6) state = "review"
      if (state === "pending" && attempts >= 16) state = "review"
      if (old.state === "linked" && state === "other") state = "review"
      if (old.state === "canceled" && state === "other") state = "canceled"
      if (state === "canceled" && r.canceledKey) {
        const filed = await ctx.db
          .query("fiscalInvoices")
          .withIndex("by_organizationId_and_key", (q) =>
            q.eq("organizationId", j.organizationId).eq("key", r.canceledKey!),
          )
          .unique()
        if (
          filed?.canceledAt &&
          filed.cancelFile &&
          (!filed.orderId || filed.orderId === r.orderId)
        )
          state = "other"
      }
      const delay =
        state === "linked"
          ? 7 * day
          : state === "other"
            ? 365 * day
            : state === "pending" || state === "retry"
              ? Math.min(15 * minute * 2 ** (attempts - 1), day)
              : day
      counts[old.state]--
      counts[state]++
      const reason =
        state === "review" && r.reason && /^[a-z_]{3,60}$/.test(r.reason) ? r.reason : undefined
      const difference = reason === "invoice_difference" ? r.difference : undefined
      await ctx.db.patch(old._id, {
        state,
        attempts,
        reason,
        difference,
        checkedAt: now,
        due: now + delay,
      })
    }
    const errors = {
      access: "Confira a conexão e as permissões fiscais do Mercado Livre.",
      limit: "Limite de consultas atingido. A busca será retomada automaticamente.",
      source: "A consulta ao Mercado Livre não terminou. A busca será retomada automaticamente.",
      timeout: "O Mercado Livre demorou a responder. A rotina vai retomar o lote.",
      archive: "Não foi possível guardar o XML. A rotina vai retomar o lote.",
    }
    const failures = a.error ? j.failures + 1 : 0
    const more = !!j.recheckBefore || scanning(j) || !!(await due(ctx, j._id).first())
    const delay = a.error
      ? Math.min(5 * minute * 2 ** Math.min(failures - 1, 5), 2 * 60 * minute)
      : more
        ? 1200
        : 0
    await ctx.db.patch(j._id, {
      counts,
      failures,
      lease: 0,
      lastRun: now,
      nextAt: now + delay,
      error: a.error ? errors[a.error] : undefined,
    })
    if (!a.error && more) await ctx.scheduler.runAfter(delay, internal.fiscalSync.tick, {})
    return null
  },
})

const reportFields = {
  history: v.boolean(),
  scanning: v.boolean(),
  reviewing: v.boolean(),
  running: v.boolean(),
  counts: syncCounts,
  lastRun: v.optional(v.number()),
  lastScan: v.optional(v.number()),
  error: v.optional(v.string()),
  since: v.number(),
  through: v.number(),
  nextAt: v.number(),
}
function report(j: Job) {
  return {
    history: j.history,
    scanning: scanning(j),
    reviewing: !!j.recheckBefore,
    running: j.lease > Date.now(),
    counts: j.counts,
    lastRun: j.lastRun,
    lastScan: j.lastScan,
    error: j.error,
    since: j.since,
    through: j.from,
    nextAt: j.nextAt,
  }
}
// Aggregate release checks only. No XML, organization, buyer, seller,
// order identifier or monetary values are exposed in the deployment log.
export const health = internalQuery({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      ...reportFields,
      archive: v.object({ total: v.number(), matched: v.number(), canceled: v.number() }),
    }),
  ),
  handler: async (ctx) => {
    const org = getBranchOrganizationId()
    if (!org) return null
    const j = await byOrg(ctx, org)
    const profile = await ctx.db
      .query("fiscalProfiles")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", org))
      .unique()
    if (!j || !profile || profile.issuer !== j.issuer) return null
    const { total, matched, canceled } = profile
    return { ...report(j), archive: { total, matched, canceled } }
  },
})
export const status = query({
  args: orgArgs,
  returns: v.union(
    v.null(),
    v.object({
      enabled: v.boolean(),
      report: v.union(v.null(), v.object(reportFields)),
      issues: v.array(
        v.object({
          orderId: v.string(),
          state: checkState,
          reason: v.optional(v.string()),
          difference: v.optional(fullDifferenceFields),
        }),
      ),
    }),
  ),
  handler: async (ctx, { organizationId }) => {
    await requireOrgPermission(ctx, "integrations:manage", organizationId)
    if (organizationId !== getBranchOrganizationId()) return null
    const current = await live(ctx)
    const job = await byOrg(ctx, organizationId)
    if (!current || (job && !same(current.scope, job)))
      return { enabled: false, report: null, issues: [] }
    if (!job) return { enabled: true, report: null, issues: [] }
    const issues = []
    for (const state of ["canceled", "review", "retry", "pending"] as const) {
      const rows = await ctx.db
        .query("fiscalSyncOrders")
        .withIndex("by_jobId_and_state", (q) => q.eq("jobId", job._id).eq("state", state))
        .take(10)
      for (const { orderId, reason, difference } of rows)
        issues.push({ orderId, state, reason, difference })
    }
    return { enabled: true, report: report(job), issues }
  },
})

// The status card shows a small sample. Page through every outstanding order
// by state without returning job identifiers, credentials or buyer details.
export const issuesPage = query({
  args: {
    ...orgArgs,
    state: v.union(
      v.literal("review"),
      v.literal("pending"),
      v.literal("retry"),
      v.literal("canceled"),
    ),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { organizationId, state, paginationOpts }) => {
    await requireOrgPermission(ctx, "integrations:manage", organizationId)
    const job =
      organizationId === getBranchOrganizationId() ? await byOrg(ctx, organizationId) : null
    const current = job && (await live(ctx))
    if (!job || !current || !same(current.scope, job))
      return { page: [], isDone: true, continueCursor: "" }
    const page = await ctx.db
      .query("fiscalSyncOrders")
      .withIndex("by_jobId_and_state", (q) => q.eq("jobId", job._id).eq("state", state))
      .paginate({ ...paginationOpts, numItems: Math.min(40, paginationOpts.numItems) })
    return {
      ...page,
      page: page.page.map(({ orderId, reason, difference }) => ({
        orderId,
        state,
        reason,
        difference,
      })),
    }
  },
})
