import { v } from "convex/values"

import type { Id } from "./_generated/dataModel"
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { requireActiveOrg, requireOrgPermission, type OrganizationPermission } from "./tenant"

const MAX_ADMIN_DOCUMENT_BYTES = 10 * 1024 * 1024

const categoryValidator = v.union(
  v.literal("Contratos"),
  v.literal("Sociedade"),
  v.literal("CCMEI"),
  v.literal("Certificados"),
  v.literal("Compliance"),
  v.literal("Financeiro"),
  v.literal("Comprovantes"),
  v.literal("Fornecedores"),
  v.literal("Políticas"),
  v.literal("Outros"),
)

const statusValidator = v.union(v.literal("active"), v.literal("archived"))

function cleanTags(tags?: string[]) {
  const normalized = [...new Set((tags ?? []).map((tag) => tag.trim()).filter(Boolean))]
  return normalized.length ? normalized : undefined
}

type DocumentCtx = QueryCtx | MutationCtx
type DocumentScope = {
  userId: string
  organizationId: Id<"organizations">
}

async function resolveDocumentScope(
  ctx: DocumentCtx,
  permission?: OrganizationPermission,
  organizationId?: Id<"organizations">,
): Promise<DocumentScope> {
  const activeOrg = permission
    ? await requireOrgPermission(ctx, permission, organizationId)
    : await requireActiveOrg(ctx, organizationId)
  return { userId: activeOrg.authUserId, organizationId: activeOrg.organizationId }
}

function belongsToDocumentScope(
  doc: { organizationId: Id<"organizations"> },
  scope: DocumentScope,
) {
  return doc.organizationId === scope.organizationId
}

async function getOwnedDocument(
  ctx: QueryCtx,
  documentId: Id<"administrativeDocuments">,
  scope: DocumentScope,
) {
  const document = await ctx.db.get(documentId)
  if (!document || !belongsToDocumentScope(document, scope)) {
    throw new Error("Documento nao encontrado.")
  }
  return document
}

export const generateUploadUrl = mutation({
  args: { userId: v.optional(v.string()), organizationId: v.optional(v.id("organizations")) },
  handler: async (ctx, args) => {
    await resolveDocumentScope(ctx, "documents:manage", args.organizationId)
    return await ctx.storage.generateUploadUrl()
  },
})

export const listDocuments = query({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    status: v.optional(statusValidator),
  },
  handler: async (ctx, args) => {
    const scope = await resolveDocumentScope(ctx, "documents:view", args.organizationId)
    const status = args.status ?? "active"
    const documents = await ctx.db
      .query("administrativeDocuments")
      .withIndex("by_organization_status", (q) =>
        q.eq("organizationId", scope.organizationId).eq("status", status),
      )
      .collect()

    const administrativeDocuments = documents.map((document) => ({
      ...document,
      source: "administrative" as const,
    }))

    if (status === "archived") {
      return administrativeDocuments.sort((a, b) => b.createdAt - a.createdAt)
    }

    const paymentProofs = await ctx.db
      .query("transactionAttachments")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()

    const proofDocuments = await Promise.all(
      paymentProofs.map(async (attachment) => {
        const transaction = await ctx.db.get(attachment.transactionId)
        const description = transaction?.description
          ? `Comprovante do lancamento: ${transaction.description}`
          : "Comprovante anexado no Financeiro."

        return {
          _id: attachment._id,
          _creationTime: attachment._creationTime,
          userId: attachment.userId,
          organizationId: attachment.organizationId,
          title: transaction?.description
            ? `Comprovante - ${transaction.description}`
            : attachment.fileName,
          description,
          category: "Comprovantes",
          fileName: attachment.fileName,
          fileType: attachment.mimeType,
          fileSize: attachment.byteSize,
          storageId: attachment.storageId as Id<"_storage">,
          uploadedBy: "Financeiro",
          tags: ["pagamento", "comprovante", "financeiro"],
          createdAt: attachment.createdAt,
          updatedAt: undefined,
          status: "active" as const,
          source: "payment_proof" as const,
          attachmentId: attachment._id,
          transactionId: attachment.transactionId,
          transactionDate: transaction?.date,
        }
      }),
    )

    return [...administrativeDocuments, ...proofDocuments].sort((a, b) => b.createdAt - a.createdAt)
  },
})

export const getDocumentUrl = query({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    documentId: v.id("administrativeDocuments"),
  },
  handler: async (ctx, args) => {
    const scope = await resolveDocumentScope(ctx, "documents:view", args.organizationId)
    const document = await getOwnedDocument(ctx, args.documentId, scope)
    return await ctx.storage.getUrl(document.storageId)
  },
})

export const registerDocument = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    title: v.string(),
    description: v.optional(v.string()),
    category: categoryValidator,
    fileName: v.string(),
    fileType: v.string(),
    fileSize: v.number(),
    storageId: v.id("_storage"),
    uploadedBy: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const scope = await resolveDocumentScope(ctx, "documents:manage", args.organizationId)
    const title = args.title.trim()
    const fileName = args.fileName.trim()

    if (!title) throw new Error("Informe um titulo para o documento.")
    if (!fileName) throw new Error("Nome do arquivo invalido.")
    if (args.fileSize <= 0 || args.fileSize > MAX_ADMIN_DOCUMENT_BYTES) {
      throw new Error("Arquivo acima do limite de 10 MB.")
    }

    const now = Date.now()
    return await ctx.db.insert("administrativeDocuments", {
      userId: scope.userId,
      organizationId: scope.organizationId,
      title,
      description: args.description?.trim() || undefined,
      category: args.category,
      fileName,
      fileType: args.fileType || "application/octet-stream",
      fileSize: args.fileSize,
      storageId: args.storageId,
      uploadedBy: args.uploadedBy?.trim() || undefined,
      tags: cleanTags(args.tags),
      createdAt: now,
      updatedAt: now,
      status: "active",
    })
  },
})

export const updateDocumentMetadata = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    documentId: v.id("administrativeDocuments"),
    title: v.string(),
    description: v.optional(v.string()),
    category: categoryValidator,
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const scope = await resolveDocumentScope(ctx, "documents:manage", args.organizationId)
    await getOwnedDocument(ctx, args.documentId, scope)
    const title = args.title.trim()
    if (!title) throw new Error("Informe um titulo para o documento.")

    await ctx.db.patch(args.documentId, {
      title,
      description: args.description?.trim() || undefined,
      category: args.category,
      tags: cleanTags(args.tags),
      updatedAt: Date.now(),
    })
  },
})

export const archiveDocument = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    documentId: v.id("administrativeDocuments"),
  },
  handler: async (ctx, args) => {
    const scope = await resolveDocumentScope(ctx, "documents:manage", args.organizationId)
    await getOwnedDocument(ctx, args.documentId, scope)
    await ctx.db.patch(args.documentId, {
      status: "archived",
      updatedAt: Date.now(),
    })
  },
})

export const deleteDocument = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    documentId: v.id("administrativeDocuments"),
  },
  handler: async (ctx, args) => {
    const scope = await resolveDocumentScope(ctx, "documents:manage", args.organizationId)
    const document = await getOwnedDocument(ctx, args.documentId, scope)
    await ctx.storage.delete(document.storageId)
    await ctx.db.delete(args.documentId)
  },
})
