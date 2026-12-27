/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { it, expect, vi } from "vitest"
import schema from "./schema"
import { api } from "./_generated/api"
const modules = import.meta.glob("./**/*.ts")
it("only trusts own-account server-confirmed metadata and never reprices or activates stock", async () => {
  const t = convexTest(schema, modules)
  const actor = "https://stock.test|owner"
  const owner = t.withIdentity({
    issuer: "https://stock.test",
    subject: "owner",
    tokenIdentifier: actor,
  })
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Teste" })
  const sku = "TESTSKU",
    sellerId = "123"
  const productId = await t.run(async (ctx) => {
    const now = Date.now()
    await ctx.db.insert("mercadoLivreAccounts", {
      organizationId,
      appUserId: actor,
      mlUserId: sellerId,
      accessToken: "fake",
      refreshToken: "fake",
      expiresIn: 900,
      expiresAt: now + 900000,
      createdAt: now,
      updatedAt: now,
    })
    return ctx.db.insert("supplyInventory", {
      organizationId,
      sku,
      name: "Teste",
      variation: "",
      quantity: 1,
      blocked: 0,
      reserved: 0,
      transit: 0,
      full: 0,
      fullBlocked: 0,
      coverageDays: 60,
      unitCost: 80,
      version: 1,
      updatedAt: now,
    })
  })
  const scope = { organizationId, productId }
  expect(await owner.query(api.full.linkSource, scope)).toEqual({ sellerId, sku })
  await expect(t.query(api.full.linkSource, scope)).rejects.toThrow()
  const serverKey = "stock-test"
  vi.stubEnv("STORE_SERVER_KEY", serverKey)
  try {
    const thumbnail = "https://http2.mlstatic.com/photo.jpg",
      permalink = "https://produto.mercadolivre.com.br/MLB-12345-title"
    const listing = { serverKey, sellerId, sku, thumbnail, permalink }
    const args = { ...scope, itemId: "MLB12345", variationId: "" }
    const save = (extra: Partial<typeof listing> = {}) =>
      owner.mutation(api.full.link, { ...args, listing: { ...listing, ...extra } })
    for (const bad of [
      { serverKey: "" },
      { sellerId: "100" },
      { sku: "OTHER" },
      { thumbnail: "https://mlstatic.com.other.co/photo.jpg" },
      { permalink: "https://mercadolivre.com.br.other.co/MLB-12345" },
    ])
      await expect(save(bad)).rejects.toThrow()
    await save()
    await expect(save()).rejects.toThrow()
    await owner.mutation(api.full.link, {
      ...args,
      itemId: "MLB67890",
      listing: { ...listing, permalink: undefined },
    })
    const products = async () =>
      (await owner.query(api.supply.inventory, { organizationId })).products
    const rows = await products()
    expect(rows).toHaveLength(1)
    expect(rows[0].listings).toEqual([
      { itemId: args.itemId, variationId: "", thumbnail, permalink },
      { itemId: "MLB67890", variationId: "", thumbnail },
    ])
    expect(JSON.stringify(rows)).not.toContain("createdBy")
    await t.run(async (ctx) => {
      const rows = await ctx.db.query("fullLinks").take(3)
      expect(rows).toHaveLength(2)
      expect(rows[0]).toMatchObject({ thumbnail, permalink })
      expect(JSON.stringify(rows)).not.toContain(serverKey)
      expect(await ctx.db.get(productId)).toMatchObject({ quantity: 1, version: 1 })
      expect(await ctx.db.query("supplyCostVersions").first()).toBeNull()
      expect(await ctx.db.query("fullConfig").first()).toBeNull()
      const account = await ctx.db.query("mercadoLivreAccounts").first()
      if (account) await ctx.db.patch(account._id, { mlUserId: "888" })
    })
    expect((await products())[0].listings).toBeUndefined()
  } finally {
    vi.unstubAllEnvs()
  }
})
