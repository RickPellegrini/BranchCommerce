import { v } from "convex/values"
import { isAcceptedAdminDocument, MAX_ADMIN_DOCUMENT_BYTES } from "../lib/administrativo/documents"
import type { PrivateFileSource } from "../lib/administrativo/private-files"
import { isAcceptedAnexoFile, MAX_ANEXO_BYTES } from "../lib/finance/anexo-helpers"
import type { Id } from "./_generated/dataModel"
import { internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server"
import { findActiveMembership, hasOrgPermission } from "./tenant"
import { billingAccess } from "./billingAccess"

export { privateFileUrl } from "../lib/administrativo/private-files"

type FileRowId =
  | Id<"administrativeDocuments">
  | Id<"transactionAttachments">
  | Id<"transactionReturns">
  | Id<"opsFiles">

// These tables share storage. Never share a blob between records,
// including records from a second organization controlled by the same user.
export async function fileReferences(ctx: QueryCtx, storageId: Id<"_storage">) {
  const [documents, proofs, returns, operations] = await Promise.all([
    ctx.db
      .query("administrativeDocuments")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .take(2),
    ctx.db
      .query("transactionAttachments")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .take(2),
    ctx.db
      .query("opsFiles")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .take(2),
    ctx.db
      .query("transactionReturns")
      .withIndex("by_proofStorageId", (q) => q.eq("proofStorageId", storageId))
      .take(2),
  ])
  return [...documents, ...proofs, ...returns, ...operations]
}

export async function isOnlyFileReference(ctx: QueryCtx, rawId: string, rowId: FileRowId) {
  const storageId = ctx.db.system.normalizeId("_storage", rawId)
  if (!storageId) return false
  const records = await fileReferences(ctx, storageId)
  return records.length === 1 && records[0]._id === rowId
}

export async function assertNewFile(
  ctx: MutationCtx,
  rawId: string,
  expectedSize: number,
  expectedMime: string,
  fileName: string,
  source: PrivateFileSource,
) {
  const storageId = ctx.db.system.normalizeId("_storage", rawId)
  const metadata = storageId && (await ctx.db.system.get("_storage", storageId))
  const maxBytes = source === "administrative" ? MAX_ADMIN_DOCUMENT_BYTES : MAX_ANEXO_BYTES
  const accepts = source === "administrative" ? isAcceptedAdminDocument : isAcceptedAnexoFile
  const mime = expectedMime.trim().toLowerCase() || "application/octet-stream"
  const storedMime = metadata?.contentType?.split(";")[0].trim().toLowerCase()
  const file = { name: fileName.trim(), type: mime === "application/octet-stream" ? "" : mime }
  if (
    !storageId ||
    storageId !== rawId ||
    !metadata ||
    metadata.size !== expectedSize ||
    metadata.size < 1 ||
    metadata.size > maxBytes ||
    (storedMime && storedMime !== mime) ||
    !accepts(file) ||
    (await fileReferences(ctx, storageId)).length > 0 ||
    (await ctx.db
      .query("privateFileRotations")
      .withIndex("by_replacement", (q) => q.eq("replacement", storageId))
      .first())
  ) {
    throw new Error(
      "Arquivo inválido ou indisponível. Confira o formato e o tamanho e envie novamente.",
    )
  }
}

export const resolveDownload = internalQuery({
  args: {
    source: v.union(
      v.literal("administrative"),
      v.literal("payment_proof"),
      v.literal("operations"),
    ),
    organizationId: v.string(),
    id: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await ctx.auth.getUserIdentity()
    if (!user) return null
    // Look up the *current selection*, never let a URL select the company.
    const current = await findActiveMembership(ctx, user.tokenIdentifier)
    if (!current || current.organization._id !== args.organizationId) return null
    if (!(await billingAccess(ctx, current.organization._id)).gestao) return null
    if (args.source === "operations") {
      const id = ctx.db.normalizeId("opsFiles", args.id)
      const f = id && (await ctx.db.get(id))
      if (
        !f ||
        !f.ref ||
        f.organizationId !== current.organization._id ||
        !(await isOnlyFileReference(ctx, f.storageId, f._id))
      )
        return null
      const { role, authUserId } = current.membership
      // Only the active photo of this exact SKU is available to stock operators.
      // Do not fall through to the wider finance/author rules for evidence.
      if (f.photoProductId) {
        if (
          f.kind !== "evidence" ||
          f.ref !== f.photoProductId ||
          !hasOrgPermission(role, "stock:manage")
        )
          return null
        const product = await ctx.db.get(f.photoProductId)
        return product?.organizationId === f.organizationId && product.photoId === f._id
          ? { storageId: f.storageId, name: f.name }
          : null
      }
      const mayRead =
        role === "admin" ||
        role === "owner" ||
        (role === "finance" && f.kind !== "label") ||
        (f.ref.startsWith("claim:") &&
          f.reader === authUserId &&
          ["proof", "invoice", "personalReceipt"].includes(f.kind)) ||
        (role === "stock" &&
          (f.kind === "label" || (f.kind === "evidence" && f.author === authUserId))) ||
        (role === "purchasing" && f.kind === "invoice" && f.reader === authUserId)
      return mayRead ? { storageId: f.storageId, name: f.name } : null
    }
    if (!hasOrgPermission(current.membership.role, "documents:view")) return null

    if (args.source === "administrative") {
      const id = ctx.db.normalizeId("administrativeDocuments", args.id)
      const doc = id && (await ctx.db.get(id))
      if (
        !doc ||
        doc.status === "archived" ||
        doc.organizationId !== current.organization._id ||
        !(await isOnlyFileReference(ctx, doc.storageId, doc._id))
      )
        return null
      return { storageId: doc.storageId, name: doc.fileName }
    }

    if (!hasOrgPermission(current.membership.role, "reports:view")) return null
    const id = ctx.db.normalizeId("transactionAttachments", args.id)
    const proof = id && (await ctx.db.get(id))
    if (!proof || proof.organizationId !== current.organization._id) return null
    const transaction = await ctx.db.get(proof.transactionId)
    if (
      !transaction ||
      transaction.organizationId !== current.organization._id ||
      !(await isOnlyFileReference(ctx, proof.storageId, proof._id))
    )
      return null
    return { storageId: proof.storageId as Id<"_storage">, name: proof.fileName }
  },
})
