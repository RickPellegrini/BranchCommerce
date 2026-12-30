import { assertOpen } from "./periodLock"
import { reopenExpense } from "./reimbursements"
import { activeSubscriptions, forecastLines, projectedBills } from "./cardForecast"
import { ConvexError, type Infer, v } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server"
import { bindFile, closeTask, requireApproved } from "./ops"
import {
  selectedOrg,
  guard,
  clean,
  money,
  invalidate,
  paymentRef,
  requestReview,
} from "./cardsCore"
import { payableType } from "./schema"
import { isPendingCredit, isPaidCredit } from "../lib/finance/cash"
import { dasReference, dasTitle, stepMonth } from "../lib/finance/payment-calendar"
import { type ActiveOrg } from "./tenant"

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
  dasPeriod: v.optional(v.string()),
  cardId: v.optional(v.id("paymentCards")),
  status: v.union(v.literal("pending"), v.literal("overdue"), v.literal("paid")),
  paidOn: v.union(v.string(), v.null()),
  recordedCash: v.boolean(),
  installmentsPaid: v.number(),
  canReopen: v.boolean(),
  repeatIndex: v.number(),
  repeatCount: v.number(),
  updatedAt: v.number(),
  dueTotal: v.number(),
  paidCents: v.number(),
  approval: v.string(),
  reason: v.optional(v.string()),
  account: v.optional(v.string()),
  payee: v.optional(v.string()),
  managed: v.boolean(),
  recognitionOnly: v.boolean(),
  sourceFile: v.optional(v.id("opsFiles")),
  beneficiary: v.boolean(),
})
const response = v.object({
  forecasts: v.optional(
    v.array(
      v.object({
        cardId: v.id("paymentCards"),
        billId: v.optional(v.id("bills")),
        title: v.string(),
        dueDate: v.string(),
        amount: v.number(),
        description: v.string(),
      }),
    ),
  ),
  rows: v.array(row),
  truncated: v.boolean(),
})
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

function dasSettings(ctx: QueryCtx, organizationId: Id<"organizations">) {
  return ctx.db
    .query("opsSettings")
    .withIndex("by_org", (q) => q.eq("organizationId", organizationId))
    .unique()
}

export const setDasReminder = mutation({
  args: { organizationId: target.organizationId, startMonth: v.union(v.null(), v.string()) },
  returns: v.null(),
  handler: async (ctx, { organizationId, startMonth }) => {
    const org = await selectedOrg(ctx, organizationId, true)
    if (startMonth !== null) {
      date(startMonth + "-01")
      guard(startMonth >= "2000-02", "A competência do DAS deve começar em 2000 ou depois.")
    }
    const current = await dasSettings(ctx, organizationId)
    if ((current?.dasStartMonth ?? null) === startMonth) return null
    const patch = { dasStartMonth: startMonth ?? undefined, changedBy: org.authUserId }
    if (current) await ctx.db.patch(current._id, patch)
    else
      await ctx.db.insert("opsSettings", {
        organizationId,
        reviewAdjustments: true,
        alertDays: [7, 3, 1],
        ...patch,
      })
    return null
  },
})

function matchesDas(bill: Bill, period: string) {
  if (bill.dasPeriod !== undefined) return bill.dasPeriod === period
  const ref = dasReference(bill.title)
  return !!ref && (!ref.period || ref.period === period)
}

export async function dasPayments(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
  period: string,
) {
  const payments = await ctx.db
    .query("transactions")
    .withIndex("by_organizationId_and_taxPeriod", (q) =>
      q.eq("organizationId", organizationId).eq("taxPeriod", period),
    )
    .take(pageLimit + 1)
  return {
    entries: payments.filter((t) => {
      const ref = dasReference(t.description)
      return (
        t.kind === "expense" &&
        t.payStatus !== "pending" &&
        !!ref &&
        (!ref.period || ref.period === period)
      )
    }),
    partial: payments.length > pageLimit,
  }
}

// All entry points read the same indexed set in the writing transaction.
// The bill is the assessment. Payments against it may be partial.
async function dasRecords(ctx: QueryCtx, organizationId: Id<"organizations">, period: string) {
  const month = stepMonth(period, 1)
  const [bills, payments] = await Promise.all([
    ctx.db
      .query("bills")
      .withIndex("by_organization_and_kind_and_dueDate", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("kind", "payable")
          .gte("dueDate", month + "-01")
          .lt("dueDate", stepMonth(month, 1) + "-01"),
      )
      .take(pageLimit + 1),
    dasPayments(ctx, organizationId, period),
  ])
  return {
    bills: bills.filter((b) => matchesDas(b, period)),
    entries: payments.entries,
    partial: bills.length > pageLimit || payments.partial,
  }
}

export async function checkDasPayment(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
  period: string | undefined,
  description: string,
  currentId?: Id<"transactions">,
) {
  if (!period || !dasReference(description)) return
  const rows = await dasRecords(ctx, organizationId, period)
  guard(!rows.partial, "Consulta incompleta. Confira a competência do DAS.")
  // An open guide may still be reconciled with a manual bank movement.
  guard(
    !rows.bills.some((b) => b.status === "paid" || b.paidCents || b.cashTransactionId) &&
      rows.entries.every((tx) => tx._id === currentId),
    "Já existe um pagamento de DAS para esta competência. Confira o caixa.",
  )
}

export async function checkDasBill(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
  title: string,
  dueDate: string,
  currentId?: Id<"bills">,
  linking?: Id<"transactions">,
) {
  const ref = dasReference(title)
  if (!ref) return
  const period = ref.period ?? stepMonth(dueDate.slice(0, 7), -1)
  const rows = await dasRecords(ctx, organizationId, period)
  guard(!rows.partial, "Consulta incompleta. Confira as contas e o caixa antes de cadastrar o DAS.")
  guard(
    rows.bills.every((b) => b._id === currentId),
    "Já existe uma guia de DAS para esta competência. Confira a conta existente.",
  )
  guard(
    rows.entries.every((t) => (currentId && t.payableId === currentId) || t._id === linking),
    linking
      ? "Saída divergente. Selecione o pagamento de DAS já registrado nesta competência."
      : "Já existe uma saída de DAS para esta competência. Confira o caixa e concilie o pagamento.",
  )
}

export const dasReminder = query({
  args: { organizationId: target.organizationId, month: v.string() },
  returns: v.object({
    startMonth: v.union(v.string(), v.null()),
    covered: v.boolean(),
    partial: v.boolean(),
  }),
  handler: async (ctx, { organizationId, month }) => {
    await selectedOrg(ctx, organizationId, true)
    date(month + "-01")
    const startMonth = (await dasSettings(ctx, organizationId))?.dasStartMonth ?? null
    if (!startMonth || month < startMonth) return { startMonth, covered: false, partial: false }
    const data = await dasRecords(ctx, organizationId, stepMonth(month, -1))
    return {
      startMonth,
      covered: data.bills.length > 0 || data.entries.length > 0,
      partial: data.partial,
    }
  },
})

function validateDas(
  input: ReturnType<typeof validatePayable>,
  period: string,
  repeatCount: number,
) {
  const month = input.dueDate.slice(0, 7)
  guard(
    month >= "2000-02" &&
      period === stepMonth(month, -1) &&
      input.type === "tax" &&
      repeatCount === 1 &&
      input.title === dasTitle(period),
    "Confira o título do DAS, a competência e o vencimento no mês seguinte, sem repetição.",
  )
  return month
}

async function display(ctx: QueryCtx, bills: Bill[], today: string, org: ActiveOrg) {
  const visible = bills.filter((b) => !b.reimbursementOnHold)
  const rows = await Promise.all(
    visible.slice(0, pageLimit).map(async (b) => {
      const cycle = b.cardCycleId && !b.beneficiary ? await ctx.db.get(b.cardCycleId) : null
      guard(!cycle || cycle.organizationId === org.organizationId, "Vínculo de fatura inválido.")
      const task = b.approvalId ? await ctx.db.get(b.approvalId) : null
      guard(!task || task.organizationId === org.organizationId, "Vínculo de aprovação inválido.")
      return {
        _id: b._id,
        dasPeriod: b.dasPeriod,
        cardId: cycle?.cardId,
        title: b.title,
        amount:
          b.status === "paid" ? b.amount : (Math.round(b.amount * 100) - (b.paidCents ?? 0)) / 100,
        dueTotal: b.amount,
        paidCents: b.paidCents ?? 0,
        approval: task?.status ?? "draft",
        reason: task?.reason,
        account: b.account,
        payee: b.payee,
        managed: !!(b.sourcePurchase || b.cardCycleId || b.beneficiary),
        recognitionOnly: !!b.recognitionOnly,
        sourceFile: b.submittedFile,
        beneficiary: !!b.beneficiary,
        dueDate: b.dueDate,
        status: b.status === "paid" ? "paid" : b.dueDate < today ? "overdue" : "pending",
        type: b.type ?? "other",
        note: b.note ?? "",
        paidOn: b.paidOn ?? null,
        recordedCash: !!b.cashTransactionId,
        installmentsPaid: b.installmentIds?.length ?? 0,
        // Historical paid bills have no traceable payment. Never undo those implicitly.
        canReopen: (org.role === "owner" || org.role === "admin") && !!b.paidCents,
        repeatIndex: b.repeatIndex ?? 1,
        repeatCount: b.repeatCount ?? 1,
        updatedAt: b.updatedAt,
      } satisfies Infer<typeof row>
    }),
  )
  return { rows, truncated: bills.length > pageLimit }
}

export const list = query({
  args: { organizationId: target.organizationId, month: v.string(), today: v.optional(v.string()) },
  returns: response,
  handler: async (ctx, { organizationId, month, today = businessDay() }) => {
    const org = await selectedOrg(ctx, organizationId, true)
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
    const result = await display(ctx, bills, today, org)
    const estimates = await projectedBills(ctx, organizationId, [month])
    return {
      ...result,
      forecasts: estimates.forecasts,
      truncated: result.truncated || estimates.truncated,
    }
  },
})

export const upcoming = query({
  args: {
    organizationId: target.organizationId,
    today: v.string(),
    days: v.optional(v.literal(30)),
  },
  returns: response,
  handler: async (ctx, { organizationId, today, days }) => {
    const org = await selectedOrg(ctx, organizationId, true)
    const last = date(today)
    last.setUTCDate(last.getUTCDate() + (days ?? 7))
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
        .filter((q) => q.neq(q.field("recognitionOnly"), true))
        .take(pageLimit + 1)
    const [pending, overdue] = await Promise.all([fetchOpen("pending"), fetchOpen("overdue")])
    const bills = pending
      .concat(overdue)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a._creationTime - b._creationTime)
    const result = await display(
      ctx,
      bills.filter((b) => !b.recognitionOnly),
      today,
      org,
    )
    const months = []
    const cursor = date(today)
    cursor.setUTCDate(1)
    while (cursor <= last && cursor.getUTCFullYear() <= 2099) {
      months.push(cursor.toISOString().slice(0, 7))
      cursor.setUTCMonth(cursor.getUTCMonth() + 1)
    }
    const estimates = await projectedBills(ctx, organizationId, months)
    return {
      ...result,
      forecasts: estimates.forecasts.filter((f) => f.dueDate >= today && f.dueDate <= until),
      truncated: result.truncated || estimates.truncated,
    }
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
    dasPeriod: v.optional(v.string()),
    guideIssuer: v.optional(v.string()),
    organizationId: target.organizationId,
    repeatCount: v.number(),
    requestId: v.string(),
  },
  returns: v.number(),
  handler: async (ctx, args) => {
    const { organizationId, repeatCount, requestId, dasPeriod } = args
    const org = await selectedOrg(ctx, organizationId, true)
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
            b.dasPeriod !== dasPeriod ||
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
    if (dasPeriod !== undefined) {
      const month = validateDas(input, dasPeriod, repeatCount)
      await assertOpen(ctx, organizationId, dasPeriod)
      if (args.guideIssuer !== undefined) {
        const profile = await ctx.db
          .query("fiscalProfiles")
          .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
          .unique()
        guard(!!profile && profile.issuer === args.guideIssuer, "CNPJ diferente da empresa ativa.")
      } else {
        const settings = await dasSettings(ctx, organizationId)
        guard(
          settings?.dasStartMonth && settings.dasStartMonth <= month,
          "O lembrete de DAS não está ativo para este mês.",
        )
      }
    }
    if (dasReference(input.title)) {
      guard(repeatCount === 1, "Cadastre uma competência de DAS por vez.")
      await checkDasBill(ctx, organizationId, input.title, input.dueDate)
    }
    const categoryId = await expenseCategory(ctx, org, input.type)
    const now = Date.now()
    const billIds: Id<"bills">[] = []
    for (const [i, dueDate] of dates.entries()) {
      billIds.push(
        await ctx.db.insert("bills", {
          ...actor(org),
          ...input,
          dasPeriod,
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
  const org = await selectedOrg(ctx, organizationId, true)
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
  if (
    bill.status === "paid" ||
    bill.cashTransactionId ||
    bill.paidOn ||
    bill.installmentIds?.length
  )
    throw new ConvexError("Esta conta já foi paga.")
  return checkRevision(bill, args)
}

export const edit = mutation({
  args: { ...target, ...fields, confirmDasPeriod: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { bill, org } = await load(ctx, args)
    const updatedAt = checkOpen(bill, args)
    guard(
      !bill.sourcePurchase && !bill.cardCycleId && !bill.beneficiary,
      "Ajuste na origem da cobrança.",
    )
    await invalidate(ctx, org, bill)
    const input = validatePayable(args)
    const period = bill.dasPeriod ?? args.confirmDasPeriod
    if (args.confirmDasPeriod !== undefined) {
      const ref = dasReference(bill.title)
      guard(
        !bill.dasPeriod &&
          ref &&
          (!ref.period || ref.period === period) &&
          !bill.paidCents &&
          args.confirmDasPeriod,
        "Confira a competência da guia existente.",
      )
    }
    await assertOpen(ctx, args.organizationId, period)
    if (period) validateDas(input, period, 1)
    if (!bill.dasPeriod)
      await checkDasBill(ctx, args.organizationId, input.title, input.dueDate, bill._id)
    const category = await ctx.db.get(bill.categoryId)
    const categoryId =
      (bill.type ?? "other") === args.type &&
      category?.organizationId === args.organizationId &&
      category.kind === "expense"
        ? category._id
        : await expenseCategory(ctx, org, input.type)
    await ctx.db.patch(bill._id, {
      ...input,
      dasPeriod: period,
      categoryId,
      status: "pending",
      updatedAt,
      approvalId: undefined,
      approvedInstallments: undefined,
      approvalSnapshot: undefined,
      agendaOnly: undefined,
      account: undefined,
      payee: undefined,
    })
    return null
  },
})

export const remove = mutation({
  args: target,
  returns: v.null(),
  handler: async (ctx, args) => {
    const { bill, org } = await load(ctx, args)
    checkOpen(bill, args)
    guard(
      !bill.sourcePurchase && !bill.cardCycleId && !bill.beneficiary,
      "Ajuste na origem da cobrança.",
    )
    await invalidate(ctx, org, bill)
    await assertOpen(ctx, args.organizationId, bill.dasPeriod)
    await ctx.db.delete(bill._id)
    return null
  },
})

async function checkItems(ctx: MutationCtx, bill: Bill, ids: Id<"transactions">[]) {
  guard(
    ids.length <= 100 && new Set(ids).size === ids.length,
    "Selecione até 100 parcelas diferentes.",
  )
  guard(!ids.length || bill.type === "card", "Selecione parcelas somente em faturas.")
  let total = 0
  const detail = []
  for (const id of ids) {
    const tx = await ctx.db.get(id)
    guard(
      tx &&
        tx.organizationId === bill.organizationId &&
        (!tx.payableId || (bill.cardCycleId && tx.payableId === bill._id)) &&
        isPendingCredit(tx) &&
        tx.amount > 0 &&
        Math.round(tx.amount * 100) / 100 === tx.amount,
      "Parcela indisponível ou já paga.",
    )
    total += money(Math.round(tx.amount * 100))
    detail.push([tx._id, tx.date, tx.amount, tx.description, tx.categoryId])
  }
  guard(total <= Math.round(bill.amount * 100), "A soma das parcelas ultrapassa o valor da fatura.")
  return JSON.stringify(detail)
}

export const submit = mutation({
  args: {
    ...target,
    account: v.string(),
    payee: v.string(),
    document: v.optional(v.id("opsFiles")),
    installmentIds: v.optional(v.array(v.id("transactions"))),
    agendaOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { org, bill } = await load(ctx, args)
    checkOpen(bill, args)
    guard(args.expectedUpdatedAt != null, "Confira a versão atual da conta.")
    guard(
      !args.agendaOnly || (!bill.sourcePurchase && !bill.cardCycleId && !bill.paidCents),
      "Vincule uma saída ou registre o pagamento.",
    )
    guard(!bill.beneficiary, "A revisão de reembolso deve ser enviada pelo titular.")
    let ids = [...(args.installmentIds ?? [])].sort()
    const account = clean(args.account, 70),
      payee = clean(args.payee)
    if (bill.cardCycleId) {
      guard(!ids.length, "A fatura já contém as parcelas selecionadas.")
      const cycle = await ctx.db.get(bill.cardCycleId)
      guard(
        cycle?.organizationId === org.organizationId && cycle.billId === bill._id,
        "Confira a fatura do cartão.",
      )
      const card = await ctx.db.get(cycle.cardId)
      guard(card?.organizationId === org.organizationId, "Cartão inválido.")
      const active = (await activeSubscriptions(ctx, card).take(100)).filter(
        (s) => !s.issue && s.runOn,
      )
      guard(
        !(await forecastLines(ctx, card, cycle.month, cycle, active)).length,
        "Há assinaturas previstas. Aguarde os lançamentos antes de enviar a fatura para aprovação.",
      )
      const lines = await ctx.db
        .query("cardLines")
        .withIndex("by_organization_and_cycle", (q) =>
          q.eq("organizationId", args.organizationId).eq("cycleId", bill.cardCycleId!),
        )
        .take(501)
      guard(lines.length <= 500, "Confira a quantidade de lançamentos neste ciclo.")
      ids = lines.flatMap((l) => (l.legacyId && !l.voided ? [l.legacyId] : [])).sort()
    }
    if (args.document) {
      const f = await ctx.db.get(args.document)
      guard(f && ["boleto", "invoice", "statement"].includes(f.kind), "Tipo de documento inválido.")
      await bindFile(ctx, org, args.document, paymentRef(bill._id))
    }
    const snapshot = await checkItems(ctx, bill, ids)
    const submittedFile = args.document ?? bill.submittedFile
    const files = [submittedFile, bill.evidenceFile].flatMap((x) => (x ? [x] : []))
    const approvalId = await requestReview(
      ctx,
      org,
      { ...bill, agendaOnly: args.agendaOnly },
      account,
      payee,
      files,
      ids,
    )
    await ctx.db.patch(bill._id, {
      submittedFile,
      approvalSnapshot: snapshot,
      agendaOnly: args.agendaOnly,
    })
    return approvalId
  },
})

export const history = query({
  args: { organizationId: target.organizationId, billId: target.billId },
  handler: async (ctx, args) => {
    await selectedOrg(ctx, args.organizationId, true)
    const bill = await ctx.db.get(args.billId)
    guard(bill?.organizationId === args.organizationId, "Conta não encontrada.")
    const payments = await ctx.db
      .query("billPayments")
      .withIndex("by_organization_and_bill", (q) =>
        q.eq("organizationId", args.organizationId).eq("billId", args.billId),
      )
      .order("desc")
      .take(100)
    return { payments, agendaOnly: !!bill.agendaOnly }
  },
})

export const pay = mutation({
  args: {
    ...target,
    paidOn: v.string(),
    recordCash: v.boolean(),
    installmentIds: v.optional(v.array(v.id("transactions"))),
    amountCents: v.optional(v.number()),
    proof: v.optional(v.id("opsFiles")),
    transactionId: v.optional(v.id("transactions")),
    requestId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { bill, org } = await load(ctx, args)
    const { paidOn, recordCash, transactionId, proof } = args
    date(paidOn)
    guard(paidOn <= businessDay(), "A data do pagamento não pode ser futura.")
    guard(
      !bill.dasPeriod || paidOn.slice(0, 7) >= bill.dasPeriod,
      "A data do pagamento não pode ser anterior à competência do DAS.",
    )
    const ids = [...(args.installmentIds ?? bill.approvedInstallments ?? [])].sort()
    guard(!recordCash || !transactionId, "Não duplique a movimentação bancária.")
    const requestId = args.requestId ?? bill._id + ":" + args.expectedUpdatedAt
    guard(
      args.requestId === undefined || /^[a-zA-Z0-9:_-]{1,180}$/.test(requestId),
      "Identificador de baixa inválido.",
    )
    const previous = await ctx.db
      .query("billPayments")
      .withIndex("by_organization_and_request", (q) =>
        q.eq("organizationId", org.organizationId).eq("requestId", requestId),
      )
      .unique()
    if (
      previous &&
      !previous.reversed &&
      previous.billId === bill._id &&
      previous.date === paidOn &&
      previous.proof === proof &&
      (args.amountCents === undefined || previous.amount === args.amountCents) &&
      (previous.linked
        ? previous.transactionId === transactionId
        : !!previous.transactionId === recordCash) &&
      JSON.stringify(ids) === JSON.stringify(bill.approvedInstallments ?? [])
    )
      return null
    const updatedAt = checkOpen(bill, args)
    guard(!previous, "Identificador de baixa já utilizado.")
    const snapshot = await checkItems(ctx, bill, ids)
    const approval = await requireApproved(ctx, org, bill.approvalId, paymentRef(bill._id))
    guard(
      args.expectedUpdatedAt !== undefined &&
        bill.payee &&
        bill.account &&
        !bill.reimbursementOnHold &&
        (!bill.beneficiary || approval.decidedBy !== bill.beneficiary) &&
        approval.amountCents !== undefined &&
        approval.amountCents <= Math.round(bill.amount * 100) &&
        approval.amountCents >= Math.round(bill.amount * 100) - (bill.paidCents ?? 0) &&
        approval.dueDate === bill.dueDate &&
        JSON.stringify(ids) === JSON.stringify(bill.approvedInstallments ?? []) &&
        snapshot === (bill.approvalSnapshot ?? "[]"),
      "Dados ou parcelas alterados. Solicite nova aprovação.",
    )
    guard(
      recordCash || transactionId ? !bill.agendaOnly : bill.agendaOnly,
      "Confirme a modalidade aprovada.",
    )
    guard(proof || transactionId, "Anexe o comprovante ou vincule uma saída existente.")
    const total = money(Math.round(bill.amount * 100))
    await assertOpen(ctx, args.organizationId, paidOn)
    const before = bill.paidCents ?? 0
    const cents = money(args.amountCents ?? total - before)
    const after = before + cents
    guard(
      after <= total && (!bill.agendaOnly || after === total),
      "Pagamento fora do saldo aprovado.",
    )
    const paid = after === total
    const existing = await ctx.db
      .query("billPayments")
      .withIndex("by_organization_and_bill", (q) =>
        q.eq("organizationId", org.organizationId).eq("billId", bill._id),
      )
      .take(100)
    guard(existing.length < 100, "Limite de baixas atingido.")
    if (proof)
      await bindFile(
        ctx,
        org,
        proof,
        (bill.beneficiary ? "claim:" : "") + paymentRef(bill._id),
        bill.beneficiary,
        "proof",
      )
    const portion = (n: number) => Math.max(0, Math.min(n, after) - Math.min(n, before))
    const stockCents = portion(bill.stockCents ?? 0)
    const feeCents = Math.min(
      cents - stockCents,
      Math.max(0, after - Math.max(before, total - (bill.feeCents ?? 0))),
    )
    const accounting = { stockCents: stockCents || undefined, feeCents: feeCents || undefined }
    let cashTransactionId = transactionId
    if (bill.dasPeriod || (!bill.cardCycleId && !bill.sourcePurchase && !bill.beneficiary)) {
      await checkDasBill(
        ctx,
        org.organizationId,
        bill.dasPeriod ? dasTitle(bill.dasPeriod) : bill.title,
        bill.dueDate,
        bill._id,
        transactionId,
      )
    }
    if (recordCash) {
      const category = await ctx.db.get(bill.categoryId)
      guard(
        category?.organizationId === org.organizationId && category.kind === "expense",
        "Categoria de despesa inválida.",
      )
      cashTransactionId = await ctx.db.insert("transactions", {
        ...actor(org),
        kind: "expense",
        date: paidOn,
        amount: cents / 100,
        description: bill.title,
        taxPeriod: bill.dasPeriod,
        payableId: bill._id,
        categoryId: category._id,
        origin: "Contas a pagar",
        payStatus: "paid",
        createdAt: Date.now(),
        ...accounting,
        expenseType: bill.type === "fixed" ? "fixed" : undefined,
        periodicity: (bill.repeatCount ?? 1) > 1 ? "monthly" : "one_time",
      })
    } else if (transactionId) {
      const tx = await ctx.db.get(transactionId)
      guard(
        tx?.organizationId === org.organizationId &&
          tx.kind === "expense" &&
          !tx.payableId &&
          (!tx.taxPeriod || bill.type === "tax") &&
          (!bill.dasPeriod || !tx.taxPeriod || bill.dasPeriod === tx.taxPeriod) &&
          !tx.installmentPlanId &&
          tx.paymentMethod !== "credit" &&
          tx.payStatus !== "pending" &&
          !tx.linkedSourceTransactionId &&
          !tx.externalSource &&
          tx.amount === cents / 100 &&
          tx.date === paidOn,
        "Saída já vinculada, indisponível ou divergente.",
      )
      await ctx.db.patch(tx._id, { payableId: bill._id, ...accounting })
    }
    await ctx.db.insert("billPayments", {
      organizationId: org.organizationId,
      billId: bill._id,
      actor: org.authUserId,
      date: paidOn,
      amount: cents,
      approvalId: approval._id,
      account: bill.account,
      payee: bill.payee,
      proof,
      linked: !!transactionId,
      transactionId: cashTransactionId,
      requestId,
    })
    if (paid) {
      for (const id of ids) await ctx.db.patch(id, { payStatus: "paid", payableId: bill._id })
      await closeTask(ctx, org, approval._id)
    }
    await ctx.db.patch(bill._id, {
      paidCents: after,
      updatedAt,
      status: paid ? "paid" : "pending",
      ...(paid
        ? {
            type: bill.type ?? "other",
            paidOn,
            cashTransactionId,
            installmentIds: ids.length ? ids : undefined,
          }
        : {}),
    })
    return null
  },
})

export const reopen = mutation({
  args: { ...target, reason: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { bill, org } = await load(ctx, args)
    guard(org.role === "owner" || org.role === "admin", "Apenas um administrador pode reabrir.")
    guard(bill.paidOn || bill.paidCents, "Esta conta não tem um pagamento reversível.")
    const updatedAt = checkRevision(bill, args)
    const error = "Não foi possível validar os vínculos. O pagamento foi mantido."
    for (const id of bill.installmentIds ?? []) {
      const item = await ctx.db.get(id)
      guard(
        item?.organizationId === org.organizationId &&
          isPaidCredit(item) &&
          item.payableId === bill._id,
        error,
      )
      await ctx.db.patch(id, {
        payStatus: "pending",
        payableId: bill.cardCycleId ? bill._id : undefined,
      })
    }
    const all = await ctx.db
      .query("billPayments")
      .withIndex("by_organization_and_bill", (q) =>
        q.eq("organizationId", org.organizationId).eq("billId", bill._id),
      )
      .take(101)
    const history = all.filter((x) => !x.reversed)
    guard(
      (all.length <= 100 &&
        history.length > 0 &&
        history.reduce((s, x) => s + x.amount, 0) === bill.paidCents &&
        history.at(-1)?.transactionId === bill.cashTransactionId) ||
        (!bill.paidOn &&
          history.length > 0 &&
          history.reduce((s, x) => s + x.amount, 0) === bill.paidCents),
      error,
    )
    await assertOpen(ctx, args.organizationId, ...history.map((item) => item.date))
    const reason = clean(args.reason ?? "", 350)
    for (const item of history) {
      if (item.transactionId) {
        const tx = await ctx.db.get(item.transactionId)
        guard(
          tx?.organizationId === org.organizationId &&
            tx.kind === "expense" &&
            tx.payableId === bill._id &&
            tx.amount === item.amount / 100 &&
            tx.date === item.date,
          error,
        )
        if (item.linked)
          await ctx.db.patch(tx._id, {
            payableId: undefined,
            stockCents: undefined,
            feeCents: undefined,
          })
        else {
          guard(tx.origin === "Contas a pagar" && tx.categoryId === bill.categoryId, error)
          await ctx.db.delete(tx._id)
        }
      }
      await ctx.db.patch(item._id, { reversed: Date.now(), reversedBy: org.authUserId, reason })
    }
    const review = await reopenExpense(ctx, org, bill)
    if (bill.approvalId && !review) await closeTask(ctx, org, bill.approvalId)
    await ctx.db.patch(bill._id, {
      status: "pending",
      paidOn: undefined,
      paidCents: undefined,
      cashTransactionId: undefined,
      installmentIds: undefined,
      approvalId: review,
      ...(review ? { reimbursementOnHold: true } : {}),
      approvedInstallments: undefined,
      approvalSnapshot: undefined,
      updatedAt,
    })
    return null
  },
})
