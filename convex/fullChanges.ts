import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { internalMutation, internalQuery, mutation, type MutationCtx } from "./_generated/server"
import { demandLine, orderKind } from "./fullSchema"
import { openTask, bindFile, closeTask } from "./ops"
import { storeReserved, recordSupplyMovement } from "./supply"
import { requireOrgPermission } from "./tenant"
import { requireIntegrationServerKey } from "./integrationAccess"
import { localDay } from "../lib/mercadolivre/full-planning"

const id = v.id("fullConfig")
const leaseArgs = { id, lease: v.number() }
type Config = Doc<"fullConfig">
type Line = Doc<"fullOrderLines">
const actor = "system:ml"
async function active(ctx: MutationCtx, configId: Config["_id"], lease?: number) {
  const c = await ctx.db.get(configId)
  if (
    !c?.enabled ||
    (lease !== undefined && (c.busyUntil !== lease || lease <= Date.now())) ||
    (await ctx.db.get(c.organizationId))?.status !== "active"
  )
    return null
  const account = await ctx.db
    .query("mercadoLivreAccounts")
    .withIndex("by_ml_user", (q) => q.eq("mlUserId", c.sellerId))
    .unique()
  if (!account || account.organizationId !== c.organizationId) return null
  return { c, account }
}
export const enabled = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const r = await ctx.db
      .query("fullConfig")
      .withIndex("by_enabled", (q) => q.eq("enabled", true))
      .paginate({ cursor, numItems: 50 })
    return { ids: r.page.map((x) => x._id), cursor: r.isDone ? null : r.continueCursor }
  },
})
export const notice = mutation({
  args: { serverKey: v.string(), sellerId: v.string(), resource: v.string() },
  handler: async (ctx, a) => {
    requireIntegrationServerKey(a.serverKey)
    if (
      !/^\d{1,20}$/.test(a.sellerId) ||
      !/^\/(orders|shipments|stock\/fulfillment\/operations)\/\d{1,24}$/.test(a.resource)
    )
      return
    const account = await ctx.db
      .query("mercadoLivreAccounts")
      .withIndex("by_ml_user", (q) => q.eq("mlUserId", a.sellerId))
      .unique()
    if (!account) return
    const cfg = await ctx.db
      .query("fullConfig")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", account.organizationId))
      .unique()
    if (!cfg?.enabled || cfg.sellerId !== a.sellerId) return
    const old = await ctx.db
      .query("fullInbox")
      .withIndex("by_organizationId_and_sellerId_and_resource", (q) =>
        q
          .eq("organizationId", cfg.organizationId)
          .eq("sellerId", cfg.sellerId)
          .eq("resource", a.resource),
      )
      .unique()
    if (old) await ctx.db.patch(old._id, { version: old.version + 1, attempts: 0 })
    else
      await ctx.db.insert("fullInbox", {
        organizationId: cfg.organizationId,
        sellerId: a.sellerId,
        resource: a.resource,
        version: 1,
        attempts: 0,
      })
    if ((cfg.busyUntil ?? 0) <= Date.now() && Date.now() - (cfg.lastSync ?? 0) > 30000 && !old)
      await ctx.scheduler.runAfter(5000, internal.fullSync.sync, { id: cfg._id })
  },
})
export const start = internalMutation({
  args: { id },
  handler: async (ctx, a) => {
    const live = await active(ctx, a.id)
    if (!live || (live.c.busyUntil ?? 0) > Date.now()) return null
    const { c, account } = live
    const lease = Date.now() + 300000
    await ctx.db.patch(c._id, { busyUntil: lease })
    const inbox = await ctx.db
      .query("fullInbox")
      .withIndex("by_organizationId_and_sellerId_and_attempts", (q) =>
        q.eq("organizationId", c.organizationId).eq("sellerId", c.sellerId).lt("attempts", 5),
      )
      .take(12)
    const links = await ctx.db
      .query("fullLinks")
      .withIndex("by_organizationId_and_sellerId", (q) =>
        q.eq("organizationId", c.organizationId).eq("sellerId", c.sellerId),
      )
      .take(500)
    const reserved = await ctx.db
      .query("fullOrderLines")
      .withIndex("by_organizationId_and_sellerId_and_state", (q) =>
        q.eq("organizationId", c.organizationId).eq("sellerId", c.sellerId).eq("state", "reserved"),
      )
      .take(500)
    return {
      c,
      account,
      inbox,
      links,
      lease,
      reserved: reserved
        .sort((x, y) => x.observed - y.observed)
        .slice(0, 10)
        .map((r) => r.orderId),
    }
  },
})
export const refresh = internalMutation({
  args: {
    ...leaseArgs,
    accountId: v.id("mercadoLivreAccounts"),
    updatedAt: v.number(),
    accessToken: v.string(),
    refreshToken: v.string(),
    expiresIn: v.number(),
  },
  handler: async (ctx, a) => {
    const work = await active(ctx, a.id, a.lease)
    if (!work || work.account._id !== a.accountId || work.account.updatedAt !== a.updatedAt)
      return false
    await ctx.db.patch(a.accountId, {
      accessToken: a.accessToken,
      refreshToken: a.refreshToken,
      expiresIn: a.expiresIn,
      expiresAt: Date.now() + a.expiresIn * 1000,
      updatedAt: Date.now(),
    })
    return true
  },
})
export const finish = internalMutation({
  args: {
    ...leaseArgs,
    error: v.optional(v.string()),
    cursor: v.optional(v.number()),
    rotation: v.optional(v.number()),
    completed: v.array(
      v.object({ id: v.id("fullInbox"), version: v.number(), success: v.boolean() }),
    ),
  },
  handler: async (ctx, a) => {
    const work = await active(ctx, a.id, a.lease)
    if (!work) return
    for (const entry of a.completed) {
      const row = await ctx.db.get(entry.id)
      if (!row || row.organizationId !== work.c.organizationId || row.version !== entry.version)
        continue
      if (row.sellerId !== work.c.sellerId) continue
      const who = { organizationId: row.organizationId, authUserId: actor }
      if (entry.success) {
        if (row.taskId) await closeTask(ctx, who, row.taskId)
        await ctx.db.delete(row._id)
      } else {
        const taskId =
          !row.taskId && row.attempts >= 4
            ? await openTask(ctx, who, {
                kind: "discrepancy",
                ref: "ml-sync:" + row._id,
                title: "Conferir notificação do Mercado Livre",
                detail: row.resource + " · Reprocessar em Automação após conferir a conexão.",
                area: "stock",
              })
            : row.taskId
        await ctx.db.patch(row._id, { attempts: row.attempts + 1, taskId })
      }
    }
    await ctx.db.patch(a.id, {
      lastSync: Date.now(),
      lastError: a.error,
      busyUntil: undefined,
      cursor: a.cursor ?? work.c.cursor,
      rotation: a.rotation ?? work.c.rotation,
    })
  },
})
export const verifyLink = internalMutation({
  args: {
    ...leaseArgs,
    linkId: v.id("fullLinks"),
    issue: v.optional(v.string()),
    inventoryId: v.optional(v.string()),
    userProductId: v.optional(v.string()),
    available: v.optional(v.number()),
    unavailable: v.optional(v.number()),
    suggested: v.optional(v.number()),
    deadline: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const work = await active(ctx, a.id, a.lease)
    const link = await ctx.db.get(a.linkId)
    if (
      !work ||
      !link ||
      link.organizationId !== work.c.organizationId ||
      link.sellerId !== work.c.sellerId
    )
      return
    let issue = a.issue
    if (a.inventoryId) {
      const related = await ctx.db
        .query("fullLinks")
        .withIndex("by_organizationId_and_sellerId_and_inventoryId", (q) =>
          q
            .eq("organizationId", link.organizationId)
            .eq("sellerId", link.sellerId)
            .eq("inventoryId", a.inventoryId),
        )
        .take(101)
      if (related.length > 100 || related.some((x) => x.productId !== link.productId))
        issue = "Inventário já ligado a outra variação."
    }
    await ctx.db.patch(link._id, {
      issue,
      inventoryId: a.inventoryId,
      userProductId: a.userProductId,
      checkedAt: Date.now(),
      verifiedAt: issue ? undefined : (link.verifiedAt ?? Date.now()),
      available: a.available,
      unavailable: a.unavailable,
      suggested: a.suggested,
      deadline: a.deadline,
    })
  },
})
export const operation = internalMutation({
  args: {
    ...leaseArgs,
    operationId: v.string(),
    inventoryId: v.string(),
    inboundId: v.string(),
    quantity: v.number(),
    kind: v.string(),
  },
  handler: async (ctx, a) => {
    const live = await active(ctx, a.id, a.lease)
    if (!live) return
    const { organizationId, sellerId } = live.c
    const existing = await ctx.db
      .query("fullOperations")
      .withIndex("by_organizationId_and_sellerId_and_operationId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("sellerId", sellerId)
          .eq("operationId", a.operationId),
      )
      .unique()
    if (existing) return
    const shipment = await ctx.db
      .query("fullRemittances")
      .withIndex("by_organizationId_and_sellerId_and_inboundId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("sellerId", sellerId)
          .eq("inboundId", a.inboundId),
      )
      .unique()
    if (!shipment) return
    const references = await ctx.db
      .query("fullLinks")
      .withIndex("by_organizationId_and_sellerId_and_inventoryId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("sellerId", sellerId)
          .eq("inventoryId", a.inventoryId),
      )
      .take(51)
    if (
      !references.length ||
      references.length > 50 ||
      references.some((l) => !l.verifiedAt || l.productId !== references[0].productId) ||
      !shipment.items.some((i) => i.productId === references[0].productId)
    )
      return
    await ctx.db.insert("fullOperations", {
      organizationId,
      sellerId,
      operationId: a.operationId,
      inventoryId: a.inventoryId,
      inboundId: a.inboundId,
      quantity: a.quantity,
      kind: a.kind,
      observed: Date.now(),
    })
  },
})
export const demand = internalMutation({
  args: { ...leaseArgs, periodEnd: v.string(), lines: v.array(demandLine), complete: v.boolean() },
  handler: async (ctx, a) => {
    const work = await active(ctx, a.id, a.lease)
    if (!work || a.periodEnd !== localDay(Date.now())) return
    const { organizationId, sellerId } = work.c
    const links = await ctx.db
      .query("fullLinks")
      .withIndex("by_organizationId_and_sellerId", (q) =>
        q.eq("organizationId", organizationId).eq("sellerId", sellerId),
      )
      .take(501)
    if (links.length > 500) return
    const counters = new Map<Id<"supplyInventory">, { units: number; complete: boolean }>()
    for (const l of links) {
      const bucket = counters.get(l.productId) ?? { units: 0, complete: a.complete }
      if (!l.verifiedAt || l.issue) bucket.complete = false
      bucket.units +=
        a.lines.find((line) => line.itemId === l.itemId && line.variationId === l.variationId)
          ?.quantity ?? 0
      counters.set(l.productId, bucket)
    }
    for (const [productId, totals] of counters) {
      const old = await ctx.db
        .query("fullDemand")
        .withIndex("by_productId", (q) => q.eq("productId", productId))
        .unique()
      const data = {
        organizationId,
        sellerId,
        productId,
        periodEnd: a.periodEnd,
        ...totals,
        seenAt: Date.now(),
      }
      if (old) await ctx.db.replace(old._id, data)
      else await ctx.db.insert("fullDemand", data)
    }
    await ctx.db.patch(a.id, { historyAt: a.complete ? Date.now() : undefined })
  },
})
export const order = internalMutation({
  args: {
    ...leaseArgs,
    orderId: v.string(),
    created: v.number(),
    changed: v.number(),
    kind: orderKind,
    lines: v.array(demandLine),
  },
  handler: async (ctx, a) => {
    const work = await active(ctx, a.id, a.lease)
    if (
      !work ||
      !a.lines.length ||
      a.lines.length > 100 ||
      a.created > Date.now() + 300000 ||
      !Number.isFinite(a.created) ||
      a.created <= 0 ||
      !Number.isFinite(a.changed)
    )
      return
    const { organizationId, sellerId, liveAt } = work.c
    const oldRows = await ctx.db
      .query("fullOrderLines")
      .withIndex("by_organizationId_and_sellerId_and_orderId", (q) =>
        q.eq("organizationId", organizationId).eq("sellerId", sellerId).eq("orderId", a.orderId),
      )
      .take(101)
    if (
      oldRows.length > 100 ||
      new Set(a.lines.map((l) => l.itemId + ":" + l.variationId)).size !== a.lines.length
    )
      throw Error("Pedido ambíguo.")
    for (const line of a.lines) {
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 || line.quantity > 1000000)
        throw Error("Quantidade inválida.")
      const prev = oldRows.find(
        (r) => r.itemId === line.itemId && r.variationId === line.variationId,
      )
      if (prev && (prev.changed > a.changed || prev.state === "returned")) continue
      const link = await ctx.db
        .query("fullLinks")
        .withIndex("by_organizationId_and_sellerId_and_itemId_and_variationId", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("sellerId", sellerId)
            .eq("itemId", line.itemId)
            .eq("variationId", line.variationId),
        )
        .unique()
      const productId = prev?.productId ?? link?.productId
      const p = productId ? await ctx.db.get(productId) : null
      let state: Line["state"] = prev?.state ?? "pending"
      let reason: string | undefined
      let taskId = prev?.taskId
      const changed = prev && (prev.quantity !== line.quantity || prev.created !== a.created)
      const eligible =
        !!liveAt &&
        (a.created >= liveAt || prev?.state === "reserved" || prev?.state === "sent") &&
        prev?.state !== "shadow"
      const valid = !!p && p.organizationId === organizationId
      if (changed) reason = "Dados divergentes no mesmo pedido. Confira a separação."
      else if (!eligible) {
        if (!prev || prev.state === "shadow") state = "shadow"
        if (!link?.verifiedAt || !valid) reason = "Variação sem vínculo confirmado."
      } else if (prev?.state === "sent") {
        if (a.kind === "cancel" || a.kind === "return")
          reason = "Conferir o retorno físico antes de recompor o depósito."
        else if (a.kind === "review") reason = "Confira a entrega."
      } else if (prev?.state === "canceled") {
        if (a.kind === "sent") reason = "Despacho após cancelamento. Confira o saldo."
      } else if (prev?.state === "full" && a.kind !== "full" && a.kind !== "cancel")
        reason = "Logística alterada. Confira o pedido Full."
      else if (a.kind === "full" || a.kind === "cancel") {
        if (
          prev?.state === "reserved" &&
          valid &&
          p.reserved >= line.quantity &&
          a.kind === "cancel"
        ) {
          await ctx.db.patch(p._id, {
            reserved: p.reserved - line.quantity,
            updatedAt: Date.now(),
            version: p.version + 1,
          })
          await recordSupplyMovement(ctx, {
            organizationId,
            productId: p._id,
            before: p.quantity,
            after: p.quantity,
            kind: "ml",
            reason: "Reserva liberada · " + a.orderId,
            actor,
          })
          state = "canceled"
        } else if (prev?.state === "reserved") reason = "Conferir a reserva e o tipo de envio."
        else state = a.kind === "full" ? "full" : "canceled"
      } else if (a.kind === "return" || a.kind === "review")
        reason = "Conferir a logística e o retorno físico."
      else if (
        !valid ||
        !link?.verifiedAt ||
        link.issue ||
        link.productId !== productId ||
        link._creationTime > a.created
      )
        reason = "Confira o vínculo do anúncio e da variação."
      else {
        const held = prev?.state === "reserved" ? line.quantity : 0
        const available = p.quantity - p.reserved + held - (await storeReserved(ctx, p))
        if (p.reserved < held || available < line.quantity)
          reason = "Saldo livre insuficiente para o pedido."
        else if (a.kind === "sent" || !held) {
          const sent = a.kind === "sent"
          const after = p.quantity - (sent ? line.quantity : 0)
          await ctx.db.patch(p._id, {
            quantity: after,
            reserved: p.reserved + (sent ? -held : line.quantity),
            updatedAt: Date.now(),
            version: p.version + 1,
          })
          await recordSupplyMovement(ctx, {
            organizationId,
            productId: p._id,
            actor,
            before: p.quantity,
            after,
            reason: (sent ? "Despacho" : "Reserva") + " ML · " + a.orderId,
            kind: "ml",
          })
          state = sent ? "sent" : "reserved"
        }
      }
      if (reason && eligible && !taskId)
        taskId = await openTask(
          ctx,
          { organizationId, authUserId: actor },
          {
            kind: "discrepancy",
            ref: "ml:" + sellerId + ":" + a.orderId + ":" + line.itemId + ":" + line.variationId,
            title: "Pedido ML · " + a.orderId,
            area: "stock",
            detail: line.itemId + " × " + line.quantity + " · " + reason,
          },
        )
      const data = {
        organizationId,
        sellerId,
        orderId: a.orderId,
        itemId: line.itemId,
        variationId: line.variationId,
        quantity: prev?.quantity ?? line.quantity,
        productId,
        created: prev?.created ?? a.created,
        observed: Date.now(),
        changed: a.changed,
        kind: a.kind,
        state,
        reason,
        taskId,
      }
      if (prev) await ctx.db.patch(prev._id, data)
      else await ctx.db.insert("fullOrderLines", data)
    }
  },
})
export const physicalReturn = mutation({
  args: {
    organizationId: v.id("organizations"),
    id: v.id("fullOrderLines"),
    proof: v.id("opsFiles"),
  },
  handler: async (ctx, a) => {
    const org = await requireOrgPermission(ctx, "integrations:manage")
    if (org.organizationId !== a.organizationId) throw Error("A empresa ativa mudou.")
    const row = await ctx.db.get(a.id)
    if (
      !row ||
      row.organizationId !== a.organizationId ||
      row.state !== "sent" ||
      !row.productId ||
      !["return", "cancel"].includes(row.kind)
    )
      throw Error("Retorno indisponível.")
    const p = await ctx.db.get(row.productId)
    const f = await ctx.db.get(a.proof)
    if (!p || p.organizationId !== a.organizationId || f?.kind !== "evidence")
      throw Error("Confira o produto e a prova.")
    await bindFile(ctx, org, a.proof, "ml-return:" + a.id)
    const after = p.quantity + row.quantity
    await ctx.db.patch(p._id, { quantity: after, updatedAt: Date.now(), version: p.version + 1 })
    await recordSupplyMovement(ctx, {
      organizationId: a.organizationId,
      productId: p._id,
      before: p.quantity,
      after,
      reason: "Devolução física · " + row.orderId,
      actor: org.authUserId,
      kind: "ml",
    })
    await ctx.db.patch(a.id, {
      state: "returned",
      actor: org.authUserId,
      proof: a.proof,
      reason: undefined,
    })
    if (row.taskId) await closeTask(ctx, org, row.taskId)
  },
})
