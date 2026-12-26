import { ConvexError, type Infer, v } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import { mutation, query, type MutationCtx } from "./_generated/server"
import { payableType } from "./schema"
import { requireOrgPermission, type ActiveOrg } from "./tenant"

const fields = {
  title: v.string(),
  amount: v.number(),
  dueDate: v.string(),
  type: payableType,
  note: v.string(),
}
const target = {
  organizationId: v.id("organizations"),
  billId: v.id("bills"),
  expectedUpdatedAt: v.optional(v.number()),
}
const row = v.object({
  ...fields,
  _id: target.billId,
  status: v.union(v.literal("pending"), v.literal("overdue"), v.literal("paid")),
  paidOn: v.union(v.string(), v.null()),
  recordedCash: v.boolean(),
  canReopen: v.boolean(),
  repeatIndex: v.number(),
  repeatCount: v.number(),
  updatedAt: v.number(),
})
const response = v.object({ rows: v.array(row), truncated: v.boolean() })
const pageLimit = 1000
const categoryNames = {
  tax: "Impostos",
  boleto: "Boletos",
  card: "Faturas de cartão",
  fixed: "Custos fixos",
  other: "Outras despesas",
}

type Bill = Doc<"bills">
type Type = Infer<typeof payableType>
type Target = {
  organizationId: Id<"organizations">
  billId: Id<"bills">
  expectedUpdatedAt?: number
}

function businessDay() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date())
}

function date(value: string) {
  const parsed = new Date(value)
  if (
    !/^20\d{2}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(parsed.valueOf()) ||
    parsed.toISOString().slice(0, 10) !== value
  )
    throw new ConvexError("Informe uma data válida entre 2000 e 2099.")
  return parsed
}

function dueMonth(first: Date, offset: number) {
  // Always start from the original day, so Jan 31 → Feb 28/29 → Mar 31.
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + offset + 1, 0))
  last.setUTCDate(Math.min(last.getUTCDate(), first.getUTCDate()))
  if (last.getUTCFullYear() > 2099) throw new ConvexError("O último vencimento deve ser até 2099.")
  return last.toISOString().slice(0, 10)
}

export function validatePayable(input: Pick<Infer<typeof row>, keyof typeof fields>) {
  const { amount, dueDate, type } = input
  const title = input.title.trim()
  const note = input.note.trim()
  if (!title || title.length > 140)
    throw new ConvexError("Informe uma descrição de até 140 caracteres.")
  if (note.length > 500) throw new ConvexError("A observação deve ter até 500 caracteres.")
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > 999999999.99 ||
    Math.round(amount * 100) / 100 !== amount
  )
    throw new ConvexError(
      "Informe um valor positivo em reais, com até duas casas decimais e até R$ 999.999.999,99.",
    )
  date(dueDate)
  return { title, amount, dueDate, type, note }
}

function display(bills: Bill[], today: string) {
  const rows = bills.slice(0, pageLimit).map(
    (b): Infer<typeof row> => ({
      _id: b._id,
      title: b.title,
      amount: b.amount,
      dueDate: b.dueDate,
      status: b.status === "paid" ? "paid" : b.dueDate < today ? "overdue" : "pending",
      type: b.type ?? "other",
      note: b.note ?? "",
      paidOn: b.paidOn ?? null,
      recordedCash: !!b.cashTransactionId,
      // Historical paid bills have no traceable payment. Never undo those implicitly.
      canReopen: b.status === "paid" && !!b.paidOn,
      repeatIndex: b.repeatIndex ?? 1,
      repeatCount: b.repeatCount ?? 1,
      updatedAt: b.updatedAt,
    }),
  )
  return { rows, truncated: bills.length > pageLimit }
}

export const list = query({
  args: { organizationId: target.organizationId, month: v.string(), today: v.optional(v.string()) },
  returns: response,
  handler: async (ctx, { organizationId, month, today = businessDay() }) => {
    await requireOrgPermission(ctx, "reports:view", organizationId)
    date(today)
    const start = month + "-01"
    const first = date(start)
    const end = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1))
      .toISOString()
      .slice(0, 10)
    const bills = await ctx.db
      .query("bills")
      .withIndex("by_organization_and_kind_and_dueDate", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("kind", "payable")
          .gte("dueDate", start)
          .lt("dueDate", end),
      )
      .take(pageLimit + 1)
    return display(bills, today)
  },
})

export const upcoming = query({
  args: { organizationId: target.organizationId, today: v.string() },
  returns: response,
  handler: async (ctx, { organizationId, today }) => {
    await requireOrgPermission(ctx, "reports:view", organizationId)
    const last = date(today)
    last.setUTCDate(last.getUTCDate() + 7)
    const until = last.toISOString().slice(0, 10)
    const fetchOpen = (status: "pending" | "overdue") =>
      ctx.db
        .query("bills")
        .withIndex("by_organization_and_kind_and_status_and_dueDate", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("kind", "payable")
            .eq("status", status)
            .lte("dueDate", until),
        )
        .take(pageLimit + 1)
    const [pending, overdue] = await Promise.all([fetchOpen("pending"), fetchOpen("overdue")])
    const bills = pending
      .concat(overdue)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a._creationTime - b._creationTime)
    return display(bills, today)
  },
})

function actor(org: ActiveOrg) {
  return {
    organizationId: org.organizationId,
    userId: org.authUserId,
    createdByUserId: org.authUserId,
  }
}

async function expenseCategory(ctx: MutationCtx, org: ActiveOrg, type: Type) {
  const name = categoryNames[type]
  const category = await ctx.db
    .query("categories")
    .withIndex("by_organization_and_kind_and_name", (q) =>
      q.eq("organizationId", org.organizationId).eq("kind", "expense").eq("name", name),
    )
    .first()
  if (category) return category._id
  const now = Date.now()
  return ctx.db.insert("categories", {
    ...actor(org),
    name,
    kind: "expense",
    createdAt: now,
    updatedAt: now,
  })
}

export const create = mutation({
  args: {
    ...fields,
    organizationId: target.organizationId,
    repeatCount: v.number(),
    requestId: v.string(),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const { organizationId, repeatCount, requestId } = args
    const org = await requireOrgPermission(ctx, "finance:manage", organizationId)
    const input = validatePayable(args)
    if (!Number.isInteger(repeatCount) || repeatCount < 1 || repeatCount > 12)
      throw new ConvexError("Escolha de 1 a 12 meses.")
    if (!/^[A-Za-z0-9:_-]{1,128}$/.test(requestId))
      throw new ConvexError("Identificador de lançamento inválido.")
    const first = date(input.dueDate)
    const dates = Array.from({ length: repeatCount }, (_, i) => dueMonth(first, i))
    const receipt = await ctx.db
      .query("payableRequests")
      .withIndex("by_organization_and_createdByUserId_and_requestId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("createdByUserId", org.authUserId)
          .eq("requestId", requestId),
      )
      .unique()
    if (receipt) {
      const existing = await Promise.all(receipt.billIds.map((id) => ctx.db.get(id)))
      if (
        existing.length !== repeatCount ||
        existing.some(
          (b, i) =>
            !b ||
            b.organizationId !== organizationId ||
            b.kind !== "payable" ||
            b.title !== input.title ||
            b.amount !== input.amount ||
            b.type !== input.type ||
            b.note !== input.note ||
            b.dueDate !== dates[i],
        )
      )
        throw new ConvexError(
          "Esta solicitação já foi processada. Confira as contas antes de cadastrar novamente.",
        )
      return repeatCount
    }
    const categoryId = await expenseCategory(ctx, org, input.type)
    const now = Date.now()
    const billIds: Id<"bills">[] = []
    for (const [i, dueDate] of dates.entries()) {
      billIds.push(
        await ctx.db.insert("bills", {
          ...actor(org),
          ...input,
          categoryId,
          dueDate,
          kind: "payable",
          status: "pending",
          repeatIndex: i + 1,
          repeatCount,
          createdAt: now,
          updatedAt: now,
        }),
      )
    }
    await ctx.db.insert("payableRequests", {
      organizationId,
      createdByUserId: org.authUserId,
      requestId,
      billIds,
    })
    return repeatCount
  },
})

async function load(ctx: MutationCtx, { organizationId, billId }: Target) {
  const org = await requireOrgPermission(ctx, "finance:manage", organizationId)
  const bill = await ctx.db.get(billId)
  if (!bill || bill.organizationId !== organizationId || bill.kind !== "payable")
    throw new ConvexError("Conta a pagar não encontrada.")
  return { bill, org }
}

function checkRevision(bill: Bill, args: Target) {
  if (args.expectedUpdatedAt != null && bill.updatedAt !== args.expectedUpdatedAt)
    throw new ConvexError("Esta conta foi alterada. Confira os dados e tente novamente.")
  return Math.max(Date.now(), bill.updatedAt + 1)
}

function checkOpen(bill: Bill, args: Target) {
  if (bill.status === "paid" || bill.cashTransactionId || bill.paidOn)
    throw new ConvexError("Esta conta já foi paga.")
  return checkRevision(bill, args)
}

export const edit = mutation({
  args: { ...target, ...fields },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { bill, org } = await load(ctx, args)
    const updatedAt = checkOpen(bill, args)
    const input = validatePayable(args)
    const category = await ctx.db.get(bill.categoryId)
    const categoryId =
      (bill.type ?? "other") === args.type &&
      category?.organizationId === args.organizationId &&
      category.kind === "expense"
        ? category._id
        : await expenseCategory(ctx, org, input.type)
    await ctx.db.patch(bill._id, { ...input, categoryId, status: "pending", updatedAt })
    return null
  },
})

export const remove = mutation({
  args: target,
  returns: v.null(),
  handler: async (ctx, args) => {
    const { bill } = await load(ctx, args)
    checkOpen(bill, args)
    await ctx.db.delete(bill._id)
    return null
  },
})

export const pay = mutation({
  args: { ...target, paidOn: v.string(), recordCash: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { bill, org } = await load(ctx, args)
    const { paidOn, recordCash } = args
    date(paidOn)
    if (paidOn > businessDay()) throw new ConvexError("A data do pagamento não pode ser futura.")
    if (bill.status === "paid" && bill.paidOn === paidOn && !!bill.cashTransactionId === recordCash)
      return null
    const updatedAt = checkOpen(bill, args)
    const type = bill.type ?? "other"
    const input = validatePayable({ ...bill, type, note: bill.note ?? "" })
    let cashTransactionId: Id<"transactions"> | undefined
    if (recordCash) {
      const category = await ctx.db.get(bill.categoryId)
      if (
        !category ||
        category.organizationId !== args.organizationId ||
        category.kind !== "expense"
      )
        throw new ConvexError("Categoria de despesa inválida. Edite a conta antes de pagar.")
      cashTransactionId = await ctx.db.insert("transactions", {
        ...actor(org),
        categoryId: category._id,
        kind: "expense",
        amount: input.amount,
        date: paidOn,
        description: input.title,
        payableId: bill._id,
        origin: "Contas a pagar",
        payStatus: "paid",
        createdAt: Date.now(),
        ...(type === "fixed" ? { expenseType: "fixed" as const } : {}),
        periodicity: (bill.repeatCount ?? 1) > 1 ? "monthly" : "one_time",
      })
    }
    await ctx.db.patch(bill._id, { status: "paid", type, paidOn, cashTransactionId, updatedAt })
    return null
  },
})

export const reopen = mutation({
  args: target,
  returns: v.null(),
  handler: async (ctx, args) => {
    const { bill } = await load(ctx, args)
    if (bill.status !== "paid" || !bill.paidOn)
      throw new ConvexError("Esta conta não tem um pagamento reversível.")
    const updatedAt = checkRevision(bill, args)
    if (bill.cashTransactionId) {
      const tx = await ctx.db.get(bill.cashTransactionId)
      if (
        !tx ||
        tx.organizationId !== args.organizationId ||
        tx.payableId !== bill._id ||
        tx.kind !== "expense" ||
        tx.date !== bill.paidOn ||
        tx.amount !== bill.amount ||
        tx.categoryId !== bill.categoryId
      )
        throw new ConvexError(
          "Não foi possível validar o lançamento vinculado. O pagamento foi mantido.",
        )
      await ctx.db.delete(tx._id)
    }
    await ctx.db.patch(bill._id, {
      status: "pending",
      paidOn: undefined,
      cashTransactionId: undefined,
      updatedAt,
    })
    return null
  },
})
