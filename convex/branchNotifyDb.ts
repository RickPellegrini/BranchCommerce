import type { MutationCtx } from "./_generated/server"
import type { Id } from "./_generated/dataModel"

export type UpsertProductStateArgs = {
  userId: string
  organizationId: Id<"organizations">
  sku: string
  disponivel: boolean
  preco: number
  precoOriginal: number
  imagemUrl: string | undefined
  link: string | undefined
  nomeProduto: string | undefined
  ultimaChecagem: number
}

export async function upsertProductState(
  ctx: MutationCtx,
  {
    userId,
    organizationId,
    sku,
    disponivel,
    preco,
    precoOriginal,
    imagemUrl,
    link,
    nomeProduto,
    ultimaChecagem,
  }: UpsertProductStateArgs,
) {
  const existing = await ctx.db
    .query("productState")
    .withIndex("by_organization_sku", (q) => q.eq("organizationId", organizationId).eq("sku", sku))
    .first()
  const row = {
    userId,
    organizationId,
    sku,
    disponivel,
    preco,
    precoOriginal,
    imagemUrl,
    link,
    nomeProduto,
    ultimaChecagem,
  }
  if (existing) {
    await ctx.db.patch(existing._id, {
      disponivel,
      preco,
      precoOriginal,
      imagemUrl,
      link,
      nomeProduto,
      ultimaChecagem,
    })
  } else {
    await ctx.db.insert("productState", row)
  }
}
