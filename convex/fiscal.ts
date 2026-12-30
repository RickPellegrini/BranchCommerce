import { paginationOptsValidator } from "convex/server"
import { ConvexError, v, type Infer } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server"
import { inputXml, issueOutcome, issueSale, matchSource, xmlKind } from "./fiscalSchema"
import { requireOrgPermission } from "./tenant"
import { fullAccount } from "./fullAccount"
import { getBranchOrganizationId } from "./branchOrganization"
import { validJob } from "./fiscalSync"
import { requireIntegrationServerKey } from "./integrationAccess"
import type { FiscalPreview, FiscalRow, FiscalSummary } from "../lib/fiscal/types"

const org = v.id("organizations")
const targetArgs = { organizationId: org, invoiceId: v.id("fiscalInvoices"), serverKey: v.string() }
const fail = (message: string): never => {
  throw new ConvexError(message)
}
async function admin(ctx: QueryCtx, id: Id<"organizations">) {
  const user = await requireOrgPermission(ctx, "integrations:manage", id)
  return user.authUserId
}
async function profile(ctx: QueryCtx, id: Id<"organizations">) {
  return ctx.db
    .query("fiscalProfiles")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", id))
    .unique()
}
async function audit(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  invoiceId: Id<"fiscalInvoices">,
  actor: string,
  action: Doc<"fiscalHistory">["action"],
  digest?: string,
) {
  await ctx.db.insert("fiscalHistory", {
    organizationId,
    invoiceId,
    actor,
    action,
    at: Date.now(),
    digest,
  })
}

export const summary = query({
  args: { organizationId: org },
  handler: async (ctx, { organizationId }): Promise<FiscalSummary> => {
    await requireOrgPermission(ctx, "finance:manage", organizationId)
    const p = await profile(ctx, organizationId)
    if (!p) return { total: 0, active: 0, matched: 0, canceled: 0, activeCents: 0 }
    return {
      issuer: p.issuer,
      total: p.total,
      canceled: p.canceled,
      active: p.total - p.canceled,
      activeCents: p.activeCents,
      matched: p.matched,
    }
  },
})
function fiscalRow(r: Doc<"fiscalInvoices">): FiscalRow {
  return {
    _id: r._id,
    number: r.number,
    series: r.series,
    date: r.date,
    amountCents: r.amountCents,
    items: r.items,
    reference: r.reference,
    software: r.software,
    canceledAt: r.canceledAt,
    orderId: r.orderId,
    source: r.source,
  }
}
export const list = query({
  args: {
    organizationId: org,
    paginationOpts: paginationOptsValidator,
    unmatched: v.optional(v.boolean()),
  },
  handler: async (ctx, { organizationId, paginationOpts, unmatched }) => {
    await requireOrgPermission(ctx, "finance:manage", organizationId)
    const invoices = ctx.db.query("fiscalInvoices")
    const rows = unmatched
      ? invoices.withIndex("by_organizationId_and_orderId", (q) =>
          q.eq("organizationId", organizationId).eq("orderId", undefined),
        )
      : invoices.withIndex("by_organizationId_and_date", (q) =>
          q.eq("organizationId", organizationId),
        )
    const page = await rows.order("desc").paginate({
      ...paginationOpts,
      numItems: Math.min(60, paginationOpts.numItems),
      maximumBytesRead: 4 * 1024 * 1024,
    })
    return { ...page, page: page.page.map(fiscalRow) }
  },
})

// The same invoice often matches both indexes. A purchase reference alone
// is evidence for review, never permission to link or account for a sale.
export const orderHistory = query({
  args: { organizationId: org, orderId: v.string() },
  handler: async (ctx, { organizationId, orderId }) => {
    await requireOrgPermission(ctx, "finance:manage", organizationId)
    if (!marketId.test(orderId)) return fail("Confira o número do pedido.")
    const linked = await ctx.db
      .query("fiscalInvoices")
      .withIndex("by_organizationId_and_orderId", (q) =>
        q.eq("organizationId", organizationId).eq("orderId", orderId),
      )
      .order("desc")
      .take(11)
    const referenced = await ctx.db
      .query("fiscalInvoices")
      .withIndex("by_organizationId_and_reference", (q) =>
        q.eq("organizationId", organizationId).eq("reference", orderId),
      )
      .order("desc")
      .take(11)
    const rows = new Map([...linked, ...referenced].map((r) => [r._id, fiscalRow(r)]))
    return { rows: [...rows.values()].slice(0, 10), more: rows.size > 10 }
  },
})
export const importScope = internalQuery({
  args: { organizationId: org },
  handler: async (ctx, { organizationId }) => {
    const actor = await admin(ctx, organizationId)
    const p = await profile(ctx, organizationId)
    return { actor, revision: p?.revision ?? 0 }
  },
})
type Document = Infer<typeof inputXml>

async function storeInvoice(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  d: Document,
  actor: string,
  digest: string,
) {
  const {
    key,
    kind,
    raw,
    hash,
    number,
    series,
    date,
    protocol,
    amountCents,
    reference,
    software,
    items,
  } = d
  const invoiceFile = await ctx.db.insert("fiscalOriginals", {
    organizationId,
    key,
    kind,
    raw,
    hash,
  })
  const id = await ctx.db.insert("fiscalInvoices", {
    organizationId,
    key,
    number,
    series,
    date,
    protocol,
    amountCents,
    reference,
    software,
    items,
    invoiceFile,
    hash,
  })
  await audit(ctx, organizationId, id, actor, kind, digest)
  return id
}

async function storeCancellation(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  invoiceId: Id<"fiscalInvoices">,
  d: Document,
  actor: string,
  digest: string,
) {
  const { key, kind, raw, hash, date, eventSequence, eventProtocol } = d
  const cancelFile = await ctx.db.insert("fiscalOriginals", {
    organizationId,
    key,
    kind,
    raw,
    hash,
  })
  await ctx.db.patch(invoiceId, {
    canceledAt: date,
    cancelFile,
    cancelHash: hash,
    cancelSequence: eventSequence,
    cancelProtocol: eventProtocol,
  })
  await audit(ctx, organizationId, invoiceId, actor, kind, digest)
}

// No public client can submit parsed fields. Both preview and commit traverse the
// same transaction, including a fresh tenant check and cross-document checks.
export const applyBatch = internalMutation({
  args: {
    organizationId: org,
    documents: v.array(inputXml),
    revision: v.number(),
    digest: v.string(),
    confirmIssuer: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { organizationId, documents, revision, digest, confirmIssuer },
  ): Promise<FiscalPreview> => {
    const actor = await admin(ctx, organizationId)
    const p = await profile(ctx, organizationId)
    if ((p?.revision ?? 0) !== revision)
      return fail("O histórico mudou. Confira o arquivo novamente.")
    const issuer = documents[0]?.issuer
    const commit = confirmIssuer !== undefined
    if (!issuer || documents.length > 100 || documents.some((d) => d.issuer !== issuer))
      return fail("Envie somente arquivos de um mesmo emitente.")
    if (p && p.issuer !== issuer)
      return fail("O emitente do arquivo não corresponde ao CNPJ fiscal desta empresa.")
    if (commit && confirmIssuer !== issuer)
      return fail("O CNPJ confirmado não corresponde ao emitente.")
    const result: FiscalPreview = {
      issuer,
      digest,
      confirmed: commit,
      newInvoices: 0,
      newCancellations: 0,
      duplicates: 0,
      activeDeltaCents: 0,
      rows: [],
    }
    // Process all base XMLs before cancellation events, regardless of ZIP order.
    const bases = new Map<
      string,
      {
        id?: Id<"fiscalInvoices">
        date: string
        amount: number
        protocol: string
        hash: string
        cancelHash?: string
        matched: boolean
      }
    >()
    const numbers = new Map<string, string>()
    let newlyCanceledMatches = 0
    for (const d of [...documents].sort(
      (a, b) => Number(a.kind === "cancel") - Number(b.kind === "cancel"),
    )) {
      const { series, number, date, key, kind, raw, hash, protocol } = d
      if (
        !Number.isSafeInteger(d.amountCents) ||
        d.amountCents < 0 ||
        raw.byteLength > 300 * 1024 ||
        d.items.length > 200
      )
        return fail("Valor ou tamanho de nota inválido.")
      let base = bases.get(key)
      if (!base) {
        const stored = await ctx.db
          .query("fiscalInvoices")
          .withIndex("by_organizationId_and_key", (q) =>
            q.eq("organizationId", organizationId).eq("key", key),
          )
          .unique()
        if (stored) {
          base = {
            id: stored._id,
            date: stored.date,
            amount: stored.amountCents,
            protocol: stored.protocol,
            hash: stored.hash,
            cancelHash: stored.cancelHash,
            matched: !!stored.orderId,
          }
          bases.set(key, base)
        }
      }
      const previous = kind === "invoice" ? base?.hash : base?.cancelHash
      if (previous && previous !== hash)
        return fail(
          "Há arquivos diferentes para a mesma nota ou evento. Revise o lote sem substituir os originais.",
        )
      result.rows.push({
        series,
        number,
        date,
        amountCents: base?.amount ?? d.amountCents,
        kind,
        duplicate: !!previous,
      })
      if (previous) {
        result.duplicates++
        continue
      }
      if (kind === "cancel") {
        if (!base)
          return fail(
            "Inclua o XML da nota original junto ao cancelamento ou importe a nota primeiro.",
          )
        if (date < base.date) return fail("A data do cancelamento é anterior à emissão da nota.")
        if (base.protocol !== protocol)
          return fail("O protocolo do cancelamento diverge da nota original.")
        base.cancelHash = hash
        result.newCancellations++
        if (base.matched) newlyCanceledMatches++
        result.activeDeltaCents -= base.amount
        if (!Number.isSafeInteger(result.activeDeltaCents))
          return fail("O total do lote está fora do limite permitido.")
        if (commit && base.id) {
          await storeCancellation(ctx, organizationId, base.id, d, actor, digest)
        }
      } else {
        const token = series + "-" + number
        if (
          numbers.has(token) ||
          (await ctx.db
            .query("fiscalInvoices")
            .withIndex("by_organizationId_and_series_and_number", (q) =>
              q.eq("organizationId", organizationId).eq("series", series).eq("number", number),
            )
            .first())
        )
          return fail(
            "Há chaves diferentes para a mesma série e número. Verifique antes de importar.",
          )
        numbers.set(token, key)
        result.newInvoices++
        result.activeDeltaCents += d.amountCents
        if (!Number.isSafeInteger(result.activeDeltaCents))
          return fail("O total do lote está fora do limite permitido.")
        let id: Id<"fiscalInvoices"> | undefined
        if (commit) {
          id = await storeInvoice(ctx, organizationId, d, actor, digest)
        }
        bases.set(key, { date, id, protocol, hash, amount: d.amountCents, matched: false })
      }
    }
    const activeCents = (p?.activeCents ?? 0) + result.activeDeltaCents
    if (!Number.isSafeInteger(activeCents) || activeCents < 0)
      return fail("O total do lote está fora do limite permitido.")
    if (commit && (result.newInvoices || result.newCancellations)) {
      const stats = {
        organizationId,
        issuer,
        total: (p?.total ?? 0) + result.newInvoices,
        canceled: (p?.canceled ?? 0) + result.newCancellations,
        activeCents,
        revision: revision + 1,
        matched: (p?.matched ?? 0) - newlyCanceledMatches,
      }
      if (p) await ctx.db.patch(p._id, stats)
      else await ctx.db.insert("fiscalProfiles", stats)
    }
    return result
  },
})

export const download = mutation({
  args: { ...targetArgs, kind: xmlKind },
  handler: async (ctx, { organizationId, invoiceId, kind, serverKey }) => {
    requireIntegrationServerKey(serverKey)
    const actor = await requireOrgPermission(ctx, "finance:manage", organizationId)
    const r = await ctx.db.get(invoiceId)
    if (!r || r.organizationId !== organizationId) return null
    return readOriginal(ctx, r, kind, actor.authUserId)
  },
})

async function target(
  ctx: QueryCtx,
  a: { organizationId: Id<"organizations">; invoiceId: Id<"fiscalInvoices">; serverKey: string },
) {
  requireIntegrationServerKey(a.serverKey)
  const actor = await admin(ctx, a.organizationId)
  const doc = await ctx.db.get(a.invoiceId)
  if (!doc || doc.organizationId !== a.organizationId || doc.canceledAt)
    return fail("Nota indisponível para conferência.")
  const { account, conflict } = await fullAccount(ctx, { organizationId: a.organizationId })
  if (
    !account ||
    conflict ||
    account.organizationId !== a.organizationId ||
    (doc.sellerId && doc.sellerId !== account.mlUserId)
  )
    return fail("Confira a conta do Mercado Livre vinculada à empresa.")
  return { doc, actor, sellerId: account.mlUserId }
}
export const matchTarget = query({
  args: targetArgs,
  handler: async (ctx, a) => {
    const { doc, sellerId } = await target(ctx, a)
    return { key: doc.key, reference: doc.reference, sellerId }
  },
})
export const recordMatch = mutation({
  args: {
    ...targetArgs,
    key: v.string(),
    sellerId: v.string(),
    orderId: v.string(),
    source: matchSource,
  },
  handler: async (ctx, a) => {
    const { doc, sellerId, actor } = await target(ctx, a)
    if (
      sellerId !== a.sellerId ||
      doc.key !== a.key ||
      !/^\d{1,24}$/.test(a.orderId) ||
      (doc.orderId && doc.orderId !== a.orderId)
    )
      return fail("O vínculo mudou. Repita a consulta.")
    if (doc.orderId) return null
    const p = await profile(ctx, a.organizationId)
    if (!p) return fail("Empresa sem histórico fiscal.")
    const previous = await ctx.db
      .query("fiscalInvoices")
      .withIndex("by_organizationId_and_orderId", (q) =>
        q.eq("organizationId", a.organizationId).eq("orderId", a.orderId),
      )
      .take(3)
    if (previous.length === 3 || previous.some((r) => !r.canceledAt))
      return fail("Outra nota já está vinculada a esse pedido. Confira manualmente.")
    await ctx.db.patch(doc._id, { orderId: a.orderId, sellerId, source: a.source })
    await ctx.db.patch(p._id, { matched: p.matched + 1, revision: p.revision + 1 })
    await audit(ctx, a.organizationId, a.invoiceId, actor, "match")
    return null
  },
})

async function readOriginal(
  ctx: MutationCtx,
  r: Doc<"fiscalInvoices">,
  kind: "invoice" | "cancel",
  actor: string,
) {
  const organizationId = r.organizationId
  const file = kind === "invoice" ? r.invoiceFile : r.cancelFile
  if (!file) return null
  const part = await ctx.db.get(file)
  if (
    !part ||
    part.organizationId !== organizationId ||
    r.key !== part.key ||
    part.kind !== kind ||
    part.hash !== (kind === "invoice" ? r.hash : r.cancelHash)
  )
    return null
  await audit(
    ctx,
    organizationId,
    r._id,
    actor,
    kind === "invoice" ? "download-invoice" : "download-cancel",
  )
  return {
    name: "NFe-" + r.series + "-" + r.number + (kind === "cancel" ? "-cancelamento" : "") + ".xml",
    bytes: part.raw,
    hash: part.hash,
  }
}

// Traverse issues and late cancellations independently. Pin the ledger revision
// across pages so a concurrent import cannot create an incomplete monthly ZIP.
export const exportPage = mutation({
  args: {
    organizationId: org,
    serverKey: v.string(),
    month: v.string(),
    events: v.boolean(),
    cursor: v.union(v.null(), v.string()),
    revision: v.optional(v.number()),
  },
  handler: async (ctx, { organizationId, serverKey, month, events, cursor, revision }) => {
    requireIntegrationServerKey(serverKey)
    const who = await requireOrgPermission(ctx, "finance:manage", organizationId)
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail("Mês inválido.")
    const current = (await profile(ctx, organizationId))?.revision ?? 0
    if (revision !== undefined && current !== revision)
      return fail("O arquivo fiscal mudou. Repita a exportação.")
    const invoices = ctx.db.query("fiscalInvoices")
    const page = await (
      events
        ? invoices.withIndex("by_organizationId_and_canceledAt", (q) =>
            q
              .eq("organizationId", organizationId)
              .gte("canceledAt", month + "-01")
              .lte("canceledAt", month + "-31"),
          )
        : invoices.withIndex("by_organizationId_and_date", (q) =>
            q
              .eq("organizationId", organizationId)
              .gte("date", month + "-01")
              .lte("date", month + "-31"),
          )
    ).paginate({ cursor, numItems: 10 })
    const files: { name: string; bytes: ArrayBuffer; hash: string }[] = []
    for (const invoice of page.page) {
      if (events && invoice.date.startsWith(month + "-")) continue
      if (!events) {
        const original = await readOriginal(ctx, invoice, "invoice", who.authUserId)
        if (!original) return fail("Original não localizado. Verifique o histórico.")
        files.push(original)
      }
      if (invoice.canceledAt) {
        const event = await readOriginal(ctx, invoice, "cancel", who.authUserId)
        if (!event) return fail("Cancelamento não localizado. Verifique o histórico.")
        files.push(event)
      }
    }
    return { files, revision: current, next: page.isDone ? null : page.continueCursor }
  },
})

export const connection = query({
  args: { organizationId: org, serverKey: v.string() },
  handler: async (ctx, { organizationId, serverKey }) => {
    requireIntegrationServerKey(serverKey)
    await admin(ctx, organizationId)
    const { account, conflict } = await fullAccount(ctx, { organizationId })
    if (!account || conflict || account.organizationId !== organizationId)
      return fail("Confira a conta do Mercado Livre vinculada à empresa.")
    const company = await profile(ctx, organizationId)
    return {
      sellerId: account.mlUserId,
      issuer: company?.issuer,
      branch: organizationId === getBranchOrganizationId(),
    }
  },
})

const issueArgs = { ...issueSale, serverKey: v.string() }
const issueScope = v.object(issueArgs)
type IssueScope = Infer<typeof issueScope>
const blocked = v.union(
  v.null(),
  v.literal("history"),
  v.literal("attempt"),
  v.literal("confirmed"),
)
const marketId = /^[1-9]\d{0,23}$/
const fingerprintPattern = /^[a-f0-9]{64}$/

async function issueOwner(ctx: QueryCtx, a: IssueScope) {
  requireIntegrationServerKey(a.serverKey)
  const { authUserId, role } = await requireOrgPermission(
    ctx,
    "integrations:manage",
    a.organizationId,
  )
  if (role !== "owner") return fail("Somente o proprietário pode solicitar a emissão.")
  if (a.organizationId !== getBranchOrganizationId())
    return fail("Emissão não habilitada para esta empresa.")
  if (
    !marketId.test(a.orderId) ||
    !marketId.test(a.shipmentId) ||
    !marketId.test(a.sellerId) ||
    (a.packId !== undefined && !marketId.test(a.packId))
  )
    return fail("Identificadores fiscais inválidos.")
  const company = await profile(ctx, a.organizationId)
  if (!company || !/^[A-Z0-9]{12}\d{2}$/.test(a.issuer) || company.issuer !== a.issuer)
    return fail("Confira o CNPJ do emitente vinculado à empresa.")
  const { account, conflict } = await fullAccount(ctx, { organizationId: a.organizationId })
  if (
    !account ||
    conflict ||
    account.organizationId !== a.organizationId ||
    account.mlUserId !== a.sellerId
  )
    return fail("Confira a conta do Mercado Livre vinculada à empresa.")
  return { actor: authUserId, revision: company.revision }
}

async function issueBlock(ctx: QueryCtx, a: IssueScope): Promise<Infer<typeof blocked>> {
  const { organizationId, orderId, sellerId, shipmentId, packId } = a
  // Do not silently replace even a canceled sale or a note imported before linking the seller.
  const matched = await ctx.db
    .query("fiscalInvoices")
    .withIndex("by_organizationId_and_orderId", (q) =>
      q.eq("organizationId", organizationId).eq("orderId", orderId),
    )
    .first()
  if (matched) return "history"
  for (const reference of new Set([orderId, packId])) {
    if (!reference) continue
    const imported = await ctx.db
      .query("fiscalInvoices")
      .withIndex("by_organizationId_and_reference", (q) =>
        q.eq("organizationId", organizationId).eq("reference", reference),
      )
      .first()
    if (imported) return "history"
  }

  const attempt =
    (await ctx.db
      .query("fiscalAttempts")
      .withIndex("by_sellerId_and_orderId", (q) =>
        q.eq("sellerId", sellerId).eq("orderId", orderId),
      )
      .first()) ??
    (await ctx.db
      .query("fiscalAttempts")
      .withIndex("by_sellerId_and_shipmentId", (q) =>
        q.eq("sellerId", sellerId).eq("shipmentId", shipmentId),
      )
      .first()) ??
    (packId
      ? await ctx.db
          .query("fiscalAttempts")
          .withIndex("by_sellerId_and_packId", (q) =>
            q.eq("sellerId", sellerId).eq("packId", packId),
          )
          .first()
      : null)
  if (!attempt) return null
  // A collision must block the new operation without exposing a different sale's outcome.
  return attempt.organizationId === organizationId &&
    attempt.orderId === orderId &&
    attempt.shipmentId === shipmentId &&
    attempt.packId === packId &&
    attempt.issuer === a.issuer &&
    attempt.outcome === "confirmed"
    ? "confirmed"
    : "attempt"
}

export const issueCheck = query({
  args: issueScope,
  returns: v.object({ revision: v.number(), blocked }),
  handler: async (ctx, a) => {
    const { revision } = await issueOwner(ctx, a)
    return { revision, blocked: await issueBlock(ctx, a) }
  },
})

// Commit this reservation before contacting the issuer. Repeat every check inside the
// write transaction, including the index reads, so concurrent confirmations cannot both win.
export const issueClaim = mutation({
  args: { ...issueArgs, revision: v.number(), fingerprint: v.string() },
  returns: v.object({ attemptId: v.id("fiscalAttempts") }),
  handler: async (ctx, a) => {
    const { actor, revision } = await issueOwner(ctx, a)
    if (
      !Number.isSafeInteger(a.revision) ||
      a.revision !== revision ||
      !fingerprintPattern.test(a.fingerprint)
    )
      return fail("A conferência mudou. Consulte a venda novamente.")
    if (await issueBlock(ctx, a))
      return fail("Venda com nota ou tentativa anterior. Confira o histórico antes de prosseguir.")
    const attemptId = await ctx.db.insert("fiscalAttempts", {
      organizationId: a.organizationId,
      issuer: a.issuer,
      sellerId: a.sellerId,
      orderId: a.orderId,
      shipmentId: a.shipmentId,
      packId: a.packId,
      actor,
      revision,
      fingerprint: a.fingerprint,
    })
    return { attemptId }
  },
})

export const issueFinish = mutation({
  args: {
    ...issueArgs,
    attemptId: v.id("fiscalAttempts"),
    outcome: issueOutcome,
    fingerprint: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, a) => {
    const { actor } = await issueOwner(ctx, a)
    const attempt = await ctx.db.get(a.attemptId)
    if (
      !attempt ||
      attempt.outcome !== undefined ||
      attempt.finishedAt !== undefined ||
      attempt.actor !== actor ||
      attempt.organizationId !== a.organizationId ||
      attempt.issuer !== a.issuer ||
      attempt.sellerId !== a.sellerId ||
      attempt.orderId !== a.orderId ||
      attempt.shipmentId !== a.shipmentId ||
      attempt.packId !== a.packId ||
      attempt.fingerprint !== a.fingerprint
    )
      return fail("Tentativa fiscal indisponível ou já encerrada.")
    await ctx.db.patch(attempt._id, { outcome: a.outcome, finishedAt: Date.now() })
    return null
  },
})

const fullArchiveResult = v.union(
  v.literal("imported"),
  v.literal("linked"),
  v.literal("duplicate"),
  v.literal("canceled"),
  v.literal("review"),
)
export type FullArchiveResult = Infer<typeof fullArchiveResult>

// Only a server-side Full job can supply a document. Pin the worker, current seller
// and issuer in the same transaction as the originals, audit records and totals.
// Index reads conflict with a manual import/link even when both start concurrently.
export const archiveFull = internalMutation({
  args: {
    jobId: v.id("fiscalSyncJobs"),
    lease: v.number(),
    organizationId: org,
    accountId: v.id("mercadoLivreAccounts"),
    sellerId: v.string(),
    issuer: v.string(),
    orderId: v.string(),
    packId: v.optional(v.string()),
    key: v.string(),
    invoice: inputXml,
    cancellation: v.optional(inputXml),
  },
  returns: fullArchiveResult,
  handler: async (ctx, a): Promise<FullArchiveResult> => {
    const {
      jobId,
      lease,
      organizationId,
      accountId,
      sellerId,
      issuer,
      key,
      orderId,
      packId,
      invoice: d,
      cancellation: event,
    } = a
    if (!(await validJob(ctx, { jobId, lease, organizationId, accountId, sellerId, issuer })))
      throw new Error("A sincronização fiscal perdeu a autorização. Aguarde a próxima consulta.")
    const p = await profile(ctx, organizationId)
    if (
      !p ||
      p.issuer !== issuer ||
      d.kind !== "invoice" ||
      key !== d.key ||
      d.issuer !== issuer ||
      !/^\d{6}[0-9A-Z]{12}\d{26}$/.test(key) ||
      key.slice(6, 20) !== issuer ||
      key.slice(20, 22) !== "55" ||
      String(Number(key.slice(22, 25))) !== d.series ||
      String(Number(key.slice(25, 34))) !== d.number ||
      !marketId.test(orderId) ||
      !marketId.test(sellerId) ||
      (packId !== undefined && !marketId.test(packId)) ||
      (d.reference && d.reference !== orderId && d.reference !== packId) ||
      !Number.isSafeInteger(d.amountCents) ||
      d.amountCents < 0 ||
      !d.items.length ||
      d.items.length > 200 ||
      !/^\d{15,17}$/.test(d.protocol) ||
      [d, event].some(
        (doc) =>
          doc &&
          (!doc.raw.byteLength ||
            doc.raw.byteLength > 300 * 1024 ||
            !fingerprintPattern.test(doc.hash)),
      ) ||
      (event &&
        (event.kind !== "cancel" ||
          event.key !== key ||
          event.issuer !== issuer ||
          event.protocol !== d.protocol ||
          event.date < d.date ||
          !/^[1-9]\d?$/.test(event.eventSequence) ||
          !/^\d{15,17}$/.test(event.eventProtocol)))
    )
      return "review"
    const stored = await ctx.db
      .query("fiscalInvoices")
      .withIndex("by_organizationId_and_key", (q) =>
        q.eq("organizationId", organizationId).eq("key", key),
      )
      .unique()
    if (
      stored &&
      (stored.hash !== d.hash ||
        stored.amountCents !== d.amountCents ||
        stored.protocol !== d.protocol ||
        stored.series !== d.series ||
        stored.number !== d.number ||
        stored.date !== d.date ||
        (stored.orderId && stored.orderId !== orderId) ||
        (stored.sellerId && stored.sellerId !== sellerId))
    )
      return "review"
    // Never restore a canceled document from a stale authorized response.
    if (stored?.canceledAt || stored?.cancelFile)
      return event && stored.cancelHash === event.hash ? "duplicate" : "review"

    if (
      !stored &&
      (await ctx.db
        .query("fiscalInvoices")
        .withIndex("by_organizationId_and_series_and_number", (q) =>
          q.eq("organizationId", organizationId).eq("series", d.series).eq("number", d.number),
        )
        .first())
    )
      return "review"
    // A cancelled NF-e may have been superseded. Never create a second active sale.
    if (!event) {
      const conflict = (rows: Doc<"fiscalInvoices">[]) =>
        rows.length === 3 || rows.some((row) => row.key !== key && !row.canceledAt)
      const matches = await ctx.db
        .query("fiscalInvoices")
        .withIndex("by_organizationId_and_orderId", (q) =>
          q.eq("organizationId", organizationId).eq("orderId", orderId),
        )
        .take(3)
      if (conflict(matches)) return "review"
      for (const ref of new Set([orderId, packId])) {
        if (!ref) continue
        const related = await ctx.db
          .query("fiscalInvoices")
          .withIndex("by_organizationId_and_reference", (q) =>
            q.eq("organizationId", organizationId).eq("reference", ref),
          )
          .take(3)
        if (conflict(related)) return "review"
      }
    }
    // Replays must also catch a conflicting active reference imported later.
    if (stored?.orderId && !event) return "duplicate"
    const total = p.total + Number(!stored)
    const canceled = p.canceled + Number(!!event)
    const activeCents = p.activeCents + (Number(!stored) - Number(!!event)) * d.amountCents
    const matched = p.matched + Number(!event) - Number(!!stored?.orderId)
    if (
      !Number.isSafeInteger(activeCents) ||
      activeCents < 0 ||
      matched < 0 ||
      matched > total - canceled
    )
      return "review"

    const actor = "system:fiscal-full"
    const id = stored?._id ?? (await storeInvoice(ctx, organizationId, d, actor, d.hash))
    if (!stored?.orderId) {
      await ctx.db.patch(id, { sellerId, orderId, source: "faturador" })
      await audit(ctx, organizationId, id, actor, "match")
    }
    if (event) await storeCancellation(ctx, organizationId, id, event, actor, event.hash)
    await ctx.db.patch(p._id, { total, canceled, activeCents, matched, revision: p.revision + 1 })
    if (event) return "canceled"
    return stored ? "linked" : "imported"
  },
})
