import { v } from "convex/values"

import type { Id } from "./_generated/dataModel"
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { assertNewFile, isOnlyFileReference, privateFileUrl } from "./privateFiles"
import { hasOrgPermission, requireOrgPermission, type OrganizationPermission } from "./tenant"

const MAX_ADMIN_DOCUMENT_BYTES = 10 * 1024 * 1024

const defaultFolders = [
  "Contratos",
  "Sociedade",
  "CCMEI",
  "Certificados",
  "Compliance",
  "Financeiro",
  "Comprovantes",
  "Fornecedores",
  "Políticas",
  "Outros",
] as const
const categoryValidator = v.string()
function visibleFolders(org: {
  customDocumentFolders?: string[]
  hiddenDefaultDocumentFolders?: string[]
}) {
  return [
    ...defaultFolders.filter((name) => !org.hiddenDefaultDocumentFolders?.includes(name)),
    ...(org.customDocumentFolders ?? []),
  ]
}
function folderKey(name: string) {
  return name.trim().normalize("NFKC").toLocaleLowerCase("pt-BR")
}
async function validateFolder(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  category: string,
) {
  const organization = await ctx.db.get(organizationId)
  if (!organization || !visibleFolders(organization).includes(category)) {
    throw new Error("Pasta não encontrada nesta empresa.")
  }
}

export const createFolder = mutation({
  args: { organizationId: v.id("organizations"), name: v.string() },
  handler: async (ctx, args) => {
    const scope = await requireOrgPermission(ctx, "documents:manage", args.organizationId)
    const org = await ctx.db.get(scope.organizationId)
    if (!org) throw new Error("Empresa não encontrada.")
    const name = args.name.trim().normalize("NFKC")
    if (
      !name ||
      name.length > 60 ||
      [...name].some((char) => char.charCodeAt(0) < 32) ||
      name.includes("/") ||
      name.includes("\\") ||
      folderKey(name) === "all"
    )
      throw new Error("Informe um nome válido de até 60 caracteres, sem barras.")
    const existing = org.customDocumentFolders ?? []
    if (visibleFolders(org).some((folder) => folderKey(folder) === folderKey(name)))
      throw new Error("Já existe uma pasta com esse nome.")
    if (existing.length >= 80) throw new Error("Limite de 80 pastas personalizadas atingido.")
    await ctx.db.patch(org._id, {
      customDocumentFolders: defaultFolders.some((folder) => folder === name)
        ? existing
        : [...existing, name],
      hiddenDefaultDocumentFolders: (org.hiddenDefaultDocumentFolders ?? []).filter(
        (folder) => folder !== name,
      ),
      updatedAt: Date.now(),
    })
    return name
  },
})

export const manageFolder = mutation({
  args: {
    organizationId: v.id("organizations"),
    name: v.string(),
    newName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await requireOrgPermission(ctx, "documents:manage", args.organizationId)
    const org = await ctx.db.get(scope.organizationId)
    if (!org || !visibleFolders(org).includes(args.name)) throw new Error("Pasta não encontrada.")
    if (["Outros", "Comprovantes"].includes(args.name))
      throw new Error("Esta pasta é reservada para documentos do sistema.")
    const name = args.newName?.trim().normalize("NFKC")
    if (
      args.newName !== undefined &&
      (!name ||
        name.length > 60 ||
        name.includes("/") ||
        name.includes("\\") ||
        [...name].some((char) => char.charCodeAt(0) < 32) ||
        folderKey(name) === "all")
    )
      throw new Error("Nome inválido.")
    if (name === args.name) return name
    if (
      name &&
      visibleFolders(org).some(
        (folder) => folder !== args.name && folderKey(folder) === folderKey(name),
      )
    )
      throw new Error("Já existe uma pasta com esse nome.")
    const custom = (org.customDocumentFolders ?? []).filter((folder) => folder !== args.name)
    const hidden = new Set(org.hiddenDefaultDocumentFolders ?? [])
    if (defaultFolders.some((folder) => folder === args.name)) hidden.add(args.name)
    if (name) {
      if (defaultFolders.some((folder) => folder === name)) hidden.delete(name)
      else custom.push(name)
    }
    if (custom.length > 80) throw new Error("Limite de pastas atingido.")
    // Move both archived and active files atomically; never delete storage.
    const documents = await ctx.db
      .query("administrativeDocuments")
      .withIndex("by_organization_category", (q) =>
        q.eq("organizationId", scope.organizationId).eq("category", args.name),
      )
      .take(501)
    if (documents.length > 500)
      throw new Error("Mova os documentos em grupos antes de alterar esta pasta.")
    for (const document of documents)
      await ctx.db.patch(document._id, { category: name ?? "Outros", updatedAt: Date.now() })
    await ctx.db.patch(org._id, {
      customDocumentFolders: custom,
      hiddenDefaultDocumentFolders: [...hidden],
      updatedAt: Date.now(),
    })
    return name ?? "Outros"
  },
})

const statusValidator = v.union(v.literal("active"), v.literal("archived"))

function cleanTags(tags?: string[]) {
  const normalized = [...new Set((tags ?? []).map((tag) => tag.trim()).filter(Boolean))]
  return normalized.length ? normalized : undefined
}

type DocumentCtx = QueryCtx | MutationCtx
type DocumentScope = {
  userId: string
  organizationId: Id<"organizations">
  canViewProofs: boolean
}

async function resolveDocumentScope(
  ctx: DocumentCtx,
  permission: OrganizationPermission,
  organizationId?: Id<"organizations">,
): Promise<DocumentScope> {
  const activeOrg = await requireOrgPermission(ctx, permission)
  if (organizationId && organizationId !== activeOrg.organizationId) {
    throw new Error("Empresa não selecionada.")
  }
  return {
    userId: activeOrg.authUserId,
    organizationId: activeOrg.organizationId,
    canViewProofs: hasOrgPermission(activeOrg.role, "reports:view"),
  }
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

    const administrativeDocuments = documents.map(({ storageId, storagePath, ...document }) => {
      void storageId
      void storagePath
      return { ...document, source: "administrative" as const }
    })

    if (status === "archived" || !scope.canViewProofs) {
      return administrativeDocuments.sort((a, b) => b.createdAt - a.createdAt)
    }

    const paymentProofs = await ctx.db
      .query("transactionAttachments")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()

    const proofDocuments = await Promise.all(
      paymentProofs.map(async (attachment) => {
        const transaction = await ctx.db.get(attachment.transactionId)
        if (!transaction || !belongsToDocumentScope(transaction, scope)) return null
        const description = transaction.description
          ? `Comprovante do lancamento: ${transaction.description}`
          : "Comprovante anexado no Financeiro."

        return {
          _id: attachment._id,
          _creationTime: attachment._creationTime,
          userId: attachment.userId,
          organizationId: attachment.organizationId,
          title: transaction.description
            ? `Comprovante - ${transaction.description}`
            : attachment.fileName,
          description,
          category: "Comprovantes",
          fileName: attachment.fileName,
          fileType: attachment.mimeType,
          fileSize: attachment.byteSize,
          uploadedBy: "Financeiro",
          tags: ["pagamento", "comprovante", "financeiro"],
          createdAt: attachment.createdAt,
          updatedAt: undefined,
          status: "active" as const,
          source: "payment_proof" as const,
          attachmentId: attachment._id,
          transactionId: attachment.transactionId,
          transactionDate: transaction.date,
        }
      }),
    )

    return [...administrativeDocuments, ...proofDocuments.filter((proof) => proof !== null)].sort(
      (a, b) => b.createdAt - a.createdAt,
    )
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
    if (document.status === "archived") return null
    return privateFileUrl("administrative", scope.organizationId, document._id)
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
    await validateFolder(ctx, scope.organizationId, args.category)
    const title = args.title.trim()
    const fileName = args.fileName.trim()

    if (!title) throw new Error("Informe um titulo para o documento.")
    if (!fileName) throw new Error("Nome do arquivo invalido.")
    if (args.fileSize <= 0 || args.fileSize > MAX_ADMIN_DOCUMENT_BYTES) {
      throw new Error("Arquivo acima do limite de 10 MB.")
    }
    await assertNewFile(
      ctx,
      args.storageId,
      args.fileSize,
      args.fileType,
      fileName,
      "administrative",
    )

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
    await validateFolder(ctx, scope.organizationId, args.category)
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
    if (await isOnlyFileReference(ctx, document.storageId, document._id)) {
      await ctx.storage.delete(document.storageId)
    }
    await ctx.db.delete(args.documentId)
  },
})
