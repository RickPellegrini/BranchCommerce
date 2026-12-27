import { v, type ObjectType } from "convex/values"
import { MAX_ADMIN_DOCUMENT_BYTES } from "../lib/administrativo/documents"
import type { Doc, Id } from "./_generated/dataModel"
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"
import { fileReferences, isOnlyFileReference } from "./privateFiles"

// Deliberately no cron or batch write. Run inventory first, then prepare and verify
// one reviewed record. Only finalize may revoke an old URL.
const scope = { organizationId: v.id("organizations"), beforeMs: v.number() }
const target = {
  ...scope,
  rowId: v.union(
    v.id("administrativeDocuments"),
    v.id("transactionAttachments"),
    v.id("transactionReturns"),
  ),
  expectedSha256: v.string(),
}
type Target = ObjectType<typeof target>
type Row =
  | Doc<"administrativeDocuments">
  | Doc<"transactionAttachments">
  | Doc<"transactionReturns">
type Rotation = Doc<"privateFileRotations">

async function checkScope(ctx: QueryCtx, args: ObjectType<typeof scope>) {
  const org = await ctx.db.get(args.organizationId)
  if (
    org?.status !== "active" ||
    !Number.isSafeInteger(args.beforeMs) ||
    args.beforeMs < 1 ||
    args.beforeMs > Date.now()
  )
    throw new Error("Empresa ou data de corte inválida.")
}

async function validParent(ctx: QueryCtx, row: Row) {
  if ("transactionId" in row) {
    const tx = await ctx.db.get(row.transactionId)
    return tx?.organizationId === row.organizationId
  }
  if ("sourceTransactionId" in row) {
    const [source, credit] = await Promise.all([
      ctx.db.get(row.sourceTransactionId),
      ctx.db.get(row.creditTransactionId),
    ])
    return (
      source?.organizationId === row.organizationId &&
      source.kind === "expense" &&
      credit?.organizationId === row.organizationId &&
      credit.kind === "income" &&
      credit.linkedSourceTransactionId === source._id
    )
  }
  return !row.storagePath
}

async function unlinked(ctx: QueryCtx, id: Id<"_storage">) {
  return (await fileReferences(ctx, id)).length === 0
}

function matches(
  meta: { sha256: string; size: number },
  record: { sha256: string; bytes: number },
) {
  return meta.sha256 === record.sha256 && meta.size === record.bytes
}

async function inspect(ctx: QueryCtx, row: Row, beforeMs: number) {
  const raw = "storageId" in row ? row.storageId : row.proofStorageId
  if (!raw) return { hold: "no_file" } as const
  if (!(await validParent(ctx, row))) return { hold: "invalid_link" } as const
  const current = ctx.db.system.normalizeId("_storage", raw)
  const meta = current && (await ctx.db.system.get("_storage", current))
  if (!current || current !== raw || !meta) return { hold: "missing_file" } as const
  if (!(await isOnlyFileReference(ctx, current, row._id))) return { hold: "shared" } as const
  const declared = "fileSize" in row ? row.fileSize : "byteSize" in row ? row.byteSize : meta.size
  if (meta.size !== declared || !meta.sha256 || !meta.size || meta.size > MAX_ADMIN_DOCUMENT_BYTES)
    return { hold: "invalid_metadata" } as const

  const rotation = await ctx.db
    .query("privateFileRotations")
    .withIndex("by_rowId", (q) => q.eq("rowId", row._id))
    .unique()
  if (!rotation) {
    if (meta._creationTime >= beforeMs) return { hold: "new_file" } as const
    return { state: "eligible", current, meta, rotation } as const
  }
  if (
    rotation.organizationId !== row.organizationId ||
    !matches(meta, rotation) ||
    rotation.original === rotation.replacement
  )
    return { hold: "changed" } as const
  if (rotation.revokedAt !== undefined) {
    if (
      rotation.verifiedAt === undefined ||
      current !== rotation.replacement ||
      (await ctx.db.system.get("_storage", rotation.original))
    )
      return { hold: "changed" } as const
    return { state: "revoked", current, meta, rotation } as const
  }
  if (rotation.original !== current || rotation.beforeMs !== beforeMs)
    return { hold: "changed" } as const
  const copy = await ctx.db.system.get("_storage", rotation.replacement)
  if (!copy) return { state: "missing_copy", current, meta, rotation } as const
  const copies = await ctx.db
    .query("privateFileRotations")
    .withIndex("by_replacement", (q) => q.eq("replacement", rotation.replacement))
    .take(2)
  if (
    !matches(copy, rotation) ||
    copy.contentType !== meta.contentType ||
    copies.length !== 1 ||
    !(await unlinked(ctx, rotation.replacement))
  )
    return { hold: "unsafe_copy" } as const
  return {
    state: rotation.verifiedAt === undefined ? "prepared" : "verified",
    current,
    meta,
    rotation,
  } as const
}

export const inventory = internalQuery({
  args: {
    ...scope,
    table: v.union(
      v.literal("administrativeDocuments"),
      v.literal("transactionAttachments"),
      v.literal("transactionReturns"),
    ),
    paginationOpts: v.object({ numItems: v.number(), cursor: v.union(v.null(), v.string()) }),
  },
  handler: async (ctx, args) => {
    await checkScope(ctx, args)
    const { numItems } = args.paginationOpts
    if (!Number.isSafeInteger(numItems) || numItems < 1 || numItems > 20)
      throw new Error("Use de 1 a 20 registros por página.")
    const result = await ctx.db
      .query(args.table)
      .withIndex("by_organization", (q) =>
        q.eq("organizationId", args.organizationId).lt("_creationTime", args.beforeMs),
      )
      .paginate(args.paginationOpts)
    const page = await Promise.all(
      result.page.map(async (row) => {
        const seen = await inspect(ctx, row, args.beforeMs)
        if (seen.hold) return { rowId: row._id, state: seen.hold }
        return {
          rowId: row._id,
          state: seen.state,
          bytes: seen.meta.size,
          expectedSha256: seen.meta.sha256,
        }
      }),
    )
    return { page, isDone: result.isDone, continueCursor: result.continueCursor }
  },
})

async function load(ctx: QueryCtx, args: Target) {
  await checkScope(ctx, args)
  const row = await ctx.db.get(args.rowId)
  if (!row || row.organizationId !== args.organizationId || row._creationTime >= args.beforeMs)
    throw new Error("Registro fora do escopo da migração.")
  const seen = await inspect(ctx, row, args.beforeMs)
  if (seen.hold || seen.meta.sha256 !== args.expectedSha256)
    throw new Error("Arquivo indisponível ou alterado. Repita a conferência.")
  return { ...seen, row }
}

// Plain handlers let convex-test use its transactional storage via t.run().
export async function prepareOne(ctx: MutationCtx, args: Target) {
  const { current, meta, state, rotation } = await load(ctx, args)
  if (state !== "eligible" && state !== "missing_copy") return { state }
  const blob = await ctx.storage.get(current)
  if (!blob || blob.size !== meta.size) throw new Error("Falha ao ler o original.")
  const replacement = await ctx.storage.store(blob)
  const copy = await ctx.db.system.get("_storage", replacement)
  if (
    !copy ||
    replacement === current ||
    copy.sha256 !== meta.sha256 ||
    copy.size !== meta.size ||
    copy.contentType !== meta.contentType
  )
    throw new Error("A cópia não corresponde ao original.")
  const record = {
    rowId: args.rowId,
    organizationId: args.organizationId,
    beforeMs: args.beforeMs,
    original: current,
    replacement,
    sha256: meta.sha256,
    bytes: meta.size,
    generation: (rotation?.generation ?? 0) + 1,
    preparedAt: Date.now(),
  }
  if (rotation) await ctx.db.replace(rotation._id, record)
  else await ctx.db.insert("privateFileRotations", record)
  return { state: "prepared" as const }
}

export const prepare = internalMutation({ args: target, handler: prepareOne })

function receipt(rotation: Rotation) {
  return {
    rotationId: rotation._id,
    generation: rotation.generation,
    expectedSha256: rotation.sha256,
    bytes: rotation.bytes,
  }
}

export async function verifyOne(ctx: MutationCtx, args: Target) {
  const { state, rotation } = await load(ctx, args)
  if (!rotation || state === "missing_copy" || rotation.beforeMs !== args.beforeMs)
    throw new Error("Prepare uma cópia válida antes da conferência.")
  // Read back the separately committed copy. inspect() rechecks both storage
  // digests and links in this same transaction.
  const copy = await ctx.storage.get(rotation.replacement)
  if (!copy || copy.size !== rotation.bytes) throw new Error("Cópia indisponível.")
  if (rotation.verifiedAt === undefined)
    await ctx.db.patch(rotation._id, { verifiedAt: Date.now() })
  return receipt(rotation)
}

export const verify = internalMutation({ args: target, handler: verifyOne })

export const finalize = internalMutation({
  args: {
    ...target,
    rotationId: v.id("privateFileRotations"),
    generation: v.number(),
    bytes: v.number(),
    confirmation: v.literal("CONFERI_A_COPIA_E_AUTORIZO_REVOGAR_O_ORIGINAL"),
  },
  handler: async (ctx, args) => {
    const { row, state, rotation } = await load(ctx, args)
    if (
      !rotation ||
      rotation.verifiedAt === undefined ||
      rotation._id !== args.rotationId ||
      rotation.beforeMs !== args.beforeMs ||
      rotation.generation !== args.generation ||
      rotation.bytes !== args.bytes
    )
      throw new Error("Conferência ausente ou desatualizada.")
    if (state === "revoked") return { state }
    if (state !== "verified") throw new Error("A cópia precisa ser conferida.")
    // Switch and revoke in one transaction. A failed check rolls both back.
    if ("sourceTransactionId" in row)
      await ctx.db.patch(row._id, { proofStorageId: rotation.replacement })
    else await ctx.db.patch(row._id, { storageId: rotation.replacement })
    if (
      !(await isOnlyFileReference(ctx, rotation.replacement, row._id)) ||
      !(await unlinked(ctx, rotation.original))
    )
      throw new Error("Vínculo ambíguo.")
    await ctx.storage.delete(rotation.original)
    await ctx.db.patch(rotation._id, { revokedAt: Date.now() })
    return { state: "revoked" as const }
  },
})
