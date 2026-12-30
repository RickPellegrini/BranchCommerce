import { v } from "convex/values"
import { paginationOptsValidator } from "convex/server"
import type { Doc } from "./_generated/dataModel"
import { mutation, query, type MutationCtx } from "./_generated/server"
import { requireActiveOrg, type ActiveOrg } from "./tenant"
import { bindFile, openTask } from "./ops"
import { guard, money, clean, signed, paymentRef } from "./cardsCore"
import { businessDay, brDate } from "../lib/finance/payment-calendar"
import { expenseCategories } from "../lib/finance/reimbursements"

const organizationId = v.id("organizations")
type Task = Doc<"opsTasks">

export const mine = query({
  args: { organizationId, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { organizationId, paginationOpts }) => {
    const org = await requireActiveOrg(ctx, organizationId)
    guard(paginationOpts.numItems <= 50, "Até 50 pedidos por página.")
    const result = await ctx.db
      .query("opsTasks")
      .withIndex("by_organizationId_and_author_and_kind", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("author", org.authUserId)
          .eq("kind", "reimbursement"),
      )
      .order("desc")
      .paginate(paginationOpts)
    const rows = await Promise.all(
      result.page.map(async (t) => {
        if (t.beneficiary !== org.authUserId) return null
        const expense = t.personalExpense
        const id =
          expense?.billId ??
          (t.ref.startsWith("bill:") ? ctx.db.normalizeId("bills", t.ref.slice(5)) : null)
        const bill = id ? await ctx.db.get(id) : null
        // Old card submissions may have been superseded by a corrected claim.
        if (
          id &&
          (!bill ||
            bill.organizationId !== organizationId ||
            bill.beneficiary !== org.authUserId ||
            bill.approvalId !== t._id)
        )
          return null
        return {
          id: t._id,
          version: t.version,
          amountCents: t.amountCents ?? 0,
          dueDate: t.dueDate,
          status:
            bill?.status === "paid"
              ? ("paid" as const)
              : bill?.paidCents
                ? ("partial" as const)
                : t.status,
          paidCents: bill?.paidCents,
          paidOn: bill?.paidOn,
          reason: t.reason,
          category: expense?.category,
          date: expense?.date,
          description: expense?.description ?? t.title,
          receipt: expense ? t.files?.[0] : undefined,
        }
      }),
    )
    return { ...result, page: rows.filter((r) => r !== null) }
  },
})

export const submit = mutation({
  args: {
    organizationId,
    requestId: v.string(),
    category: v.string(),
    date: v.string(),
    description: v.string(),
    amountCents: v.number(),
    personalPayment: v.boolean(),
    receipt: v.optional(v.id("opsFiles")),
    revision: v.optional(v.object({ id: v.id("opsTasks"), version: v.number() })),
  },
  handler: async (ctx, args) => {
    const org = await requireActiveOrg(ctx, args.organizationId)
    const { organizationId, authUserId } = org
    const { category, date, requestId, revision } = args
    guard(args.personalPayment, "Confirme que pagou a despesa com recursos próprios.")
    guard(/^[a-zA-Z0-9_-]{1,100}$/.test(requestId), "Identificação inválida.")
    guard(expenseCategories.includes(category), "Escolha uma categoria da lista.")
    const today = businessDay()
    guard(
      /^20\d\d-\d\d-\d\d$/.test(date) &&
        date <= today &&
        Number.isFinite(Date.parse(date)) &&
        new Date(date).toISOString().slice(0, 10) === date,
      "Informe uma data de pagamento válida até hoje.",
    )
    const description = clean(args.description.replace(/\s+/g, " "), 400)
    const amountCents = money(args.amountCents)
    const existing = await ctx.db
      .query("opsTasks")
      .withIndex("by_organizationId_and_author_and_personalExpense_requestId", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("author", authUserId)
          .eq("personalExpense.requestId", requestId),
      )
      .unique()
    if (existing) {
      const saved = existing.personalExpense
      guard(
        saved &&
          saved.date === date &&
          saved.category === category &&
          saved.description === description &&
          existing.amountCents === amountCents &&
          (!args.receipt || existing.files?.[0] === args.receipt) &&
          (!revision || revision.id === existing._id),
        "O pedido já foi enviado com outros dados.",
      )
      return existing._id
    }
    const old = revision ? await ctx.db.get(revision.id) : null
    if (revision)
      guard(
        old?.organizationId === organizationId &&
          old.kind === "reimbursement" &&
          old.personalExpense &&
          old.author === authUserId &&
          old.beneficiary === authUserId &&
          old.status === "returned" &&
          old.version === revision.version,
        "O pedido mudou ou não está disponível para correção.",
      )
    const membership = await ctx.db
      .query("organizationMembers")
      .withIndex("by_organization_and_auth_user", (q) =>
        q.eq("organizationId", organizationId).eq("authUserId", authUserId),
      )
      .unique()
    guard(membership?.status === "active", "Confira seu acesso à empresa.")
    const payee = (
      membership.email ||
      membership.normalizedEmail ||
      "Membro " + membership._id.slice(-8)
    ).slice(0, 96)
    const files = args.receipt ? [args.receipt] : (old?.files ?? [])
    const fields = {
      title: "Reembolso · " + category,
      amountCents,
      detail: payee + " · Pago com recursos próprios em " + brDate(date) + " · " + description,
      files,
      personalExpense: {
        requestId: old?.personalExpense?.requestId ?? requestId,
        date,
        description,
        category,
        payee,
        billId: old?.personalExpense?.billId,
      },
    }
    const id =
      old?._id ??
      (await openTask(ctx, org, {
        area: "finance",
        kind: "reimbursement",
        ref: "expense:" + requestId,
        beneficiary: authUserId,
        ...fields,
      }))
    if (args.receipt)
      await bindFile(ctx, org, args.receipt, "claim:expense:" + id, authUserId, "personalReceipt")
    if (old) {
      const version = old.version + 1
      await ctx.db.patch(old._id, {
        ...fields,
        version,
        status: "open",
        reason: undefined,
        decidedBy: undefined,
        updatedAt: Date.now(),
      })
      await ctx.db.insert("opsEvents", {
        organizationId,
        actor: authUserId,
        taskId: id,
        version,
        action: "respond",
      })
    }
    return id
  },
})

// Called only by ops.decide after checking the reviewer, active tenant,
// decision and version. A request is not a liability until it is approved.
export async function approveExpense(
  ctx: MutationCtx,
  org: ActiveOrg,
  task: Task,
  accountName?: string,
) {
  const p = task.personalExpense
  guard(
    p &&
      task.beneficiary === task.author &&
      task.author !== org.authUserId &&
      task.organizationId === org.organizationId &&
      task.status === "open" &&
      task.amountCents &&
      expenseCategories.includes(p.category),
    "Solicitação de reembolso inválida.",
  )
  const account = clean(accountName ?? "", 70)
  const now = Date.now()
  const name = "Reembolso · " + p.category
  const category = await ctx.db
    .query("categories")
    .withIndex("by_organization_and_kind_and_name", (q) =>
      q.eq("organizationId", org.organizationId).eq("kind", "expense").eq("name", name),
    )
    .first()
  const categoryId =
    category?._id ??
    (await ctx.db.insert("categories", {
      ...signed(org),
      kind: "expense",
      name,
      createdAt: now,
      updatedAt: now,
    }))
  const dueDate = businessDay()
  const fields = {
    categoryId,
    title: name + " · " + task._id.slice(-8),
    note: "Pago em " + brDate(p.date) + " · " + p.description,
    amount: money(task.amountCents) / 100,
    dueDate,
    account,
    payee: p.payee,
    approvalId: task._id,
    submittedFile: task.files?.[0],
    beneficiary: task.author,
    approvedInstallments: [],
    approvalSnapshot: "[]",
    updatedAt: now,
  }
  let billId = p.billId
  if (billId) {
    const bill = await ctx.db.get(billId)
    guard(
      bill?.organizationId === org.organizationId &&
        bill.beneficiary === task.author &&
        bill.approvalId === task._id &&
        bill.reimbursementOnHold &&
        !bill.cardCycleId &&
        !bill.paidCents &&
        !bill.cashTransactionId &&
        bill.status === "pending",
      "O reembolso já foi liquidado ou alterado.",
    )
    await ctx.db.patch(billId, {
      ...fields,
      reimbursementOnHold: undefined,
      updatedAt: Math.max(now, bill.updatedAt + 1),
    })
  } else
    billId = await ctx.db.insert("bills", {
      ...signed(org),
      ...fields,
      kind: "payable",
      type: "other",
      status: "pending",
      createdAt: now,
    })
  await ctx.db.patch(task._id, {
    ref: paymentRef(billId),
    dueDate,
    personalExpense: { ...p, billId },
  })
}

// Payment reversal must put the same request back in review, not strand
// a beneficiary-only bill or issue a second payable on the next approval.
export async function reopenExpense(ctx: MutationCtx, org: ActiveOrg, bill: Doc<"bills">) {
  if (!bill.beneficiary || bill.cardCycleId || !bill.approvalId) return
  const t = await ctx.db.get(bill.approvalId)
  guard(
    t?.organizationId === org.organizationId &&
      t.kind === "reimbursement" &&
      t.personalExpense?.billId === bill._id &&
      t.author === bill.beneficiary &&
      t.ref === paymentRef(bill._id),
    "Confira a aprovação do reembolso.",
  )
  const version = t.version + 1
  const reason = "Pagamento revertido. Confira o pedido antes de aprovar novamente."
  await ctx.db.patch(t._id, {
    status: "open",
    version,
    decidedBy: undefined,
    reason,
    updatedAt: Date.now(),
  })
  await ctx.db.insert("opsEvents", {
    organizationId: org.organizationId,
    actor: org.authUserId,
    taskId: t._id,
    version,
    action: "request",
    reason,
  })
  return t._id
}
