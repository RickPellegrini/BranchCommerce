import { paginationOptsValidator } from "convex/server"
import { v, type Infer } from "convex/values"
import { internal } from "./_generated/api"
import {
  internalMutation,
  mutation,
  query,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server"
import type { Doc, Id } from "./_generated/dataModel"
import { requireActiveOrg, hasOrgPermission, type ActiveOrg } from "./tenant"
import { bindFile, openTask, closeTask } from "./ops"
import { registerPurchase } from "./cardsCore"
import { paymentMethod } from "./supplySchema"
import { fullAccount } from "./fullAccount"
import { isOnlyFileReference } from "./privateFiles"
import { maxOpsBytes } from "../lib/administrativo/ops-files"

type Ctx = QueryCtx | MutationCtx
type Product = Doc<"supplyInventory">
type Purchase = Doc<"supplyOrders">
type OrgId = Id<"organizations">
const orgArg = { organizationId: v.id("organizations") }
const writeArg = { ...orgArg, requestId: v.string() }
const optional = v.optional(v.string())
const file = v.optional(v.id("opsFiles"))
const maxLines = 30
const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" })
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
function number(value: number, min = 0, max = 1000000) {
  check(
    Number.isSafeInteger(value) && value >= min && value <= max,
    "Confira as quantidades e os valores.",
  )
  return value
}
function money(value: number) {
  return number(value, 0, 10000000000)
}
function label(value: string | undefined, max = 120, required = false) {
  const clean = (value ?? "").trim()
  check(
    (!required || clean) &&
      clean.length <= max &&
      !Array.from(clean).some((c) => c.charCodeAt(0) < 32),
    "Revise os textos obrigatórios e o tamanho dos campos.",
  )
  return clean
}
function date(value: string, allowFuture = false) {
  check(
    /^20\d\d-\d\d-\d\d$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value &&
      (allowFuture || value <= day.format(new Date())),
    "Data inválida.",
  )
  return value
}
function scoped<T extends { organizationId: OrgId }>(
  org: Pick<ActiveOrg, "organizationId">,
  row: T | null,
): T {
  check(row?.organizationId === org.organizationId, "Registro indisponível nesta empresa.")
  return row
}
const admin = (o: ActiveOrg) => o.role === "owner" || o.role === "admin"
const stock = (o: ActiveOrg) => hasOrgPermission(o.role, "stock:manage")
const finance = (o: ActiveOrg) => hasOrgPermission(o.role, "finance:manage")
const purchasing = (o: ActiveOrg) => hasOrgPermission(o.role, "purchases:manage")
async function access(ctx: Ctx, organizationId: OrgId, permit: (o: ActiveOrg) => boolean) {
  const o = await requireActiveOrg(ctx)
  check(o.organizationId === organizationId && permit(o), "Função ou empresa sem acesso.")
  return o
}
const actor = (o: CostActor) => ({ organizationId: o.organizationId, actor: o.authUserId })
async function once(
  ctx: MutationCtx,
  org: ActiveOrg,
  args: { requestId: string },
  action: string,
  write: () => Promise<string>,
) {
  const requestId = label(args.requestId, 100, true)
  const payload = JSON.stringify([action, args])
  check(payload.length < 30000, "Divida a solicitação em lotes menores.")
  const old = await ctx.db
    .query("supplyRequests")
    .withIndex("by_organizationId_and_actor_and_requestId", (q) =>
      q
        .eq("organizationId", org.organizationId)
        .eq("actor", org.authUserId)
        .eq("requestId", requestId),
    )
    .unique()
  if (old) {
    check(old.payload === payload, "Esta operação já foi enviada com outros dados.")
    return old.result
  }
  const result = await write()
  await ctx.db.insert("supplyRequests", { ...actor(org), requestId, payload, result })
  return result
}

export async function storeReserved(ctx: Ctx, p: Product): Promise<number> {
  if (!p.legacyId) return 0
  const rows = await ctx.db
    .query("storeInventoryReservations")
    .withIndex("by_organization_stock_product_status", (q) =>
      q
        .eq("organizationId", p.organizationId)
        .eq("stockProductId", p.legacyId!)
        .eq("status", "active"),
    )
    .take(201)
  check(rows.length <= 200, "Confira o volume de reservas da loja.")
  return rows.reduce((n, row) => n + (row.expiresAt > Date.now() ? row.quantity : 0), 0)
}
export async function recordSupplyMovement(
  ctx: MutationCtx,
  data: {
    organizationId: OrgId
    productId: Id<"supplyInventory">
    actor: string
    before: number
    after: number
    reason: string
    kind: "ml" | "full" | "store"
  },
) {
  const product = await ctx.db.get(data.productId)
  check(product?.organizationId === data.organizationId, "Confira a empresa do produto.")
  return ctx.db.insert("supplyMovements", {
    ...data,
    version: product.version,
    costBefore: product.unitCost,
  })
}
export const supplier = mutation({
  args: {
    ...writeArg,
    id: v.optional(v.id("supplySuppliers")),
    name: v.string(),
    registration: optional,
    contact: optional,
    terms: optional,
    channel: optional,
    leadDays: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const org = await access(ctx, args.organizationId, purchasing)
    return once(ctx, org, args, "supplier", async () => {
      const registration =
        label(args.registration, 22)
          .replace(/[.\s/-]/g, "")
          .toUpperCase() || undefined
      if (registration) {
        check(/^[A-Z0-9]{12}\d{2}$/.test(registration), "Confira os 14 caracteres do CNPJ.")
        const other = await ctx.db
          .query("supplySuppliers")
          .withIndex("by_organizationId_and_registration", (q) =>
            q.eq("organizationId", org.organizationId).eq("registration", registration),
          )
          .unique()
        check(!other || other._id === args.id, "Este CNPJ já está cadastrado.")
      }
      const fields = {
        name: label(args.name, 140, true),
        registration,
        contact: label(args.contact, 160),
        terms: label(args.terms, 160),
        channel: label(args.channel, 90),
        leadDays: args.leadDays === undefined ? undefined : number(args.leadDays, 0, 730),
        updatedAt: Date.now(),
      }
      if (args.id) {
        const row = scoped(org, await ctx.db.get(args.id))
        check(
          admin(org) || row.actor === org.authUserId,
          "Só o autor ou a administração pode editar este cadastro.",
        )
        check(
          !row.registration || row.registration === registration || admin(org),
          "Peça ao administrador para alterar o CNPJ.",
        )
        await ctx.db.patch(row._id, fields)
        return row._id
      }
      return ctx.db.insert("supplySuppliers", { ...actor(org), ...fields })
    })
  },
})
async function findSku(ctx: Ctx, o: ActiveOrg, sku: string, variation: string) {
  return ctx.db
    .query("supplyInventory")
    .withIndex("by_organizationId_and_sku_and_variation", (q) =>
      q.eq("organizationId", o.organizationId).eq("sku", sku).eq("variation", variation),
    )
    .unique()
}
async function unlisted(ctx: Ctx, id: Id<"stockProducts">) {
  const shop = await ctx.db
    .query("storeProducts")
    .withIndex("by_stock_product", (q) => q.eq("stockProductId", id))
    .first()
  const reserved = await ctx.db
    .query("storeInventoryReservations")
    .withIndex("by_stock_product_status", (q) => q.eq("stockProductId", id).eq("status", "active"))
    .first()
  check(
    !shop && !reserved,
    "Produto da loja própria. Concilie e separe esse saldo antes de migrar.",
  )
}
export const legacy = query({
  args: orgArg,
  handler: async (ctx, { organizationId }) => {
    const org = await access(ctx, organizationId, admin)
    const rows = await ctx.db
      .query("stockProducts")
      .withIndex("by_organization", (q) => q.eq("organizationId", org.organizationId))
      .take(301)
    const migrated = await ctx.db
      .query("supplyInventory")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .take(1000)
    const before = new Set(migrated.map((x) => x.legacyId))
    return rows
      .filter((p) => p.stockSource !== "ml_full" && !before.has(p._id))
      .map(({ _id, name, sku, quantity }) => ({ _id, name, sku, quantity }))
  },
})
export const product = mutation({
  args: {
    ...writeArg,
    sku: v.string(),
    name: v.string(),
    variation: optional,
    barcode: optional,
    boxSize: v.optional(v.number()),
    coverageDays: v.optional(v.number()),
    legacyId: v.optional(v.id("stockProducts")),
    count: v.optional(v.number()),
    openingCount: v.optional(v.number()),
    unitCents: v.optional(v.number()),
    fileId: file,
  },
  handler: async (ctx, args) => {
    const org = await access(ctx, args.organizationId, (o) => stock(o) || purchasing(o))
    return once(ctx, org, args, "product", async () => {
      const { organizationId } = org
      check(
        admin(org) || args.coverageDays === undefined || args.coverageDays === 60,
        "Apenas a administração altera a meta.",
      )
      const sku = label(args.sku, 90, true).toUpperCase()
      const variation = label(args.variation, 80).toUpperCase()
      check(!(await findSku(ctx, org, sku, variation)), "Este SKU e esta variação já existem.")
      let quantity = 0,
        unitCost: number | undefined
      const store = await ctx.db
        .query("storeProducts")
        .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
        .take(1001)
      check(store.length <= 1000, "Concilie o catálogo da loja antes de migrar.")
      for (const listing of store) {
        const linked = await ctx.db.get(listing.stockProductId)
        check(
          linked?.sku.trim().toUpperCase() !== sku,
          "Este SKU tem saldo na loja própria. Separe o saldo antes de cadastrar.",
        )
      }
      const old = await ctx.db
        .query("stockProducts")
        .withIndex("by_organization_sku", (q) =>
          q.eq("organizationId", organizationId).eq("sku", sku),
        )
        .take(100)
      for (const row of old) await unlisted(ctx, row._id)
      if (args.legacyId) {
        check(
          admin(org) && args.fileId && args.count !== undefined,
          "A migração exige confirmação do administrador e prova.",
        )
        const row = scoped(org, await ctx.db.get(args.legacyId))
        check(
          row.stockSource !== "ml_full" &&
            row.sku.trim().toUpperCase() === sku &&
            row.quantity === args.count,
          "Confira o SKU e o saldo legado antes de importar.",
        )
        check(
          !(await ctx.db
            .query("supplyInventory")
            .withIndex("by_legacyId", (q) => q.eq("legacyId", row._id))
            .unique()),
          "Saldo já importado.",
        )
        await unlisted(ctx, row._id)
        quantity = number(args.count)
        unitCost = row.unitCost > 0 && Number.isFinite(row.unitCost) ? row.unitCost : undefined
      }
      // count pins the original record. A verified count is the new balance, never a delta.
      if (args.openingCount !== undefined) {
        check(
          admin(org) && args.fileId,
          "O saldo inicial exige administrador e prova da conferência.",
        )
        quantity = number(args.openingCount)
      }
      if (args.unitCents !== undefined) {
        check(admin(org), "Somente a administração define o custo inicial.")
        unitCost = money(args.unitCents) / 100
      }
      const id = await ctx.db.insert("supplyInventory", {
        organizationId,
        name: label(args.name, 160, true),
        sku,
        variation,
        barcode: label(args.barcode, 90),
        boxSize: args.boxSize === undefined ? undefined : number(args.boxSize, 1),
        coverageDays: number(args.coverageDays ?? 60, 1, 730),
        quantity,
        unitCost,
        pendingCost: quantity > 0 && unitCost === undefined,
        reserved: 0,
        blocked: 0,
        transit: 0,
        full: 0,
        fullBlocked: 0,
        version: 1,
        updatedAt: Date.now(),
        legacyId: args.legacyId,
      })
      if ((args.legacyId || args.openingCount !== undefined) && args.fileId) {
        await attach(ctx, org, args.fileId, "evidence", id)
        await ctx.db.insert("supplyMovements", {
          ...actor(org),
          productId: id,
          kind: "opening",
          before: 0,
          after: quantity,
          reason:
            args.legacyId && args.count !== quantity
              ? `Saldo de abertura conferido: ${quantity} un. Saldo antigo: ${args.count} un.`
              : "Saldo de abertura conferido",
          fileId: args.fileId,
          version: 1,
        })
      }
      return id
    })
  },
})
export const configureProduct = mutation({
  args: {
    ...orgArg,
    productId: v.id("supplyInventory"),
    boxSize: v.optional(v.number()),
    barcode: optional,
    coverageDays: v.number(),
    version: v.number(),
    unitCents: v.optional(v.number()),
    photoId: file,
    photoReference: v.optional(v.boolean()),
    confirmPhoto: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const org = await access(ctx, args.organizationId, admin)
    const p = scoped(org, await ctx.db.get(args.productId))
    check(p.version === args.version, "Saldo alterado. Atualize a conferência.")
    if (args.photoId) {
      if (!args.confirmPhoto) {
        const linked = await ctx.db
          .query("fullLinks")
          .withIndex("by_productId", (q) => q.eq("productId", p._id))
          .first()
        check(!p.photoId && !linked, "Confirme a troca da foto deste produto.")
      }
      await bindProductPhoto(ctx, org, p._id, args.photoId)
    }
    const patch = {
      ...(args.photoId
        ? { photoId: args.photoId, photoReference: args.photoReference ?? false }
        : {}),
      boxSize: args.boxSize === undefined ? undefined : number(args.boxSize, 1),
      barcode: label(args.barcode, 90),
      coverageDays: number(args.coverageDays, 1, 730),
      version: p.version + 1,
      updatedAt: Date.now(),
    }
    if (args.unitCents !== undefined) {
      check(p.unitCost === undefined, "O custo inicial já foi informado.")
      const cost = money(args.unitCents) / 100
      if (p.pendingFrom !== undefined) {
        const first = await ctx.db
          .query("supplyMovements")
          .withIndex("by_productId", (q) =>
            q.eq("productId", p._id).eq("_creationTime", p.pendingFrom!),
          )
          .first()
        check(first?.base, "Aprove o preço da primeira compra.")
      }
      await ctx.db.patch(p._id, { ...patch, unitCost: cost, pendingCost: false })
      if (p.pendingFrom !== undefined) await updateCost(ctx, org, p._id, p.pendingFrom)
      else await publishCost(ctx, org, p, cost)
    } else await ctx.db.patch(p._id, patch)
  },
})

async function bindProductPhoto(
  ctx: MutationCtx,
  org: ActiveOrg,
  productId: Product["_id"],
  photoId: Id<"opsFiles">,
) {
  await bindFile(ctx, org, photoId, productId, undefined, "evidence")
  const f = scoped(org, await ctx.db.get(photoId))
  // The upload endpoint records the MIME after checking the file signature.
  // Storage metadata may omit it, but a conflicting MIME must never be accepted.
  const meta = await ctx.db.system.get("_storage", f.storageId)
  const mime = f.contentType ?? meta?.contentType
  check(
    meta &&
      meta.size === f.size &&
      meta.size > 0 &&
      meta.size <= maxOpsBytes &&
      (!meta.contentType || meta.contentType === mime) &&
      ((mime === "image/jpeg" && /\.jpe?g$/i.test(f.name)) ||
        (mime === "image/png" && /\.png$/i.test(f.name)) ||
        (mime === "image/webp" && /\.webp$/i.test(f.name))) &&
      (await isOnlyFileReference(ctx, f.storageId, photoId)),
    "Envie uma foto do produto em PNG, JPEG ou WebP de até 4 MB.",
  )
  await ctx.db.patch(photoId, { photoProductId: productId })
}

async function attach(
  ctx: MutationCtx,
  org: ActiveOrg,
  id: Id<"opsFiles">,
  kind: "invoice" | "evidence" | "commercial",
  ref: string,
  reader?: string,
) {
  const f = scoped(org, await ctx.db.get(id))
  check(
    kind === "commercial" ? f.kind === "boleto" || f.kind === "proof" : f.kind === kind,
    "Tipo de arquivo incompatível.",
  )
  await bindFile(ctx, org, id, ref, reader)
}
export const count = mutation({
  args: {
    ...writeArg,
    productId: v.id("supplyInventory"),
    version: v.number(),
    count: v.number(),
    boxes: v.boolean(),
    reason: v.string(),
    fileId: v.id("opsFiles"),
    corrects: v.optional(v.id("supplyMovements")),
  },
  handler: async (ctx, args) => {
    const org = await access(ctx, args.organizationId, stock)
    return once(ctx, org, args, "count", async () => {
      const p = scoped(org, await ctx.db.get(args.productId))
      check(
        p.version === args.version,
        "O saldo mudou. Compare com a contagem atual e confirme novamente.",
      )
      check(!args.boxes || p.boxSize, "Conversão de caixa não cadastrada.")
      const after = number(number(args.count) * (args.boxes ? p.boxSize! : 1))
      const reason = label(args.reason, 300, true)
      if (args.corrects) {
        const previous = scoped(org, await ctx.db.get(args.corrects))
        check(
          previous.productId === p._id && previous.kind === "adjustment",
          "Ajuste de origem inválido.",
        )
      }
      const movement = await ctx.db.insert("supplyMovements", {
        ...actor(org),
        productId: p._id,
        kind: "adjustment",
        before: p.quantity,
        after,
        reason,
        fileId: args.fileId,
        corrects: args.corrects,
        version: p.version + 1,
        costBefore: p.unitCost,
      })
      await attach(ctx, org, args.fileId, "evidence", movement)
      const reserved = p.reserved + (await storeReserved(ctx, p))
      await ctx.db.patch(p._id, {
        quantity: after,
        pendingCost:
          !!p.pendingFrom ||
          (after + p.transit + p.full + p.fullBlocked > 0 && p.unitCost === undefined),
        version: p.version + 1,
        updatedAt: Date.now(),
      })
      const settings = await ctx.db
        .query("opsSettings")
        .withIndex("by_org", (q) => q.eq("organizationId", org.organizationId))
        .unique()
      if (settings?.reviewAdjustments !== false || reserved > after) {
        await openTask(ctx, org, {
          kind: reserved > after ? "discrepancy" : "adjustment",
          area: "stock",
          ref: movement,
          title: `Contagem · ${p.sku} · ${p.quantity} → ${after}`,
          detail:
            reserved > after ? `Reservas de ${reserved} un. excedem o saldo. ${reason}` : reason,
          files: [args.fileId],
        })
      }
      return movement
    })
  },
})
const newLine = v.object({
  productId: v.id("supplyInventory"),
  quantity: v.number(),
  unitCents: v.optional(v.number()),
  code: optional,
  dueDate: optional,
})
const orderData = v.object({
  channel: optional,
  supplierId: v.optional(v.id("supplySuppliers")),
  number: optional,
  date: v.string(),
  freightCents: v.optional(v.number()),
  method: v.optional(paymentMethod),
  cardId: v.optional(v.id("paymentCards")),
  fileId: file,
  items: v.array(newLine),
})
async function newPurchase(
  ctx: MutationCtx,
  o: ActiveOrg,
  data: Infer<typeof orderData>,
  requestId: string,
) {
  const { organizationId } = o
  const supplier = data.supplierId ? scoped(o, await ctx.db.get(data.supplierId)) : null
  const channel = label(data.channel || supplier?.channel || supplier?.name, 140, true)
  const orderNumber = label(data.number, 90)
  const reference = JSON.stringify([
    supplier?._id ?? channel.toUpperCase(),
    orderNumber.toUpperCase() || requestId,
  ])
  const existing = await ctx.db
    .query("supplyOrders")
    .withIndex("by_organizationId_and_reference", (q) =>
      q.eq("organizationId", organizationId).eq("reference", reference),
    )
    .first()
  check(!existing, "Pedido já cadastrado. Localize-o em Recebimentos.")
  if (data.cardId) {
    const card = scoped(o, await ctx.db.get(data.cardId))
    check(!card.archived && data.method === "card", "Cartão indisponível.")
  }
  check(data.items.length > 0 && data.items.length <= maxLines, "Selecione de 1 a 30 itens.")
  if (!purchasing(o))
    check(
      data.items.every((i) => i.unitCents === undefined) &&
        data.freightCents === undefined &&
        !data.cardId &&
        !data.method &&
        !data.fileId &&
        !data.supplierId,
      "O estoque não pode informar valores.",
    )
  const purchaseId = await ctx.db.insert("supplyOrders", {
    ...actor(o),
    buyer: o.authUserId,
    supplierId: data.supplierId,
    channel,
    number: orderNumber,
    reference,
    date: date(data.date),
    freightCents: money(data.freightCents ?? 0),
    method: data.method ?? "unknown",
    cardId: data.cardId,
    fileId: data.fileId,
    status: "ordered",
    version: 1,
  })
  if (data.fileId) await attach(ctx, o, data.fileId, "commercial", purchaseId)
  const ids: Id<"supplyLines">[] = []
  for (const row of data.items) {
    const p = scoped(o, await ctx.db.get(row.productId))
    const code = label(row.code, 80).toUpperCase()
    if (code && supplier) {
      const id = supplier._id
      const old = await ctx.db
        .query("supplyCodes")
        .withIndex("by_organizationId_and_supplierId_and_code", (q) =>
          q.eq("organizationId", organizationId).eq("supplierId", id).eq("code", code),
        )
        .unique()
      check(!old || old.productId === p._id, "Código já vinculado a outro SKU deste fornecedor.")
      if (!old)
        await ctx.db.insert("supplyCodes", {
          organizationId,
          supplierId: id,
          code,
          productId: p._id,
        })
    }
    const quantity = number(row.quantity, 1)
    if (row.unitCents !== undefined) money(money(row.unitCents) * quantity)
    ids.push(
      await ctx.db.insert("supplyLines", {
        organizationId,
        purchaseId,
        productId: p._id,
        quantity,
        code,
        dueDate: row.dueDate ? date(row.dueDate, true) : undefined,
        received: 0,
        pending: quantity,
        damaged: 0,
        unitCents: row.unitCents,
      }),
    )
  }
  const financialTask = await openTask(ctx, o, {
    kind: "followup",
    area: "finance",
    ref: purchaseId,
    title: "Conferir compra · " + (orderNumber || channel),
    detail: "Validar valores, frete e forma de pagamento.",
  })
  await ctx.db.patch(purchaseId, { financialTask })
  return { purchaseId, ids }
}
export const purchase = mutation({
  args: { ...writeArg, data: orderData },
  handler: async (ctx, args) => {
    const org = await access(ctx, args.organizationId, purchasing)
    return once(
      ctx,
      org,
      args,
      "purchase",
      async () => (await newPurchase(ctx, org, args.data, args.requestId)).purchaseId,
    )
  },
})
async function lines(ctx: Ctx, p: Purchase) {
  const rows = await ctx.db
    .query("supplyLines")
    .withIndex("by_purchaseId", (q) => q.eq("purchaseId", p._id))
    .take(maxLines + 1)
  check(
    rows.length > 0 &&
      rows.length <= maxLines &&
      rows.every((row) => row.organizationId === p.organizationId),
    "Confira as linhas do pedido.",
  )
  return rows
}
export const progress = mutation({
  args: {
    ...writeArg,
    purchaseId: v.id("supplyOrders"),
    version: v.number(),
    cancelReason: optional,
  },
  handler: async (ctx, args) => {
    const o = await access(ctx, args.organizationId, purchasing)
    return once(ctx, o, args, "progress", async () => {
      const purchase = scoped(o, await ctx.db.get(args.purchaseId))
      check(
        (admin(o) || o.authUserId === purchase.buyer) && purchase.version === args.version,
        "Confira o pedido e sua versão.",
      )
      const canceledReason = label(args.cancelReason, 300)
      if (canceledReason) {
        check(
          purchase.status !== "received" && purchase.status !== "closed",
          "Pedido já encerrado.",
        )
        check(
          admin(o) || !purchase.confirmedBy,
          "Valor já validado. Encaminhe o cancelamento ao administrador.",
        )
        for (const row of await lines(ctx, purchase)) await ctx.db.patch(row._id, { pending: 0 })
        const received = (await lines(ctx, purchase)).some((r) => r.received + r.damaged > 0)
        if (!purchase.confirmedBy && !received && purchase.financialTask)
          await closeTask(ctx, o, purchase.financialTask)
        if (purchase.confirmedBy)
          await openTask(ctx, o, {
            kind: "discrepancy",
            ref: "cancel-" + purchase._id,
            title: "Revisar acerto após cancelamento",
            detail: canceledReason,
            area: "finance",
          })
      } else check(purchase.status === "ordered", "Pedido já encaminhado.")
      await ctx.db.patch(purchase._id, {
        status: canceledReason ? "closed" : "in_transit",
        canceledReason,
        version: purchase.version + 1,
      })
      return purchase._id
    })
  },
})
// The freight shares telescope to the exact original amount, including the last cent.
export function allocateFreight(rows: { quantity: number; unitCents: number }[], freight: number) {
  const weights = rows.map((r) => money(number(r.quantity) * money(r.unitCents)))
  const sum = money(weights.reduce((a, b) => a + b, 0))
  money(sum + money(freight))
  const divisor = sum || rows.reduce((s, r) => s + r.quantity, 0)
  check(divisor > 0, "Compra cancelada sem unidades recebidas.")
  let base = 0,
    allocated = 0
  return weights.map((x, i) => {
    base += sum ? x : rows[i].quantity
    const cumulative = Math.round((base / divisor) * freight)
    const share = cumulative - allocated
    allocated = cumulative
    return share
  })
}
const physical = (p: Product) => p.quantity + p.full + p.transit + p.fullBlocked
type CostActor = Pick<ActiveOrg, "organizationId" | "authUserId">
type ReceiptMovement = Doc<"supplyMovements">
const replayBatch = 16

// pendingFrom points to the first unpriced receipt. unitCost is the running average
// immediately before that checkpoint. Only receipts affect this average, and each
// movement carries the physical base at its own timestamp, including sales in between.
async function updateCost(
  ctx: MutationCtx,
  o: CostActor,
  productId: Product["_id"],
  since: number,
  limit = replayBatch,
) {
  const p = scoped(o, await ctx.db.get(productId))
  const start = p.pendingFrom ?? since
  const moves = await ctx.db
    .query("supplyMovements")
    .withIndex("by_productId_and_kind", (q) =>
      q.eq("productId", p._id).eq("kind", "receipt").gte("_creationTime", start),
    )
    .take(limit + 1)
  let cost = p.unitCost
  let pendingFrom: number | undefined
  for (const m of moves.slice(0, limit)) {
    if (m.after <= m.before) continue
    check(
      m.organizationId === o.organizationId && m.lineId && m.base !== undefined,
      "Confira o histórico de recebimentos do produto.",
    )
    const row = scoped(o, await ctx.db.get(m.lineId))
    check(row.productId === productId, "A linha recebida pertence a outro produto.")
    const versions = await ctx.db
      .query("supplyCostVersions")
      .withIndex("by_movementId", (q) => q.eq("movementId", m._id))
      .take(201)
    check(versions.length <= 200, "Confira os vínculos do recebimento.")
    if (
      row.allocatedFreight === undefined ||
      row.unitCents === undefined ||
      (cost === undefined && m.base > 0)
    ) {
      pendingFrom = m._creationTime
      if (!versions.length) await publishCost(ctx, o, p, undefined, m)
      break
    }
    const added = m.after - m.before
    const units = row.pending + row.received + row.damaged
    check(units > 0, "Confira a quantidade recebida.")
    cost =
      (m.base * (cost ?? 0) + (added * (row.unitCents + row.allocatedFreight / units)) / 100) /
      (m.base + added)
    // Keep the original instant and original listings, even after an unlink.
    // Receipts booked before pending versions existed are covered too.
    if (!versions.length) await publishCost(ctx, o, p, cost, m)
    for (const v of versions) {
      check(
        v.organizationId === o.organizationId && v.productId === p._id,
        "Confira o vínculo do custo com o recebimento.",
      )
      if (v.pending)
        await ctx.db.patch(v._id, { unitCost: cost, pending: false, actor: o.authUserId })
    }
  }
  if (pendingFrom === undefined && moves.length > limit) {
    pendingFrom = moves[limit]._creationTime
    await ctx.scheduler.runAfter(0, internal.supply.resumeCosts, {
      organizationId: o.organizationId,
      actor: o.authUserId,
      productId,
      start: pendingFrom,
    })
  }
  await ctx.db.patch(p._id, {
    unitCost: cost,
    pendingFrom,
    pendingCost: pendingFrom !== undefined,
    updatedAt: Date.now(),
  })
}

export const resumeCosts = internalMutation({
  args: { ...orgArg, actor: v.string(), productId: v.id("supplyInventory"), start: v.number() },
  handler: async (ctx, args) => {
    const product = await ctx.db.get(args.productId)
    if (product?.organizationId !== args.organizationId || product.pendingFrom !== args.start)
      return
    await updateCost(
      ctx,
      { organizationId: args.organizationId, authUserId: args.actor },
      args.productId,
      args.start,
    )
  },
})

async function publishCost(
  ctx: MutationCtx,
  o: CostActor,
  p: Product,
  unitCost: number | undefined,
  movement?: ReceiptMovement,
) {
  const links = await ctx.db
    .query("fullLinks")
    .withIndex("by_productId", (q) => q.eq("productId", p._id))
    .take(101)
  check(links.length <= 100, "Revise os vínculos do produto.")
  const visited = new Set<string>()
  for (const link of links) {
    const key = link.itemId + ":" + link.variationId
    if (link.organizationId !== o.organizationId || link.issue || visited.has(key)) continue
    if (movement && link._creationTime > movement._creationTime) continue
    visited.add(key)
    await syncLinkedCost(
      ctx,
      o,
      { ...p, unitCost, pendingCost: unitCost === undefined },
      link.itemId,
      link.variationId,
      false,
      movement,
    )
  }
}

export async function syncLinkedCost(
  ctx: MutationCtx,
  o: CostActor,
  p: Product,
  itemId: string,
  variationId: string,
  detached = false,
  movement?: ReceiptMovement,
) {
  const pending = !detached && !!p.pendingCost
  const movementId = movement?._id ?? (pending ? p.lastReceiptId : undefined)
  if (
    p.organizationId !== o.organizationId ||
    (!detached && (p.unitCost === undefined || pending) && !movementId)
  )
    return
  await ctx.db.insert("supplyCostVersions", {
    ...actor(o),
    productId: p._id,
    itemId,
    variationId: variationId || undefined,
    movementId,
    detached,
    pending,
    sku: p.sku,
    unitCost: p.unitCost ?? 0,
    effectiveAt: movement?._creationTime ?? Date.now(),
  })
}

export const pricePurchase = mutation({
  args: {
    ...writeArg,
    purchaseId: v.id("supplyOrders"),
    version: v.number(),
    prices: v.array(v.object({ lineId: v.id("supplyLines"), unitCents: v.number() })),
    freightCents: v.number(),
    method: paymentMethod,
    cardId: v.optional(v.id("paymentCards")),
    dueDate: optional,
    installments: v.optional(v.number()),
    paidCents: v.optional(v.number()),
    fileId: file,
  },
  handler: async (ctx, args) => {
    const o = await access(ctx, args.organizationId, finance)
    return once(ctx, o, args, "price", async () => {
      const p = scoped(o, await ctx.db.get(args.purchaseId))
      check(!p.confirmedBy && p.version === args.version, "A compra mudou ou já foi conferida.")
      const rows = await lines(ctx, p)
      check(rows.length === args.prices.length, "Valide todos os preços.")
      const values = rows.map((r) => {
        const price = args.prices.find((entry) => entry.lineId === r._id)
        check(price, "Preço ausente.")
        return {
          quantity: p.status === "closed" ? r.received + r.damaged : r.quantity,
          unitCents: money(price.unitCents),
        }
      })
      const shares = allocateFreight(values, args.freightCents)
      const amountCents = money(
        values.reduce((sum, v) => sum + v.quantity * v.unitCents, args.freightCents),
      )
      check(amountCents > 0, "O valor da compra deve ser positivo.")
      const starts = new Map<Product["_id"], number>()
      for (const [i, row] of rows.entries()) {
        await ctx.db.patch(row._id, { unitCents: values[i].unitCents, allocatedFreight: shares[i] })
        const first = await ctx.db
          .query("supplyMovements")
          .withIndex("by_lineId", (q) => q.eq("lineId", row._id))
          .first()
        if (first)
          starts.set(
            row.productId,
            Math.min(first._creationTime, starts.get(row.productId) ?? Infinity),
          )
      }
      const paidCents = money(args.paidCents ?? 0)
      check(
        paidCents === 0 || (args.method === "pending" && paidCents < amountCents),
        "A entrada deve ser menor que o total da compra a pagar.",
      )
      if (args.method === "card") check(args.cardId, "Selecione o cartão.")
      else check(!args.cardId, "Confira a forma de pagamento.")
      if (args.method === "pending") check(args.dueDate, "Informe o vencimento.")
      if (args.fileId) await attach(ctx, o, args.fileId, "commercial", p._id)
      const vendor = p.supplierId ? scoped(o, await ctx.db.get(p.supplierId)).name : p.channel
      const invoice = await ctx.db
        .query("supplyInvoices")
        .withIndex("by_purchaseId", (q) => q.eq("purchaseId", p._id))
        .first()
      const payment = {
        paidCents,
        method: args.method,
        cardId: args.cardId,
        amountCents,
        dueDate: args.dueDate ? date(args.dueDate, true) : undefined,
        installments: number(args.installments ?? 1, 1, 60),
        fileId: args.fileId ?? p.fileId ?? invoice?.fileId,
      }
      await registerPurchase(ctx, o, {
        ...payment,
        purchaseId: p._id,
        title: ("Compra · " + vendor + " " + p.number).slice(0, 100),
        supplier: vendor,
        date: p.date,
      })
      if (p.financialTask) await closeTask(ctx, o, p.financialTask)
      await ctx.db.patch(p._id, {
        ...payment,
        originalFile: p.fileId && p.fileId !== payment.fileId ? p.fileId : undefined,
        freightCents: args.freightCents,
        confirmedBy: o.authUserId,
        version: p.version + 1,
      })
      for (const [id, start] of starts) {
        const product = scoped(o, await ctx.db.get(id))
        if (product.pendingFrom !== undefined) {
          await updateCost(ctx, o, id, start, Math.max(1, Math.floor(replayBatch / starts.size)))
        }
      }
      return p._id
    })
  },
})
const receivedLine = v.object({
  lineId: v.optional(v.id("supplyLines")),
  good: v.number(),
  damaged: v.number(),
})
export const receive = mutation({
  args: {
    ...writeArg,
    direct: v.optional(orderData),
    purchaseId: v.optional(v.id("supplyOrders")),
    version: v.optional(v.number()),
    invoiceId: v.optional(v.id("supplyInvoices")),
    invoiceNumber: optional,
    invoiceKey: optional,
    series: optional,
    fileId: file,
    evidence: file,
    note: optional,
    date: v.string(),
    items: v.array(receivedLine),
  },
  handler: async (ctx, args) => {
    const o = await access(ctx, args.organizationId, stock)
    return once(ctx, o, args, "receive", async () => {
      check(!args.direct !== !args.purchaseId, "Informe pedido ou recebimento direto.")
      check(args.items.length > 0 && args.items.length <= maxLines, "Confira as linhas da nota.")
      const created = args.direct ? await newPurchase(ctx, o, args.direct, args.requestId) : null
      const p = scoped(o, await ctx.db.get(created?.purchaseId ?? args.purchaseId!))
      check(
        (created ? created.ids.length === args.items.length : p.version === args.version) &&
          p.status !== "received" &&
          p.status !== "closed",
        "Entrega já recebida ou pedido atualizado. Confira o saldo pendente.",
      )
      check(date(args.date) >= p.date, "A chegada não pode anteceder a compra.")
      const rows = await lines(ctx, p)
      const seen = new Set<string>()
      const entries = args.items.map((x, i) => {
        const lineId = created?.ids[i] ?? x.lineId
        check(
          lineId && !seen.has(lineId),
          "Cada item do pedido deve ser conferido uma vez por entrega.",
        )
        seen.add(lineId)
        const row = rows.find((r) => r._id === lineId)
        const total = number(x.good) + number(x.damaged)
        check(
          row && total > 0 && row.pending >= total,
          "Quantidade superior ao saldo pendente ou item de outro pedido.",
        )
        return { lineId, good: x.good, damaged: x.damaged }
      })
      let invoiceId = args.invoiceId
      if (invoiceId) {
        const invoice = scoped(o, await ctx.db.get(invoiceId))
        check(
          invoice.purchaseId === p._id && !args.fileId && !args.invoiceNumber && !args.invoiceKey,
          "Nota de outro pedido ou documento repetido.",
        )
      } else {
        check(args.fileId, "Anexe foto ou PDF da nota.")
        const key = label(args.invoiceKey, 65).replace(/\s/g, "")
        check(!key || /^\d{44}$/.test(key), "A chave da NF-e deve ter 44 dígitos.")
        const invoiceNumber = label(args.invoiceNumber, 60, true)
        const series = label(args.series, 20)
        const document = JSON.stringify([
          p.supplierId ?? p.channel.toUpperCase(),
          series.toUpperCase(),
          invoiceNumber.toUpperCase(),
        ])
        const reference = key || document
        const sameDocument = await ctx.db
          .query("supplyInvoices")
          .withIndex("by_organizationId_and_document", (q) =>
            q.eq("organizationId", o.organizationId).eq("document", document),
          )
          .first()
        const existing = await ctx.db
          .query("supplyInvoices")
          .withIndex("by_organizationId_and_reference", (q) =>
            q.eq("organizationId", o.organizationId).eq("reference", reference),
          )
          .first()
        check(
          !existing && !sameDocument,
          "Nota já registrada. Para outra entrega da mesma nota, abra o pedido e selecione a nota existente.",
        )
        invoiceId = await ctx.db.insert("supplyInvoices", {
          ...actor(o),
          purchaseId: p._id,
          number: invoiceNumber,
          series,
          key,
          document,
          reference,
          fileId: args.fileId,
        })
        await attach(ctx, o, args.fileId, "invoice", invoiceId, p.buyer)
      }
      const note = label(args.note, 300)
      const remaining =
        rows.reduce((n, r) => n + r.pending, 0) -
        entries.reduce((n, r) => n + r.good + r.damaged, 0)
      const damaged = entries.reduce((n, r) => n + r.damaged, 0)
      const discrepancy = !!(remaining || damaged || note)
      const receiptId = await ctx.db.insert("supplyReceipts", {
        ...actor(o),
        purchaseId: p._id,
        invoiceId,
        lines: entries,
        date: args.date,
        evidence: args.evidence,
        note,
        discrepancy,
      })
      if (args.evidence) await attach(ctx, o, args.evidence, "evidence", receiptId)
      for (const entry of entries) {
        const row = rows.find((r) => r._id === entry.lineId)!
        const product = scoped(o, await ctx.db.get(row.productId))
        const after = number(product.quantity + entry.good, 0, 100000000)
        await ctx.db.patch(row._id, {
          pending: row.pending - entry.good - entry.damaged,
          received: row.received + entry.good,
          damaged: row.damaged + entry.damaged,
        })
        const movement = await ctx.db.insert("supplyMovements", {
          ...actor(o),
          productId: product._id,
          kind: "receipt",
          before: product.quantity,
          after,
          base: physical(product),
          costBefore: product.unitCost,
          reason: "Recebimento · " + entry.good + " boas · " + entry.damaged + " avariadas",
          receiptId,
          lineId: row._id,
          version: product.version + 1,
        })
        await ctx.db.patch(product._id, {
          quantity: after,
          blocked: product.blocked + entry.damaged,
          ...(entry.good ? { lastReceiptId: movement } : {}),
          version: product.version + 1,
          updatedAt: Date.now(),
        })
        if (entry.good > 0) {
          const received = scoped(o, await ctx.db.get(movement))
          if (product.pendingFrom !== undefined)
            await publishCost(ctx, o, product, undefined, received)
          else await updateCost(ctx, o, product._id, received._creationTime)
        }
      }
      await ctx.db.patch(p._id, {
        version: p.version + 1,
        status: remaining ? "partial" : "received",
      })
      if (discrepancy)
        await openTask(ctx, o, {
          kind: "discrepancy",
          area: "purchases",
          ref: receiptId,
          title: ("Conferir entrega · " + (p.number || p.channel)).slice(0, 120),
          detail: `${remaining} pendentes · ${damaged} avariadas. ${note}`,
          files: args.evidence ? [args.evidence] : undefined,
          assignee: p.buyer,
        })
      return receiptId
    })
  },
})
const incomingLineLimit = 100
async function incomingByProduct(ctx: QueryCtx, organizationId: OrgId) {
  const limit = 5000
  const lines = await ctx.db
    .query("supplyLines")
    .withIndex("by_organizationId_and_pending", (q) =>
      q.eq("organizationId", organizationId).gt("pending", 0),
    )
    .take(limit + 1)
  // A partial batch cannot establish even which products have no incoming units.
  // Fall back to the bounded product index without mixing in partial totals.
  if (lines.length > limit) return null
  const totals = new Map<Product["_id"], { count: number; units: number }>()
  for (const { productId, pending } of lines) {
    const total = totals.get(productId) ?? { count: 0, units: 0 }
    total.count++
    total.units += pending
    totals.set(productId, total)
  }
  return totals
}
export const inventory = query({
  args: orgArg,
  handler: async (ctx, { organizationId }) => {
    const o = await access(ctx, organizationId, (x) => stock(x) || finance(x) || purchasing(x))
    const list = await ctx.db
      .query("supplyInventory")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .take(501)
    const canViewStock = stock(o)
    const sellerId =
      canViewStock && list.length
        ? (await fullAccount(ctx, { organizationId })).account?.mlUserId
        : undefined
    const links = sellerId
      ? await ctx.db
          .query("fullLinks")
          .withIndex("by_organizationId_and_sellerId", (q) =>
            q.eq("organizationId", organizationId).eq("sellerId", sellerId),
          )
          .take(1001)
      : []
    type Listing = Pick<
      Doc<"fullLinks">,
      "itemId" | "variationId" | "permalink" | "thumbnail" | "issue"
    >
    const byProduct = new Map<Product["_id"], Listing[]>()
    for (const { productId, itemId, variationId, thumbnail, permalink, issue } of links.slice(
      0,
      1000,
    )) {
      const matches = byProduct.get(productId) ?? []
      matches.push({ itemId, variationId, thumbnail, permalink, issue })
      byProduct.set(productId, matches)
    }
    const totals =
      canViewStock && list.length ? await incomingByProduct(ctx, organizationId) : undefined
    const products = await Promise.all(
      list.slice(0, 500).map(async (p) => {
        const reserved = canViewStock ? p.reserved + (await storeReserved(ctx, p)) : null
        let total = totals?.get(p._id)
        if (totals === null) {
          const lines = await ctx.db
            .query("supplyLines")
            .withIndex("by_productId_and_pending", (q) => q.eq("productId", p._id).gt("pending", 0))
            .take(incomingLineLimit + 1)
          total = {
            count: lines.length,
            units: lines.reduce(
              (n, r) => n + (r.organizationId === organizationId ? r.pending : 0),
              0,
            ),
          }
        }
        return {
          _id: p._id,
          name: p.name,
          sku: p.sku,
          variation: p.variation,
          photoId: canViewStock ? p.photoId : undefined,
          photoReference: canViewStock ? p.photoReference : undefined,
          barcode: p.barcode,
          boxSize: p.boxSize,
          version: p.version,
          updatedAt: p.updatedAt,
          quantity: canViewStock ? p.quantity : null,
          reserved,
          blocked: canViewStock ? p.blocked : null,
          full: canViewStock ? p.full : null,
          transit: canViewStock ? p.transit : null,
          fullBlocked: canViewStock ? p.fullBlocked : null,
          coverageDays: canViewStock ? p.coverageDays : null,
          incoming: total && total.count > incomingLineLimit ? null : (total?.units ?? 0),
          unitCost: finance(o) ? p.unitCost : undefined,
          pendingCost: finance(o) ? p.pendingCost : undefined,
          listings: byProduct.get(p._id),
        }
      }),
    )
    return {
      admin: admin(o),
      stock: canViewStock,
      finance: finance(o),
      purchasing: purchasing(o),
      products,
      truncated: list.length > 500 || links.length > 1000,
    }
  },
})
export const movements = query({
  args: { ...orgArg, productId: v.id("supplyInventory") },
  handler: async (ctx, args) => {
    const o = await access(ctx, args.organizationId, stock)
    const p = scoped(o, await ctx.db.get(args.productId))
    const moves = await ctx.db
      .query("supplyMovements")
      .withIndex("by_productId", (q) => q.eq("productId", p._id))
      .order("desc")
      .take(100)
    return moves
      .filter((m) => m.organizationId === o.organizationId)
      .map((m) => ({
        _id: m._id,
        at: m._creationTime,
        before: m.before,
        after: m.after,
        kind: m.kind,
        reason: m.reason,
        corrects: m.corrects,
        fileId: admin(o) ? m.fileId : undefined,
        costBefore: admin(o) ? m.costBefore : undefined,
        author: admin(o) ? m.actor : undefined,
      }))
  },
})
export const suppliers = query({
  args: orgArg,
  handler: async (ctx, { organizationId }) => {
    const o = await access(ctx, organizationId, (x) => purchasing(x) || finance(x))
    const rows = await ctx.db
      .query("supplySuppliers")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .order("desc")
      .take(301)
    const codes = await ctx.db
      .query("supplyCodes")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .order("desc")
      .take(500)
    return {
      codes: codes.map(({ supplierId, code, productId }) => ({ supplierId, code, productId })),
      truncated: rows.length > 300,
      rows: rows
        .slice(0, 300)
        .map(({ _id, name, channel, contact, terms, registration, leadDays, actor }) => ({
          _id,
          name,
          channel,
          contact,
          terms,
          registration,
          leadDays,
          editable: admin(o) || (purchasing(o) && actor === o.authUserId),
        })),
    }
  },
})
export const orders = query({
  args: { ...orgArg, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { organizationId, paginationOpts }) => {
    const o = await access(ctx, organizationId, (x) => stock(x) || finance(x) || purchasing(x))
    const readPrice = finance(o) || purchasing(o)
    const own = o.role === "purchasing"
    check(
      paginationOpts.numItems > 0 && paginationOpts.numItems <= 100,
      "Consulte até 100 compras por página.",
    )
    const list = own
      ? await ctx.db
          .query("supplyOrders")
          .withIndex("by_organizationId_and_buyer", (q) =>
            q.eq("organizationId", organizationId).eq("buyer", o.authUserId),
          )
          .order("desc")
          .paginate(paginationOpts)
      : await ctx.db
          .query("supplyOrders")
          .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
          .order("desc")
          .paginate(paginationOpts)
    const rows = await Promise.all(
      list.page.map(async (p) => {
        const products = await lines(ctx, p)
        const invoices = await ctx.db
          .query("supplyInvoices")
          .withIndex("by_purchaseId", (q) => q.eq("purchaseId", p._id))
          .take(50)
        const receipts = await ctx.db
          .query("supplyReceipts")
          .withIndex("by_purchaseId", (q) => q.eq("purchaseId", p._id))
          .order("desc")
          .take(50)
        return {
          _id: p._id,
          channel: p.channel,
          number: p.number,
          date: p.date,
          version: p.version,
          status: p.status,
          supplierId: readPrice ? p.supplierId : undefined,
          editable: purchasing(o) && (admin(o) || o.authUserId === p.buyer),
          method: readPrice ? p.method : undefined,
          cardId: readPrice ? p.cardId : undefined,
          freightCents: readPrice ? p.freightCents : undefined,
          amountCents: readPrice ? p.amountCents : undefined,
          confirmed: readPrice ? !!p.confirmedBy : undefined,
          fileId: finance(o) ? p.fileId : undefined,
          originalFile: finance(o) ? p.originalFile : undefined,
          paidCents: finance(o) ? p.paidCents : undefined,
          lines: products.map(
            ({
              _id,
              productId,
              quantity,
              code,
              received,
              pending,
              damaged,
              dueDate,
              unitCents,
              allocatedFreight,
            }) => ({
              _id,
              productId,
              quantity,
              received,
              pending,
              damaged,
              code,
              dueDate,
              unitCents: readPrice ? unitCents : undefined,
              allocatedFreight: readPrice ? allocatedFreight : undefined,
            }),
          ),
          invoices: invoices
            .filter((i) => i.organizationId === organizationId)
            .map(({ _id, number, series, fileId }) => ({
              _id,
              number,
              series,
              fileId: readPrice ? fileId : undefined,
            })),
          receipts: receipts
            .filter((i) => i.organizationId === organizationId)
            .map(({ _id, date, note, lines, invoiceId, discrepancy, evidence }) => ({
              _id,
              date,
              note,
              lines,
              invoiceId,
              discrepancy,
              evidence: admin(o) ? evidence : undefined,
            })),
        }
      }),
    )
    return { ...list, page: rows }
  },
})
