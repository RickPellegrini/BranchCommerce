/// <reference types="vite/client" />
// Generated test fixtures only. All records belong to a disposable synthetic database.
import { convexTest } from "convex-test"
import { expect, it, vi } from "vitest"
import type { Id } from "./_generated/dataModel"
import { api, internal } from "./_generated/api"
import schema from "./schema"
import {
  movement,
  lines,
  operationPayload,
  forwardShipment,
  shipmentOrders,
} from "../lib/mercadolivre/full-api"
import { replenish, transfer } from "../lib/mercadolivre/full-planning"
import { extractSheet } from "../lib/mercadolivre/full-sheet"

const modules = import.meta.glob("./**/*.ts")
const itemId = "MLB12345",
  sellerId = "42",
  variationId = ""
async function setup() {
  const t = convexTest(schema, modules)
  const author = "https://full.test|owner"
  const owner = t.withIdentity({
    subject: "owner",
    issuer: "https://full.test",
    tokenIdentifier: author,
  })
  const organizationId = await owner.mutation(api.organizations.createOwned, {
    name: "Sandbox",
  })
  const seed = await t.run(async (ctx) => {
    const now = Date.now()
    await ctx.db.insert("mercadoLivreAccounts", {
      organizationId,
      appUserId: author,
      mlUserId: sellerId,
      accessToken: "APP_USR-fake",
      refreshToken: "test",
      expiresIn: 900,
      expiresAt: now + 900000,
      createdAt: now,
      updatedAt: now,
    })
    const productId = await ctx.db.insert("supplyInventory", {
      organizationId,
      sku: "TESTSKU",
      name: "Objeto de teste",
      variation: "127",
      quantity: 100,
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
    const file = async (kind: "label" | "invoice" | "evidence") =>
      ctx.db.insert("opsFiles", {
        organizationId,
        kind,
        author,
        storageId: await ctx.storage.store(new Blob(["fixture"])),
        name: kind + ".pdf",
        size: 7,
      })
    return {
      productId,
      label: await file("label"),
      invoice: await file("invoice"),
      proof: await file("evidence"),
    }
  })
  const draft = {
    organizationId,
    requestId: "test-order-id",
    name: "Objeto de teste",
    origin: "Sandbox",
    owner: "A",
    destination: "CD1",
    date: "2027-01-02",
    inboundId: "311",
    notes: "",
    boxes: 4,
    pallets: 1,
    label: seed.label,
    invoice: seed.invoice,
    items: [{ productId: seed.productId, quantity: 60 }],
  }
  const stock = () => t.run((ctx) => ctx.db.get(seed.productId))
  return { t, owner, organizationId, ...seed, draft, stock }
}
async function submitted() {
  const s = await setup()
  const { owner, t, organizationId, draft } = s
  const id = await owner.mutation(api.full.draft, draft)
  const ref = { organizationId, id }
  await owner.mutation(api.full.step, { ...ref, version: 1, action: "submit" })
  const task = await t.run(async (ctx) => ctx.db.get((await ctx.db.get(id))!.taskId!))
  const approve = () =>
    owner.mutation(api.ops.decide, {
      organizationId,
      id: task!._id,
      version: task!.version,
      action: "approve",
    })
  return { ...s, ref, approve }
}
it("moves only confirmed units, retains blocked stock, and opens a shortage", async () => {
  const { owner, ref, stock, approve, productId, t, draft } = await submitted()
  await expect(
    owner.mutation(api.full.draft, { ...draft, requestId: "test-second" }),
  ).rejects.toThrow(/já está/)
  const reserve = () => owner.mutation(api.full.step, { ...ref, version: 2, action: "reserve" })
  await expect(reserve()).rejects.toThrow()
  await approve()
  await reserve()
  expect(await stock()).toMatchObject({ quantity: 100, reserved: 60, transit: 0 })
  await expect(reserve()).rejects.toThrow(/mudou/)
  await owner.mutation(api.full.step, { ...ref, version: 3, action: "pack" })
  await owner.mutation(api.full.step, { ...ref, version: 4, action: "dispatch" })
  expect(await stock()).toMatchObject({ quantity: 40, reserved: 0, transit: 60, full: 0 })
  await expect(
    owner.mutation(api.full.step, { ...ref, version: 5, action: "cancel" }),
  ).rejects.toThrow()
  const check = (received: number) => [{ productId, received, blocked: 1, returned: 0 }]
  await owner.mutation(api.full.step, { ...ref, version: 5, action: "receive", checks: check(20) })
  expect(await stock()).toMatchObject({ quantity: 40, transit: 39, full: 20, fullBlocked: 1 })
  await expect(
    owner.mutation(api.full.step, { ...ref, version: 6, action: "receive", checks: check(15) }),
  ).rejects.toThrow()
  await owner.mutation(api.full.step, { ...ref, version: 6, action: "finish", checks: check(57) })
  expect(await stock()).toMatchObject({ quantity: 40, transit: 0, full: 57, fullBlocked: 1 })
  const shortage = await t.run(async (ctx) => ctx.db.get((await ctx.db.get(ref.id))!.issueId!))
  expect(shortage).toMatchObject({ status: "open", kind: "discrepancy" })
  expect(shortage?.detail).toContain("× 2")
})
it("releases allocated units on cancellation and never double-reserves", async () => {
  const { owner, ref, stock, approve, productId, t } = await submitted()
  await approve()
  const reserve = () => owner.mutation(api.full.step, { ...ref, version: 2, action: "reserve" })
  await t.run((ctx) => ctx.db.patch(productId, { reserved: 41 }))
  await expect(reserve()).rejects.toThrow(/insuficiente/)
  await t.run((ctx) => ctx.db.patch(productId, { reserved: 30 }))
  await reserve()
  await owner.mutation(api.full.step, { ...ref, version: 3, action: "cancel" })
  expect(await stock()).toMatchObject({ quantity: 100, reserved: 30, transit: 0 })
})
it("restricts stock operations and hides invoice, costs and settings from warehouse", async () => {
  const { owner, ref, t, organizationId } = await submitted()
  const other = t.withIdentity({ subject: "other", issuer: "https://full.test" })
  const outsider = await other.mutation(api.organizations.createOwned, { name: "Other" })
  await expect(other.query(api.full.dashboard, { organizationId })).rejects.toThrow()
  await expect(
    other.query(api.full.history, { ...ref, organizationId: outsider }),
  ).rejects.toThrow()
  const member = await t.run((ctx) => ctx.db.query("organizationMembers").first())
  await t.run((ctx) => ctx.db.patch(member!._id, { role: "stock" }))
  const view = await owner.query(api.full.dashboard, { organizationId })
  expect(view.cfg).toBeNull()
  expect(view.shipments[0].invoice).toBeUndefined()
  expect(view.products[0]).not.toHaveProperty("unitCost")
  await expect(
    owner.mutation(api.full.configure, { organizationId, mode: "shadow" }),
  ).rejects.toThrow()
  await t.run((ctx) => ctx.db.patch(member!._id, { role: "finance" }))
  await expect(owner.query(api.full.dashboard, { organizationId })).rejects.toThrow()
})
async function automation(live: boolean) {
  const s = await setup()
  const { organizationId, t, productId } = s
  const lease = Date.now() + 300000
  const id = await t.run(async (ctx) => {
    await ctx.db.insert("fullLinks", {
      organizationId,
      productId,
      itemId,
      variationId,
      sellerId,
      createdBy: "owner",
      verifiedAt: Date.now(),
    })
    return await ctx.db.insert("fullConfig", {
      organizationId,
      sellerId,
      enabled: true,
      actor: "owner",
      liveAt: live ? Date.now() - 5000 : undefined,
      busyUntil: lease,
      updatedAt: Date.now(),
    })
  })
  const created = Date.now() + 100
  const record = (
    kind: "reserve" | "sent" | "full" | "cancel" | "return",
    seq: number,
    orderId = "100",
    quantity = 6,
    at = created,
  ) =>
    t.mutation(internal.fullChanges.order, {
      id,
      lease,
      orderId,
      created: at,
      changed: created + seq,
      kind,
      lines: [{ itemId, variationId, quantity }],
    })
  return { ...s, id, lease, created, record }
}
it.each([
  { scenario: "Full configuration for a different seller", otherCompany: false, extraSeller: "84" },
  { scenario: "one seller in two companies", otherCompany: true, extraSeller: sellerId },
])(
  "keeps Full readable and blocks automatic stock changes with $scenario",
  async ({ otherCompany, extraSeller }) => {
    const { t, owner, organizationId, productId, id, lease, stock, record } = await automation(true)
    const view = () => owner.query(api.full.dashboard, { organizationId })
    const alerts = () => owner.query(api.full.alerts, { organizationId })
    await t.run(async (ctx) => {
      const link = await ctx.db.query("fullLinks").unique()
      await ctx.db.patch(link!._id, { checkedAt: Date.now(), suggested: 4 })
    })
    const suggestion = { productId, sku: "TESTSKU 127", kind: "transfer", quantity: 4, suggest: 4 }
    expect(await alerts()).toEqual([suggestion])
    expect(await view()).toMatchObject({ sellerId, accountConflict: false })

    const other = t.withIdentity({ subject: "other", issuer: "https://full.test" })
    const extraOrg = otherCompany
      ? await other.mutation(api.organizations.createOwned, { name: "Other" })
      : organizationId
    const duplicate = await t.run((ctx) =>
      ctx.db.insert("mercadoLivreAccounts", {
        organizationId: extraOrg,
        appUserId: "https://full.test|other",
        mlUserId: extraSeller,
        accessToken: "test",
        refreshToken: "test",
        expiresIn: 900,
        expiresAt: Date.now() + 900000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    )
    if (!otherCompany) await t.run((ctx) => ctx.db.patch(id, { sellerId: extraSeller }))
    expect(await alerts()).toEqual([])
    expect(await view()).toMatchObject({
      accountConflict: true,
      sellerId: "",
      products: [{ productId, sku: "TESTSKU", available: 100 }],
    })
    if (otherCompany) {
      expect(await other.query(api.full.dashboard, { organizationId: extraOrg })).toMatchObject({
        accountConflict: true,
        sellerId: "",
        products: [],
      })
    }

    // An existing worker must stop even if the conflict started during its lease.
    await record("sent", 1)
    expect(await stock()).toMatchObject({ quantity: 100, version: 1 })
    await t.run((ctx) => ctx.db.patch(id, { busyUntil: undefined }))
    expect(await t.mutation(internal.fullChanges.start, { id })).toBeNull()
    await expect(
      owner.mutation(api.full.configure, { organizationId, mode: "shadow" }),
    ).rejects.toThrow()

    await t.run(async (ctx) => {
      await ctx.db.delete(duplicate)
      await ctx.db.patch(id, { busyUntil: lease, sellerId })
    })
    expect(await view()).toMatchObject({ sellerId, accountConflict: false })
    expect(await alerts()).toEqual([suggestion])
    await record("sent", 1)
    expect(await stock()).toMatchObject({ quantity: 94, version: 2 })
  },
)
function legacyAccount(organizationId: Id<"organizations">, mlUserId = sellerId) {
  const now = Date.now()
  return {
    organizationId,
    mlUserId,
    appUserId: "user-old",
    accessToken: "old",
    refreshToken: "test",
    createdAt: now,
    updatedAt: now,
    expiresAt: now + 900000,
    expiresIn: 900,
  }
}
it.each(["42", "84"])(
  "keeps the Settings account for the same company's legacy link %s",
  async (legacySeller) => {
    const { t, owner, organizationId, id, stock, record } = await automation(true)
    const primaryId = await t.run(async (ctx) => {
      const first = await ctx.db.query("mercadoLivreAccounts").unique()
      await ctx.db.insert("mercadoLivreAccounts", legacyAccount(organizationId, legacySeller))
      const link = await ctx.db.query("fullLinks").unique()
      await ctx.db.patch(link!._id, { checkedAt: Date.now(), suggested: 4 })
      return first!._id
    })
    const serverKey = "test-server-key"
    vi.stubEnv("STORE_SERVER_KEY", serverKey)
    try {
      const current = await owner.query(api.mercadolivre.getConnectionByAppUser, {
        organizationId,
        serverKey,
      })
      expect(current?._id).toBe(primaryId)
      expect(await owner.query(api.full.dashboard, { organizationId })).toMatchObject({
        sellerId: current?.mlUserId,
        accountConflict: false,
      })
      expect(await owner.query(api.full.alerts, { organizationId })).toHaveLength(1)
      for (const user of [sellerId, "84"])
        await t.mutation(api.fullChanges.notice, {
          sellerId: user,
          resource: "/orders/" + user,
          serverKey,
        })
      const inbox = await t.run((ctx) => ctx.db.query("fullInbox").take(2))
      expect(inbox.map((row) => row.sellerId)).toEqual([sellerId])
      await t.run((ctx) => ctx.db.patch(id, { busyUntil: undefined }))
      const job = await t.mutation(internal.fullChanges.start, { id })
      expect(job?.account._id).toBe(primaryId)
      await owner.mutation(api.mercadolivre.disconnectConnection, { organizationId })
      expect(await t.run((ctx) => ctx.db.get(id))).toMatchObject({ enabled: false })
      await record("sent", 1)
      expect(await stock()).toMatchObject({ quantity: 100 })
      expect(await t.mutation(internal.fullChanges.start, { id })).toBeNull()
    } finally {
      vi.unstubAllEnvs()
    }
  },
)
it("rejects a shared seller even when two legacy rows hide another company", async () => {
  const { t, owner, organizationId, record, stock } = await automation(true)
  const other = t.withIdentity({ subject: "other", issuer: "https://full.test" })
  const second = await other.mutation(api.organizations.createOwned, { name: "Other" })
  await t.run(async (ctx) => {
    await ctx.db.insert("mercadoLivreAccounts", legacyAccount(organizationId))
    await ctx.db.insert("mercadoLivreAccounts", legacyAccount(second))
  })
  expect(await owner.query(api.full.dashboard, { organizationId })).toMatchObject({
    sellerId: "",
    accountConflict: true,
  })
  await record("sent", 1)
  expect(await stock()).toMatchObject({ quantity: 100 })
})
it("never writes simulated and historical events, Full orders, or expired workers to local stock", async () => {
  const { owner, t, id, record, stock, created, organizationId } = await automation(false)
  await record("sent", 1)
  await t.run((ctx) => ctx.db.patch(id, { liveAt: created - 1 }))
  await record("sent", 2)
  await record("sent", 1, "200", 6, created - 1000)
  await record("full", 1, "300")
  await owner.mutation(api.full.configure, { organizationId, mode: "pause" })
  await record("sent", 1, "400")
  expect(await stock()).toMatchObject({ quantity: 100, reserved: 0, version: 1 })
})
it("processes shipped exactly once and requires evidence after cancellation", async () => {
  const { record, stock, t, owner, proof, organizationId } = await automation(true)
  await record("reserve", 1)
  await record("reserve", 1)
  expect(await stock()).toMatchObject({ reserved: 6, quantity: 100, version: 2 })
  await record("sent", 2)
  await record("sent", 2)
  await record("reserve", 1)
  await record("cancel", 3)
  expect(await stock()).toMatchObject({ reserved: 0, quantity: 94, version: 3 })
  const row = await t.run((ctx) => ctx.db.query("fullOrderLines").unique())
  const confirm = () =>
    owner.mutation(api.fullChanges.physicalReturn, {
      organizationId,
      proof,
      id: row!._id,
      quantity: 6,
      changed: row!.changed,
      taskId: row!.taskId!,
    })
  await confirm()
  await expect(confirm()).rejects.toThrow()
  await record("sent", 4)
  expect(await stock()).toMatchObject({ reserved: 0, quantity: 100, version: 4 })
})
async function reviewFixture() {
  const fixture = await automation(true)
  const { t, owner, organizationId, id, lease, created, proof, productId } = fixture
  const dashboard = () => owner.query(api.full.dashboard, { organizationId })
  const pending = async () => {
    const review = (await dashboard()).reviews[0]
    expect(review.taskId).toBeTruthy()
    return {
      organizationId,
      id: review._id,
      changed: review.changed,
      taskId: review.taskId!,
      proof,
    }
  }
  const alternate = { itemId: "MLB12346", variationId: "21", quantity: 6 }
  await t.run((ctx) =>
    ctx.db.insert("fullLinks", {
      organizationId,
      productId,
      sellerId,
      itemId: alternate.itemId,
      variationId: alternate.variationId,
      createdBy: "owner",
      verifiedAt: Date.now(),
    }),
  )
  const replace = (seq: number, items = [alternate]) =>
    t.mutation(internal.fullChanges.order, {
      id,
      lease,
      created,
      orderId: "100",
      kind: "sent",
      changed: created + seq,
      lines: items,
    })
  return { ...fixture, pending, dashboard, alternate, replace }
}
it.each(["dispatch", "release"] as const)(
  "requires evidence to %s a held line after its listing changes",
  async (action) => {
    const { stock, record, pending, owner, dashboard, replace, t, label } = await reviewFixture()
    await record("reserve", 1)
    await replace(2)
    const old = await pending()
    await replace(3)
    expect(await stock()).toMatchObject({ quantity: 100, reserved: 6 })
    expect((await dashboard()).recent).toHaveLength(1)
    expect(await t.run((ctx) => ctx.db.query("opsTasks").take(2))).toHaveLength(1)
    await expect(owner.mutation(api.fullChanges.reviewOrder, { ...old, action })).rejects.toThrow(
      /mudou/,
    )
    const args = await pending()
    await expect(
      owner.mutation(api.fullChanges.reviewOrder, { ...args, action, proof: label }),
    ).rejects.toThrow()
    await expect(
      owner.mutation(api.fullChanges.reviewOrder, { ...args, action: "keep" }),
    ).rejects.toThrow()
    const settle = () => owner.mutation(api.fullChanges.reviewOrder, { ...args, action })
    await settle()
    await expect(settle()).rejects.toThrow()
    await replace(4)
    expect((await dashboard()).reviews).toHaveLength(0)
    expect(await stock()).toMatchObject({ quantity: action === "dispatch" ? 94 : 100, reserved: 0 })
    expect(await t.run((ctx) => ctx.db.get(args.taskId))).toMatchObject({ status: "closed" })
    expect(
      await t.run((ctx) => ctx.db.query("supplyMovements").order("desc").first()),
    ).toMatchObject({ fileId: args.proof })
  },
)
it("blocks replacement, variation change and extra lines even when both listings share a SKU", async () => {
  const { stock, record, replace, alternate, dashboard, pending, owner } = await reviewFixture()
  await record("sent", 2)
  await replace(1)
  expect((await dashboard()).reviews).toHaveLength(0)
  await replace(3)
  await replace(4, [{ ...alternate, itemId }])
  await replace(5, [{ ...alternate, itemId, variationId }, alternate])
  const args = await pending()
  await expect(
    owner.mutation(api.fullChanges.reviewOrder, { ...args, action: "dispatch" }),
  ).rejects.toThrow()
  const keep = () => owner.mutation(api.fullChanges.reviewOrder, { ...args, action: "keep" })
  await keep()
  await expect(keep()).rejects.toThrow()
  await replace(6)
  expect((await dashboard()).recent).toHaveLength(1)
  expect((await dashboard()).reviews).toHaveLength(0)
  expect(await stock()).toMatchObject({ quantity: 94, reserved: 0 })
})
it.each(["sent", "reserve"] as const)(
  "handles a partial return after %s and releases only that reservation",
  async (first) => {
    const { stock, record, owner, pending, dashboard, t, productId } = await reviewFixture()
    await t.run((ctx) => ctx.db.patch(productId, { reserved: 10 }))
    await record(first, 1)
    await record("return", 2, "100", 1)
    await record("return", 2, "100", 1)
    await record("reserve", 1)
    await record("sent", 3)
    await record("return", 4)
    expect(await stock()).toMatchObject({ quantity: 94, reserved: 10 })
    expect((await dashboard()).reviews[0]).toMatchObject({
      quantity: 6,
      returnLimit: 1,
      state: "sent",
    })
    const args = await pending()
    const act = (quantity: number) =>
      owner.mutation(api.fullChanges.physicalReturn, { ...args, quantity })
    for (const n of [-1, 0, 0.5, 2, 6]) await expect(act(n)).rejects.toThrow()
    await act(1)
    await expect(act(1)).rejects.toThrow()
    await record("return", 5)
    await record("sent", 6)
    expect(await stock()).toMatchObject({ quantity: 95, reserved: 10 })
    expect((await dashboard()).recent[0]).toMatchObject({ state: "returned", returnedQuantity: 1 })
    expect((await dashboard()).reviews).toHaveLength(0)
  },
)
it("retains an older return after the recent list rotates, enforces access and the physical count", async () => {
  const { stock, record, owner, pending, dashboard, t, organizationId } = await reviewFixture()
  await record("sent", 1)
  await record("return", 2)
  for (let i = 0; i < 51; i++) await record("full", 3, String(200 + i))
  expect((await dashboard()).recent.some((r) => r.orderId === "100")).toBe(false)
  const args = { ...(await pending()), quantity: 2 }
  const other = t.withIdentity({ subject: "other", issuer: "https://full.test" })
  const different = await other.mutation(api.organizations.createOwned, { name: "Other" })
  await expect(other.mutation(api.fullChanges.physicalReturn, args)).rejects.toThrow()
  await expect(
    other.mutation(api.fullChanges.physicalReturn, { ...args, organizationId: different }),
  ).rejects.toThrow()
  const member = await t.run((ctx) =>
    ctx.db
      .query("organizationMembers")
      .withIndex("by_organization_and_auth_user", (q) => q.eq("organizationId", organizationId))
      .first(),
  )
  await t.run((ctx) => ctx.db.patch(member!._id, { role: "stock" }))
  await expect(owner.mutation(api.fullChanges.physicalReturn, args)).rejects.toThrow()
  expect((await dashboard()).reviews).toHaveLength(0)
  await t.run((ctx) => ctx.db.patch(member!._id, { role: "owner" }))
  await owner.mutation(api.fullChanges.physicalReturn, args)
  expect(await stock()).toMatchObject({ quantity: 96 })
})
it("never debits a changed listing after switching out of simulation", async () => {
  const { t, id, record, replace, stock, dashboard, created } = await reviewFixture()
  await t.run((ctx) => ctx.db.patch(id, { liveAt: undefined }))
  await record("reserve", 1)
  await t.run((ctx) => ctx.db.patch(id, { liveAt: created - 1 }))
  await replace(2)
  expect(await stock()).toMatchObject({ quantity: 100, reserved: 0 })
  expect((await dashboard()).reviews).toHaveLength(0)
  expect((await dashboard()).recent[0].state).toBe("shadow")
})
it("lets an administrator close a damaged return without crediting units", async () => {
  const { stock, record, pending, owner, dashboard } = await reviewFixture()
  await record("sent", 1)
  await record("return", 2)
  const args = { ...(await pending()), noRestock: true }
  await expect(
    owner.mutation(api.fullChanges.physicalReturn, { ...args, quantity: 1 }),
  ).rejects.toThrow()
  await owner.mutation(api.fullChanges.physicalReturn, { ...args, quantity: 0 })
  await record("return", 3)
  expect((await dashboard()).reviews).toHaveLength(0)
  expect((await dashboard()).recent[0]).toMatchObject({ returnedQuantity: 0, state: "returned" })
  expect(await stock()).toMatchObject({ quantity: 94, reserved: 0 })
})
it("retains a tighter return limit even when another item appears in the same snapshot", async () => {
  const { record, id, lease, created, alternate, pending, t, owner, stock } = await reviewFixture()
  await record("sent", 1)
  await record("return", 2)
  await t.mutation(internal.fullChanges.order, {
    id,
    lease,
    created,
    changed: created + 3,
    orderId: "100",
    kind: "return",
    lines: [{ itemId, variationId, quantity: 1 }, alternate],
  })
  const args = await pending()
  await expect(
    owner.mutation(api.fullChanges.physicalReturn, { ...args, quantity: 6 }),
  ).rejects.toThrow()
  await owner.mutation(api.fullChanges.physicalReturn, { ...args, quantity: 1 })
  expect(await stock()).toMatchObject({ quantity: 95, reserved: 0 })
})
it("never debits the warehouse on a change to Full, even by manual review", async () => {
  const { stock, record, pending, owner, dashboard } = await reviewFixture()
  await record("reserve", 1)
  await record("full", 2)
  const args = await pending()
  await expect(
    owner.mutation(api.fullChanges.reviewOrder, { ...args, action: "dispatch" }),
  ).rejects.toThrow()
  await owner.mutation(api.fullChanges.reviewOrder, { ...args, action: "release" })
  await record("full", 3)
  expect((await dashboard()).reviews).toHaveLength(0)
  expect(await stock()).toMatchObject({ quantity: 100, reserved: 0 })
})
it("handles cancellation before shipment and prevents negative balances", async () => {
  const { record, stock } = await automation(true)
  await record("reserve", 1)
  await record("cancel", 2)
  await record("sent", 1)
  await record("sent", 2, "200", 101)
  expect(await stock()).toMatchObject({ reserved: 0, quantity: 100 })
  await record("sent", 3, "300", 20)
  expect(await stock()).toMatchObject({ reserved: 0, quantity: 80 })
})
const line = { item: { id: itemId }, quantity: 2 }
const order = {
  id: 100,
  seller: { id: 42 },
  shipping: { id: 800 },
  status: "paid",
  order_items: [line, line],
}
const pack = { id: 800, sender_id: 42, status: "shipped", logistic_type: "self_service" }
it("verifies seller, carrier, duplicate items and ambiguous references", () => {
  expect(lines(order)).toEqual([{ itemId, variationId, quantity: 4 }])
  expect(movement(sellerId, order, pack)).toBe("sent")
  expect(movement(sellerId, order, { ...pack, status: "ready_to_ship" })).toBe("reserve")
  expect(movement(sellerId, order, { ...pack, logistic_type: "fulfillment" })).toBe("full")
  expect(movement(sellerId, order, { ...pack, logistic_type: null })).toBe("review")
  expect(() => movement(sellerId, order, { ...pack, sender_id: 13 })).toThrow()
  expect(
    operationPayload(
      {
        id: 1,
        inventory_id: "AA",
        quantity: 3,
        type: "INBOUND",
        external_references: [{ inbound_id: 42 }, { inbound_id: 43 }],
      },
      sellerId,
    ),
  ).toBeNull()
})
it("polls certified account and validates the item, shipment and history with simulated HTTP", async () => {
  const { id, created, t, stock } = await automation(true)
  await t.run((ctx) => ctx.db.patch(id, { busyUntil: undefined }))
  const response = { ...order, date_created: new Date(created).toISOString() }
  const get = vi.fn(async (path: string) => {
    const url = new URL(path)
    const data: Record<string, unknown> = {
      "/users/me": { id: 42 },
      "/items/MLB12345": { id: itemId, seller_id: 42 },
      "/orders/search": { paging: { total: 1 }, results: [response] },
      "/orders/100": response,
      "/shipments/800": pack,
    }
    return Response.json(data[url.pathname])
  })
  vi.stubGlobal("fetch", get)
  try {
    await t.action(internal.fullSync.sync, { id })
    const cfg = await t.run((ctx) => ctx.db.get(id))
    expect(cfg?.lastError).toBeUndefined()
    expect(await stock()).toMatchObject({ quantity: 96, reserved: 0 })
    expect((await t.run((ctx) => ctx.db.query("fullDemand").first()))?.units).toBe(4)
  } finally {
    vi.unstubAllGlobals()
  }
})
it("uses the current shipment origin and rejects conflicting seller or shipment evidence", () => {
  const current = {
    id: 800,
    origin: { sender_id: 42 },
    logistic: { type: "self_service" },
    status: "shipped",
  }
  expect(movement(sellerId, order, current)).toBe("sent")
  expect(movement(sellerId, order, { ...current, logistic: { type: "fulfillment" } })).toBe("full")
  expect(() => movement(sellerId, order, { ...current, sender_id: 84 })).toThrow()
  expect(() => movement(sellerId, order, { ...current, id: 801 })).toThrow()
  expect(() => movement(sellerId, order, { ...current, origin: {} })).toThrow()
  expect(() => shipmentOrders([{ seller_id: 84, order_id: "100" }], sellerId)).toThrow()
  expect(() => shipmentOrders(null, sellerId)).toThrow()
  expect(() => forwardShipment([{ type: "return", id: 100 }])).toThrow()
  expect(() =>
    forwardShipment([
      { type: "forward", id: 100 },
      { type: "forward", id: 101 },
    ]),
  ).toThrow()
})
it("reads current shipment notifications, verifies every seller, and simulates each distinct order once", async () => {
  const { id, created, t, stock, organizationId } = await automation(false)
  await t.run(async (ctx) => {
    await ctx.db.patch(id, { busyUntil: undefined, historyAt: Date.now() })
    await ctx.db.insert("fullInbox", {
      organizationId,
      sellerId,
      version: 1,
      resource: "/shipments/800",
      attempts: 0,
    })
  })
  const response = { ...order, date_created: new Date(created).toISOString() }
  const mock = vi.fn(async (path: string, init: RequestInit) => {
    const url = new URL(path)
    const headers = new Headers(init.headers)
    if (url.pathname.startsWith("/shipments/") && headers.get("x-format-new") !== "true")
      return new Response("require current format", { status: 400 })
    if (url.pathname.endsWith("/orders") || url.pathname.endsWith("/shipments")) {
      if (headers.get("X-New-Domain") !== "true") return new Response(null, { status: 400 })
    }
    const data: Record<string, unknown> = {
      "/users/me": { id: 42 },
      "/items/MLB12345": { id: itemId, seller_id: 42 },
      "/orders/search": { paging: { total: 1 }, results: [response] },
      "/shipments/800/orders": [
        { order_id: 100, seller_id: 42 },
        { order_id: "100", seller_id: "42" },
        { order_id: 101, seller_id: 42 },
        { order_id: 102, seller_id: 84 },
      ],
      "/orders/100": response,
      "/orders/101": { ...response, id: 101, shipping: null },
      "/orders/101/shipments": [
        { type: "return", id: 999 },
        { type: "forward", id: 800 },
      ],
      "/shipments/800": {
        id: 800,
        origin: { sender_id: "42" },
        status: "shipped",
        logistic: { type: "self_service" },
      },
    }
    return Response.json(data[url.pathname])
  })
  vi.stubGlobal("fetch", mock)
  try {
    await t.action(internal.fullSync.sync, { id })
    const cfg = await t.run((ctx) => ctx.db.get(id))
    expect(cfg?.lastError).toBeUndefined()
    expect(cfg?.cursor).toBeGreaterThan(0)
    expect(await t.run((ctx) => ctx.db.query("fullInbox").first())).toBeNull()
    const calls = mock.mock.calls.map(([path]) => new URL(path).pathname)
    expect(calls.filter((p) => /^\/orders\/\d+$/.test(p))).toEqual(["/orders/100", "/orders/101"])
    expect(calls).not.toContain("/shipments/999")
    const records = await t.run((ctx) => ctx.db.query("fullOrderLines").take(4))
    expect(records).toHaveLength(2)
    expect(records.every((r) => r.kind === "sent" && r.state === "shadow")).toBe(true)
    expect(await stock()).toMatchObject({ quantity: 100, reserved: 0, version: 1 })
  } finally {
    vi.unstubAllGlobals()
  }
})
it.each([
  ["missing key", undefined, "TOKEN_ENCRYPTION_KEY"],
  ["mismatched key", "synthetic-key", "abrir a credencial"],
  ["expired", "synthetic-key", "Renovação do acesso"],
] as const)(
  "diagnoses %s before network access without exposing secrets",
  async (scenario, key, message) => {
    const { id, t, stock } = await automation(false)
    const credential = "Y2lwaGVydGV4dC1zeW50aGV0aWMtcHJpdmF0ZS1jcmVkZW50aWFsLWZvci10ZXN0"
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { busyUntil: undefined })
      const account = await ctx.db.query("mercadoLivreAccounts").unique()
      await ctx.db.patch(account!._id, {
        accessToken: credential,
        expiresAt: Date.now() + (scenario === "expired" ? -1 : 900000),
      })
    })
    const mock = vi.fn()
    vi.stubGlobal("fetch", mock)
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", key)
    vi.stubEnv("MERCADO_LIVRE_CLIENT_ID", undefined)
    try {
      await t.action(internal.fullSync.sync, { id })
      const cfg = await t.run((ctx) => ctx.db.get(id))
      expect(cfg?.lastError).toContain(message)
      expect(cfg?.lastError).not.toContain(credential)
      expect(cfg?.lastError).not.toContain("synthetic-key")
      expect(cfg?.cursor).toBeUndefined()
      expect(cfg?.busyUntil).toBeUndefined()
      expect(mock).not.toHaveBeenCalled()
      expect(await stock()).toMatchObject({ quantity: 100, reserved: 0 })
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
  },
)
it.each([
  ["/users/me", 401, "Conta do Mercado Livre"],
  ["/orders/search", 403, "Pesquisa de pedidos"],
  ["/orders/100", 429, "Conferência de pedidos"],
  ["/shipments/800", 503, "Envio"],
] as const)(
  "reports the failing stage %s with only a safe status, retaining the checkpoint",
  async (failure, status, stage) => {
    const { id, t, stock, created } = await automation(true)
    const cursor = Date.now() - 60000
    await t.run((ctx) => ctx.db.patch(id, { busyUntil: undefined, cursor }))
    const response = { ...order, date_created: new Date(created).toISOString() }
    const mock = vi.fn(async (path: string) => {
      const url = new URL(path)
      if (url.pathname === failure) return new Response("secret-untrusted-payload", { status })
      const data: Record<string, unknown> = {
        "/users/me": { id: 42 },
        "/items/MLB12345": { id: itemId, seller_id: 42 },
        "/orders/search": { paging: { total: 1 }, results: [response] },
        "/orders/100": response,
      }
      return Response.json(data[url.pathname])
    })
    vi.stubGlobal("fetch", mock)
    try {
      await t.action(internal.fullSync.sync, { id })
      const cfg = await t.run((ctx) => ctx.db.get(id))
      expect(cfg?.lastError).toContain(stage)
      expect(cfg?.lastError).toContain("HTTP " + status)
      expect(cfg?.lastError).not.toMatch(
        /secret-untrusted-payload|APP_USR|\/shipments\/|\/orders\/|Bearer/,
      )
      expect(cfg?.cursor).toBe(cursor)
      expect(cfg?.busyUntil).toBeUndefined()
      expect(await stock()).toMatchObject({ quantity: 100, reserved: 0 })
    } finally {
      vi.unstubAllGlobals()
    }
  },
)
it("uses complete days only and separates late, missing and expected inbound orders", () => {
  const input = {
    today: "2027-01-01",
    available: 10,
    full: 2,
    transit: 0,
    units: 30,
    orders: [
      { pending: 23, dueDate: "2027-01-20" },
      { pending: 6 },
      { pending: 8, dueDate: "2027-06-01" },
    ],
  }
  expect(replenish(input)).toMatchObject({
    coverage: 12,
    gap: true,
    buy: 25,
    unconfirmed: 6,
    incoming: 23,
    late: true,
  })
  expect(replenish({ ...input, units: null }).buy).toBeNull()
  expect(() =>
    transfer(
      [{ quantity: 10, received: 0, blocked: 0, returned: 0 }],
      [{ received: 9, blocked: 2, returned: 0 }],
      true,
    ),
  ).toThrow()
})
it("matches exact SKU and variation, leaving ambiguous rows for review", () => {
  const sheet = extractSheet("Envio Full #311\nTESTSKU;127;4\nTESTSKU;3", [
    { sku: "TESTSKU", variation: "127", productId: "one" },
    { sku: "TESTSKU", variation: "220", productId: "two" },
  ])
  expect(sheet.inboundId).toBe("311")
  expect(sheet.items).toEqual([{ productId: "one", quantity: 4 }])
  expect(sheet.uncertain).toContain("TESTSKU;3")
})
it("retains a single draft without an official inbound number on retry", async () => {
  const { owner, draft, organizationId } = await setup()
  const create = () => owner.mutation(api.full.draft, { ...draft, inboundId: "" })
  const first = await create()
  expect(await create()).toEqual(first)
  const dashboard = await owner.query(api.full.dashboard, { organizationId })
  expect(dashboard.shipments).toHaveLength(1)
  await expect(
    owner.mutation(api.full.step, { organizationId, id: first, version: 1, action: "submit" }),
  ).rejects.toThrow()
})
it.each([0, 2])("tracks 100 irons, 60 dispatched, 58 released and %i blocked", async (blocked) => {
  const { owner, ref, approve, stock, t, productId } = await submitted()
  await approve()
  await owner.mutation(api.full.step, { ...ref, action: "reserve", version: 2 })
  await owner.mutation(api.full.step, { ...ref, action: "pack", version: 3 })
  await owner.mutation(api.full.step, { ...ref, action: "dispatch", version: 4 })
  const check = { productId, received: 58, blocked: 0, returned: 0 }
  await owner.mutation(api.full.step, { ...ref, action: "receive", version: 5, checks: [check] })
  expect(await stock()).toMatchObject({
    quantity: 40,
    reserved: 0,
    transit: 2,
    full: 58,
    fullBlocked: 0,
  })
  await owner.mutation(api.full.step, {
    ...ref,
    action: "finish",
    version: 6,
    checks: [{ ...check, blocked }],
  })
  expect(await stock()).toMatchObject({
    quantity: 40,
    reserved: 0,
    transit: 0,
    full: 58,
    fullBlocked: blocked,
    unitCost: 80,
  })
  const row = await t.run((ctx) => ctx.db.get(ref.id))
  expect(!!row!.issueId).toBe(!blocked)
})
it("requires an explicit decision after a recent successful shadow sync", async () => {
  const { owner, id, t, organizationId, stock } = await automation(false)
  await t.run((ctx) => ctx.db.patch(id, { busyUntil: undefined }))
  const enable = (confirmed: boolean) =>
    owner.mutation(api.full.configure, { organizationId, mode: "live", confirmed })
  await expect(enable(true)).rejects.toThrow(/simulação/)
  await t.run((ctx) => ctx.db.patch(id, { lastSync: Date.now(), lastError: "Sem autorização." }))
  await expect(enable(true)).rejects.toThrow(/simulação/)
  await t.run((ctx) => ctx.db.patch(id, { lastSync: Date.now(), lastError: undefined }))
  await expect(enable(false)).rejects.toThrow(/simulação/)
  expect((await t.run((ctx) => ctx.db.get(id)))?.liveAt).toBeUndefined()
  expect(await stock()).toMatchObject({ quantity: 100, version: 1 })
})
it("requires the server and persists exhausted notifications for review", async () => {
  const { owner, id, t, organizationId, lease } = await automation(false)
  await expect(
    owner.mutation(api.fullChanges.notice, { sellerId, resource: "/orders/11", serverKey: "" }),
  ).rejects.toThrow()
  const row = await t.run((ctx) =>
    ctx.db.insert("fullInbox", {
      organizationId,
      sellerId,
      resource: "/orders/11",
      version: 5,
      attempts: 4,
    }),
  )
  await t.mutation(internal.fullChanges.finish, {
    id,
    lease,
    completed: [{ id: row, version: 5, success: false }],
  })
  const [issue] = (await owner.query(api.full.dashboard, { organizationId })).failed
  expect(issue.taskId).toBeDefined()
  expect(issue.attempts).toBe(5)
  await expect(
    owner.mutation(api.full.configure, { organizationId, mode: "live", confirmed: true }),
  ).rejects.toThrow(/notificações/)
})
it("uses each physical inventory once when premium and classic share the same product", async () => {
  const { owner, t, organizationId, productId, stock, id, lease } = await automation(false)
  const checkedAt = Date.now() + 100
  const update = { inventoryId: "ABC", available: 13, unavailable: 2, checkedAt }
  await t.run(async (ctx) => {
    const l = await ctx.db.query("fullLinks").unique()
    await ctx.db.patch(l!._id, update)
    await ctx.db.insert("fullLinks", {
      organizationId,
      productId,
      sellerId,
      itemId: "MLB45678",
      variationId: "",
      verifiedAt: Date.now(),
      createdBy: "owner",
      ...update,
    })
  })
  const cfg = {
    id,
    lease,
    periodEnd: new Date(Date.now() - 10800000).toISOString().slice(0, 10),
    complete: true,
    lines: [
      { itemId, variationId, quantity: 30 },
      { itemId: "MLB45678", variationId, quantity: 30 },
    ],
  }
  await t.mutation(internal.fullChanges.demand, cfg)
  const query = () => owner.query(api.full.dashboard, { organizationId })
  expect((await query()).products[0].buy).toBeNull()
  const reconcile = (m: number) =>
    owner.mutation(api.full.reconcileFull, {
      organizationId,
      productId,
      version: 1,
      available: 13 * m,
      unavailable: 2 * m,
    })
  await expect(reconcile(2)).rejects.toThrow()
  await reconcile(1)
  await expect(reconcile(1)).rejects.toThrow()
  expect(await stock()).toMatchObject({ quantity: 100, full: 13, fullBlocked: 2 })
  expect((await query()).products[0].buy).toBe(7)
  expect(await owner.query(api.full.alerts, { organizationId })).toContainEqual({
    kind: "purchase",
    quantity: 7,
    productId,
    sku: "TESTSKU 127",
  })
})

it.each([
  ["bloqueados diferentes", { unavailable: 4 }],
  ["vínculo inválido", { issue: "Outra conta", verifiedAt: undefined }],
  ["bloqueados não informados", { unavailable: undefined }],
  ["consulta antiga", { checkedAt: Date.now() - 86400000 }],
])("suspende sugestões e a ativação com %s", async (_, change) => {
  const { owner, t, organizationId, id } = await automation(false)
  await t.run(async (ctx) => {
    const link = await ctx.db.query("fullLinks").unique()
    const now = Date.now()
    await ctx.db.patch(link!._id, {
      inventoryId: "INV",
      checkedAt: now + 100,
      available: 0,
      unavailable: 0,
      suggested: 5,
      ...change,
    })
    await ctx.db.patch(id, { busyUntil: undefined, lastSync: now, lastSuccessAt: now })
  })
  const view = (await owner.query(api.full.dashboard, { organizationId })).products[0]
  expect(view.needsReview).toBe(true)
  expect(view.transferQty).toBeNull()
  expect(view.buy).toBeNull()
  expect(view.suggest).toBeNull()
  expect(await owner.query(api.full.alerts, { organizationId })).toEqual([])
  await expect(
    owner.mutation(api.full.configure, { organizationId, mode: "live", confirmed: true }),
  ).rejects.toThrow(/vínculos|saldo Full/)
})
it("não libera a baixa com uma primeira tentativa ainda pendente nem após dois ciclos sem sucesso", async () => {
  const { owner, t, id, organizationId } = await automation(false)
  const enable = () =>
    owner.mutation(api.full.configure, { organizationId, mode: "live", confirmed: true })
  const pending = await t.run(async (ctx) => {
    const now = Date.now()
    await ctx.db.patch(id, { busyUntil: undefined, lastSync: now, lastSuccessAt: now })
    return ctx.db.insert("fullInbox", {
      sellerId,
      organizationId,
      resource: "/orders/501",
      attempts: 0,
      version: 1,
    })
  })
  await expect(enable()).rejects.toThrow(/notificações/)
  await t.run(async (ctx) => {
    await ctx.db.delete(pending)
    await ctx.db.patch(id, { lastSync: Date.now() - 1800000, lastSuccessAt: Date.now() - 1800000 })
  })
  await expect(enable()).rejects.toThrow(/simulação/)
})
it("concilia uma vez os anúncios do mesmo inventário e preserva o depósito", async () => {
  const { owner, t, id, productId, organizationId, stock } = await automation(false)
  await t.run(async (ctx) => {
    const link = await ctx.db.query("fullLinks").unique()
    const snapshot = {
      inventoryId: "INV",
      checkedAt: Date.now() + 100,
      available: 1,
      unavailable: 0,
      verifiedAt: Date.now(),
    }
    await ctx.db.patch(link!._id, snapshot)
    await ctx.db.insert("fullLinks", {
      organizationId,
      productId,
      itemId: "MLB12346",
      variationId,
      sellerId,
      createdBy: "owner",
      ...snapshot,
    })
    await ctx.db.patch(id, { busyUntil: undefined })
  })
  const req = { organizationId, productId, version: 1, available: 1, unavailable: 0 }
  const first = (await owner.query(api.full.dashboard, { organizationId })).products[0]
  expect(first.review).toMatchObject({
    canReconcile: true,
    totals: { available: 1, unavailable: 0, inventories: 1 },
  })
  await owner.mutation(api.full.reconcileFull, req)
  await expect(owner.mutation(api.full.reconcileFull, { ...req, version: 2 })).rejects.toThrow()
  expect(await stock()).toMatchObject({ quantity: 100, full: 1, fullBlocked: 0, version: 2 })
  expect((await owner.query(api.full.dashboard, { organizationId })).products[0].needsReview).toBe(
    false,
  )
})

it.each([
  [10, 8],
  [3, 1],
])(
  "separa o saldo do ML de %i da contagem informada de %i até a conclusão",
  async (officialAvailable, reported) => {
    const { owner, t, id, organizationId, productId, stock } = await automation(false)
    await t.run(async (ctx) => {
      const link = await ctx.db.query("fullLinks").unique()
      const now = Date.now()
      await ctx.db.patch(link!._id, {
        checkedAt: now + 100,
        available: officialAvailable,
        unavailable: 0,
        inventoryId: "INV",
        suggested: 20,
      })
      await ctx.db.patch(id, { busyUntil: undefined, lastSync: now, lastSuccessAt: now })
    })
    const common = { organizationId, productId, version: 1 }
    const data = {
      ...common,
      reported,
      officialAvailable,
      officialUnavailable: 0,
      note: "Conferência manual no Full",
    }
    const view = async () => (await owner.query(api.full.dashboard, { organizationId })).products[0]
    await expect(t.mutation(api.full.reportFullCount, data)).rejects.toThrow()
    await expect(
      owner.mutation(api.full.reportFullCount, { ...data, officialAvailable: 12 }),
    ).rejects.toThrow(/mudaram/)
    await owner.mutation(api.full.reportFullCount, data)
    await expect(owner.mutation(api.full.reportFullCount, data)).rejects.toThrow(/mudou/)
    const first = await view()
    expect(first.countReview).toMatchObject({ reported, officialAvailable, open: true })
    expect(first).toMatchObject({ needsReview: true, buy: null, suggest: null, transferQty: null })
    const review = first.countReview!
    expect(await t.run((ctx) => ctx.db.get(review.taskId))).toMatchObject({
      status: "open",
      area: "stock",
      kind: "discrepancy",
    })
    await expect(
      owner.mutation(api.full.configure, { organizationId, mode: "live", confirmed: true }),
    ).rejects.toThrow(/contagens/)
    await expect(
      owner.mutation(api.full.reconcileFull, {
        ...common,
        available: officialAvailable,
        unavailable: 0,
      }),
    ).rejects.toThrow(/conferência/)
    expect(await stock()).toMatchObject({ quantity: 100, full: 0, version: 1 })
    await owner.mutation(api.full.reportFullCount, {
      ...data,
      previous: review._id,
      reported: officialAvailable,
      note: "Verificado no painel do vendedor",
    })
    expect(await t.run((ctx) => ctx.db.get(review.taskId))).toMatchObject({ status: "closed" })
    expect(await t.run((ctx) => ctx.db.get(review._id))).toMatchObject({
      open: false,
      reported,
      revisedCount: officialAvailable,
    })
    expect((await view()).countReview).toBeNull()
    expect(await stock()).toMatchObject({ quantity: 100, full: 0, version: 1 })
  },
)
it("mostra o vínculo atual sem reprocessar a simulação nem editar a evidência histórica", async () => {
  const { owner, t, organizationId, record, stock, productId } = await automation(false)
  const link = await t.run((ctx) => ctx.db.query("fullLinks").unique())
  await t.run((ctx) => ctx.db.patch(link!._id, { verifiedAt: undefined }))
  await record("full", 1)
  const recent = async () => (await owner.query(api.full.dashboard, { organizationId })).recent[0]
  expect((await recent()).reason).toMatch(/sem vínculo/)
  await t.run((ctx) => ctx.db.patch(link!._id, { verifiedAt: Date.now() }))
  expect((await recent()).reason).toBeUndefined()
  expect(await recent()).toMatchObject({ state: "shadow", productId })
  expect((await t.run((ctx) => ctx.db.query("fullOrderLines").unique()))?.reason).toMatch(
    /sem vínculo/,
  )
  expect(await stock()).toMatchObject({ quantity: 100, full: 0, version: 1 })
})
it("aceita a confirmação válida em ambiente simulado após conciliação e ciclo sem erros", async () => {
  vi.useFakeTimers()
  try {
    const { owner, t, organizationId, id, stock } = await automation(false)
    await t.run(async (ctx) => {
      const link = await ctx.db.query("fullLinks").unique()
      const now = Date.now()
      await ctx.db.patch(link!._id, {
        checkedAt: now,
        available: 0,
        unavailable: 0,
        inventoryId: "INV",
      })
      await ctx.db.patch(id, { busyUntil: undefined, lastSync: now, lastSuccessAt: now })
    })
    await owner.mutation(api.full.configure, { organizationId, mode: "live", confirmed: true })
    expect((await t.run((ctx) => ctx.db.get(id)))?.liveAt).toBe(Date.now())
    expect(await stock()).toMatchObject({ quantity: 100, full: 0, version: 1 })
  } finally {
    vi.clearAllTimers()
    vi.useRealTimers()
  }
})
it("permite arquivar com histórico uma conferência quando o anúncio sai do ar", async () => {
  const { owner, organizationId, t, id, lease, productId, stock } = await automation(false)
  const link = await t.run((ctx) => ctx.db.query("fullLinks").unique())
  const base = { id, lease, linkId: link!._id }
  await t.mutation(internal.fullChanges.verifyLink, {
    ...base,
    inventoryId: "INV",
    available: 1,
    unavailable: 0,
  })
  await owner.mutation(api.full.reportFullCount, {
    organizationId,
    productId,
    reported: 2,
    version: 1,
    officialAvailable: 1,
    officialUnavailable: 0,
    note: "Conferência inicial",
  })
  const review = await t.run((ctx) => ctx.db.query("fullCountReviews").unique())
  await expect(
    owner.mutation(api.ops.decide, {
      organizationId,
      id: review!.taskId,
      version: 1,
      action: "resolve",
      reason: "Conferido",
    }),
  ).rejects.toThrow(/sincronização/)
  expect(await t.run((ctx) => ctx.db.get(review!.taskId))).toMatchObject({ status: "open" })
  const archive = () =>
    owner.mutation(api.full.archiveCountReview, {
      organizationId,
      id: review!._id,
      note: "Anúncio encerrado",
    })
  await expect(archive()).rejects.toThrow(/Revise/)
  await t.mutation(internal.fullChanges.verifyLink, { ...base, issue: "Anúncio encerrado" })
  await archive()
  await expect(archive()).rejects.toThrow()
  expect(await t.run((ctx) => ctx.db.get(review!.taskId))).toMatchObject({ status: "closed" })
  expect(await stock()).toMatchObject({ full: 0, quantity: 100, version: 1 })
})
it("preserva o último vínculo com saldo e a identidade do inventário em caso de erro", async () => {
  const { owner, organizationId, t, id, lease, productId } = await automation(false)
  const link = await t.run((ctx) => ctx.db.query("fullLinks").unique())
  const base = { id, lease, linkId: link!._id }
  await t.mutation(internal.fullChanges.verifyLink, {
    ...base,
    inventoryId: "I1",
    available: 1,
    unavailable: 0,
  })
  await t.run((ctx) => ctx.db.patch(productId, { full: 1 }))
  await t.mutation(internal.fullChanges.verifyLink, { ...base, issue: "Repetir consulta" })
  expect(await t.run((ctx) => ctx.db.get(link!._id))).toMatchObject({ inventoryId: "I1" })
  await t.mutation(internal.fullChanges.verifyLink, {
    ...base,
    inventoryId: "I2",
    available: 1,
    unavailable: 0,
  })
  expect(await t.run((ctx) => ctx.db.get(link!._id))).toMatchObject({
    inventoryId: "I1",
    issue: expect.stringMatching(/mudou/),
  })
  await owner.mutation(api.full.configure, { organizationId, mode: "pause" })
  const remove = () => owner.mutation(api.full.unlink, { organizationId, id: link!._id })
  await expect(remove()).rejects.toThrow(/vínculo do inventário/)
  await t.run((ctx) =>
    ctx.db.insert("fullLinks", {
      organizationId,
      productId,
      sellerId,
      itemId: "MLB77777",
      variationId: "",
      inventoryId: "I1",
      createdBy: "owner",
      verifiedAt: Date.now(),
      checkedAt: Date.now(),
      available: 1,
      unavailable: 0,
    }),
  )
  await remove()
  expect((await t.run((ctx) => ctx.db.query("fullLinks").unique()))?.inventoryId).toBe("I1")
})
