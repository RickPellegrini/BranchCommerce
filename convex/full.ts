import { v } from "convex/values"
import { internal } from "./_generated/api"
import type { Doc, Id } from "./_generated/dataModel"
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { hasOrgPermission, requireActiveOrg } from "./tenant"
import { bindFile, closeTask, openTask, requireApproved } from "./ops"
import { recordSupplyMovement, storeReserved, syncLinkedCost } from "./supply"
import { localDay, replenish, transfer } from "../lib/mercadolivre/full-planning"
import { fullAccount } from "./fullAccount"
import { requireIntegrationServerKey } from "./integrationAccess"

const scoped = { organizationId: v.id("organizations") }
const editable = { ...scoped, id: v.id("fullRemittances"), version: v.number() }
type Ctx = QueryCtx | MutationCtx
type Org = Id<"organizations">
type Product = Doc<"supplyInventory">
const count = (n: number, min = 1) => Number.isSafeInteger(n) && n >= min && n <= 1000000
const isAdmin = (role: string) => role === "owner" || role === "admin"
const validDay = (s: string) =>
  /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s) &&
  new Date(s).toISOString().slice(0, 10) === s
async function access(ctx: Ctx, org: Org, admin = false) {
  const actor = await requireActiveOrg(ctx)
  if (actor.organizationId !== org) throw Error("A empresa ativa mudou.")
  if (admin ? !isAdmin(actor.role) : !hasOrgPermission(actor.role, "stock:manage"))
    throw Error("Sem acesso a esta operação.")
  return actor
}
async function seller(ctx: Ctx, org: Org) {
  const { account } = await fullAccount(ctx, { organizationId: org })
  return account?.mlUserId ?? ""
}
async function product(ctx: Ctx, org: Org, id: Product["_id"]) {
  const item = await ctx.db.get(id)
  if (!item || item.organizationId !== org) throw Error("Produto indisponível.")
  return item
}
async function required(ctx: Ctx, org: Org, id: Id<"fullRemittances">) {
  const load = await ctx.db.get(id)
  if (!load || load.organizationId !== org) throw Error("Remessa indisponível.")
  return load
}
const KEY = (id: string) => "full:" + id
const file = v.optional(v.id("opsFiles"))
export const draft = mutation({
  args: {
    ...scoped,
    id: v.optional(v.id("fullRemittances")),
    version: v.optional(v.number()),
    requestId: v.string(),
    name: v.string(),
    origin: v.string(),
    owner: v.string(),
    destination: v.string(),
    date: v.string(),
    inboundId: v.string(),
    notes: v.string(),
    boxes: v.number(),
    pallets: v.number(),
    label: file,
    invoice: file,
    sheet: file,
    items: v.array(v.object({ productId: v.id("supplyInventory"), quantity: v.number() })),
  },
  handler: async (ctx, a) => {
    const { organizationId: org } = a
    const actor = await access(ctx, org)
    if (!/^[A-Za-z0-9_-]{8,72}$/.test(a.requestId)) throw Error("Reabra o formulário da remessa.")
    const old = a.id ? await required(ctx, org, a.id) : null
    if (!old) {
      const prior = await ctx.db
        .query("fullRemittances")
        .withIndex("by_organizationId_and_requestId", (q) =>
          q.eq("organizationId", org).eq("requestId", a.requestId),
        )
        .unique()
      if (prior) {
        if (prior.createdBy !== actor.authUserId) throw Error("Solicitação já registrada.")
        return prior._id
      }
    }
    if (old && (old.stage !== "draft" || old.version !== a.version))
      throw Error("Atualize o rascunho.")
    if (
      !a.name.trim() ||
      !a.owner.trim() ||
      !a.origin.trim() ||
      [a.owner, a.name, a.origin, a.destination].some((t) => t.length > 100) ||
      a.notes.length > 1000 ||
      !validDay(a.date) ||
      !count(a.boxes, 0) ||
      !count(a.pallets, 0)
    )
      throw Error("Confira o nome, a origem, o responsável, os volumes e a data.")
    if (
      !a.items.length ||
      a.items.length > 100 ||
      new Set(a.items.map((x) => x.productId)).size !== a.items.length
    )
      throw Error("Use de 1 a 100 produtos sem repetir variações.")
    for (const line of a.items) {
      if (!count(line.quantity)) throw Error("Informe quantidades inteiras positivas.")
      await product(ctx, org, line.productId)
    }
    const sellerId = await seller(ctx, org)
    const inboundId = a.inboundId.trim() || undefined
    if (inboundId) {
      if (!sellerId || !/^\d{1,24}$/.test(inboundId) || !a.destination.trim())
        throw Error("Confirme a conta, o número oficial da remessa e o CD.")
      const prior = await ctx.db
        .query("fullRemittances")
        .withIndex("by_organizationId_and_sellerId_and_inboundId", (q) =>
          q.eq("organizationId", org).eq("sellerId", sellerId).eq("inboundId", inboundId),
        )
        .unique()
      if (prior && prior._id !== a.id) throw Error("Essa remessa oficial já está cadastrada.")
    }
    const values = {
      organizationId: org,
      sellerId,
      requestId: old?.requestId ?? a.requestId,
      name: a.name.trim(),
      origin: a.origin.trim(),
      destination: a.destination.trim(),
      owner: a.owner.trim(),
      notes: a.notes.trim(),
      inboundId,
      date: a.date,
      boxes: a.boxes,
      pallets: a.pallets,
      items: a.items.map((i) => ({ ...i, received: 0, blocked: 0, returned: 0 })),
      stage: "draft" as const,
      updatedAt: Date.now(),
      version: (old?.version ?? 0) + 1,
      updatedBy: actor.authUserId,
      createdBy: old?.createdBy ?? actor.authUserId,
      label: a.label ?? old?.label,
      invoice: a.invoice ?? old?.invoice,
      sheet: a.sheet ?? old?.sheet,
    }
    const id = old ? old._id : await ctx.db.insert("fullRemittances", values)
    if (old) await ctx.db.patch(id, values)
    for (const k of ["label", "invoice", "sheet"] as const) {
      const f = a[k]
      if (f && f !== old?.[k]) {
        const info = await ctx.db.get(f)
        if (
          !info ||
          info.organizationId !== org ||
          info.kind !== (k === "invoice" ? "invoice" : "label")
        )
          throw Error("Documento incompatível.")
        await bindFile(ctx, actor, f, KEY(id))
      }
    }
    await ctx.db.insert("fullHistory", {
      organizationId: org,
      shipmentId: id,
      actor: actor.authUserId,
      event: old ? "Rascunho editado" : "Rascunho criado",
      time: Date.now(),
      items: values.items,
    })
    return id
  },
})
export const step = mutation({
  args: {
    ...editable,
    action: v.union(
      ...(
        [
          "submit",
          "reserve",
          "returnDraft",
          "pack",
          "dispatch",
          "receive",
          "finish",
          "cancel",
        ] as const
      ).map((x) => v.literal(x)),
    ),
    checks: v.optional(
      v.array(
        v.object({
          productId: v.id("supplyInventory"),
          received: v.number(),
          blocked: v.number(),
          returned: v.number(),
        }),
      ),
    ),
    evidence: file,
  },
  handler: async (ctx, a) => {
    const org = a.organizationId
    const actor = await access(ctx, org)
    const r = await required(ctx, org, a.id)
    if (r.version !== a.version) throw Error("A remessa mudou. Confira novamente.")
    const { action } = a
    if (a.evidence && action !== "finish" && action !== "receive")
      throw Error("Etapa incompatível com a prova.")
    const patch: Partial<Doc<"fullRemittances">> = {
      updatedBy: actor.authUserId,
      updatedAt: Date.now(),
      version: r.version + 1,
    }
    const check = (ok: unknown) => {
      if (!ok) throw Error("Etapa incompatível com a remessa.")
    }
    const ref = KEY(r._id)
    let event = ""
    if (action === "submit") {
      check(r.stage === "draft")
      if (!r.boxes && !r.pallets) throw Error("Informe os volumes previstos.")
      if (!r.sellerId || r.sellerId !== (await seller(ctx, org)) || !r.inboundId || !r.destination)
        throw Error("Vincule a conta, o ID oficial e o CD antes de solicitar a reserva.")
      const detail = []
      for (const line of r.items) {
        const p = await product(ctx, org, line.productId)
        detail.push([p.sku, p.variation, "×", line.quantity].filter(Boolean).join(" "))
      }
      patch.taskId = await openTask(ctx, actor, {
        kind: "full",
        area: "full",
        ref,
        title: "Reservar · " + r.name,
        dueDate: r.date,
        detail: [r.inboundId, r.destination, detail.join(", ")].join(" · ").slice(0, 900),
      })
      patch.stage = "approval"
      event = "Reserva solicitada"
    } else if (action === "returnDraft") {
      check(r.stage === "approval" && r.taskId)
      const task = await ctx.db.get(r.taskId!)
      check(task && task.organizationId === org && ["returned", "rejected"].includes(task.status))
      patch.taskId = undefined
      patch.stage = "draft"
      event = "Devolvida para edição"
    } else if (action === "pack") {
      check(r.stage === "reserved")
      if (!r.boxes && !r.pallets) throw Error("Informe os volumes antes de separar.")
      patch.stage = "packed"
      event = "Volumes separados"
    } else if (action === "reserve" || action === "cancel" || action === "dispatch") {
      const reserving = action === "reserve"
      const dispatch = action === "dispatch"
      if (reserving) {
        check(r.stage === "approval" && r.taskId)
        if (r.sellerId !== (await seller(ctx, org))) throw Error("A conta do vendedor mudou.")
        if (!r.boxes && !r.pallets) throw Error("Preencha os volumes no rascunho.")
        await requireApproved(ctx, actor, r.taskId!, ref)
        await closeTask(ctx, actor, r.taskId!)
      } else if (dispatch) {
        check(r.stage === "packed")
        if (r.sellerId !== (await seller(ctx, org))) throw Error("A conta do vendedor mudou.")
        if (!r.label || !r.invoice)
          throw Error("Anexe as etiquetas e a nota de remessa para confirmar a retirada.")
      } else {
        check(["draft", "approval", "reserved", "packed"].includes(r.stage))
        if (r.stage === "approval" && r.taskId) await closeTask(ctx, actor, r.taskId)
      }
      event = reserving
        ? "Reserva confirmada"
        : dispatch
          ? "Retirada confirmada"
          : "Remessa cancelada"
      if (reserving || dispatch || ["reserved", "packed"].includes(r.stage)) {
        for (const line of r.items) {
          const p = await product(ctx, org, line.productId)
          const local = await storeReserved(ctx, p)
          if (reserving && p.quantity - p.reserved - local < line.quantity)
            throw Error("Saldo livre insuficiente para " + p.sku + ". Nenhum produto reservado.")
          if (!reserving && p.reserved < line.quantity) throw Error("Confira as reservas.")
          if (dispatch && p.quantity < p.reserved + local)
            throw Error("Conflito de estoque. Confira a quantidade física antes da retirada.")
          const after = p.quantity - (dispatch ? line.quantity : 0)
          await ctx.db.patch(p._id, {
            quantity: after,
            reserved: p.reserved + (reserving ? 1 : -1) * line.quantity,
            transit: p.transit + (dispatch ? line.quantity : 0),
            updatedAt: Date.now(),
            version: p.version + 1,
          })
          await recordSupplyMovement(ctx, {
            organizationId: org,
            productId: p._id,
            actor: actor.authUserId,
            before: p.quantity,
            after,
            reason: event + " · " + r.name + " · " + line.quantity,
            kind: "full",
          })
        }
      }
      patch.stage = reserving ? "reserved" : dispatch ? "moving" : "canceled"
    } else {
      check(r.stage === "moving")
      const lines = a.checks ?? []
      const final = action === "finish"
      if (lines.some((x, i) => x.productId !== r.items[i]?.productId))
        throw Error("Confira o SKU das linhas.")
      const deltas = transfer(r.items, lines, final)
      if (!deltas.some((d) => d.moved) && !final) throw Error("Sem novas unidades conferidas.")
      if (deltas.some((d) => d.back) && !a.evidence)
        throw Error("Anexe comprovante da devolução física.")
      if (a.evidence) await bindFile(ctx, actor, a.evidence, ref, undefined, "evidence")
      const missing = []
      for (const [index, d] of deltas.entries()) {
        if (!d.moved) continue
        const p = await product(ctx, org, r.items[index].productId)
        if (p.transit < d.moved) throw Error("Trânsito insuficiente para a conferência.")
        await ctx.db.patch(p._id, {
          quantity: p.quantity + d.back,
          transit: p.transit - d.moved,
          full: p.full + d.available,
          fullBlocked: p.fullBlocked + d.held,
          version: p.version + 1,
          updatedAt: Date.now(),
        })
        if (d.missing) missing.push(p.sku + " " + p.variation + " × " + d.missing)
        await recordSupplyMovement(ctx, {
          organizationId: org,
          productId: p._id,
          actor: actor.authUserId,
          before: p.quantity,
          after: p.quantity + d.back,
          reason:
            "Full " +
            r.inboundId +
            " · liberado " +
            d.available +
            " · bloqueado " +
            d.held +
            " · retorno " +
            d.back +
            " · falta " +
            d.missing,
          kind: "full",
        })
      }
      if (missing.length)
        patch.issueId = await openTask(ctx, actor, {
          kind: "discrepancy",
          area: "full",
          ref: ref + ":missing",
          title: "Falta no Full · " + r.name,
          assignee: actor.authUserId,
          dueDate: localDay(Date.now() + 86400000),
          detail: missing.join(", ").slice(0, 900),
        })
      patch.items = lines.map((line, i) => ({ ...line, quantity: r.items[i].quantity }))
      patch.stage = final ? "closed" : "moving"
      event = final ? "Conferência encerrada" : "Recebimento parcial"
    }
    await ctx.db.patch(r._id, patch)
    await ctx.db.insert("fullHistory", {
      organizationId: org,
      shipmentId: r._id,
      event,
      actor: actor.authUserId,
      time: Date.now(),
      items: patch.items ?? r.items,
      evidence: a.evidence,
    })
  },
})
export const documents = mutation({
  args: { ...editable, label: file, invoice: file },
  handler: async (ctx, a) => {
    const actor = await access(ctx, a.organizationId)
    const r = await required(ctx, a.organizationId, a.id)
    if (
      (!a.label && !a.invoice) ||
      r.version !== a.version ||
      !["draft", "approval", "reserved", "packed"].includes(r.stage)
    )
      throw Error("Atualize a remessa antes de anexar.")
    for (const k of ["label", "invoice"] as const) {
      const id = a[k]
      if (!id) continue
      const info = await ctx.db.get(id)
      if (!info || info.organizationId !== a.organizationId || info.kind !== k || r[k])
        throw Error("Anexo incompatível ou já registrado.")
      await bindFile(ctx, actor, id, KEY(r._id))
    }
    await ctx.db.patch(r._id, {
      invoice: a.invoice ?? r.invoice,
      label: a.label ?? r.label,
      updatedAt: Date.now(),
      updatedBy: actor.authUserId,
      version: r.version + 1,
    })
    await ctx.db.insert("fullHistory", {
      organizationId: a.organizationId,
      shipmentId: r._id,
      event: "Documentos anexados",
      actor: actor.authUserId,
      time: Date.now(),
      items: r.items,
    })
  },
})

async function syncConfig(ctx: Ctx, organizationId: Org) {
  return ctx.db
    .query("fullConfig")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
    .unique()
}
export const configure = mutation({
  args: {
    ...scoped,
    mode: v.union(v.literal("pause"), v.literal("shadow"), v.literal("live"), v.literal("refresh")),
    confirmed: v.optional(v.boolean()),
  },
  handler: async (ctx, a) => {
    const org = a.organizationId
    const actor = await access(ctx, org, true)
    const sellerId = await seller(ctx, org)
    const old = await syncConfig(ctx, org)
    const now = Date.now()
    if (a.mode === "pause") {
      if (old)
        await ctx.db.patch(old._id, {
          enabled: false,
          busyUntil: undefined,
          updatedAt: now,
          actor: actor.authUserId,
        })
      return
    }
    if (!sellerId) throw Error("Conecte a conta do vendedor.")
    if (old && old.sellerId !== sellerId)
      throw Error("Conta alterada. Concilie as pendências da conta anterior.")
    if ((old?.busyUntil ?? 0) > now) throw Error("Sincronização em andamento.")
    if (a.mode === "refresh") {
      if (!old?.enabled || now - (old.lastSync ?? old.updatedAt) < 30000)
        throw Error("Ative a simulação e aguarde 30 segundos entre consultas.")
      await ctx.scheduler.runAfter(0, internal.fullSync.sync, { id: old._id })
      return
    }
    if (a.mode === "live") {
      if (
        !old?.enabled ||
        old.liveAt ||
        !old.lastSync ||
        now - old.lastSync > 3600000 ||
        old.lastError ||
        !a.confirmed
      )
        throw Error("Confira uma simulação recente e confirme o saldo de abertura.")
      const failed = await ctx.db
        .query("fullInbox")
        .withIndex("by_organizationId_and_sellerId_and_attempts", (q) =>
          q.eq("organizationId", org).eq("sellerId", sellerId).gte("attempts", 5),
        )
        .first()
      if (failed) throw Error("Reprocesse as notificações com falha antes de ativar.")
      const links = await ctx.db
        .query("fullLinks")
        .withIndex("by_organizationId_and_sellerId", (q) =>
          q.eq("organizationId", org).eq("sellerId", sellerId),
        )
        .take(501)
      if (!links.length || links.length > 500 || links.some((l) => !l.verifiedAt || l.issue))
        throw Error("Confirme os vínculos dos anúncios antes da ativação.")
    }
    const next = {
      organizationId: org,
      sellerId,
      enabled: true,
      actor: actor.authUserId,
      updatedAt: now,
      liveAt: a.mode === "live" ? now : undefined,
      lastSync: undefined,
    }
    const id = old ? old._id : await ctx.db.insert("fullConfig", next)
    if (old) await ctx.db.patch(id, next)
    await ctx.scheduler.runAfter(0, internal.fullSync.sync, { id })
  },
})
export const retry = mutation({
  args: { ...scoped, id: v.id("fullInbox") },
  handler: async (ctx, a) => {
    await access(ctx, a.organizationId, true)
    const row = await ctx.db.get(a.id)
    const c = await syncConfig(ctx, a.organizationId)
    if (
      !row ||
      !c?.enabled ||
      row.organizationId !== a.organizationId ||
      row.sellerId !== c.sellerId ||
      row.attempts < 5 ||
      c.sellerId !== (await seller(ctx, a.organizationId))
    )
      throw Error("Reative a consulta e confira a notificação.")
    await ctx.db.patch(row._id, { attempts: 0, version: row.version + 1 })
    await ctx.scheduler.runAfter(0, internal.fullSync.sync, { id: c._id })
  },
})
export const linkSource = query({
  args: { ...scoped, productId: v.id("supplyInventory") },
  handler: async (ctx, a) => {
    await access(ctx, a.organizationId, true)
    const p = await product(ctx, a.organizationId, a.productId)
    return { sku: p.sku, sellerId: await seller(ctx, a.organizationId) }
  },
})
export const link = mutation({
  args: {
    ...scoped,
    productId: v.id("supplyInventory"),
    itemId: v.string(),
    variationId: v.string(),
    listing: v.optional(
      v.object({
        serverKey: v.string(),
        sellerId: v.string(),
        sku: v.string(),
        thumbnail: v.optional(v.string()),
        permalink: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, a) => {
    const actor = await access(ctx, a.organizationId, true)
    const p = await product(ctx, a.organizationId, a.productId)
    const sellerId = await seller(ctx, a.organizationId)
    if (!sellerId) throw Error("Conecte o vendedor antes de vincular.")
    const itemId = a.itemId.trim().toUpperCase().replace(/^MLB-/, "MLB")
    const variationId = a.variationId.trim()
    if (!/^MLB\d{4,20}$/.test(itemId) || !/^\d{0,24}$/.test(variationId))
      throw Error("Informe MLB e a variação numérica quando houver.")
    if (a.listing) {
      requireIntegrationServerKey(a.listing.serverKey)
      const { sku, sellerId: source, thumbnail, permalink } = a.listing
      if (source !== sellerId || !sku || sku !== p.sku) throw Error("Confira o vendedor e o SKU.")
      if (
        thumbnail !== undefined &&
        (thumbnail.length > 1024 ||
          !/^https:\/\/(?:[a-z0-9-]+\.)*mlstatic\.com\/[^\s\\]+$/i.test(thumbnail))
      )
        throw Error("Foto inválida.")
      if (
        permalink !== undefined &&
        (permalink.length > 2048 ||
          !/^https:\/\/(?:[a-z0-9-]+\.)*mercadolivre\.com\.br\/[^\s\\]+$/i.test(permalink))
      )
        throw Error("Endereço de anúncio inválido.")
    }
    const old = await ctx.db
      .query("fullLinks")
      .withIndex("by_organizationId_and_sellerId_and_itemId_and_variationId", (q) =>
        q
          .eq("organizationId", a.organizationId)
          .eq("sellerId", sellerId)
          .eq("itemId", itemId)
          .eq("variationId", variationId),
      )
      .unique()
    if (old) throw Error("Anúncio e variação já vinculados.")
    await ctx.db.insert("fullLinks", {
      organizationId: p.organizationId,
      productId: p._id,
      itemId,
      variationId,
      sellerId,
      createdBy: actor.authUserId,
      thumbnail: a.listing?.thumbnail,
      permalink: a.listing?.permalink,
    })
    // Catalog matching is independent of the physical stock count and cost ledger.
    if (!a.listing) await syncLinkedCost(ctx, actor, p, itemId, variationId)
    const cfg = await syncConfig(ctx, a.organizationId)
    if (cfg) await ctx.db.patch(cfg._id, { historyAt: undefined })
  },
})
export const unlink = mutation({
  args: { ...scoped, id: v.id("fullLinks") },
  handler: async (ctx, a) => {
    const actor = await access(ctx, a.organizationId, true)
    const l = await ctx.db.get(a.id)
    if (!l || l.organizationId !== a.organizationId) throw Error("Vínculo indisponível.")
    const cfg = await syncConfig(ctx, a.organizationId)
    if (cfg?.enabled || (cfg?.busyUntil ?? 0) > Date.now())
      throw Error("Pause a sincronização para alterar o vínculo.")
    const rows = await ctx.db
      .query("fullOrderLines")
      .withIndex("by_organizationId_and_sellerId_and_state", (q) =>
        q.eq("organizationId", a.organizationId).eq("sellerId", l.sellerId).eq("state", "reserved"),
      )
      .take(501)
    if (rows.length > 500 || rows.some((r) => r.productId === l.productId))
      throw Error("Concilie os pedidos reservados.")
    await ctx.db.delete(l._id)
    await syncLinkedCost(
      ctx,
      actor,
      await product(ctx, a.organizationId, l.productId),
      l.itemId,
      l.variationId,
      true,
    )
    const demand = await ctx.db
      .query("fullDemand")
      .withIndex("by_productId", (q) => q.eq("productId", l.productId))
      .unique()
    if (demand) await ctx.db.delete(demand._id)
    if (cfg) await ctx.db.patch(cfg._id, { historyAt: undefined })
  },
})
async function forecast(ctx: Ctx, org: Org, sellerId: string, admin: boolean) {
  const products = await ctx.db
    .query("supplyInventory")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", org))
    .take(500)
  const today = localDay(Date.now())
  return await Promise.all(
    products.map(async (p) => {
      const demand = await ctx.db
        .query("fullDemand")
        .withIndex("by_productId", (q) => q.eq("productId", p._id))
        .unique()
      const orders = await ctx.db
        .query("supplyLines")
        .withIndex("by_productId_and_pending", (q) => q.eq("productId", p._id).gt("pending", 0))
        .take(101)
      const links = (
        await ctx.db
          .query("fullLinks")
          .withIndex("by_productId", (q) => q.eq("productId", p._id))
          .take(51)
      ).filter((l) => l.sellerId === sellerId && l.organizationId === org)
      const available = p.quantity - p.reserved - (await storeReserved(ctx, p))
      const official = new Map<string, number>()
      let stale = links.length > 50
      for (const l of links) {
        if (!l.inventoryId) continue
        if (
          l.available === undefined ||
          !l.checkedAt ||
          Date.now() - l.checkedAt > 86400000 ||
          (official.has(l.inventoryId) && official.get(l.inventoryId) !== l.available)
        )
          stale = true
        else official.set(l.inventoryId, l.available)
      }
      const needsReview =
        stale ||
        ((p.full > 0 || official.size > 0) &&
          (official.size === 0 ||
            [...official.values()].reduce((total, x) => total + x, 0) !== p.full))
      const units =
        !needsReview &&
        demand?.organizationId === org &&
        demand.sellerId === sellerId &&
        demand.complete &&
        demand.periodEnd === today &&
        links.length > 0 &&
        links.every((l) => l.verifiedAt && !l.issue && l.verifiedAt <= demand.seenAt) &&
        orders.length <= 100
          ? demand.units
          : null
      const plan = replenish({
        today,
        units,
        orders: orders.filter((o) => o.organizationId === org),
        full: p.full,
        transit: p.transit,
        available,
        days: p.coverageDays,
      })
      const suggestions = links.flatMap((l) =>
        l.suggested !== undefined && l.checkedAt && Date.now() - l.checkedAt < 86400000
          ? [l.suggested]
          : [],
      )
      const suggest = suggestions.length ? Math.max(...suggestions) : null
      const transferQty =
        needsReview || suggest === null || p.transit > 0
          ? null
          : Math.max(0, Math.min(available, suggest))
      return {
        productId: p._id,
        sku: p.sku,
        variation: p.variation,
        name: p.name,
        available,
        full: p.full,
        transit: p.transit,
        blocked: p.fullBlocked,
        version: p.version,
        days: p.coverageDays,
        transferQty,
        buy: admin ? plan.buy : null,
        ...(admin ? { plan, units, suggest, links, needsReview } : {}),
      }
    }),
  )
}
export const alerts = query({
  args: scoped,
  handler: async (ctx, { organizationId: org }) => {
    const actor = await requireActiveOrg(ctx)
    if (actor.organizationId !== org) throw Error("A empresa ativa mudou.")
    const alerts: Array<{
      productId: Product["_id"]
      sku: string
      quantity: number
      kind: "purchase" | "transfer"
    }> = []
    if (!hasOrgPermission(actor.role, "stock:manage")) return alerts
    const s = await seller(ctx, org)
    if (!s) return alerts
    for (const p of await forecast(ctx, org, s, isAdmin(actor.role))) {
      const base = { productId: p.productId, sku: [p.sku, p.variation].filter(Boolean).join(" ") }
      if (p.transferQty) alerts.push({ ...base, quantity: p.transferQty, kind: "transfer" })
      if (p.buy && isAdmin(actor.role)) alerts.push({ ...base, quantity: p.buy, kind: "purchase" })
    }
    return alerts
  },
})
export const dashboard = query({
  args: scoped,
  handler: async (ctx, { organizationId: org }) => {
    const actor = await access(ctx, org)
    const { account, conflict: accountConflict } = await fullAccount(ctx, { organizationId: org })
    const sellerId = account?.mlUserId ?? ""
    const admin = isAdmin(actor.role)
    const rows = await ctx.db
      .query("fullRemittances")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", org))
      .order("desc")
      .take(101)
    const shipments = await Promise.all(
      rows.slice(0, 100).map(async (r) => {
        const task = r.taskId ? await ctx.db.get(r.taskId) : null
        const issue = r.issueId ? await ctx.db.get(r.issueId) : null
        return {
          ...r,
          createdBy: admin ? r.createdBy : undefined,
          updatedBy: admin ? r.updatedBy : undefined,
          requestId: undefined,
          approval: task?.organizationId === org ? task.status : null,
          reason: task?.organizationId === org ? task.reason : null,
          issue: issue?.organizationId === org && issue.status !== "closed",
          hasInvoice: !!r.invoice,
          invoice: admin ? r.invoice : undefined,
        }
      }),
    )
    const cfg = await syncConfig(ctx, org)
    const recent = admin
      ? await ctx.db
          .query("fullOrderLines")
          .withIndex("by_organizationId_and_sellerId_and_observed", (q) =>
            q.eq("organizationId", org).eq("sellerId", sellerId),
          )
          .order("desc")
          .take(50)
      : []
    const failed = admin
      ? await ctx.db
          .query("fullInbox")
          .withIndex("by_organizationId_and_sellerId_and_attempts", (q) =>
            q.eq("organizationId", org).eq("sellerId", sellerId).gte("attempts", 5),
          )
          .take(25)
      : []
    const products = await forecast(ctx, org, sellerId, admin)
    return {
      admin,
      sellerId,
      accountConflict,
      shipments,
      more: rows.length > 100,
      products,
      recent,
      failed,
      cfg: admin ? cfg : null,
    }
  },
})
export const history = query({
  args: { ...scoped, id: v.id("fullRemittances") },
  handler: async (ctx, a) => {
    const who = await access(ctx, a.organizationId)
    const r = await required(ctx, a.organizationId, a.id)
    const events = await ctx.db
      .query("fullHistory")
      .withIndex("by_shipmentId", (q) => q.eq("shipmentId", a.id))
      .order("desc")
      .take(100)
    const operations = r.inboundId
      ? await ctx.db
          .query("fullOperations")
          .withIndex("by_organizationId_and_sellerId_and_inboundId", (q) =>
            q
              .eq("organizationId", a.organizationId)
              .eq("sellerId", r.sellerId)
              .eq("inboundId", r.inboundId!),
          )
          .take(100)
      : []
    return {
      events: isAdmin(who.role)
        ? events
        : events.map((e) => ({ ...e, actor: undefined, evidence: undefined })),
      operations,
    }
  },
})
export const reconcileFull = mutation({
  args: {
    ...scoped,
    productId: v.id("supplyInventory"),
    version: v.number(),
    available: v.number(),
    unavailable: v.number(),
  },
  handler: async (ctx, a) => {
    const org = a.organizationId
    const admin = await access(ctx, org, true)
    const p = await product(ctx, org, a.productId)
    if (p.version !== a.version || p.transit || !count(a.available, 0) || !count(a.unavailable, 0))
      throw Error("Finalize as remessas em trânsito e atualize o saldo.")
    const sellerId = await seller(ctx, org)
    const links = await ctx.db
      .query("fullLinks")
      .withIndex("by_productId", (q) => q.eq("productId", p._id))
      .take(101)
    if (!sellerId || links.length > 100 || !links.length) throw Error("Confira os vínculos.")
    const seen = new Map<string, [number, number]>()
    for (const l of links) {
      if (
        l.organizationId !== org ||
        l.sellerId !== sellerId ||
        l.issue ||
        !l.verifiedAt ||
        !l.checkedAt ||
        l.checkedAt <= p.updatedAt ||
        Date.now() - l.checkedAt >= 3600000
      )
        throw Error("Sincronize o estoque Full novamente.")
      if (!l.inventoryId) continue
      const previous = seen.get(l.inventoryId)
      if (
        l.available === undefined ||
        l.unavailable === undefined ||
        (previous && (previous[0] !== l.available || previous[1] !== l.unavailable))
      )
        throw Error("Saldos oficiais incompletos ou conflitantes.")
      seen.set(l.inventoryId, [l.available, l.unavailable])
    }
    const values = [...seen.values()]
    if (
      !seen.size ||
      a.available !== values.reduce((n, l) => n + l[0], 0) ||
      a.unavailable !== values.reduce((n, l) => n + l[1], 0)
    )
      throw Error("Os totais não coincidem com a última consulta do Full.")
    await ctx.db.patch(p._id, {
      full: a.available,
      fullBlocked: a.unavailable,
      updatedAt: Date.now(),
      version: p.version + 1,
    })
    await recordSupplyMovement(ctx, {
      organizationId: org,
      actor: admin.authUserId,
      productId: p._id,
      before: p.quantity,
      after: p.quantity,
      reason:
        "Conferência ML · disponível " +
        p.full +
        " → " +
        a.available +
        " · bloqueado " +
        p.fullBlocked +
        " → " +
        a.unavailable,
      kind: "full",
    })
  },
})
