import { v } from "convex/values"
import { paginationOptsValidator } from "convex/server"
import type { Doc, Id } from "./_generated/dataModel"
import {
  query,
  mutation,
  internalMutation,
  internalQuery,
  type QueryCtx,
  type MutationCtx,
} from "./_generated/server"
import {
  requireActiveOrg,
  requireOrgPermission,
  type ActiveOrg,
  type OrganizationRole,
} from "./tenant"
import { fileKind } from "./opsSchema"
import { approveExpense } from "./reimbursements"

type Task = Doc<"opsTasks">
type Actor = Pick<ActiveOrg, "organizationId" | "authUserId">
type TaskInput = Pick<
  Task,
  | "area"
  | "kind"
  | "ref"
  | "title"
  | "dueDate"
  | "detail"
  | "files"
  | "amountCents"
  | "assignee"
  | "beneficiary"
  | "personalExpense"
>
const org = v.id("organizations")
const taskId = v.id("opsTasks")
const manager = (role: OrganizationRole) => role === "admin" || role === "owner"
const stockSyncTask = (t: Task) =>
  t.area === "stock" && (t.ref.startsWith("full-count:") || t.ref.startsWith("ml-sync:"))
const approval = (task: Task) => ["payment", "full", "reimbursement"].includes(task.kind)
const validDate = (s: string) =>
  /^20\d\d-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s
const accessError = () => new Error("Pendência indisponível para este acesso.")
async function member(ctx: QueryCtx, organizationId: Actor["organizationId"], authUserId: string) {
  return ctx.db
    .query("organizationMembers")
    .withIndex("by_organization_and_auth_user", (q) =>
      q.eq("organizationId", organizationId).eq("authUserId", authUserId),
    )
    .unique()
}
async function selected(ctx: QueryCtx, organizationId: Actor["organizationId"]) {
  const who = await requireActiveOrg(ctx)
  if (who.organizationId !== organizationId) throw accessError()
  return who
}
function visible(who: ActiveOrg, t: Task) {
  if (t.organizationId !== who.organizationId) return false
  if (manager(who.role)) return true
  if (who.role === "finance") return t.area === "finance"
  if (who.role === "stock") return t.area === "stock" || t.area === "full"
  return (
    who.role === "purchasing" &&
    t.area === "purchases" &&
    (t.assignee === who.authUserId || t.author === who.authUserId)
  )
}

async function event(
  ctx: MutationCtx,
  who: Actor,
  id: Id<"opsTasks">,
  version: number,
  action: string,
  reason?: string,
  assignee?: string,
  dueDate?: string,
) {
  await ctx.db.insert("opsEvents", {
    organizationId: who.organizationId,
    taskId: id,
    actor: who.authUserId,
    version,
    action,
    reason,
    assignee,
    dueDate,
  })
}
export async function openTask(ctx: MutationCtx, who: Actor, input: TaskInput) {
  if (
    !input.ref.trim() ||
    !input.title.trim() ||
    input.ref.length > 500 ||
    input.title.length > 350 ||
    (input.detail?.length ?? 0) > 12000 ||
    (input.files?.length ?? 0) > 50 ||
    (input.amountCents !== undefined &&
      (!Number.isSafeInteger(input.amountCents) || input.amountCents < 0)) ||
    (input.dueDate && !validDate(input.dueDate))
  )
    throw new Error("Dados inválidos para a fila de pendências.")
  for (const id of input.files ?? []) {
    const file = await ctx.db.get(id)
    if (!file || file.organizationId !== who.organizationId) throw accessError()
  }
  const id = await ctx.db.insert("opsTasks", {
    ...input,
    organizationId: who.organizationId,
    author: who.authUserId,
    status: "open",
    version: 1,
    updatedAt: Date.now(),
  })
  await event(ctx, who, id, 1, "created", undefined, input.assignee, input.dueDate)
  return id
}
export async function closeTask(ctx: MutationCtx, who: Actor, id: Id<"opsTasks">) {
  const task = await ctx.db.get(id)
  if (!task || task.organizationId !== who.organizationId) throw accessError()
  if (task.status === "closed") return
  await ctx.db.patch(id, { status: "closed", version: task.version + 1, updatedAt: Date.now() })
  await event(ctx, who, id, task.version + 1, "closed")
}
export async function requireApproved(
  ctx: QueryCtx,
  who: Actor,
  id: Id<"opsTasks"> | undefined | null,
  ref: string,
) {
  const task = id && (await ctx.db.get(id))
  if (
    !task ||
    task.organizationId !== who.organizationId ||
    task.status !== "approved" ||
    task.ref !== ref ||
    !approval(task) ||
    !task.decidedBy
  )
    throw new Error("Aprovação do administrador ausente ou desatualizada.")
  return task
}

const action = v.union(
  v.literal("approve"),
  v.literal("return"),
  v.literal("reject"),
  v.literal("resolve"),
  v.literal("request"),
  v.literal("assign"),
)
export const decide = mutation({
  args: {
    organizationId: org,
    id: taskId,
    version: v.number(),
    action,
    account: v.optional(v.string()),
    reason: v.optional(v.string()),
    assignee: v.optional(v.string()),
    dueDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const who = await selected(ctx, args.organizationId)
    if (!manager(who.role)) throw accessError()
    const t = await ctx.db.get(args.id)
    if (!t || !visible(who, t)) throw accessError()
    if (t.version !== args.version || t.status !== "open")
      throw new Error("Esta pendência mudou. Confira a última decisão.")
    if (args.action === "resolve" && stockSyncTask(t))
      throw Error("Conclua esta pendência na sincronização de estoque.")
    const reason = args.reason?.trim()
    if (
      (reason?.length ?? 0) > 600 ||
      (["return", "reject", "request", "resolve"].includes(args.action) && !reason)
    )
      throw new Error("Informe o motivo em até 600 caracteres.")
    if (args.action === "assign") {
      if (!args.assignee || !args.dueDate || !validDate(args.dueDate) || approval(t))
        throw new Error("Verifique responsável e prazo.")
      const target = await member(ctx, who.organizationId, args.assignee)
      if (
        target?.status !== "active" ||
        !visible(
          { ...who, role: target.role, authUserId: target.authUserId },
          { ...t, assignee: target.authUserId },
        )
      )
        throw accessError()
      await ctx.db.patch(args.id, {
        assignee: args.assignee,
        dueDate: args.dueDate,
        updatedAt: Date.now(),
        version: t.version + 1,
      })
      await event(ctx, who, t._id, t.version + 1, "assign", reason, args.assignee, args.dueDate)
      return
    }
    if (approval(t) !== ["approve", "return", "reject"].includes(args.action)) throw accessError()
    if (
      args.action === "approve" &&
      t.kind === "reimbursement" &&
      (t.beneficiary === who.authUserId || t.author === who.authUserId)
    )
      throw new Error("Outro administrador deve aprovar este reembolso.")
    if (args.action === "approve" && t.kind === "reimbursement" && t.personalExpense)
      await approveExpense(ctx, who, t, args.account)
    const status = (
      {
        approve: "approved",
        reject: "rejected",
        return: "returned",
        resolve: "closed",
        request: "returned",
      } as const
    )[args.action]
    await ctx.db.patch(args.id, {
      status,
      version: t.version + 1,
      decidedBy: who.authUserId,
      reason,
      updatedAt: Date.now(),
    })
    await event(ctx, who, t._id, t.version + 1, args.action, reason)
  },
})
export const respond = mutation({
  args: {
    organizationId: org,
    id: taskId,
    version: v.number(),
    message: v.string(),
    fileId: v.optional(v.id("opsFiles")),
  },
  handler: async (ctx, args) => {
    const who = await selected(ctx, args.organizationId)
    const t = await ctx.db.get(args.id)
    const message = args.message.trim()
    if (
      !t ||
      !visible(who, t) ||
      approval(t) ||
      t.status !== "returned" ||
      t.version !== args.version ||
      !message ||
      message.length > 600
    )
      throw accessError()
    const files = t.files ?? []
    if (args.fileId) {
      if (files.length >= 50) throw new Error("Limite de documentos atingido.")
      await bindFile(ctx, who, args.fileId, "review:" + args.id)
    }
    await ctx.db.patch(t._id, {
      version: t.version + 1,
      status: "open",
      updatedAt: Date.now(),
      reason: message,
      files: args.fileId ? [...files, args.fileId] : files,
    })
    await event(ctx, who, t._id, t.version + 1, "respond", message)
  },
})
function present(t: Task, who: ActiveOrg) {
  const money = manager(who.role) || who.role === "finance"
  return {
    _id: t._id,
    _creationTime: t._creationTime,
    title: t.title,
    area: t.area,
    kind: t.kind,
    status: t.status,
    version: t.version,
    reason: t.reason,
    updatedAt: t.updatedAt,
    dueDate: t.dueDate,
    author: manager(who.role) ? t.author : "team",
    assignee: manager(who.role) ? t.assignee : undefined,
    ...(money ? { amountCents: t.amountCents, files: t.files, detail: t.detail } : {}),
    ...(manager(who.role) && stockSyncTask(t)
      ? { stockSync: t.ref.startsWith("full-count:") ? "count" : "inbox" }
      : {}),
    ...(t.personalExpense ? { personalExpense: true } : {}),
    canApprove:
      manager(who.role) &&
      !(t.kind === "reimbursement" && [t.author, t.beneficiary].includes(who.authUserId)),
  }
}
export const queue = query({
  args: { organizationId: org, history: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const who = await selected(ctx, args.organizationId)
    const states: Task["status"][] = args.history
      ? ["closed", "rejected"]
      : ["open", "approved", "returned"]
    const groups = await Promise.all(
      states.map(async (status) => {
        if (manager(who.role))
          return ctx.db
            .query("opsTasks")
            .withIndex("by_org_status", (q) =>
              q.eq("organizationId", who.organizationId).eq("status", status),
            )
            .order("desc")
            .take(201)
        const areas: Task["area"][] =
          who.role === "stock"
            ? ["stock", "full"]
            : who.role === "finance"
              ? ["finance"]
              : who.role === "purchasing"
                ? ["purchases"]
                : []
        const rows = await Promise.all(
          areas.map((area) =>
            ctx.db
              .query("opsTasks")
              .withIndex("by_org_area_status", (q) =>
                q.eq("organizationId", who.organizationId).eq("area", area).eq("status", status),
              )
              .order("desc")
              .take(201),
          ),
        )
        return rows.flat()
      }),
    )
    const records = groups
      .flat()
      .filter((t) => visible(who, t))
      .sort(
        (a, b) =>
          (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
          a._creationTime - b._creationTime,
      )
    const members = manager(who.role)
      ? (
          await ctx.db
            .query("organizationMembers")
            .withIndex("by_organization", (q) => q.eq("organizationId", who.organizationId))
            .take(200)
        )
          .filter((m) => m.status === "active")
          .map((m) => ({
            id: m.authUserId,
            label: m.email || m.normalizedEmail || "Membro",
            role: m.role,
          }))
      : []
    return {
      rows: records.map((t) => present(t, who)),
      members,
      truncated: groups.some((rows) => rows.length > 200),
      isManager: manager(who.role),
    }
  },
})
export const events = query({
  args: { organizationId: org, id: taskId },
  handler: async (ctx, args) => {
    const who = await selected(ctx, args.organizationId)
    const task = await ctx.db.get(args.id)
    if (!task || !visible(who, task)) throw accessError()
    const entries = await ctx.db
      .query("opsEvents")
      .withIndex("by_task", (q) => q.eq("taskId", args.id))
      .order("desc")
      .take(100)
    return manager(who.role)
      ? entries
      : entries.map((e) => ({
          ...e,
          actor: e.actor === "system:ml" ? e.actor : "team",
          assignee: undefined,
        }))
  },
})
export const preferences = query({
  args: { organizationId: org },
  handler: async (ctx, args) => {
    const who = await selected(ctx, args.organizationId)
    if (!manager(who.role) && who.role !== "finance") throw accessError()
    const row = await ctx.db
      .query("opsSettings")
      .withIndex("by_org", (q) => q.eq("organizationId", args.organizationId))
      .unique()
    return {
      reviewAdjustments: row?.reviewAdjustments ?? true,
      alertDays: row?.alertDays ?? [7, 3, 1],
    }
  },
})
export const configure = mutation({
  args: { organizationId: org, reviewAdjustments: v.boolean(), alertDays: v.array(v.number()) },
  handler: async (ctx, args) => {
    const who = await requireOrgPermission(ctx, "members:manage", args.organizationId)
    if (
      args.alertDays.length > 7 ||
      args.alertDays.some((n) => !Number.isInteger(n) || n < 1 || n > 7)
    )
      throw new Error("Escolha dias entre 1 e 7.")
    const current = await ctx.db
      .query("opsSettings")
      .withIndex("by_org", (q) => q.eq("organizationId", args.organizationId))
      .unique()
    const values = { ...args, changedBy: who.authUserId, alertDays: [...new Set(args.alertDays)] }
    if (current) await ctx.db.patch(current._id, values)
    else await ctx.db.insert("opsSettings", values)
  },
})

type FileKind = Doc<"opsFiles">["kind"]
const mayUpload = (role: OrganizationRole, kind: FileKind) =>
  manager(role) ||
  (role === "finance" && kind !== "label") ||
  (role === "stock" && ["label", "invoice", "evidence"].includes(kind)) ||
  (role === "purchasing" && ["invoice", "boleto", "proof", "evidence"].includes(kind))

async function holderAccess(ctx: QueryCtx, who: Actor) {
  return !!(await ctx.db
    .query("paymentCards")
    .withIndex("by_organization_and_holder", (q) =>
      q.eq("organizationId", who.organizationId).eq("holder", who.authUserId),
    )
    .filter((q) => q.and(q.eq(q.field("payer"), "holder"), q.eq(q.field("archived"), false)))
    .first())
}
export const myReimbursements = query({
  args: { organizationId: org },
  handler: async (ctx, args) => {
    // Every active Gestão member can request a personal expense. Card access
    // and other finance permissions are still checked independently.
    await selected(ctx, args.organizationId)
    return true
  },
})
async function canUpload(ctx: QueryCtx, who: ActiveOrg, kind: FileKind) {
  return (
    kind === "personalReceipt" ||
    mayUpload(who.role, kind) ||
    (["proof", "invoice"].includes(kind) && (await holderAccess(ctx, who)))
  )
}
export const authorizeUpload = internalQuery({
  args: { organizationId: org, kind: fileKind },
  handler: async (ctx, args) => {
    const who = await selected(ctx, args.organizationId)
    if (!(await canUpload(ctx, who, args.kind))) throw accessError()
    return who.authUserId
  },
})
export const registerUpload = internalMutation({
  args: {
    organizationId: org,
    kind: fileKind,
    name: v.string(),
    contentType: v.string(),
    storageId: v.id("_storage"),
  },
  handler: async (ctx, args) => {
    const who = await selected(ctx, args.organizationId)
    const meta = await ctx.db.system.get("_storage", args.storageId)
    if (
      !meta ||
      !(await canUpload(ctx, who, args.kind)) ||
      meta.size > 4 * 1024 * 1024 ||
      !meta.size ||
      args.name.length > 180
    )
      throw accessError()
    return ctx.db.insert("opsFiles", { ...args, author: who.authUserId, size: meta.size })
  },
})
export async function bindFile(
  ctx: MutationCtx,
  who: Actor,
  fileId: Id<"opsFiles">,
  ref: string,
  reader?: string,
  expected?: FileKind,
) {
  const f = await ctx.db.get(fileId)
  if (
    !f ||
    f.organizationId !== who.organizationId ||
    f.author !== who.authUserId ||
    !ref.trim() ||
    (expected && expected !== f.kind) ||
    (f.kind === "personalReceipt" &&
      (expected !== f.kind || !ref.startsWith("claim:expense:") || reader !== who.authUserId)) ||
    f.ref
  )
    throw new Error("Anexo não disponível para este registro.")
  await ctx.db.patch(fileId, { ref, reader, boundAt: Date.now() })
}
export const cleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - 86400000
    const rows = await ctx.db
      .query("opsFiles")
      .withIndex("by_boundAt", (q) => q.eq("boundAt", undefined))
      .take(100)
    for (const f of rows)
      if (!f.ref && f._creationTime < cutoff) {
        await ctx.storage.delete(f.storageId)
        await ctx.db.delete(f._id)
      }
  },
})
export const archive = query({
  args: { organizationId: org, kind: fileKind, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const who = await selected(ctx, args.organizationId)
    if (!manager(who.role) && who.role !== "finance") throw accessError()
    if (who.role === "finance" && args.kind === "label")
      return { page: [], isDone: true, continueCursor: "" }
    if (args.paginationOpts.numItems > 100) throw new Error("Até 100 documentos por página.")
    const docs = await ctx.db
      .query("opsFiles")
      .withIndex("by_organizationId_and_kind_and_photoProductId_and_boundAt", (q) =>
        q
          .eq("organizationId", who.organizationId)
          .eq("kind", args.kind)
          .eq("photoProductId", undefined)
          .gt("boundAt", 0),
      )
      .order("desc")
      .paginate(args.paginationOpts)
    return {
      ...docs,
      page: docs.page.map((f) => ({ id: f._id, name: f.name, at: f.boundAt, size: f.size })),
    }
  },
})
