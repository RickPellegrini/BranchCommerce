"use node"
import { createHash } from "node:crypto"
import { ConvexError, v } from "convex/values"
import { internal } from "./_generated/api"
import { action } from "./_generated/server"
import { InvalidUpload, parseFiscalUpload } from "../lib/fiscal/parse"
import type { FiscalPreview } from "../lib/fiscal/types"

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
    const documents = parsed.map(({ raw, ...d }) => ({
      ...d,
      raw: new Uint8Array(raw).buffer,
      hash: createHash("sha256").update(raw).digest("hex"),
    }))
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
