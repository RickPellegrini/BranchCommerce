/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"

import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import schema from "./schema"
import type { OrganizationRole } from "./tenant"

const modules = import.meta.glob("./**/*.ts")
const identity = (subject: string) => ({
  subject,
  issuer: "https://stock.example.test",
  tokenIdentifier: `https://stock.example.test|${subject}`,
})
// The legacy userId is deliberately unrelated to the acting identity.
const legacy = { userId: "owner" }
const product = {
  ...legacy,
  name: "Caderno",
  sku: "CAD-01",
  mlItemId: "MLB100001",
  category: "Papelaria",
  quantity: 8,
  minStock: 2,
  unitCost: 14,
  sellingPrice: 27,
}
const costs = { ...legacy, costs: [{ mlItemId: product.mlItemId, unitCost: 25 }] }
const page = (organizationId: Id<"organizations">, cursor: string | null = null) => ({
  organizationId,
  paginationOpts: { numItems: 1, cursor },
})
const movement = (productId: Id<"stockProducts">) => ({
  ...legacy,
  productId,
  type: "out" as const,
  quantity: 1,
  date: "2026-04-01",
})

async function fixture(role: OrganizationRole) {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity(identity("owner"))
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Papelaria" })
  const productId = await owner.mutation(api.stock.addProduct, product)
  const member = identity("member")
  const user = t.withIdentity(member)
  const addMembership = (org: Id<"organizations">, memberRole: OrganizationRole) =>
    t.run(async (ctx) =>
      ctx.db.insert("organizationMembers", {
        organizationId: org,
        authUserId: member.tokenIdentifier,
        role: memberRole,
        status: "active",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    )
  const memberId = await addMembership(organizationId, role)
  await user.mutation(api.organizations.setActive, { organizationId })
  return { t, owner, organizationId, user, memberId, productId, addMembership }
}

describe("legacy stock access", () => {
  it.each(["admin", "owner"] as const)(
    "preserves dashboard, cost and sale access for %s",
    async (role) => {
      const { user, organizationId, productId } = await fixture(role)
      await user.mutation(api.stock.bulkSetCosts, costs)
      await user.mutation(api.stock.addMovement, { ...movement(productId), type: "sale" })
      const dashboard = await user.query(api.stock.getDashboardData, legacy)
      expect(dashboard.products).toMatchObject([
        { _id: productId, unitCost: 25, sellingPrice: 27, quantity: 7 },
      ])
      const result = await user.query(api.stock.listOperationalProducts, page(organizationId))
      expect(result.page[0]).not.toHaveProperty("unitCost")
    },
  )

  it.each(["operator", "viewer", "finance"] as const)(
    "denies stock operations for %s",
    async (role) => {
      const { user, organizationId, productId } = await fixture(role)
      await expect(user.query(api.stock.getDashboardData, legacy)).rejects.toThrow(/permissao/)
      await expect(
        user.query(api.stock.listOperationalProducts, page(organizationId)),
      ).rejects.toThrow(/permissao/)
      await expect(user.mutation(api.stock.addMovement, movement(productId))).rejects.toThrow(
        /permissao/,
      )
      await expect(user.mutation(api.stock.bulkSetCosts, costs)).rejects.toThrow(/permissao/)
    },
  )

  it("keeps stock operations available and projects only approved fields on every page", async () => {
    const { owner, organizationId, productId, user } = await fixture("stock")
    const otherId = await owner.mutation(api.stock.addManualStockEntry, {
      ...legacy,
      name: "Caneta",
      sku: "CAN-01",
      mlItemId: "MLB100002",
      quantity: 3,
      unitCost: 4,
      supplier: "Fornecedor",
      manualEntryDate: "2026-04-01",
      location: "in_stock_physical",
      observations: "Condição de pagamento",
    })
    await user.mutation(api.stock.addMovement, movement(productId))
    await user.mutation(api.stock.updateProductKanban, {
      ...legacy,
      productId,
      kanbanStatus: "in_transit",
    })
    const first = await user.query(api.stock.listOperationalProducts, page(organizationId))
    expect(first.page).toEqual([
      {
        _id: productId,
        name: product.name,
        sku: product.sku,
        quantity: 7,
        minStock: 2,
        stockSource: "manual",
        kanbanStatus: "in_transit",
      },
    ])
    const second = await user.query(
      api.stock.listOperationalProducts,
      page(organizationId, first.continueCursor),
    )
    expect(second.page).toHaveLength(1)
    expect(second.page[0]._id).toBe(otherId)
    expect(Object.keys(second.page[0]).sort()).toEqual(Object.keys(first.page[0]).sort())
    await expect(
      user.query(api.stock.listOperationalProducts, {
        organizationId,
        paginationOpts: { numItems: 101, cursor: null },
      }),
    ).rejects.toThrow(/100/)
    const dashboard = await owner.query(api.stock.getDashboardData, legacy)
    expect(dashboard.products.find((p) => p._id === productId)?.unitCost).toBe(14)
  })

  it("prevents stock staff from viewing, replacing, relinking or deleting costs or posting sales", async () => {
    const { t, user, owner, productId } = await fixture("stock")
    const stock = api.stock
    await expect(user.query(stock.getDashboardData, legacy)).rejects.toThrow(/permissao/)
    await expect(
      user.mutation(stock.addProduct, { ...product, mlItemId: "MLB100002" }),
    ).rejects.toThrow(/permissao/)
    await expect(
      user.mutation(stock.updateProduct, { ...product, productId, unitCost: 1 }),
    ).rejects.toThrow(/permissao/)
    await expect(
      user.mutation(stock.addManualStockEntry, {
        ...legacy,
        name: "Lápis",
        mlItemId: "MLB100003",
        quantity: 1,
        unitCost: 1,
        supplier: "Fornecedor",
        manualEntryDate: "2026-04-01",
        location: "in_stock_physical",
      }),
    ).rejects.toThrow(/permissao/)
    await expect(user.mutation(stock.upsertCostFromBranchHunter, costs.costs[0])).rejects.toThrow(
      /permissao/,
    )
    await expect(user.mutation(stock.bulkSetCosts, costs)).rejects.toThrow(/permissao/)
    await expect(
      user.mutation(stock.syncFromMercadoLivre, { ...legacy, listings: [] }),
    ).rejects.toThrow(/permissao/)
    await expect(
      user.mutation(stock.reconcileWithMlData, { ...legacy, items: [] }),
    ).rejects.toThrow(/permissao/)
    await expect(
      user.mutation(stock.repairConflictingMlAliases, { ...legacy, mlItems: [] }),
    ).rejects.toThrow(/permissao/)
    await expect(
      user.mutation(stock.enrichPhotosFromMl, { ...legacy, mlItems: [] }),
    ).rejects.toThrow(/permissao/)
    await expect(user.mutation(stock.mergeProductDuplicates, legacy)).rejects.toThrow(/permissao/)
    await expect(user.mutation(stock.deleteProduct, { ...legacy, productId })).rejects.toThrow(
      /permissao/,
    )
    await expect(user.mutation(stock.resetStockToReality, legacy)).rejects.toThrow(/permissao/)
    await expect(
      user.mutation(stock.reconcileSalesFromMercadoLivre, { ...legacy, orders: [] }),
    ).rejects.toThrow(/permissao/)
    await expect(
      user.mutation(stock.addMovement, { ...movement(productId), type: "sale" }),
    ).rejects.toThrow(/permissao/)
    await expect(
      user.mutation(stock.addMovement, { ...movement(productId), unitPrice: 2 }),
    ).rejects.toThrow(/permissao/)
    const dashboard = await owner.query(stock.getDashboardData, legacy)
    expect(dashboard.products).toMatchObject([{ _id: productId, unitCost: 14, quantity: 8 }])
    expect(await t.run((ctx) => ctx.db.query("transactions").first())).toBeNull()
  })

  it("checks authentication, role changes and revocation for every call", async () => {
    const { t, owner, user, memberId, organizationId, productId } = await fixture("admin")
    await expect(t.query(api.stock.getDashboardData, legacy)).rejects.toThrow(/autenticado/)
    await expect(t.query(api.stock.listOperationalProducts, page(organizationId))).rejects.toThrow(
      /autenticado/,
    )
    await user.query(api.stock.getDashboardData, legacy)
    await owner.mutation(api.organizations.updateMemberRole, { memberId, role: "stock" })
    await expect(user.query(api.stock.getDashboardData, legacy)).rejects.toThrow(/permissao/)
    await expect(user.mutation(api.stock.bulkSetCosts, costs)).rejects.toThrow(/permissao/)
    const first = await user.query(api.stock.listOperationalProducts, page(organizationId))
    await owner.mutation(api.organizations.disableMember, { memberId })
    await expect(
      user.query(api.stock.listOperationalProducts, page(organizationId, first.continueCursor)),
    ).rejects.toThrow(/acesso/)
    await expect(user.mutation(api.stock.addMovement, movement(productId))).rejects.toThrow(
      /acesso/,
    )
  })

  it("uses only the active company and its role even when both have the same SKU and MLB", async () => {
    const { t, owner, user, productId, organizationId, addMembership } = await fixture("stock")
    const other = t.withIdentity(identity("other"))
    const otherOrg = await other.mutation(api.organizations.createOwned, { name: "Livraria" })
    const otherProduct = await other.mutation(api.stock.addProduct, { ...product, unitCost: 19 })
    await addMembership(otherOrg, "admin")
    await expect(user.query(api.stock.listOperationalProducts, page(otherOrg))).rejects.toThrow(
      /selecionada/,
    )
    await expect(user.mutation(api.stock.addMovement, movement(otherProduct))).rejects.toThrow(
      /encontrado/,
    )
    const first = await user.query(api.stock.listOperationalProducts, page(organizationId))
    expect(first.page.map((p) => p._id)).toEqual([productId])
    await user.mutation(api.organizations.setActive, { organizationId: otherOrg })
    await expect(
      user.query(api.stock.listOperationalProducts, page(organizationId, first.continueCursor)),
    ).rejects.toThrow(/selecionada/)
    await expect(user.mutation(api.stock.updateProduct, { ...product, productId })).rejects.toThrow(
      /encontrado/,
    )
    await user.mutation(api.stock.bulkSetCosts, costs)
    expect((await user.query(api.stock.getDashboardData, legacy)).products).toMatchObject([
      { _id: otherProduct, unitCost: 25 },
    ])
    expect((await owner.query(api.stock.getDashboardData, legacy)).products).toMatchObject([
      { _id: productId, unitCost: 14 },
    ])
    await user.mutation(api.organizations.setActive, { organizationId })
    await expect(user.query(api.stock.getDashboardData, legacy)).rejects.toThrow(/permissao/)
  })

  it("rejects invalid costs before applying any batch changes", async () => {
    const { user } = await fixture("admin")
    for (const unitCost of [-1, Number.POSITIVE_INFINITY, Number.NaN]) {
      await expect(
        user.mutation(api.stock.bulkSetCosts, {
          ...legacy,
          costs: [...costs.costs, { mlItemId: product.mlItemId, unitCost }],
        }),
      ).rejects.toThrow(/invalido/)
    }
    expect((await user.query(api.stock.getDashboardData, legacy)).products[0].unitCost).toBe(14)
  })
})
