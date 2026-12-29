"use node"
import { createHash } from "node:crypto"
import { ConvexError, v } from "convex/values"
import { internal } from "./_generated/api"
import { action, type ActionCtx } from "./_generated/server"
import type { Id } from "./_generated/dataModel"
import type { FullArchiveResult } from "./fiscal"
import { InvalidUpload, parseFiscalUpload, type ParsedFiscal } from "../lib/fiscal/parse"
import type { FiscalPreview } from "../lib/fiscal/types"

function prepare({ raw, ...d }: ParsedFiscal) {
  return {
    ...d,
    raw: new Uint8Array(raw).buffer,
    hash: createHash("sha256").update(raw).digest("hex"),
  }
}

export const upload = action({
  args: {
    organizationId: v.id("organizations"),
    bytes: v.bytes(),
    confirmDigest: v.optional(v.string()),
    confirmIssuer: v.optional(v.string()),
  },
  handler: async (
    ctx,
    { organizationId, bytes, confirmDigest, confirmIssuer },
  ): Promise<FiscalPreview> => {
    const { actor, revision } = await ctx.runQuery(internal.fiscal.importScope, { organizationId })
    if (!bytes.byteLength || bytes.byteLength > 2 * 1024 * 1024)
      throw new ConvexError("O limite é de 2 MB por lote.")
    const digest = createHash("sha256")
      .update(JSON.stringify([organizationId, actor, revision]))
      .update(new Uint8Array(bytes))
      .digest("hex")
    if (
      (confirmDigest === undefined) !== (confirmIssuer === undefined) ||
      (confirmDigest !== undefined && confirmDigest !== digest)
    )
      throw new ConvexError("A prévia mudou. Confira o arquivo novamente.")
    let parsed: ReturnType<typeof parseFiscalUpload>
    let repeated = 0
    try {
      parsed = parseFiscalUpload(new Uint8Array(bytes), () => repeated++)
    } catch (error) {
      if (error instanceof InvalidUpload) throw new ConvexError(error.message)
      throw new ConvexError(
        "Arquivo inválido ou incompatível. Use NF-e de saída, modelo 55, com protocolo, ou seu evento de cancelamento. Até 100 XMLs e 2 MB por lote.",
      )
    }
    const documents = parsed.map(prepare)
    const result: FiscalPreview = await ctx.runMutation(internal.fiscal.applyBatch, {
      organizationId,
      revision,
      digest,
      confirmIssuer,
      documents,
    })
    return { ...result, duplicates: result.duplicates + repeated }
  },
})

// Private Node helper for signed XMLs obtained by the authenticated Full reader.
// Never accept uploaded batches or allow a caller to submit parsed document fields.
export async function archiveFullInvoice(
  ctx: Pick<ActionCtx, "runMutation">,
  input: {
    organizationId: Id<"organizations">
    accountId: Id<"mercadoLivreAccounts">
    jobId: Id<"fiscalSyncJobs">
    lease: number
    sellerId: string
    issuer: string
    orderId: string
    packId?: string
    key: string
    bytes: Uint8Array
    cancellation?: Uint8Array
  },
): Promise<FullArchiveResult> {
  const {
    jobId,
    lease,
    organizationId,
    accountId,
    sellerId,
    issuer,
    orderId,
    packId,
    key,
    bytes,
    cancellation,
  } = input
  function read(xml: Uint8Array, kind: ParsedFiscal["kind"]) {
    if (!xml.byteLength || xml.byteLength > 300 * 1024 || xml[0] === 0x50) return
    const [doc, extra] = parseFiscalUpload(xml)
    if (extra || !doc || doc.kind !== kind || doc.key !== key || doc.issuer !== issuer) return
    return prepare(doc)
  }
  let invoice, event
  try {
    invoice = read(bytes, "invoice")
    event = cancellation && read(cancellation, "cancel")
  } catch (error) {
    if (error instanceof InvalidUpload) return "review"
    throw error
  }
  if (!invoice || (cancellation && !event)) return "review"
  return ctx.runMutation(internal.fiscal.archiveFull, {
    jobId,
    lease,
    organizationId,
    accountId,
    sellerId,
    issuer,
    orderId,
    packId,
    key,
    invoice,
    cancellation: event,
  })
}
