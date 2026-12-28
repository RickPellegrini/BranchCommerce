import { v } from "convex/values"

import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"

import type { Id } from "./_generated/dataModel"
import { upsertProductState } from "./branchNotifyDb"
import { requireOrgPermission } from "./tenant"
import { billingAccess } from "./billingAccess"

type NotifyScope = {
  userId: string
  organizationId: Id<"organizations">
}

async function resolveNotifyScope(ctx: QueryCtx | MutationCtx) {
  const activeOrg = await requireOrgPermission(ctx, "stock:manage")
  return { userId: activeOrg.authUserId, organizationId: activeOrg.organizationId }
}

function belongsToNotifyScope(doc: { organizationId: Id<"organizations"> }, scope: NotifyScope) {
  return doc.organizationId === scope.organizationId
}

export async function listWithStateData(ctx: QueryCtx, scope: NotifyScope) {
  const prods = await ctx.db
    .query("products")
    .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
    .collect()
  const withState = await Promise.all(
    prods.map(async (p) => {
      const st = await ctx.db
        .query("productState")
        .withIndex("by_organization_sku", (q) =>
          q.eq("organizationId", scope.organizationId).eq("sku", p.sku),
        )
        .first()
      return { product: p, state: st }
    }),
  )
  return withState
}

export const listWithState = query({
  args: { userId: v.optional(v.string()) },
  handler: async (ctx) => listWithStateData(ctx, await resolveNotifyScope(ctx)),
})

export const listWithStateInternal = internalQuery({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, { organizationId }) =>
    listWithStateData(ctx, { userId: "system:monitor", organizationId }),
})

export const add = mutation({
  args: {
    userId: v.optional(v.string()),
    sku: v.string(),
    nome: v.string(),
    quantidade: v.number(),
    precoMaximo: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveNotifyScope(ctx)
    const sku = args.sku.trim()
    if (!/^\d{1,12}$/.test(sku)) {
      throw new Error("SKU: use apenas numeros (1 a 12 digitos).")
    }
    if (args.quantidade < 1 || args.quantidade > 99) {
      throw new Error("Quantidade entre 1 e 99.")
    }
    if (args.precoMaximo != null && args.precoMaximo < 0) {
      throw new Error("Preco maximo invalido.")
    }
    const existing = await ctx.db
      .query("products")
      .withIndex("by_organization_sku", (q) =>
        q.eq("organizationId", scope.organizationId).eq("sku", sku),
      )
      .first()
    if (existing) {
      throw new Error("Voce ja monitora este SKU.")
    }
    return ctx.db.insert("products", {
      userId: scope.userId,
      organizationId: scope.organizationId,
      createdByUserId: scope.userId,
      sku,
      nome: args.nome.trim().slice(0, 200),
      quantidade: args.quantidade,
      precoMaximo: args.precoMaximo,
      ativo: true,
      createdAt: Date.now(),
    })
  },
})

export const setAtivo = mutation({
  args: { userId: v.optional(v.string()), productId: v.id("products"), ativo: v.boolean() },
  handler: async (ctx, { productId, ativo }) => {
    const scope = await resolveNotifyScope(ctx)
    const p = await ctx.db.get(productId)
    if (!p || !belongsToNotifyScope(p, scope)) {
      throw new Error("Produto nao encontrado.")
    }
    await ctx.db.patch(productId, { ativo })
  },
})

export const remove = mutation({
  args: { userId: v.optional(v.string()), productId: v.id("products") },
  handler: async (ctx, { productId }) => {
    const scope = await resolveNotifyScope(ctx)
    const p = await ctx.db.get(productId)
    if (!p || !belongsToNotifyScope(p, scope)) {
      throw new Error("Produto nao encontrado.")
    }
    const st = await ctx.db
      .query("productState")
      .withIndex("by_organization_sku", (q) =>
        q.eq("organizationId", scope.organizationId).eq("sku", p.sku),
      )
      .first()
    if (st) await ctx.db.delete(st._id)
    await ctx.db.delete(productId)
  },
})

export const listarTodosAtivos = internalQuery({
  args: {},
  handler: async (ctx) => {
    const all = await ctx.db.query("products").collect()
    const active = all.filter((p) => p.ativo)
    const organizations = new Set(active.map((p) => p.organizationId))
    const allowed = new Set<Id<"organizations">>()
    for (const org of organizations) {
      if ((await billingAccess(ctx, org)).gestao) allowed.add(org)
    }
    return active.filter((p) => allowed.has(p.organizationId))
  },
})

export const getEstado = internalQuery({
  args: { organizationId: v.id("organizations"), sku: v.string() },
  handler: async (ctx, { organizationId, sku }) => {
    return ctx.db
      .query("productState")
      .withIndex("by_organization_sku", (q) =>
        q.eq("organizationId", organizationId).eq("sku", sku),
      )
      .first()
  },
})

export const upsertEstado = internalMutation({
  args: {
    userId: v.string(),
    organizationId: v.id("organizations"),
    sku: v.string(),
    disponivel: v.boolean(),
    preco: v.number(),
    precoOriginal: v.number(),
    imagemUrl: v.optional(v.string()),
    link: v.optional(v.string()),
    nomeProduto: v.optional(v.string()),
    ultimaChecagem: v.number(),
  },
  handler: async (ctx, args) => {
    await upsertProductState(ctx, {
      userId: args.userId,
      organizationId: args.organizationId,
      sku: args.sku,
      disponivel: args.disponivel,
      preco: args.preco,
      precoOriginal: args.precoOriginal,
      imagemUrl: args.imagemUrl,
      link: args.link,
      nomeProduto: args.nomeProduto,
      ultimaChecagem: args.ultimaChecagem,
    })
  },
})
