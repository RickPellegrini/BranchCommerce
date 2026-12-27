/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { expect, it, describe } from "vitest"
import { api } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import schema from "./schema"
import type { OrganizationRole } from "./tenant"

const modules = import.meta.glob("./**/*.ts")
const today = "2024-12-27"
function identity(subject: string) {
  return {
    subject,
    issuer: "https://agenda.test",
    tokenIdentifier: "https://agenda.test|" + subject,
  }
}

async function fixture() {
  const db = convexTest(schema, modules)
  const owner = db.withIdentity(identity("owner"))
  const organizationId = await owner.mutation(api.organizations.createOwned, {
    name: "Agenda de teste",
  })
  const scope = { organizationId }
  const args = { ...scope, today }
  const productId = (await owner.mutation(api.supply.product, {
    ...scope,
    requestId: "item",
    sku: "TEST",
    name: "Produto de teste",
  })) as Id<"supplyInventory">
  async function member(role: OrganizationRole) {
    const who = identity(role)
    await db.run((ctx) =>
      ctx.db.insert("organizationMembers", {
        ...scope,
        authUserId: who.tokenIdentifier,
        role,
        status: "active",
        createdAt: 1,
        updatedAt: 1,
      }),
    )
    return db.withIdentity(who)
  }
  async function shipment(stage: Doc<"fullRemittances">["stage"], date: string) {
    const id = await owner.mutation(api.full.draft, {
      ...scope,
      requestId: "test-" + date + "-" + stage,
      name: "Remessa " + date,
      origin: "Teste",
      destination: "CD",
      owner: "Interno",
      date,
      inboundId: "",
      notes: "Privado",
      boxes: 2,
      pallets: 0,
      items: [{ productId, quantity: 3 }],
    })
    await db.run((ctx) => ctx.db.patch(id, { stage }))
    return id
  }
  async function receipt(buyer: typeof owner, number: string, date = today) {
    await buyer.mutation(api.supply.purchase, {
      ...scope,
      requestId: "purchase-" + number,
      data: {
        date,
        channel: "Teste",
        number,
        items: [{ productId, quantity: 4, unitCents: 20000 }],
      },
    })
    const order = (
      await owner.query(api.supply.orders, {
        ...scope,
        paginationOpts: { numItems: 25, cursor: null },
      })
    ).page.find((o) => o.number === number)!
    const fileId = await db.run(async (ctx) =>
      ctx.db.insert("opsFiles", {
        ...scope,
        kind: "invoice",
        storageId: await ctx.storage.store(new Blob(["%PDF-1.5"])),
        author: identity("owner").tokenIdentifier,
        size: 8,
        name: "exemplo.pdf",
      }),
    )
    const id = await owner.mutation(api.supply.receive, {
      ...scope,
      requestId: "receipt-" + number,
      purchaseId: order._id,
      version: 1,
      date,
      invoiceNumber: number,
      fileId,
      items: [{ lineId: order.lines[0]._id, good: 3, damaged: 1 }],
    })
    return {
      id,
      purchaseId: order._id,
      date,
      invoice: number,
      units: 4,
      damaged: 1,
      discrepancy: true,
    }
  }
  return { db, owner, member, shipment, receipt, args }
}

describe("Agenda operacional do início", () => {
  it("prioriza retiradas atrasadas, de hoje e até o sétimo dia, sem remessas inativas", async () => {
    const { owner, shipment, args } = await fixture()
    await shipment("closed", today)
    await shipment("moving", today)
    await shipment("draft", today)
    await shipment("canceled", today)
    await shipment("reserved", "2025-01-04")
    const next = await shipment("reserved", "2025-01-03")
    const late = await shipment("packed", "2024-12-26")
    const approval = await shipment("approval", today)
    const { full } = await owner.query(api.homeAgenda.list, args)
    expect(full?.items.map((i) => i.id)).toEqual([late, approval, next])
    expect(full?.items[0]).toEqual({
      id: late,
      name: "Remessa 2024-12-26",
      date: "2024-12-26",
      stage: "packed",
      stageLabel: "Separado",
      units: 3,
    })
    expect(full?.truncated).toBe(false)
  })
  it("exibe a próxima remessa distante e reserva espaço para a de hoje quando há atrasos", async () => {
    const { owner, shipment, args } = await fixture()
    await shipment("reserved", "2025-03-01")
    const next = await shipment("packed", "2025-02-01")
    expect((await owner.query(api.homeAgenda.list, args)).full?.items.map((i) => i.id)).toEqual([
      next,
    ])
    for (let day = 10; day < 19; day++) await shipment("packed", "2024-12-" + day)
    const onTime = await shipment("reserved", today)
    const { full } = await owner.query(api.homeAgenda.list, args)
    expect(full?.items).toHaveLength(5)
    expect(full?.items.map((i) => i.id)).toContain(onTime)
    expect(full?.truncated).toBe(true)
  })
  it("traz apenas chegadas de hoje e limita compras aos pedidos do próprio comprador", async () => {
    const { owner, member, shipment, receipt, args } = await fixture()
    const purchasing = await member("purchasing")
    await shipment("packed", today)
    await receipt(owner, "100", "2024-12-26")
    const first = await receipt(purchasing, "101")
    const second = await receipt(owner, "102")
    for (const user of [owner, await member("stock"), await member("admin")]) {
      const data = await user.query(api.homeAgenda.list, args)
      expect(data.receipts).toEqual({ items: [second, first], truncated: false })
      expect(data.full?.items.length).toBe(1)
    }
    expect(await purchasing.query(api.homeAgenda.list, args)).toEqual({
      full: null,
      receipts: { items: [first], truncated: false },
    })
  })
  it("protege o escopo por empresa, função e sessão e rejeita datas impossíveis", async () => {
    const { db, owner, member, args } = await fixture()
    for (const role of ["finance", "operator", "viewer"] as const) {
      const user = await member(role)
      expect(await user.query(api.homeAgenda.list, args)).toEqual({ full: null, receipts: null })
    }
    const other = db.withIdentity(identity("other"))
    await other.mutation(api.organizations.createOwned, { name: "Outra" })
    await expect(other.query(api.homeAgenda.list, args)).rejects.toThrow()
    await expect(db.query(api.homeAgenda.list, args)).rejects.toThrow()
    await expect(
      owner.query(api.homeAgenda.list, { ...args, today: "2024-02-31" }),
    ).rejects.toThrow()
  })
})

it("avisa os administradores de falhas de estoque sem divulgar dados do vendedor e limpa o aviso após sucesso", async () => {
  const { db, owner, args, member } = await fixture()
  const config = await db.run((ctx) =>
    ctx.db.insert("fullConfig", {
      organizationId: args.organizationId,
      enabled: true,
      sellerId: "999",
      actor: "internal",
      lastSync: 1,
      updatedAt: 1,
      lastError: "erro interno de teste",
    }),
  )
  const admin = await member("admin")
  for (const user of [owner, admin]) {
    const data = await user.query(api.homeAgenda.list, args)
    expect(data.stockSyncIssue).toEqual({ simulation: true })
    expect(JSON.stringify(data)).not.toContain("erro interno de teste")
  }
  for (const role of ["finance", "stock", "purchasing", "operator", "viewer"] as const) {
    const user = await member(role)
    const hidden = await user.query(api.homeAgenda.list, args)
    expect(hidden.stockSyncIssue).toBeUndefined()
    expect(hidden.stockSyncWatch).toBeUndefined()
  }
  await db.run((ctx) => ctx.db.patch(config, { liveAt: 1 }))
  expect((await owner.query(api.homeAgenda.list, args)).stockSyncIssue).toEqual({
    simulation: false,
  })
  await db.run((ctx) => ctx.db.patch(config, { lastError: undefined }))
  // A stale worker can stop updating both the timestamp and error field.
  const stale = await owner.query(api.homeAgenda.list, args)
  expect(stale.stockSyncIssue).toEqual({ simulation: false })
  expect(stale.stockSyncWatch).toEqual({ since: 1, simulation: false })
  await db.run((ctx) => ctx.db.patch(config, { lastSuccessAt: Date.now() }))
  expect((await owner.query(api.homeAgenda.list, args)).stockSyncIssue).toBeUndefined()
})
