import { ConvexError, v } from "convex/values"
import { paginationOptsValidator } from "convex/server"

import { mutation, query } from "./_generated/server"
import { checkDasBill, checkDasPayment, dasPayments, validatePayable } from "./payables"
import { assertNewFile, isOnlyFileReference, privateFileUrl } from "./privateFiles"
import { selectProductCost } from "../lib/mercadolivre/product-costs"
import { reconcileDreCash } from "../lib/finance/dre-reconciliation"
import { businessDay, stepMonth } from "../lib/finance/payment-calendar"
import { countsInCash, isCreditExpense, isPaidCredit, isPendingCredit } from "../lib/finance/cash"
import { assertOpen, latestClose } from "./periodLock"
import { workspaceMlAccount, requireIntegrationServerKey } from "./integrationAccess"

import { addMonthsIsoDate, attachmentDedupeKey, firstDayOfIsoMonth } from "./dedupeHelpers"
import type { Doc, Id } from "./_generated/dataModel"
import type { MutationCtx, QueryCtx } from "./_generated/server"
import {
  requireActiveOrg,
  requireOrgPermission,
  requireAuthenticatedUser,
  isPlatformAdminUser,
  type OrganizationPermission,
} from "./tenant"

type FinanceCtx = QueryCtx | MutationCtx
type FinanceScope = {
  userId: string
  organizationId: Id<"organizations">
}

async function resolveFinanceScope(
  ctx: FinanceCtx,
  permission?: OrganizationPermission,
  organizationId?: Id<"organizations">,
): Promise<FinanceScope> {
  const activeOrg = permission
    ? await requireOrgPermission(ctx, permission, organizationId)
    : await requireActiveOrg(ctx, organizationId)
  return { userId: activeOrg.authUserId, organizationId: activeOrg.organizationId }
}

function belongsToFinanceScope(doc: { organizationId: Id<"organizations"> }, scope: FinanceScope) {
  return doc.organizationId === scope.organizationId
}

async function checkDocumentAccess(ctx: FinanceCtx, scope: FinanceScope, write = false) {
  const current = await requireOrgPermission(ctx, write ? "documents:manage" : "documents:view")
  if (current.organizationId !== scope.organizationId) {
    throw new Error("A empresa selecionada mudou. Reabra o documento.")
  }
}

export const getDashboardData = query({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    startDate: v.optional(v.string()),
    endDate: v.optional(v.string()),
    categoryId: v.optional(v.id("categories")),
    kind: v.optional(v.union(v.literal("all"), v.literal("income"), v.literal("expense"))),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "reports:view", args.organizationId)
    const categories = await ctx.db
      .query("categories")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    const transactions = await ctx.db
      .query("transactions")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    const bills = await ctx.db
      .query("bills")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    const filteredTransactions = transactions.filter((transaction) => {
      if (args.kind && args.kind !== "all" && transaction.kind !== args.kind) return false
      if (args.categoryId && transaction.categoryId !== args.categoryId) return false
      if (args.startDate && transaction.date < args.startDate) return false
      if (args.endDate && transaction.date > args.endDate) return false
      return true
    })

    await checkDocumentAccess(ctx, scope)
    const attachmentRows = await ctx.db
      .query("transactionAttachments")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    const visibleIds = new Set(filteredTransactions.map((tx) => tx._id))
    const transactionAttachments = attachmentRows
      .filter((row) => visibleIds.has(row.transactionId))
      .map((row) => ({
        _id: row._id,
        transactionId: row.transactionId,
        organizationId: row.organizationId,
        fileName: row.fileName,
        byteSize: row.byteSize,
        mimeType: row.mimeType,
        createdAt: row.createdAt,
        url: privateFileUrl("payment_proof", scope.organizationId, row._id),
      }))

    const returns = await ctx.db
      .query("transactionReturns")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    return {
      categories,
      transactions: filteredTransactions,
      bills: bills.filter((b) => !b.reimbursementOnHold),
      transactionAttachments,
      transactionReturns: returns.map(({ proofStorageId, ...record }) => ({
        ...record,
        hasProof: Boolean(proofStorageId),
      })),
    }
  },
})

export const addCategory = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    name: v.string(),
    kind: v.union(v.literal("income"), v.literal("expense")),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage", args.organizationId)
    const name = args.name.trim()
    if (!name) throw new ConvexError("Informe a categoria.")
    const existing = await ctx.db
      .query("categories")
      .withIndex("by_organization_and_kind_and_name", (q) =>
        q.eq("organizationId", scope.organizationId).eq("kind", args.kind).eq("name", name),
      )
      .first()
    if (existing) return existing._id
    const timestamp = Date.now()
    return ctx.db.insert("categories", {
      userId: scope.userId,
      organizationId: scope.organizationId,
      createdByUserId: scope.userId,
      name,
      kind: args.kind,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
  },
})

export const updateCategory = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    categoryId: v.id("categories"),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage", args.organizationId)
    const category = await ctx.db.get(args.categoryId)
    if (!category || !belongsToFinanceScope(category, scope)) {
      throw new Error("Categoria nao encontrada.")
    }

    await ctx.db.patch(args.categoryId, {
      name: args.name,
      updatedAt: Date.now(),
    })
  },
})

const paymentMethodValidator = v.union(
  v.literal("pix"),
  v.literal("debit"),
  v.literal("credit"),
  v.literal("boleto"),
)

const payStatusValidator = v.union(v.literal("none"), v.literal("pending"), v.literal("paid"))

// An automatic cash entry and its payable must always change in the same mutation.
function guardPayableEntry(transaction: { payableId?: Id<"bills"> }) {
  if (transaction.payableId) throw new Error("Gerencie este lançamento em Contas a pagar.")
}

type NewTransaction = Omit<Doc<"transactions">, "_id" | "_creationTime">

// An intent can create a single manual entry or an entire credit plan, atomically.
// Receipts outlive individual installments. Replaying a deleted plan must not restore it.
async function writeOnce(
  ctx: MutationCtx,
  scope: FinanceScope,
  operation: "manual" | "expense",
  requestId: string | undefined,
  entries: NewTransaction[],
) {
  const isPlan = isCreditExpense(entries[0])
  if (requestId !== undefined) {
    if (!/^[a-zA-Z0-9:_-]{1,128}$/.test(requestId))
      throw new ConvexError("Identificador de lançamento inválido.")
    const receipt = await ctx.db
      .query("financeRequests")
      .withIndex("by_organization_and_createdByUserId_and_requestId", (q) =>
        q
          .eq("organizationId", scope.organizationId)
          .eq("createdByUserId", scope.userId)
          .eq("requestId", requestId),
      )
      .unique()
    if (receipt) {
      const original = await Promise.all(receipt.transactionIds.map((id) => ctx.db.get(id)))
      const fields = [
        "kind",
        "date",
        "amount",
        "description",
        "categoryId",
        "origin",
        "expenseType",
        "periodicity",
        "paymentMethod",
        "installmentCount",
        "installmentIndex",
        "linkedSourceTransactionId",
        "taxPeriod",
      ] as const
      if (
        receipt.operation !== operation ||
        original.length !== entries.length ||
        original.some(
          (tx, i) =>
            !tx ||
            tx.organizationId !== scope.organizationId ||
            tx.createdByUserId !== scope.userId ||
            (!isPlan && tx.payStatus !== entries[i].payStatus) ||
            fields.some((k) => tx[k] !== entries[i][k]),
        )
      )
        throw new ConvexError(
          "Solicitação já processada. Confira os lançamentos antes de tentar novamente.",
        )
      return { transactionIds: receipt.transactionIds, planId: original[0]?.installmentPlanId }
    }
  }
  await assertOpen(ctx, scope.organizationId, ...entries.flatMap((e) => [e.date, e.taxPeriod]))
  const transactionIds: Id<"transactions">[] = []
  let planId: string | undefined
  for (const entry of entries) {
    if (entry.taxPeriod)
      await checkDasPayment(ctx, scope.organizationId, entry.taxPeriod, entry.description)
    const id = await ctx.db.insert("transactions", { ...entry, installmentPlanId: planId })
    transactionIds.push(id)
    // Equal purchases may be distinct. Use the first generated ID, never amount or date.
    if (isPlan && !planId) {
      planId = `credit_${id}`
      await ctx.db.patch(id, { installmentPlanId: planId })
    }
  }
  if (requestId !== undefined) {
    await ctx.db.insert("financeRequests", {
      organizationId: scope.organizationId,
      createdByUserId: scope.userId,
      operation,
      requestId,
      transactionIds,
    })
  }
  return { transactionIds, planId }
}

function validateMoneyAndDate(amount: number, value: string) {
  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > 999999999.99 ||
    Math.round(amount * 100) / 100 !== amount
  )
    throw new ConvexError("Valor deve ser maior que zero e ter até duas casas decimais.")
  if (
    !/^20\d{2}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new ConvexError("Data do lançamento inválida.")
}

function guardDirectCredit(input: Partial<NewTransaction>) {
  if (
    (input.paymentMethod === "credit" && input.kind === "expense") ||
    input.installmentPlanId != null ||
    input.installmentCount != null ||
    input.installmentIndex != null
  )
    throw new ConvexError(
      "Use o parcelamento de crédito e faça a baixa pela fatura em Contas a pagar.",
    )
}

function validateTaxPayment(
  period: string | undefined,
  entry: {
    kind: string
    date: string
    payStatus?: string
    linkedSourceTransactionId?: Id<"transactions">
  },
) {
  if (period === undefined) return
  if (
    entry.kind !== "expense" ||
    entry.linkedSourceTransactionId ||
    entry.payStatus === "pending" ||
    !/^20\d{2}-(0[1-9]|1[0-2])$/.test(period) ||
    period > entry.date.slice(0, 7) ||
    entry.date > businessDay()
  )
    throw new ConvexError("Confira a competência e a data do pagamento do imposto.")
}

export const addTransaction = mutation({
  returns: v.id("transactions"),
  args: {
    taxPeriod: v.optional(v.string()),
    requestId: v.optional(v.string()),
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    kind: v.union(v.literal("income"), v.literal("expense")),
    amount: v.number(),
    date: v.string(),
    description: v.string(),
    categoryId: v.id("categories"),
    origin: v.optional(v.string()),
    expenseType: v.optional(v.union(v.literal("fixed"), v.literal("variable"))),
    periodicity: v.optional(
      v.union(
        v.literal("one_time"),
        v.literal("weekly"),
        v.literal("monthly"),
        v.literal("quarterly"),
        v.literal("semiannual"),
        v.literal("annual"),
      ),
    ),
    paymentMethod: v.optional(paymentMethodValidator),
    installmentPlanId: v.optional(v.string()),
    installmentIndex: v.optional(v.number()),
    installmentCount: v.optional(v.number()),
    payStatus: v.optional(payStatusValidator),
    linkedSourceTransactionId: v.optional(v.id("transactions")),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage", args.organizationId)
    validateMoneyAndDate(args.amount, args.date)
    if (!args.description.trim()) {
      throw new Error("Descricao obrigatoria.")
    }
    const category = await ctx.db.get(args.categoryId)
    if (!category || !belongsToFinanceScope(category, scope) || category.kind !== args.kind) {
      throw new Error("Categoria invalida para esta operacao.")
    }

    if (args.linkedSourceTransactionId) {
      const source = await ctx.db.get(args.linkedSourceTransactionId)
      if (!source || !belongsToFinanceScope(source, scope))
        throw new Error("Lançamento de origem não encontrado.")
      guardPayableEntry(source)
      if (args.kind === "expense" && isCreditExpense(source))
        throw new ConvexError("Quite a parcela pela fatura em Contas a pagar.")
    }
    guardDirectCredit(args)
    validateTaxPayment(args.taxPeriod, args)
    const now = Date.now()
    const result = await writeOnce(ctx, scope, "manual", args.requestId, [
      {
        userId: scope.userId,
        organizationId: scope.organizationId,
        createdByUserId: scope.userId,
        kind: args.kind,
        amount: args.amount,
        date: args.date,
        description: args.description.trim(),
        taxPeriod: args.taxPeriod,
        categoryId: args.categoryId,
        origin: args.origin,
        expenseType: args.expenseType,
        periodicity: args.periodicity,
        createdAt: now,
        ...(args.paymentMethod !== undefined && { paymentMethod: args.paymentMethod }),
        ...(args.payStatus !== undefined && { payStatus: args.payStatus }),
        ...(args.linkedSourceTransactionId !== undefined && {
          linkedSourceTransactionId: args.linkedSourceTransactionId,
        }),
      },
    ])
    return result.transactionIds[0]
  },
})

export const updateTransaction = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    transactionId: v.id("transactions"),
    kind: v.union(v.literal("income"), v.literal("expense")),
    amount: v.number(),
    date: v.string(),
    description: v.string(),
    categoryId: v.id("categories"),
    origin: v.optional(v.string()),
    expenseType: v.optional(v.union(v.literal("fixed"), v.literal("variable"))),
    periodicity: v.optional(
      v.union(
        v.literal("one_time"),
        v.literal("weekly"),
        v.literal("monthly"),
        v.literal("quarterly"),
        v.literal("semiannual"),
        v.literal("annual"),
      ),
    ),
    paymentMethod: v.optional(paymentMethodValidator),
    installmentPlanId: v.optional(v.string()),
    installmentIndex: v.optional(v.number()),
    installmentCount: v.optional(v.number()),
    payStatus: v.optional(payStatusValidator),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage", args.organizationId)
    validateMoneyAndDate(args.amount, args.date)
    if (!args.description.trim()) {
      throw new Error("Descricao obrigatoria.")
    }
    const transaction = await ctx.db.get(args.transactionId)
    if (!transaction || !belongsToFinanceScope(transaction, scope)) {
      throw new Error("Lancamento nao encontrado.")
    }
    guardPayableEntry(transaction)
    await assertOpen(ctx, scope.organizationId, transaction.date, transaction.taxPeriod, args.date)
    validateTaxPayment(transaction.taxPeriod, args)
    await checkDasPayment(
      ctx,
      scope.organizationId,
      transaction.taxPeriod,
      args.description,
      transaction._id,
    )
    guardDirectCredit(transaction)
    guardDirectCredit({ ...args, paymentMethod: args.paymentMethod ?? transaction.paymentMethod })

    const category = await ctx.db.get(args.categoryId)
    if (!category || !belongsToFinanceScope(category, scope) || category.kind !== args.kind) {
      throw new Error("Categoria invalida para o lancamento.")
    }

    await ctx.db.patch(args.transactionId, {
      kind: args.kind,
      amount: args.amount,
      date: args.date,
      description: args.description.trim(),
      categoryId: args.categoryId,
      origin: args.origin,
      expenseType: args.expenseType,
      periodicity: args.periodicity,
      ...(args.paymentMethod !== undefined && { paymentMethod: args.paymentMethod }),
      ...(args.payStatus !== undefined && { payStatus: args.payStatus }),
    })
  },
})

async function deleteAttachmentsForTransaction(
  ctx: MutationCtx,
  scope: FinanceScope,
  transactionId: Id<"transactions">,
) {
  const rows = await ctx.db
    .query("transactionAttachments")
    .withIndex("by_transaction", (q) => q.eq("transactionId", transactionId))
    .collect()
  if (rows.length) await checkDocumentAccess(ctx, scope, true)
  for (const row of rows) {
    if (!belongsToFinanceScope(row, scope)) throw new Error("Vínculo de anexo inválido.")
    if (await isOnlyFileReference(ctx, row.storageId, row._id))
      await ctx.storage.delete(row.storageId as Id<"_storage">)
    await ctx.db.delete(row._id)
  }
}

async function deleteOneTransaction(
  ctx: MutationCtx,
  scope: FinanceScope,
  transactionId: Id<"transactions">,
) {
  const transaction = await ctx.db.get(transactionId)
  if (!transaction || !belongsToFinanceScope(transaction, scope)) {
    throw new Error("Lancamento nao encontrado.")
  }
  guardPayableEntry(transaction)

  await assertOpen(ctx, scope.organizationId, transaction.date, transaction.taxPeriod)
  // Sales linked to stock movement must be managed in estoque module.
  if (transaction.origin === "Venda online") {
    throw new Error("Lancamentos de venda devem ser alterados no estoque.")
  }

  const asReturn = await ctx.db
    .query("transactionReturns")
    .withIndex("by_organization_source_transaction", (q) =>
      q.eq("organizationId", scope.organizationId).eq("sourceTransactionId", transactionId),
    )
    .first()

  if (asReturn) {
    throw new Error(
      "Este lancamento tem devolucao iniciada. Remova a devolucao antes de excluir o original.",
    )
  }

  const creditOfReturn = await ctx.db
    .query("transactionReturns")
    .withIndex("by_credit_transaction", (q) => q.eq("creditTransactionId", transactionId))
    .first()

  if (creditOfReturn && belongsToFinanceScope(creditOfReturn, scope)) {
    const original = await ctx.db.get(creditOfReturn.sourceTransactionId)
    if (original?.organizationId === scope.organizationId)
      await assertOpen(ctx, scope.organizationId, original.taxPeriod)
    await ctx.db.delete(creditOfReturn._id)
  }

  await deleteAttachmentsForTransaction(ctx, scope, transactionId)
  await ctx.db.delete(transactionId)
}

export const deleteTransaction = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    transactionId: v.id("transactions"),
    installmentScope: v.optional(v.union(v.literal("single"), v.literal("this_and_future"))),
  },
  handler: async (ctx, args) => {
    const financeScope = await resolveFinanceScope(ctx, "finance:manage", args.organizationId)
    const transaction = await ctx.db.get(args.transactionId)
    if (!transaction || !belongsToFinanceScope(transaction, financeScope)) {
      throw new Error("Lancamento nao encontrado.")
    }

    const installmentScope = args.installmentScope ?? "single"

    if (installmentScope === "this_and_future") {
      const planId = transaction.installmentPlanId
      const index = transaction.installmentIndex
      if (!planId || index == null) {
        throw new Error("Este lancamento nao faz parte de um parcelamento no cartao.")
      }

      const toDelete = await ctx.db
        .query("transactions")
        .withIndex("by_organization", (q) => q.eq("organizationId", financeScope.organizationId))
        .filter((q) =>
          q.and(
            q.eq(q.field("installmentPlanId"), planId),
            q.gte(q.field("installmentIndex"), index),
          ),
        )
        .collect()

      toDelete.sort((a, b) => (a.installmentIndex ?? 0) - (b.installmentIndex ?? 0))
      for (const row of toDelete) {
        await deleteOneTransaction(ctx, financeScope, row._id)
      }
      return { deletedCount: toDelete.length }
    }

    await deleteOneTransaction(ctx, financeScope, args.transactionId)
    return { deletedCount: 1 }
  },
})

export const addBill = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    title: v.string(),
    amount: v.number(),
    dueDate: v.string(),
    status: v.union(v.literal("paid"), v.literal("pending"), v.literal("overdue")),
    kind: v.union(v.literal("payable"), v.literal("receivable")),
    categoryId: v.id("categories"),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage", args.organizationId)
    const category = await ctx.db.get(args.categoryId)
    if (
      !category ||
      !belongsToFinanceScope(category, scope) ||
      (args.kind === "payable" && category.kind !== "expense")
    ) {
      throw new Error("Categoria invalida para esta conta.")
    }
    if (args.kind === "payable" && args.status === "paid")
      throw new Error("A baixa exige aprovação em Contas a pagar.")
    if (args.kind === "payable") {
      validatePayable({ ...args, type: "other", note: "" })
      await checkDasBill(ctx, scope.organizationId, args.title, args.dueDate)
    }

    const timestamp = Date.now()
    return ctx.db.insert("bills", {
      userId: scope.userId,
      organizationId: scope.organizationId,
      createdByUserId: scope.userId,
      title: args.title.trim(),
      amount: args.amount,
      dueDate: args.dueDate,
      status: args.status,
      kind: args.kind,
      categoryId: args.categoryId,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
  },
})

export const updateBillStatus = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    billId: v.id("bills"),
    status: v.union(v.literal("paid"), v.literal("pending"), v.literal("overdue")),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage", args.organizationId)
    const bill = await ctx.db.get(args.billId)
    if (!bill || !belongsToFinanceScope(bill, scope)) {
      throw new Error("Conta nao encontrada.")
    }

    if (bill.kind === "payable" || bill.type || bill.paidOn || bill.cashTransactionId)
      throw new Error("Gerencie esta conta em Contas a pagar.")
    await ctx.db.patch(args.billId, {
      status: args.status,
      updatedAt: Date.now(),
    })
  },
})

export const ensureEcommerceSetup = mutation({
  args: { userId: v.optional(v.string()) },
  handler: async (ctx) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage")
    const existingCategories = await ctx.db
      .query("categories")
      .withIndex("by_organization", (queryBuilder) =>
        queryBuilder.eq("organizationId", scope.organizationId),
      )
      .collect()

    const byNameAndKind = new Set(
      existingCategories.map((category) => `${category.kind}:${category.name.toLowerCase()}`),
    )

    const defaultCategories: Array<{
      name: string
      kind: "income" | "expense"
    }> = [
      { name: "Vendas de produtos", kind: "income" },
      { name: "Devolucoes e creditos", kind: "income" },
      { name: "Ferramentas", kind: "expense" },
      { name: "Investimentos", kind: "expense" },
      { name: "Saques", kind: "expense" },
      { name: "Operacional", kind: "expense" },
    ]

    const now = Date.now()
    for (const category of defaultCategories) {
      const key = `${category.kind}:${category.name.toLowerCase()}`
      if (byNameAndKind.has(key)) continue
      await ctx.db.insert("categories", {
        userId: scope.userId,
        organizationId: scope.organizationId,
        createdByUserId: scope.userId,
        name: category.name,
        kind: category.kind,
        createdAt: now,
        updatedAt: now,
      })
    }
  },
})

/** URL curta para POST do ficheiro; o cliente recebe { storageId } no JSON de resposta. */
export const generateAttachmentUploadUrl = mutation({
  args: { userId: v.optional(v.string()) },
  handler: async (ctx) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage")
    await checkDocumentAccess(ctx, scope, true)
    return await ctx.storage.generateUploadUrl()
  },
})

export const registerTransactionAttachment = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    transactionId: v.id("transactions"),
    storageId: v.string(),
    fileName: v.string(),
    byteSize: v.number(),
    mimeType: v.string(),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage", args.organizationId)
    await checkDocumentAccess(ctx, scope, true)
    const tx = await ctx.db.get(args.transactionId)
    if (!tx || !belongsToFinanceScope(tx, scope)) {
      throw new Error("Lancamento nao encontrado.")
    }
    guardPayableEntry(tx)

    const dedupeKey = attachmentDedupeKey(
      scope.userId,
      args.transactionId,
      args.fileName,
      args.byteSize,
    )

    const existing = await ctx.db
      .query("transactionAttachments")
      .withIndex("by_dedupe_key", (q) => q.eq("dedupeKey", dedupeKey))
      .first()
    if (existing) {
      if (
        !belongsToFinanceScope(existing, scope) ||
        existing.transactionId !== args.transactionId ||
        existing.storageId !== args.storageId
      ) {
        throw new Error(
          "Já existe um comprovante com esse nome e tamanho. Confira o arquivo antes de enviar outro.",
        )
      }
      return existing._id
    }

    await assertNewFile(
      ctx,
      args.storageId,
      args.byteSize,
      args.mimeType,
      args.fileName,
      "payment_proof",
    )
    const now = Date.now()
    return await ctx.db.insert("transactionAttachments", {
      userId: scope.userId,
      organizationId: scope.organizationId,
      uploadedByUserId: scope.userId,
      transactionId: args.transactionId,
      storageId: args.storageId,
      fileName: args.fileName.trim(),
      byteSize: args.byteSize,
      mimeType: args.mimeType,
      dedupeKey,
      createdAt: now,
    })
  },
})

export const getAttachmentUrl = query({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    attachmentId: v.id("transactionAttachments"),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "reports:view", args.organizationId)
    await checkDocumentAccess(ctx, scope)
    const row = await ctx.db.get(args.attachmentId)
    if (!row || !belongsToFinanceScope(row, scope)) {
      return null
    }
    const transaction = await ctx.db.get(row.transactionId)
    if (!transaction || !belongsToFinanceScope(transaction, scope)) return null
    return privateFileUrl("payment_proof", scope.organizationId, row._id)
  },
})

export const deleteTransactionAttachment = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    attachmentId: v.id("transactionAttachments"),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage", args.organizationId)
    await checkDocumentAccess(ctx, scope, true)
    const row = await ctx.db.get(args.attachmentId)
    if (!row || !belongsToFinanceScope(row, scope)) {
      throw new Error("Anexo nao encontrado.")
    }
    const transaction = await ctx.db.get(row.transactionId)
    if (!transaction || !belongsToFinanceScope(transaction, scope))
      throw new Error("Anexo não encontrado.")
    if (await isOnlyFileReference(ctx, row.storageId, row._id))
      await ctx.storage.delete(row.storageId as Id<"_storage">)
    await ctx.db.delete(args.attachmentId)
  },
})

/** Compra/despesa com Pix, Debito ou Credito (parcelas). Dedupe por plano+indice. */
export const addExpenseWithPayment = mutation({
  args: {
    requestId: v.optional(v.string()),
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    amount: v.number(),
    date: v.string(),
    description: v.string(),
    categoryId: v.id("categories"),
    expenseType: v.optional(v.union(v.literal("fixed"), v.literal("variable"))),
    periodicity: v.optional(
      v.union(
        v.literal("one_time"),
        v.literal("weekly"),
        v.literal("monthly"),
        v.literal("quarterly"),
        v.literal("semiannual"),
        v.literal("annual"),
      ),
    ),
    paymentMethod: paymentMethodValidator,
    installmentCount: v.optional(v.number()),
    firstChargeDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage", args.organizationId)
    const category = await ctx.db.get(args.categoryId)
    if (!category || !belongsToFinanceScope(category, scope) || category.kind !== "expense") {
      throw new Error("Categoria de despesa invalida.")
    }
    validateMoneyAndDate(args.amount, args.date)
    if (!args.description.trim()) {
      throw new Error("Descricao obrigatoria.")
    }

    const now = Date.now()

    if (args.paymentMethod === "credit") {
      const count = args.installmentCount ?? 1
      const totalCents = Math.round(args.amount * 100)
      if (!Number.isInteger(count) || count < 1 || count > 24 || count > totalCents)
        throw new ConvexError("Escolha de 1 a 24 parcelas de pelo menos um centavo.")
      const firstDate = args.firstChargeDate ?? args.date
      validateMoneyAndDate(args.amount, firstDate)
      const first = firstDayOfIsoMonth(firstDate)
      const baseCents = Math.floor(totalCents / count)
      const remainderCents = totalCents % count
      const entries = Array.from(
        { length: count },
        (_, i): NewTransaction => ({
          userId: scope.userId,
          organizationId: scope.organizationId,
          createdByUserId: scope.userId,
          kind: "expense",
          amount: (baseCents + (i < remainderCents ? 1 : 0)) / 100,
          date: addMonthsIsoDate(first, i),
          description: `${args.description.trim()} — Parcela ${i + 1} de ${count}`,
          categoryId: args.categoryId,
          expenseType: args.expenseType,
          periodicity: args.periodicity,
          createdAt: now,
          paymentMethod: "credit",
          installmentIndex: i + 1,
          installmentCount: count,
          payStatus: "pending",
        }),
      )
      if (entries[count - 1].date > "2099-12-31")
        throw new ConvexError("A última parcela deve ser até 2099.")
      const { planId, transactionIds } = await writeOnce(
        ctx,
        scope,
        "expense",
        args.requestId,
        entries,
      )
      if (!planId) throw new ConvexError("Não foi possível identificar o parcelamento.")
      return { kind: "installments" as const, planId, transactionIds }
    }

    const pay =
      args.paymentMethod === "pix"
        ? ("none" as const)
        : args.paymentMethod === "debit"
          ? ("paid" as const)
          : ("none" as const)

    const { transactionIds } = await writeOnce(ctx, scope, "expense", args.requestId, [
      {
        userId: scope.userId,
        organizationId: scope.organizationId,
        createdByUserId: scope.userId,
        kind: "expense",
        amount: args.amount,
        date: args.date,
        description: args.description.trim(),
        categoryId: args.categoryId,
        expenseType: args.expenseType,
        periodicity: args.periodicity,
        createdAt: now,
        paymentMethod: args.paymentMethod,
        payStatus: pay,
      },
    ])
    return { kind: "single" as const, transactionIds }
  },
})

export const markInstallmentPaid = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    transactionId: v.id("transactions"),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage", args.organizationId)
    const tx = await ctx.db.get(args.transactionId)
    if (!tx || !belongsToFinanceScope(tx, scope)) {
      throw new Error("Lancamento nao encontrado.")
    }
    guardPayableEntry(tx)
    if (tx.payStatus === "paid") return
    await assertOpen(ctx, scope.organizationId, tx.date, tx.taxPeriod)
    if (isCreditExpense(tx)) throw new ConvexError("Quite a parcela pela fatura em Contas a pagar.")
    await ctx.db.patch(args.transactionId, {
      payStatus: "paid",
    })
  },
})

export const startReturnForTransaction = mutation({
  args: {
    userId: v.optional(v.string()),
    organizationId: v.optional(v.id("organizations")),
    sourceTransactionId: v.id("transactions"),
    reason: v.union(
      v.literal("defect"),
      v.literal("wrong_item"),
      v.literal("regret"),
      v.literal("other"),
    ),
    note: v.string(),
    proofStorageId: v.optional(v.string()),
    proofFileName: v.optional(v.string()),
    productId: v.optional(v.id("stockProducts")),
    creditAmount: v.number(),
  },
  handler: async (ctx, args) => {
    const scope = await resolveFinanceScope(ctx, "finance:manage", args.organizationId)
    const source = await ctx.db.get(args.sourceTransactionId)
    if (!source || !belongsToFinanceScope(source, scope)) {
      throw new Error("Lancamento origem nao encontrado.")
    }
    guardPayableEntry(source)
    await assertOpen(ctx, scope.organizationId, source.taxPeriod, businessDay())
    if (
      source.kind !== "expense" ||
      source.payStatus === "pending" ||
      !Number.isFinite(args.creditAmount) ||
      args.creditAmount <= 0 ||
      args.creditAmount > source.amount
    ) {
      throw new Error("Confira o gasto quitado e o valor do crédito.")
    }
    if (args.productId) {
      await requireOrgPermission(ctx, "stock:manage", scope.organizationId)
      const product = await ctx.db.get(args.productId)
      if (!product || !belongsToFinanceScope(product, scope))
        throw new Error("Produto não encontrado.")
    }
    if (args.proofStorageId !== undefined) {
      await checkDocumentAccess(ctx, scope, true)
      const id = ctx.db.system.normalizeId("_storage", args.proofStorageId)
      const meta = id && (await ctx.db.system.get("_storage", id))
      const mime = meta?.contentType?.split(";")[0].trim().toLowerCase()
      const extension = mime === "application/pdf" ? "pdf" : mime?.split("/")[1]
      const fileName = args.proofFileName?.trim() || (extension && `comprovante.${extension}`)
      if (!meta || !fileName) throw new Error("Comprovante inválido.")
      await assertNewFile(
        ctx,
        args.proofStorageId,
        meta.size,
        mime ?? "",
        fileName,
        "payment_proof",
      )
    }

    const dup = await ctx.db
      .query("transactionReturns")
      .withIndex("by_organization_source_transaction", (q) =>
        q
          .eq("organizationId", scope.organizationId)
          .eq("sourceTransactionId", args.sourceTransactionId),
      )
      .first()
    if (dup) {
      throw new Error("Ja existe devolucao para este lancamento.")
    }

    const categories = await ctx.db
      .query("categories")
      .withIndex("by_organization", (q) => q.eq("organizationId", scope.organizationId))
      .collect()
    let devCat = categories.find(
      (c) => c.kind === "income" && c.name.toLowerCase() === "devolucoes e creditos",
    )?._id
    if (!devCat) {
      const now = Date.now()
      devCat = await ctx.db.insert("categories", {
        userId: scope.userId,
        organizationId: scope.organizationId,
        createdByUserId: scope.userId,
        name: "Devolucoes e creditos",
        kind: "income",
        createdAt: now,
        updatedAt: now,
      })
    }

    const now = Date.now()
    const creditId = await ctx.db.insert("transactions", {
      userId: scope.userId,
      organizationId: scope.organizationId,
      createdByUserId: scope.userId,
      kind: "income",
      amount: args.creditAmount,
      date: new Date().toISOString().slice(0, 10),
      description: `Estorno / devolucao — ref. ${args.sourceTransactionId}`,
      categoryId: devCat,
      createdAt: now,
      linkedSourceTransactionId: args.sourceTransactionId,
    })

    await ctx.db.insert("transactionReturns", {
      userId: scope.userId,
      organizationId: scope.organizationId,
      createdByUserId: scope.userId,
      sourceTransactionId: args.sourceTransactionId,
      reason: args.reason,
      note: args.note.trim(),
      proofStorageId: args.proofStorageId,
      creditTransactionId: creditId,
      productId: args.productId,
      createdAt: now,
    })

    if (args.productId) {
      const product = await ctx.db.get(args.productId)
      if (product && belongsToFinanceScope(product, scope)) {
        const prev = product.kanbanStatus ?? "purchased"
        await ctx.db.insert("productKanbanEvents", {
          userId: scope.userId,
          organizationId: scope.organizationId,
          createdByUserId: scope.userId,
          productId: args.productId,
          fromStatus: prev,
          toStatus: "returned",
          note: "Devolucao iniciada",
          createdAt: now,
        })
        await ctx.db.patch(args.productId, {
          kanbanStatus: "returned",
          updatedAt: now,
        })
      }
    }

    return { creditTransactionId: creditId }
  },
})

async function readCash(
  ctx: FinanceCtx,
  organizationId: Id<"organizations">,
  startDate: string,
  endDate: string,
) {
  const [categories, records] = await Promise.all([
    ctx.db
      .query("categories")
      .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
      .take(201),
    ctx.db
      .query("transactions")
      .withIndex("by_organization_date", (q) =>
        q.eq("organizationId", organizationId).gte("date", startDate).lte("date", endDate),
      )
      .order("desc")
      .take(2001),
  ])

  return { categories, records }
}

function dreRange(month: string) {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new ConvexError("Mês inválido.")
  const [y, m] = month.split("-").map(Number)
  return { start: month + "-01", end: month + "-" + new Date(Date.UTC(y, m, 0)).getUTCDate() }
}

function savedDre(ctx: FinanceCtx, organizationId: Id<"organizations">, month: string) {
  return ctx.db
    .query("financeDreSelections")
    .withIndex("by_organizationId_and_month", (q) =>
      q.eq("organizationId", organizationId).eq("month", month),
    )
    .unique()
}

async function readDre(
  ctx: FinanceCtx,
  organizationId: Id<"organizations">,
  start: string,
  end: string,
  { categories, records }: Awaited<ReturnType<typeof readCash>>,
) {
  const month = start.slice(0, 7)
  const range = dreRange(month)
  if (start !== range.start || end !== range.end)
    throw new ConvexError("Use um mês completo na DRE.")
  if (records.length > 2000 || categories.length > 200) return null
  // Resolve only payments behind cash entries. Never infer a tax or an
  // invoice by matching category names, even for manually linked debits.
  const ids = [
    ...new Set(records.flatMap((t) => (countsInCash(t) && t.payableId ? [t.payableId] : []))),
  ]
  if (ids.length > 500) return null
  const refs = await Promise.all(ids.map((id) => ctx.db.get(id)))
  const bills = refs.flatMap((b) =>
    b && b.organizationId === organizationId && b.kind === "payable" ? [b] : [],
  )
  const report = reconcileDreCash(records, categories, bills)
  // Bind the selection to its source movements, including replacements for
  // the same value. Save only a digest, never an amount or a calculated DRE.
  const input = JSON.stringify([
    month,
    report,
    records.map((t) => [
      t._id,
      t.categoryId,
      t.amount,
      t.payableId,
      t.stockCents,
      t.feeCents,
      t.payStatus,
      t.externalSource,
      t.date,
      ...(t.taxPeriod ? [t.taxPeriod] : []),
    ]),
  ])
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input))
  const basis = Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("")
  const saved = await savedDre(ctx, organizationId, month)
  const active = new Set(report.groups.map((c) => c.id))
  return {
    ...report,
    basis,
    stale: !!saved && saved.basis !== basis,
    revision: saved?.revision ?? 0,
    selected: saved?.groups.filter((id) => active.has(id)) ?? [],
    updatedAt: saved?.updatedAt ?? null,
  }
}

export const saveDreSelection = mutation({
  args: {
    organizationId: v.id("organizations"),
    month: v.string(),
    groups: v.array(v.string()),
    revision: v.number(),
    basis: v.string(),
  },
  handler: async (ctx, a) => {
    const { organizationId, authUserId } = await requireOrgPermission(
      ctx,
      "finance:manage",
      a.organizationId,
    )
    const { start, end } = dreRange(a.month)
    await assertOpen(ctx, organizationId, a.month)
    const data = await readDre(
      ctx,
      organizationId,
      start,
      end,
      await readCash(ctx, organizationId, start, end),
    )
    if (!data || data.needsReview)
      throw new ConvexError("Confira as pendências do caixa antes de salvar.")
    if (data.basis !== a.basis || data.revision !== a.revision)
      throw new ConvexError("A conciliação mudou. Recarregue e revise os lançamentos.")
    const valid = new Set(data.groups.map((c) => c.id))
    if (
      a.groups.length > valid.size ||
      new Set(a.groups).size !== a.groups.length ||
      a.groups.some((id) => !valid.has(id))
    )
      throw new ConvexError("Seleção inválida para esta empresa e mês.")
    const current = await savedDre(ctx, organizationId, a.month)
    const fields = {
      groups: a.groups,
      basis: data.basis,
      revision: data.revision + 1,
      updatedAt: Date.now(),
      updatedBy: authUserId,
    }
    if (current) await ctx.db.patch(current._id, fields)
    else await ctx.db.insert("financeDreSelections", { ...fields, organizationId, month: a.month })
    return fields.revision
  },
})

/** Bounded, date-indexed dashboard summary: no approximated totals on truncated data. */
export const getWorkspaceSummary = query({
  args: {
    organizationId: v.id("organizations"),
    startDate: v.string(),
    endDate: v.string(),
    includeDre: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const scope = await requireOrgPermission(ctx, "reports:view", args.organizationId)
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(args.startDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(args.endDate) ||
      args.startDate > args.endDate
    ) {
      throw new Error("Periodo invalido.")
    }
    const { categories, records } = await readCash(
      ctx,
      scope.organizationId,
      args.startDate,
      args.endDate,
    )
    // The read limit applies before separating commitments. A hidden installment
    // must never make a truncated period appear complete.
    const complete = records.length <= 2000
    const transactions = records.filter(countsInCash)
    const pending = records.filter(isPendingCredit)
    const sum = (kind: "income" | "expense") =>
      transactions
        .filter((t) => t.kind === kind)
        .reduce((total, tx) => total + Math.round(tx.amount * 100), 0)
    const income = complete ? sum("income") / 100 : null
    const expense = complete ? sum("expense") / 100 : null
    const categoryTotals =
      complete && categories.length <= 200
        ? categories.flatMap((category) => {
            const matching = transactions.filter((tx) => tx.categoryId === category._id)
            if (!matching.length) return []
            return [
              {
                id: category._id,
                name: category.name,
                kind: category.kind,
                amount:
                  matching
                    .filter((t) => t.kind === category.kind)
                    .reduce((n, t) => n + Math.round(t.amount * 100), 0) / 100,
              },
            ]
          })
        : []
    const reconciliation = args.includeDre
      ? await readDre(ctx, scope.organizationId, args.startDate, args.endDate, {
          categories,
          records,
        })
      : null
    const repeats = new Map<
      string,
      { amount: number; date: string; description: string; count: number }
    >()
    if (args.includeDre && complete)
      for (const tx of transactions) {
        const key = JSON.stringify([
          tx.kind,
          tx.date,
          tx.amount,
          tx.categoryId,
          tx.description.trim().toLowerCase(),
        ])
        const row = repeats.get(key)
        if (row) row.count++
        else
          repeats.set(key, {
            date: tx.date,
            amount: tx.amount,
            description: tx.description.slice(0, 100),
            count: 1,
          })
      }
    return {
      ...(args.includeDre
        ? { possibleRepeats: [...repeats.values()].filter((r) => r.count > 1).slice(0, 30) }
        : {}),
      reconciliation,
      pendingCredit: complete
        ? {
            count: pending.length,
            amount: pending.reduce((sum, t) => sum + Math.round(t.amount * 100), 0) / 100,
          }
        : null,
      hasPaidCredit: transactions.some(isPaidCredit),
      categoryTotals,
      dreTotals: args.includeDre
        ? (reconciliation?.groups ?? [])
        : categoryTotals.flatMap((c) => {
            const matching = transactions.filter((t) => t.categoryId === c.id && t.kind === c.kind)
            const stock = matching.reduce((n, t) => n + (t.stockCents ?? 0), 0)
            const fees = matching.reduce((n, t) => n + (t.feeCents ?? 0), 0)
            const other = Math.round(c.amount * 100) - stock - fees
            return [
              ...(other ? [{ ...c, amount: other / 100 }] : []),
              ...(fees
                ? [
                    {
                      ...c,
                      id: c.id + "-fees",
                      name: "Encargos de cartão · " + c.name,
                      amount: fees / 100,
                    },
                  ]
                : []),
            ]
          }),
      income,
      expense,
      result:
        income === null || expense === null ? null : Math.round((income - expense) * 100) / 100,
      transactions: transactions.slice(0, 5),
      categories: categories.slice(0, 200),
      categoriesTruncated: categories.length > 200,
      complete,
      hasMore: transactions.length > 100,
    }
  },
})

/** The raw history remains available in getDashboardData. */
export const listWorkspaceTransactions = query({
  args: {
    organizationId: v.id("organizations"),
    startDate: v.string(),
    endDate: v.string(),
    pendingCreditOnly: v.optional(v.boolean()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const scope = await requireOrgPermission(ctx, "reports:view", args.organizationId)
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(args.startDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(args.endDate) ||
      args.startDate > args.endDate
    )
      throw new Error("Periodo invalido.")
    const result = await ctx.db
      .query("transactions")
      .withIndex("by_organization_date", (q) =>
        q
          .eq("organizationId", scope.organizationId)
          .gte("date", args.startDate)
          .lte("date", args.endDate),
      )
      .order("desc")
      .paginate(args.paginationOpts)
    // Keep the indexed page's cursor and isDone even when all its rows belong
    // to the other view. A later page may contain more posted movements.
    return {
      ...result,
      page: result.page.filter(args.pendingCreditOnly ? isPendingCredit : countsInCash),
    }
  },
})

const taxHistoryArgs = { organizationId: v.id("organizations"), month: v.string() }
const taxHistoryRows = v.array(
  v.object({
    month: v.string(),
    cents: v.number(),
    source: v.union(v.literal("manual"), v.literal("ml")),
  }),
)

// One revision per organization also protects edits in overlapping reporting windows.
async function readTaxHistory(ctx: FinanceCtx, organizationId: Id<"organizations">, month: string) {
  const [profile, rows] = await Promise.all([
    ctx.db
      .query("financeTaxProfiles")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", organizationId))
      .unique(),
    ctx.db
      .query("financeTaxHistory")
      .withIndex("by_organizationId_and_month", (q) =>
        q
          .eq("organizationId", organizationId)
          .gte("month", stepMonth(month, -13))
          .lte("month", month),
      )
      .take(14),
  ])
  return { profile, rows }
}

function guideAmount(amount: number) {
  const cents = Math.round(amount * 100)
  return Number.isSafeInteger(cents) && cents > 0 && cents / 100 === amount ? cents : null
}

async function dasGuideCents(ctx: QueryCtx, organizationId: Id<"organizations">, month: string) {
  // The guide is the full assessed amount, even when its payment also appears in cash.
  const guides = await ctx.db
    .query("bills")
    .withIndex("by_organizationId_and_dasPeriod", (q) =>
      q.eq("organizationId", organizationId).eq("dasPeriod", month),
    )
    .take(2)
  if (guides.length) {
    const [guide] = guides
    return guides.length === 1 && guide.kind === "payable" && guide.type === "tax"
      ? guideAmount(guide.amount)
      : null
  }
  // taxPeriod can also refer to other taxes. Only accept an unambiguous standalone DAS.
  const payments = await dasPayments(ctx, organizationId, month)
  const [payment] = payments.entries
  if (
    payments.partial ||
    payments.entries.length !== 1 ||
    payment.kind !== "expense" ||
    payment.payStatus === "pending" ||
    payment.payableId ||
    payment.linkedSourceTransactionId ||
    payment.stockCents ||
    payment.feeCents ||
    isCreditExpense(payment) ||
    payment.date > businessDay() ||
    payment.date.slice(0, 7) < month
  )
    return null
  const reversal = await ctx.db
    .query("transactionReturns")
    .withIndex("by_organization_source_transaction", (q) =>
      q.eq("organizationId", organizationId).eq("sourceTransactionId", payment._id),
    )
    .first()
  return reversal ? null : guideAmount(payment.amount)
}

export const taxHistory = query({
  args: taxHistoryArgs,
  returns: v.object({
    opening: v.union(v.string(), v.null()),
    revision: v.number(),
    rows: taxHistoryRows,
    guideCents: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, { organizationId, month }) => {
    await requireOrgPermission(ctx, "reports:view", organizationId)
    dreRange(month)
    const [{ profile, rows }, guideCents] = await Promise.all([
      readTaxHistory(ctx, organizationId, month),
      dasGuideCents(ctx, organizationId, month),
    ])
    return {
      opening: profile?.opening ?? null,
      revision: profile?.revision ?? 0,
      rows: rows.map(({ month, cents, source }) => ({ month, cents, source })),
      guideCents,
    }
  },
})

export const saveTaxHistory = mutation({
  args: { ...taxHistoryArgs, opening: v.string(), revision: v.number(), rows: taxHistoryRows },
  returns: v.number(),
  handler: async (ctx, { organizationId, month, opening, revision, rows }) => {
    const scope = await requireOrgPermission(ctx, "finance:manage", organizationId)
    dreRange(month)
    const current = businessDay().slice(0, 7)
    const validMonth = /^(19|20)\d{2}-(0[1-9]|1[0-2])$/
    if (!validMonth.test(opening) || opening > month || opening > current)
      throw new ConvexError("Confira o mês de abertura do CNPJ.")
    if (!Number.isSafeInteger(revision) || revision < 0) throw new ConvexError("Revisão inválida.")
    if (rows.length > 13 || new Set(rows.map((r) => r.month)).size !== rows.length)
      throw new ConvexError("Informe cada mês uma única vez, em até 13 meses.")
    const first = stepMonth(month, -13)
    for (const row of rows) {
      if (
        !validMonth.test(row.month) ||
        row.month < first ||
        row.month < opening ||
        row.month >= month ||
        row.month >= current
      )
        throw new ConvexError(
          "Informe apenas meses encerrados dentro do período, a partir da abertura.",
        )
      if (!Number.isSafeInteger(row.cents) || row.cents < 0 || row.cents > 100_000_000_000)
        throw new ConvexError("Faturamento mensal inválido.")
    }

    const { profile, rows: existing } = await readTaxHistory(ctx, organizationId, month)
    if (profile && profile.opening !== opening)
      throw new ConvexError("O mês de abertura já foi registrado e não pode ser alterado aqui.")
    const saved = new Map(existing.map((r) => [r.month, r]))
    const changes = rows.filter((row) => {
      const previous = saved.get(row.month)
      if (previous?.source === "manual" && row.source === "ml")
        throw new ConvexError("O Mercado Livre não pode substituir um faturamento manual.")
      return previous?.cents !== row.cents || previous.source !== row.source
    })
    await assertOpen(
      ctx,
      organizationId,
      ...changes.filter((r) => saved.has(r.month)).map((r) => r.month),
    )
    const latest = profile?.revision ?? 0
    if (profile && !changes.length && revision <= latest) return latest
    if (revision !== latest)
      throw new ConvexError("O histórico mudou. Atualize a página e confira os valores.")

    const audit = { updatedAt: Date.now(), updatedBy: scope.authUserId }
    const next = { ...audit, revision: latest + 1 }
    if (profile) await ctx.db.patch(profile._id, next)
    else await ctx.db.insert("financeTaxProfiles", { ...next, organizationId, opening })
    for (const row of changes) {
      const previous = saved.get(row.month)
      if (previous) await ctx.db.patch(previous._id, { ...row, ...audit })
      else await ctx.db.insert("financeTaxHistory", { ...row, ...audit, organizationId })
    }
    return next.revision
  },
})

export const getSaleCosts = query({
  args: { organizationId: v.id("organizations"), month: v.string() },
  handler: async (ctx, args) => {
    const scope = await requireOrgPermission(ctx, "reports:view", args.organizationId)
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(args.month)) throw new Error("Período inválido.")
    return await ctx.db
      .query("financeSaleCosts")
      .withIndex("by_organization_and_period", (q) =>
        q
          .eq("organizationId", scope.organizationId)
          .gte("period", args.month)
          .lt("period", args.month + "Z"),
      )
      .take(32)
  },
})
const optionalCost = v.optional(v.union(v.number(), v.null()))
export const setSaleCosts = mutation({
  args: {
    organizationId: v.id("organizations"),
    period: v.string(),
    merchandise: optionalCost,
    taxes: optionalCost,
    other: optionalCost,
    expectedUpdatedAt: v.optional(v.union(v.number(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const scope = await requireOrgPermission(ctx, "finance:manage", args.organizationId)
    if (
      !/^20\d{2}-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?$/.test(args.period) ||
      (args.period.length === 10 &&
        (!Number.isFinite(Date.parse(args.period)) ||
          new Date(args.period).toISOString().slice(0, 10) !== args.period))
    )
      throw new Error("Período inválido.")
    await assertOpen(ctx, scope.organizationId, args.period)
    const fields = ["merchandise", "taxes", "other"] as const
    const touched = fields.filter((field) => args[field] !== undefined)
    if (
      !touched.length ||
      (args.expectedUpdatedAt === undefined && fields.some((field) => args[field] == null))
    )
      throw new ConvexError("Atualize a página e informe ao menos um valor.")
    const row = await ctx.db
      .query("financeSaleCosts")
      .withIndex("by_organization_and_period", (q) =>
        q.eq("organizationId", scope.organizationId).eq("period", args.period),
      )
      .unique()
    if (
      (args.expectedUpdatedAt !== undefined &&
        (row?.updatedAt ?? null) !== args.expectedUpdatedAt) ||
      (row &&
        args.expectedUpdatedAt === undefined &&
        fields.some((field) => row[field] === undefined))
    )
      throw new ConvexError("Os custos mudaram. Atualize a página e confira os valores.")
    // Omitted fields stay as-is. A deliberate null clears only that fallback.
    const patch: Partial<Pick<Doc<"financeSaleCosts">, (typeof fields)[number]>> = {}
    for (const field of touched) {
      const value = args[field]
      if (value === null) {
        patch[field] = undefined
        continue
      }
      if (
        value === undefined ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > 1e9 ||
        Math.round(value * 100) / 100 !== value
      )
        throw new ConvexError("Informe custos não negativos com até duas casas decimais.")
      patch[field] = value
    }
    if (!fields.some((field) => (touched.includes(field) ? patch[field] : row?.[field]) != null))
      throw new ConvexError("Informe ao menos um valor para o período.")
    const updatedAt = Math.max(Date.now(), (row?.updatedAt ?? 0) + 1)
    if (row) await ctx.db.patch(row._id, { ...patch, updatedAt })
    else
      await ctx.db.insert("financeSaleCosts", {
        organizationId: scope.organizationId,
        period: args.period,
        ...patch,
        updatedAt,
      })
    return null
  },
})

const listingCostInput = v.object({
  itemId: v.string(),
  sku: v.optional(v.string()),
  catalogId: v.optional(v.string()),
})
const validItem = (s: string) => /^MLB\d+$/.test(s)

// The old stock table never distinguished variations. Only import simple listings
// with one explicit MLB link (or alias) and an independent seller SKU.
async function legacyCosts(ctx: FinanceCtx, organizationId: Id<"organizations">) {
  const products = await ctx.db
    .query("stockProducts")
    .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
    .take(2001)
  const byItem = new Map<string, Doc<"stockProducts"> | null>()
  if (products.length <= 2000) {
    for (const product of products) {
      for (const id of new Set([product.mlItemId, ...(product.mlItemAliases ?? [])])) {
        if (id) byItem.set(id, byItem.has(id) ? null : product)
      }
    }
  }
  return async ({ itemId, sku }: { itemId: string; sku?: string }) => {
    const product = byItem.get(itemId)
    if (product === undefined) return { legacy: null, conflict: false }
    const key = sku?.trim().toUpperCase()
    const conflict = { legacy: null, conflict: true }
    if (
      !product ||
      !validItem(itemId) ||
      !key ||
      validItem(key) ||
      key.startsWith("MANUAL:") ||
      key !== product.sku.trim().toUpperCase()
    )
      return conflict
    const legacy = Math.round(product.unitCost * 100) / 100
    if (!Number.isFinite(legacy) || legacy <= 0 || legacy > 1e8)
      return { legacy: null, conflict: false }
    // Never use a non-variant legacy cost to fill a gap on a linked product.
    const linked = await ctx.db
      .query("supplyCostVersions")
      .withIndex("by_organizationId_and_itemId", (q) =>
        q.eq("organizationId", organizationId).eq("itemId", itemId),
      )
      .first()
    return linked ? conflict : { legacy, conflict: false }
  }
}

export const getListingCosts = query({
  args: { organizationId: v.id("organizations"), listings: v.array(listingCostInput) },
  handler: async (ctx, args) => {
    const org = await requireOrgPermission(ctx, "finance:manage", args.organizationId)
    if (args.listings.length > 500) throw new Error("Limite de produtos excedido.")
    const legacy = await legacyCosts(ctx, org.organizationId)
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
      new Date(),
    )
    const results = await Promise.all(
      args.listings.map(async (listing) => {
        const current = await ctx.db
          .query("productCostVersions")
          .withIndex("by_org_item_date", (q) =>
            q
              .eq("organizationId", org.organizationId)
              .eq("itemId", listing.itemId)
              .lte("validFrom", today),
          )
          .order("desc")
          .first()
        const latest = await ctx.db
          .query("supplyCostVersions")
          .withIndex("by_organizationId_and_itemId_and_variationId_and_effectiveAt", (q) =>
            q
              .eq("organizationId", org.organizationId)
              .eq("itemId", listing.itemId)
              .eq("variationId", undefined)
              .lte("effectiveAt", Date.now()),
          )
          .order("desc")
          .first()
        const selected = selectProductCost(
          current ?? undefined,
          latest
            ? {
                ...latest,
                validFrom: new Intl.DateTimeFormat("sv-SE", {
                  timeZone: "America/Sao_Paulo",
                }).format(new Date(latest.effectiveAt)),
              }
            : undefined,
          listing.sku,
        )
        const reference =
          listing.catalogId && validItem(listing.catalogId)
            ? await ctx.db
                .query("sharedProductCosts")
                .withIndex("by_catalog", (q) => q.eq("catalogId", listing.catalogId!))
                .unique()
            : null
        return {
          itemId: listing.itemId,
          pending: selected?.pending ?? false,
          current:
            selected && !selected.pending
              ? {
                  sku: selected.sku ?? null,
                  unitCost: Math.round(selected.unitCost * 100) / 100,
                  validFrom: selected.validFrom,
                  packaging: selected.packaging ?? null,
                  taxRate: selected.taxRate ?? null,
                  flexCost: selected.flexCost ?? null,
                }
              : null,
          ...(selected ? { legacy: null, conflict: false } : await legacy(listing)),
          reference: reference?.unitCost ?? null,
        }
      }),
    )
    return {
      results,
      canShare:
        org.role === "owner" &&
        (await isPlatformAdminUser(ctx, await requireAuthenticatedUser(ctx))),
    }
  },
})

export const saveProductCosts = mutation({
  args: {
    organizationId: v.id("organizations"),
    listings: v.array(listingCostInput),
    unitCost: v.number(),
    validFrom: v.string(),
    shareReference: v.boolean(),
    fromLegacy: v.optional(v.boolean()),
    packaging: v.optional(v.number()),
    taxRate: v.optional(v.number()),
    flexCost: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const org = await requireOrgPermission(ctx, "finance:manage", args.organizationId)
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
      new Date(),
    )
    if (
      !/^20\d\d-\d\d-\d\d$/.test(args.validFrom) ||
      !Number.isFinite(Date.parse(args.validFrom)) ||
      new Date(args.validFrom).toISOString().slice(0, 10) !== args.validFrom ||
      args.validFrom > today ||
      !Number.isFinite(args.unitCost) ||
      args.unitCost < 0 ||
      args.unitCost > 1e8
    )
      throw new Error("Informe um custo e uma data válidos.")
    if (
      !args.listings.length ||
      args.listings.length > 100 ||
      args.listings.some((x) => !validItem(x.itemId) || (x.sku?.length ?? 0) > 128)
    )
      throw new Error("Produtos inválidos.")
    if (
      args.shareReference &&
      (org.role !== "owner" ||
        !(await isPlatformAdminUser(ctx, await requireAuthenticatedUser(ctx))))
    )
      throw new Error("Somente o administrador da plataforma pode publicar custos de referência.")
    for (const [value, max] of [
      [args.packaging, 1e8],
      [args.taxRate, 100],
      [args.flexCost, 1e8],
    ] as const)
      if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > max))
        throw new Error("Custos complementares inválidos.")
    const unitCost = Math.round(args.unitCost * 100) / 100
    const legacy = args.fromLegacy ? await legacyCosts(ctx, org.organizationId) : null
    for (const listing of args.listings) {
      if (legacy) {
        // Revalidate in this transaction. A stale preview must not overwrite a newer edit.
        const candidate = await legacy(listing)
        if (candidate.legacy !== unitCost)
          throw new ConvexError(
            "O anúncio, o SKU ou o custo anterior mudou. Confira os dados antes de importar.",
          )
        const previous = await ctx.db
          .query("productCostVersions")
          .withIndex("by_org_item_date", (q) =>
            q.eq("organizationId", org.organizationId).eq("itemId", listing.itemId),
          )
          .order("desc")
          .first()
        if (previous) {
          if (
            previous.sku === listing.sku &&
            previous.validFrom === args.validFrom &&
            previous.unitCost === unitCost
          )
            continue
          throw new ConvexError(
            "Já existe um custo registrado para este anúncio. Atualize a lista.",
          )
        }
      }
      const existing = legacy
        ? null
        : await ctx.db
            .query("productCostVersions")
            .withIndex("by_org_item_date", (q) =>
              q
                .eq("organizationId", org.organizationId)
                .eq("itemId", listing.itemId)
                .eq("validFrom", args.validFrom),
            )
            .unique()
      const record = {
        organizationId: org.organizationId,
        itemId: listing.itemId,
        sku: listing.sku,
        validFrom: args.validFrom,
        unitCost,
        packaging: args.packaging,
        taxRate: args.taxRate,
        flexCost: args.flexCost,
        updatedAt: Date.now(),
      }
      if (existing) await ctx.db.patch(existing._id, record)
      else await ctx.db.insert("productCostVersions", record)
      // A shared baseline is deliberately immutable for other companies. Local changes remain private.
      if (args.shareReference && listing.catalogId && validItem(listing.catalogId)) {
        const baseline = await ctx.db
          .query("sharedProductCosts")
          .withIndex("by_catalog", (q) => q.eq("catalogId", listing.catalogId!))
          .unique()
        if (!baseline)
          await ctx.db.insert("sharedProductCosts", {
            catalogId: listing.catalogId,
            organizationId: org.organizationId,
            unitCost,
            updatedAt: Date.now(),
          })
      }
    }
  },
})

// Fill only the interval before the first known price. Recheck all versions in
// the insert transaction so another edit or receipt invalidates a stale preview.
export const fillMissingPurchaseCosts = mutation({
  args: {
    organizationId: v.id("organizations"),
    entries: v.array(
      v.object({
        itemId: v.string(),
        sku: v.string(),
        validFrom: v.string(),
        unitCost: v.number(),
      }),
    ),
  },
  returns: v.object({ inserted: v.number(), skipped: v.number() }),
  handler: async (ctx, args) => {
    const { organizationId } = await requireOrgPermission(
      ctx,
      "finance:manage",
      args.organizationId,
    )
    const { entries } = args
    if (
      !entries.length ||
      entries.length > 50 ||
      new Set(entries.map((e) => e.itemId)).size !== entries.length
    )
      throw new ConvexError("Selecione de 1 a 50 anúncios diferentes.")
    const today = businessDay()
    for (const { itemId, sku, validFrom, unitCost } of entries) {
      if (
        !/^MLB[1-9]\d{0,19}$/.test(itemId) ||
        !sku.trim() ||
        sku.length > 128 ||
        !/^20\d\d-\d\d-\d\d$/.test(validFrom) ||
        !Number.isFinite(Date.parse(validFrom)) ||
        new Date(validFrom).toISOString().slice(0, 10) !== validFrom ||
        validFrom > today ||
        !Number.isFinite(unitCost) ||
        unitCost <= 0 ||
        unitCost > 1e8 ||
        Math.round(unitCost * 100) / 100 !== unitCost
      )
        throw new ConvexError(
          "Confira o anúncio, o SKU, a data e o custo positivo com até duas casas decimais.",
        )
    }
    const sellerId = (await workspaceMlAccount(ctx, organizationId))?.mlUserId
    let inserted = 0
    for (const { itemId, sku, validFrom, unitCost } of entries) {
      const key = sku.trim().toUpperCase()
      const [manual, automatic, links] = await Promise.all([
        ctx.db
          .query("productCostVersions")
          .withIndex("by_org_item_date", (q) =>
            q.eq("organizationId", organizationId).eq("itemId", itemId),
          )
          .take(101),
        ctx.db
          .query("supplyCostVersions")
          .withIndex("by_organizationId_and_itemId", (q) =>
            q.eq("organizationId", organizationId).eq("itemId", itemId),
          )
          .take(101),
        sellerId
          ? ctx.db
              .query("fullLinks")
              .withIndex("by_organizationId_and_sellerId_and_itemId_and_variationId", (q) =>
                q
                  .eq("organizationId", organizationId)
                  .eq("sellerId", sellerId)
                  .eq("itemId", itemId),
              )
              .take(2)
          : [],
      ])
      // Never infer a simple listing from truncated history or a variant.
      if (
        manual.length > 100 ||
        automatic.length > 100 ||
        manual.some(
          (r) => r.validFrom <= validFrom || (r.sku && r.sku.trim().toUpperCase() !== key),
        ) ||
        automatic.some(
          (r) =>
            r.pending ||
            r.detached ||
            r.variationId ||
            r.sku.trim().toUpperCase() !== key ||
            businessDay(new Date(r.effectiveAt)) <= validFrom,
        ) ||
        links.length > 1 ||
        links[0]?.variationId ||
        links[0]?.issue
      )
        continue
      if (links[0]) {
        const product = await ctx.db.get(links[0].productId)
        if (
          !product ||
          product.organizationId !== organizationId ||
          // A stock count without an opening cost has no purchase price to
          // supersede. An unpriced receipt must still be resolved in Purchases.
          product.pendingFrom !== undefined ||
          (product.pendingCost &&
            (product.unitCost !== undefined ||
              product.lastReceiptId !== undefined ||
              automatic.length > 0)) ||
          product.sku.trim().toUpperCase() !== key
        )
          continue
      }
      await ctx.db.insert("productCostVersions", {
        organizationId,
        itemId,
        sku: sku.trim(),
        validFrom,
        unitCost,
        updatedAt: Date.now(),
      })
      inserted++
    }
    return { inserted, skipped: entries.length - inserted }
  },
})

export const getProductCostHistory = query({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    const org = await requireOrgPermission(ctx, "reports:view", args.organizationId)
    const rows = await ctx.db
      .query("productCostVersions")
      .withIndex("by_org_item_date", (q) => q.eq("organizationId", org.organizationId))
      .take(5001)
    const automatic = await ctx.db
      .query("supplyCostVersions")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", org.organizationId))
      .order("desc")
      .take(5001)
    if (rows.length > 5000 || automatic.length > 5000) return null
    const localDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" })
    return [
      ...rows.map(
        ({ itemId, sku, validFrom, unitCost, packaging, taxRate, flexCost, updatedAt }) => ({
          itemId,
          sku,
          validFrom,
          unitCost,
          packaging: packaging ?? null,
          taxRate: taxRate ?? null,
          flexCost: flexCost ?? null,
          updatedAt,
        }),
      ),
      ...automatic.map(
        ({ itemId, sku, effectiveAt, unitCost, detached, pending, variationId }) => ({
          itemId,
          sku,
          validFrom: localDate.format(new Date(effectiveAt)),
          unitCost,
          packaging: null,
          taxRate: null,
          flexCost: null,
          effectiveAt,
          detached,
          pending,
          variationId,
        }),
      ),
    ]
  },
})

// The calculator needs only today's Flex rate. Do not grant Hunter the
// historical tax, packaging and cost tables of the management dashboard.
export const getHunterFlexCost = query({
  args: { organizationId: v.id("organizations") },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, { organizationId }) => {
    await requireOrgPermission(ctx, "reports:view", organizationId, "hunter")
    const rate = await ctx.db
      .query("marketplaceCostDefaults")
      .withIndex("by_org_date", (q) =>
        q.eq("organizationId", organizationId).lte("validFrom", businessDay()),
      )
      .order("desc")
      .first()
    return rate?.flexCost ?? null
  },
})

export const getMarketplaceCostDefaults = query({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    const org = await requireOrgPermission(ctx, "reports:view", args.organizationId)
    const entries = await ctx.db
      .query("marketplaceCostDefaults")
      .withIndex("by_org_date", (q) => q.eq("organizationId", org.organizationId))
      .order("desc")
      .take(501)
    return entries.length > 500
      ? null
      : entries.map(({ validFrom, packaging, packagingFull, taxRate, flexCost }) => ({
          validFrom,
          packaging,
          // Keep older clients and historical sales readable during the transition.
          packagingFull: packagingFull ?? packaging,
          taxRate: taxRate ?? null,
          flexCost: flexCost ?? null,
        }))
  },
})
export const setMarketplaceCostDefaults = mutation({
  args: {
    organizationId: v.id("organizations"),
    validFrom: v.string(),
    packaging: v.number(),
    packagingFull: v.optional(v.number()),
    taxRate: v.optional(v.number()),
    flexCost: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const org = await requireOrgPermission(ctx, "finance:manage", args.organizationId)
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
      new Date(),
    )
    if (
      !/^20\d\d-\d\d-\d\d$/.test(args.validFrom) ||
      !Number.isFinite(Date.parse(args.validFrom)) ||
      new Date(args.validFrom).toISOString().slice(0, 10) !== args.validFrom ||
      args.validFrom > today
    )
      throw new Error("Data inválida.")
    if (
      [args.packaging, args.flexCost, args.taxRate].some(
        (v) => v !== undefined && (!Number.isFinite(v) || v < 0 || v > 1e8),
      ) ||
      (args.taxRate !== undefined && args.taxRate > 100)
    )
      throw new Error("Valores inválidos.")
    if (args.packagingFull !== undefined && args.packagingFull !== args.packaging)
      throw new Error("A embalagem agora tem um único valor. Recarregue a página antes de salvar.")
    // Carry forward only values that were already effective on this date.
    const previous = await ctx.db
      .query("marketplaceCostDefaults")
      .withIndex("by_org_date", (q) =>
        q.eq("organizationId", org.organizationId).lte("validFrom", args.validFrom),
      )
      .order("desc")
      .first()
    const record = {
      organizationId: org.organizationId,
      validFrom: args.validFrom,
      packaging: args.packaging,
      taxRate: args.taxRate ?? previous?.taxRate,
      flexCost: args.flexCost ?? previous?.flexCost,
      updatedAt: Date.now(),
    }
    if (previous?.validFrom === args.validFrom)
      await ctx.db.patch(previous._id, { ...record, packagingFull: undefined })
    else await ctx.db.insert("marketplaceCostDefaults", record)
  },
})

export const flexCredits = query({
  args: { organizationId: v.id("organizations"), shipmentIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const org = await requireOrgPermission(ctx, "reports:view", args.organizationId)
    if (args.shipmentIds.length > 300) throw new Error("Limite de envios excedido.")
    const rows = await Promise.all(
      [...new Set(args.shipmentIds)].map((id) =>
        ctx.db
          .query("shipmentCredits")
          .withIndex("by_org_shipment", (q) =>
            q.eq("organizationId", org.organizationId).eq("shipmentId", id),
          )
          .unique(),
      ),
    )
    return rows.flatMap((r) => (r ? [{ shipmentId: r.shipmentId, credit: r.credit }] : []))
  },
})
export const saveFlexCredit = mutation({
  args: {
    organizationId: v.id("organizations"),
    shipmentId: v.string(),
    credit: v.union(v.number(), v.null()),
  },
  handler: async (ctx, { organizationId, shipmentId, credit }) => {
    const org = await requireOrgPermission(ctx, "finance:manage", organizationId)
    if (
      !/^\d{1,30}$/.test(shipmentId) ||
      (credit !== null &&
        (!Number.isFinite(credit) ||
          credit < 0 ||
          credit > 1e6 ||
          Math.round(credit * 100) / 100 !== credit))
    )
      throw new Error("Crédito ou envio inválido.")
    const prev = await ctx.db
      .query("shipmentCredits")
      .withIndex("by_org_shipment", (q) =>
        q.eq("organizationId", org.organizationId).eq("shipmentId", shipmentId),
      )
      .unique()
    if (credit === null) {
      if (prev) await ctx.db.delete(prev._id)
      return
    }
    const data = {
      organizationId: org.organizationId,
      shipmentId,
      credit,
      updatedBy: org.authUserId,
      updatedAt: Date.now(),
    }
    if (prev) await ctx.db.patch(prev._id, data)
    else await ctx.db.insert("shipmentCredits", data)
  },
})

// A close freezes the managerial report. Source synchronizations continue
// independently and can never rewrite an earlier version of the report.
export const monthClosure = query({
  args: taxHistoryArgs,
  handler: async (ctx, { organizationId, month }) => {
    const actor = await requireOrgPermission(ctx, "reports:view", organizationId)
    dreRange(month)
    const recent = await ctx.db
      .query("financeMonthClosures")
      .withIndex("by_org_month", (q) => q.eq("organizationId", organizationId).eq("month", month))
      .order("desc")
      .take(6)
    const latest = recent[0]
    return {
      canClose: actor.role === "owner" || actor.role === "admin",
      previous: latest ? latest._id : null,
      active: latest && !latest.reopenedAt ? latest : null,
      history: recent.filter((r) => r.reopenedAt),
    }
  },
})
export const closeMonth = mutation({
  args: {
    ...taxHistoryArgs,
    serverKey: v.string(),
    previous: v.union(v.id("financeMonthClosures"), v.null()),
    cashBasis: v.string(),
    revision: v.number(),
    costRevision: v.string(),
    taxRevision: v.number(),
    orders: v.number(),
    salesCents: v.number(),
    taxCents: v.number(),
    costCents: v.number(),
    operatingCents: v.number(),
    adjustmentCents: v.number(),
    csv: v.string(),
    mpCheckedAt: v.string(),
  },
  handler: async (ctx, a) => {
    requireIntegrationServerKey(a.serverKey)
    const { organizationId, month } = a
    const user = await requireOrgPermission(ctx, "finance:manage", organizationId)
    const { start, end } = dreRange(month)
    if (!["owner", "admin"].includes(user.role) || month >= businessDay().slice(0, 7))
      throw new ConvexError("Fechamento indisponível.")
    const last = await latestClose(ctx, organizationId, month)
    if ((last?._id ?? null) !== a.previous || (last && !last.reopenedAt))
      throw new ConvexError("O fechamento mudou.")
    const {
      orders,
      salesCents,
      taxCents,
      costCents,
      operatingCents,
      adjustmentCents,
      mpCheckedAt,
      csv,
      cashBasis,
    } = a
    if (
      ![orders, salesCents, taxCents, costCents, operatingCents, adjustmentCents].every(
        Number.isSafeInteger,
      ) ||
      orders < 1 ||
      salesCents <= 0 ||
      taxCents <= 0 ||
      salesCents - costCents + adjustmentCents !== operatingCents ||
      !csv ||
      csv.length > 100000 ||
      !Number.isFinite(Date.parse(mpCheckedAt)) ||
      Math.abs(Date.now() - Date.parse(mpCheckedAt)) > 180000
    )
      throw new ConvexError("Relatório incompleto ou vencido.")
    const cash = await readDre(
      ctx,
      organizationId,
      start,
      end,
      await readCash(ctx, organizationId, start, end),
    )
    const costs = await ctx.db
      .query("financeSaleCosts")
      .withIndex("by_organization_and_period", (q) =>
        q
          .eq("organizationId", organizationId)
          .gte("period", month)
          .lt("period", month + "Z"),
      )
      .take(32)
    const { profile } = await readTaxHistory(ctx, organizationId, month)
    if (
      !cash ||
      cash.basis !== cashBasis ||
      cash.revision !== a.revision ||
      cash.stale ||
      cash.needsReview ||
      (!cash.revision && cash.groups.length) ||
      (profile?.revision ?? 0) !== a.taxRevision ||
      JSON.stringify(costs.map((c) => [c._id, c.updatedAt])) !== a.costRevision ||
      (await dasGuideCents(ctx, organizationId, month)) !== taxCents
    )
      throw new ConvexError("Caixa, impostos ou custos alterados. Confira o mês novamente.")
    const adjustment = cash.groups
      .filter((g) => cash.selected.includes(g.id))
      .reduce((n, g) => n + (g.kind === "income" ? 1 : -1) * Math.round(g.amount * 100), 0)
    if (adjustment !== adjustmentCents) throw new ConvexError("Ajustes alterados.")
    return ctx.db.insert("financeMonthClosures", {
      organizationId,
      month,
      orders,
      salesCents,
      taxCents,
      costCents,
      operatingCents,
      adjustmentCents,
      mpCheckedAt,
      csv,
      cashBasis,
      closedAt: Date.now(),
      closedBy: user.authUserId,
    })
  },
})
export const reopenMonth = mutation({
  args: { ...taxHistoryArgs, closureId: v.id("financeMonthClosures"), reason: v.string() },
  handler: async (ctx, { organizationId, month, closureId, reason }) => {
    const actor = await requireOrgPermission(ctx, "finance:manage", organizationId)
    const last = await latestClose(ctx, organizationId, month)
    if (
      !["owner", "admin"].includes(actor.role) ||
      !last ||
      last._id !== closureId ||
      last.reopenedAt
    )
      throw new ConvexError("Reabertura indisponível.")
    if (reason.trim().length < 8 || reason.length > 300)
      throw new ConvexError("Explique o motivo em 8 a 300 caracteres.")
    await ctx.db.patch(closureId, {
      reason: reason.trim(),
      reopenedAt: Date.now(),
      reopenedBy: actor.authUserId,
    })
  },
})
