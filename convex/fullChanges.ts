import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import {
  internalMutation,
  internalQuery,
  mutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server"
import { demandLine, orderKind } from "./fullSchema"
import { openTask, bindFile, closeTask } from "./ops"
import { storeReserved, recordSupplyMovement } from "./supply"
import { requireOrgPermission } from "./tenant"
import {
  requireIntegrationServerKey,
  refreshGuard,
  claimRefresh,
  finishRefresh,
} from "./integrationAccess"
import { localDay } from "../lib/mercadolivre/full-planning"
import { fullAccount } from "./fullAccount"
import { billingAccess } from "./billingAccess"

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
    (await ctx.db.get(c.organizationId))?.status !== "active" ||
    !(await billingAccess(ctx, c.organizationId)).gestao
  )
    return null
  const { account } = await fullAccount(ctx, { sellerId: c.sellerId })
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
    const { account } = await fullAccount(ctx, { sellerId: a.sellerId })
    if (!account) return
    const cfg = await ctx.db
      .query("fullConfig")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", account.organizationId))
      .unique()
    if (!cfg?.enabled || cfg.sellerId !== a.sellerId) return
    if (!(await billingAccess(ctx, cfg.organizationId)).gestao) return
    const old = await ctx.db
      .query("fullInbox")
      .withIndex("by_organizationId_and_sellerId_and_resource", (q) =>
        q
          .eq("organizationId", cfg.organizationId)
          .eq("sellerId", cfg.sellerId)
          .eq("resource", a.resource),
      )
      .unique()
    // Repeated notifications must not bypass manual review after five failures.
    if (old && old.attempts >= 5) return
    if (old) await ctx.db.patch(old._id, { version: old.version + 1 })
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
async function queuedOrder(
  ctx: Pick<QueryCtx, "db">,
  { organizationId, sellerId }: Config,
  orderId: string,
) {
  return ctx.db
    .query("fullInbox")
    .withIndex("by_organizationId_and_sellerId_and_resource", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("sellerId", sellerId)
        .eq("resource", "/orders/" + orderId),
    )
    .unique()
}

// Page by distinct, stable order ID, never by line count or last event time.
// Fix the upper bound per sweep so a stream of new orders cannot delay wrap.
// Advance before HTTP, including failures. Only the inbox retries a queued order.
async function reservationBatch(ctx: MutationCtx, c: Config) {
  const index = "by_organizationId_and_sellerId_and_state_and_orderId"
  const last = async () =>
    (
      await ctx.db
        .query("fullOrderLines")
        .withIndex(index, (q) =>
          q
            .eq("organizationId", c.organizationId)
            .eq("sellerId", c.sellerId)
            .eq("state", "reserved"),
        )
        .order("desc")
        .first()
    )?.orderId
  const selected: string[] = []
  let after = c.reservationCursor?.after ?? ""
  let through = c.reservationCursor?.through ?? (await last())
  for (let scanned = 0; through && scanned < 40 && selected.length < 10; scanned++) {
    const until: string = through
    const row = await ctx.db
      .query("fullOrderLines")
      .withIndex(index, (q) =>
        q
          .eq("organizationId", c.organizationId)
          .eq("sellerId", c.sellerId)
          .eq("state", "reserved")
          .gt("orderId", after)
          .lte("orderId", until),
      )
      .first()
    if (!row) {
      // The rest of the previous sweep may have shipped since our last run.
      if (!scanned && after) {
        after = ""
        through = await last()
        continue
      }
      through = undefined
      break
    }
    after = row.orderId
    if (!(await queuedOrder(ctx, c, after))) selected.push(after)
    if (after === through) through = undefined
  }
  return { reserved: selected, reservationCursor: through ? { after, through } : undefined }
}

// A polling overlap or a shipment notification may mention orders already
// queued for retry. Never resurrect exhausted entries in those paths either.
export const queuedOrders = internalQuery({
  args: { ...leaseArgs, orderIds: v.array(v.string()) },
  handler: async (ctx, a) => {
    const c = await ctx.db.get(a.id)
    if (
      !c?.enabled ||
      c.busyUntil !== a.lease ||
      a.lease <= Date.now() ||
      a.orderIds.length > 100 ||
      !(await billingAccess(ctx, c.organizationId)).gestao
    )
      throw Error("Sincronização expirada.")
    const existing = await Promise.all(a.orderIds.map((id) => queuedOrder(ctx, c, id)))
    return a.orderIds.filter((_, i) => !!existing[i])
  },
})
export const start = internalMutation({
  args: { id },
  handler: async (ctx, a) => {
    const live = await active(ctx, a.id)
    if (!live || (live.c.busyUntil ?? 0) > Date.now()) return null
    const { c, account } = live
    const lease = Date.now() + 300000
    const { reserved, reservationCursor } = await reservationBatch(ctx, c)
    await ctx.db.patch(c._id, { busyUntil: lease, reservationCursor })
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
    // Only a matching inbound can receive operations from the periodic search.
    const inbound = await ctx.db
      .query("fullRemittances")
      .withIndex("by_organizationId_and_sellerId_and_inboundId", (q) =>
        q.eq("organizationId", c.organizationId).eq("sellerId", c.sellerId).gt("inboundId", ""),
      )
      .first()
    const backlog = await ctx.db
      .query("fullInbox")
      .withIndex("by_organizationId_and_sellerId_and_attempts", (q) =>
        q.eq("organizationId", c.organizationId).eq("sellerId", c.sellerId).gte("attempts", 5),
      )
      .first()
    return {
      c,
      account,
      inbox,
      links,
      lease,
      reserved,
      hasInbound: !!inbound,
      checkQueue: !!backlog || inbox.length === 12,
    }
  },
})
export const beginRefresh = internalMutation({
  args: { ...leaseArgs, ...refreshGuard },
  handler: async (ctx, a) => {
    const work = await active(ctx, a.id, a.lease)
    return claimRefresh(ctx, work?.account ?? null, a)
  },
})
// Pausing stock updates during the provider request must not discard the
// rotated token. Disconnection, relinking or a new lease still fences it out.
export const refresh = internalMutation({
  args: {
    ...refreshGuard,
    organizationId: v.id("organizations"),
    credentials: v.optional(
      v.object({
        accessToken: v.string(),
        refreshToken: v.string(),
        expiresIn: v.number(),
      }),
    ),
  },
  handler: async (ctx, a) => {
    const { account } = await fullAccount(ctx, { organizationId: a.organizationId })
    return finishRefresh(ctx, account, a, a.credentials)
  },
})
export const finish = internalMutation({
  args: {
    ...leaseArgs,
    error: v.optional(v.string()),
    warning: v.optional(v.string()),
    failedOrders: v.optional(v.array(v.string())),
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
    // Persist polling failures and the checkpoint in one transaction. A new
    // webhook or an exhausted retry must not have its version/attempts reset.
    const { organizationId, sellerId } = work.c
    for (const orderId of new Set(a.failedOrders)) {
      if (!/^\d{1,24}$/.test(orderId)) throw Error("Pedido inválido.")
      const resource = "/orders/" + orderId
      const existing = await queuedOrder(ctx, work.c, orderId)
      if (!existing)
        await ctx.db.insert("fullInbox", {
          organizationId,
          sellerId,
          resource,
          attempts: 1,
          version: 1,
        })
    }
    const pending = await ctx.db
      .query("fullInbox")
      .withIndex("by_organizationId_and_sellerId_and_attempts", (q) =>
        q.eq("organizationId", organizationId).eq("sellerId", sellerId),
      )
      .first()
    const error =
      a.error ??
      (pending ? "Ainda há notificações pendentes. Confira o reprocessamento." : undefined)
    await ctx.db.patch(a.id, {
      lastSync: Date.now(),
      lastSuccessAt: error ? work.c.lastSuccessAt : Date.now(),
      lastWarning: a.warning,
      lastError: error,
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
    if (link.inventoryId && link.inventoryId !== a.inventoryId && !issue) {
      const p = await ctx.db.get(link.productId)
      if (p && (p.full || p.fullBlocked || p.transit))
        issue = "O inventário do anúncio mudou. Confira o saldo Full antes de alterar o vínculo."
    }
    await ctx.db.patch(link._id, {
      issue,
      inventoryId: issue ? link.inventoryId : a.inventoryId,
      userProductId: a.userProductId,
      checkedAt: Date.now(),
      verifiedAt: issue ? undefined : (link.verifiedAt ?? Date.now()),
      available: a.available,
      unavailable: a.unavailable,
      suggested: a.suggested,
      deadline: a.deadline,
    })
    return !issue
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
const lineKey = (row: Pick<Line, "itemId" | "variationId">) => row.itemId + ":" + row.variationId
async function orderTask(
  ctx: MutationCtx,
  config: Config,
  orderId: string,
  line: Pick<Line, "itemId" | "variationId" | "quantity">,
  previous: Line | undefined,
  reason: string | undefined,
) {
  const who = { organizationId: config.organizationId, authUserId: actor }
  if (previous?.taskId) {
    if (reason && previous.reason === reason) return previous.taskId
    await closeTask(ctx, who, previous.taskId)
  }
  if (!reason) return
  return openTask(ctx, who, {
    kind: "discrepancy",
    ref: "ml:" + config.sellerId + ":" + orderId + ":" + lineKey(line),
    title: "Pedido ML · " + orderId,
    area: "stock",
    detail:
      [line.itemId, line.variationId].filter(Boolean).join(" / ") +
      " × " +
      line.quantity +
      " · " +
      reason,
  })
}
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
    const incoming = new Map(a.lines.map((l) => [lineKey(l), l]))
    if (oldRows.length > 100 || incoming.size !== a.lines.length) throw Error("Pedido ambíguo.")
    for (const line of a.lines)
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0 || line.quantity > 1000000)
        throw Error("Quantidade inválida.")
    if (oldRows.some((r) => r.changed > a.changed || (!liveAt && r.state !== "shadow"))) return
    // Each read is a complete order snapshot. Never treat a replacement listing,
    // changed variation or an added line as a second shipment of the same order.
    // Keep the original reservation until an administrator verifies what left.
    const returning = a.kind === "return" || a.kind === "cancel"
    const mismatch =
      oldRows.length > 0 &&
      (oldRows.length !== incoming.size ||
        oldRows.some((row) => {
          const next = incoming.get(lineKey(row))
          return (
            !next ||
            row.created !== a.created ||
            (next.quantity !== row.quantity &&
              !(
                returning &&
                next.quantity < row.quantity &&
                (row.state === "sent" || (row.state === "reserved" && a.kind === "return"))
              ))
          )
        }))
    if (mismatch) {
      const reported = a.lines
        .slice(0, 3)
        .map(
          (item) =>
            [item.itemId, item.variationId].filter(Boolean).join(" / ") + " × " + item.quantity,
        )
      const reason =
        "Os dados do pedido mudaram. Confira a separação original. O ML informou " +
        reported.join(", ") +
        (a.lines.length > 3 ? " e outros itens." : ".")
      for (const row of oldRows) {
        if (
          row.state === "returned" ||
          (row.mismatch && row.proof && !row.needsReview && row.kind === a.kind)
        )
          continue
        const live = row.state !== "shadow" && !!liveAt
        const review = live && (row.state === "reserved" || row.state === "sent")
        const taskId = live ? await orderTask(ctx, work.c, a.orderId, row, row, reason) : row.taskId
        const sameLine = incoming.get(lineKey(row))
        await ctx.db.patch(row._id, {
          observed: Date.now(),
          changed: a.changed,
          reason,
          taskId,
          // Never replace the limit and proof requirement of an existing return.
          kind: row.returnLimit ? row.kind : a.kind,
          returnLimit:
            row.returnLimit && returning && sameLine
              ? Math.min(row.returnLimit, sameLine.quantity)
              : row.returnLimit,
          mismatch: row.returnLimit ? undefined : true,
          needsReview: review || undefined,
        })
      }
      return
    }
    for (const line of a.lines) {
      const prev = oldRows.find(
        (r) => r.itemId === line.itemId && r.variationId === line.variationId,
      )
      if (prev?.state === "returned") continue
      // Replaying a dispatch cannot erase a pending physical return.
      if (prev?.state === "sent" && prev.returnLimit && !returning) continue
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
      let returnLimit = prev?.returnLimit
      const eligible =
        !!liveAt &&
        (a.created >= liveAt || prev?.state === "reserved" || prev?.state === "sent") &&
        prev?.state !== "shadow"
      const valid = !!p && p.organizationId === organizationId
      if (!eligible) {
        if (!prev || prev.state === "shadow") state = "shadow"
        if (!link?.verifiedAt || !valid) reason = "Variação sem vínculo confirmado."
      } else if (prev?.state === "sent") {
        if (returning) {
          returnLimit = Math.min(returnLimit ?? prev.quantity, line.quantity)
          reason = "Conferir o retorno físico antes de recompor o depósito."
        } else if (a.kind === "review") reason = "Confira a entrega."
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
      } else if ((a.kind === "return" && prev?.state !== "reserved") || a.kind === "review")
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
        // A return requires evidence of dispatch in movement(). When the
        // intermediate notification was skipped, settle the original reservation
        // once and wait for physical proof before adding back any units.
        const held = prev?.state === "reserved" ? prev.quantity : 0
        const quantity = held || line.quantity
        const available = p.quantity - p.reserved + held - (await storeReserved(ctx, p))
        if (p.reserved < held || available < quantity)
          reason = "Saldo livre insuficiente para o pedido."
        else if (a.kind === "sent" || a.kind === "return" || !held) {
          const sent = a.kind === "sent" || a.kind === "return"
          const after = p.quantity - (sent ? quantity : 0)
          await ctx.db.patch(p._id, {
            quantity: after,
            reserved: p.reserved + (sent ? -held : quantity),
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
          if (a.kind === "return") {
            returnLimit = line.quantity
            reason = "Conferir o retorno físico antes de recompor o depósito."
          }
        }
      }
      const taskId = eligible
        ? await orderTask(ctx, work.c, a.orderId, line, prev, reason)
        : prev?.taskId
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
        mismatch: undefined,
        returnLimit,
        needsReview:
          (eligible && !!reason && (state === "reserved" || (state === "sent" && !!returnLimit))) ||
          undefined,
        state,
        reason,
        taskId,
      }
      if (prev) await ctx.db.patch(prev._id, data)
      else await ctx.db.insert("fullOrderLines", data)
    }
  },
})

const reviewArgs = {
  organizationId: v.id("organizations"),
  id: v.id("fullOrderLines"),
  proof: v.id("opsFiles"),
  changed: v.number(),
  taskId: v.id("opsTasks"),
}

async function reviewLine(
  ctx: MutationCtx,
  a: Pick<Line, "organizationId" | "changed"> & { id: Line["_id"]; taskId: Id<"opsTasks"> },
) {
  const org = await requireOrgPermission(ctx, "integrations:manage", a.organizationId)
  const row = await ctx.db.get(a.id)
  if (
    !row ||
    row.organizationId !== org.organizationId ||
    !row.productId ||
    !row.needsReview ||
    row.taskId !== a.taskId ||
    row.changed !== a.changed
  )
    throw Error("Esta conferência mudou ou já foi concluída. Atualize o pedido.")
  const { account } = await fullAccount(ctx, { organizationId: org.organizationId })
  if (!account || account.mlUserId !== row.sellerId)
    throw Error("Confira a conta do Mercado Livre.")
  const p = await ctx.db.get(row.productId)
  if (!p || p.organizationId !== org.organizationId) throw Error("Produto indisponível.")
  return { org, row, p }
}
async function settle(
  ctx: MutationCtx,
  { org, row, p }: Awaited<ReturnType<typeof reviewLine>>,
  proof: Id<"opsFiles">,
  state: "sent" | "returned" | "canceled",
  reason: string,
  returnedQuantity?: number,
) {
  const held = row.state === "reserved" ? row.quantity : 0
  const after = p.quantity + (returnedQuantity ?? 0) - (state === "sent" ? held : 0)
  if (
    p.reserved < held ||
    !Number.isSafeInteger(after) ||
    after < 0 ||
    (state === "sent" && held && after < p.reserved - held + (await storeReserved(ctx, p)))
  )
    throw Error("Saldo ou reserva insuficiente. Confira o estoque.")
  await bindFile(
    ctx,
    org,
    proof,
    (state === "returned" ? "ml-return:" : "ml-check:") + row._id,
    undefined,
    "evidence",
  )
  await ctx.db.patch(p._id, {
    quantity: after,
    reserved: p.reserved - held,
    updatedAt: Date.now(),
    version: p.version + 1,
  })
  const movement = await recordSupplyMovement(ctx, {
    organizationId: org.organizationId,
    productId: p._id,
    before: p.quantity,
    after,
    reason: reason + " · " + row.orderId + " · " + row.itemId,
    actor: org.authUserId,
    kind: "ml",
  })
  await ctx.db.patch(movement, { fileId: proof })
  await ctx.db.patch(row._id, {
    state,
    actor: org.authUserId,
    proof,
    returnedQuantity,
    observed: Date.now(),
    needsReview: undefined,
    taskId: undefined,
    reason: undefined,
  })
  if (row.taskId) await closeTask(ctx, org, row.taskId)
}
export const physicalReturn = mutation({
  args: { ...reviewArgs, quantity: v.number(), noRestock: v.optional(v.boolean()) },
  handler: async (ctx, a) => {
    const check = await reviewLine(ctx, a)
    const { row } = check
    if (
      row.state !== "sent" ||
      row.mismatch ||
      !row.returnLimit ||
      !["return", "cancel"].includes(row.kind)
    )
      throw Error("Retorno indisponível.")
    if (a.noRestock && a.quantity === 0) {
      await settle(ctx, check, a.proof, "returned", "Conferência encerrada sem reposição", 0)
      return
    }
    if (
      a.noRestock ||
      !Number.isSafeInteger(a.quantity) ||
      a.quantity < 1 ||
      a.quantity > Math.min(row.quantity, row.returnLimit)
    )
      throw Error("Confira a quantidade devolvida.")
    await settle(
      ctx,
      check,
      a.proof,
      "returned",
      "Devolução física de " + a.quantity + " un.",
      a.quantity,
    )
  },
})
export const reviewOrder = mutation({
  args: {
    ...reviewArgs,
    action: v.union(v.literal("release"), v.literal("dispatch"), v.literal("keep")),
  },
  handler: async (ctx, a) => {
    const check = await reviewLine(ctx, a)
    const { row } = check
    if (a.action === "keep") {
      if (row.state !== "sent" || !row.mismatch || row.returnLimit)
        throw Error("Baixa indisponível para conferência.")
      await settle(ctx, check, a.proof, "sent", "Baixa anterior conferida")
      return
    }
    if (row.state !== "reserved" || !row.reason) throw Error("Reserva indisponível.")
    const sent = a.action === "dispatch"
    if (sent && (row.kind === "full" || row.kind === "cancel"))
      throw Error("Confira a logística. Este evento não permite despacho local.")
    await settle(
      ctx,
      check,
      a.proof,
      sent ? "sent" : "canceled",
      sent ? "Despacho conferido" : "Reserva liberada após conferência",
    )
  },
})
