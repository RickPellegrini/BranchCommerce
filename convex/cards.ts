import {
  activeSubscriptions,
  forecastLines,
  forecastBudget,
  forecastDue,
  subscriptionName,
  matchesCharge,
  monthNumber,
} from "./cardForecast"
import { v } from "convex/values"
import { internalMutation, mutation, query, type QueryCtx } from "./_generated/server"
import { internal } from "./_generated/api"
import type { Doc } from "./_generated/dataModel"
import { findActiveMembership, hasOrgPermission } from "./tenant"
import { billingAccess } from "./billingAccess"
import { cardInput } from "./cardsSchema"
import {
  selectedOrg,
  addLine,
  balance,
  canFinance,
  charge,
  clean,
  cycleBill,
  ensureCycle,
  findCycle,
  getCycle,
  guard,
  invoice,
  loadCard,
  money,
  repeated,
  requestReview,
  invalidate,
} from "./cardsCore"
import { bindFile, openTask } from "./ops"
import { cardDate, cycleDay, matchKey } from "../lib/finance/cards"
import { businessDay } from "../lib/finance/payment-calendar"
export { registerPurchase } from "./cardsCore"

const orgArg = { organizationId: v.id("organizations") }
const cardArg = { ...orgArg, cardId: v.id("paymentCards") }
const cycleArg = { ...orgArg, cycleId: v.id("cardCycles") }
const file = v.id("opsFiles")
function token(x: string) {
  guard(/^[A-Za-z0-9_-]{1,100}$/.test(x), "Identificação inválida.")
  return x
}
export const aliases = query({
  args: orgArg,
  handler: async (ctx, { organizationId }) => {
    const org = await selectedOrg(ctx, organizationId)
    guard(
      canFinance(org) || hasOrgPermission(org.role, "purchases:manage"),
      "Sem acesso a compras.",
    )
    const cards = await ctx.db
      .query("paymentCards")
      .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
      .take(200)
    return cards.filter((c) => !c.archived).map(({ _id, alias }) => ({ _id, alias }))
  },
})
export const overview = query({
  args: orgArg,
  handler: async (ctx, { organizationId }) => {
    const org = await selectedOrg(ctx, organizationId)
    const finance = canFinance(org)
    const cards = finance
      ? await ctx.db
          .query("paymentCards")
          .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
          .take(200)
      : await ctx.db
          .query("paymentCards")
          .withIndex("by_organization_and_holder", (q) =>
            q.eq("organizationId", organizationId).eq("holder", org.authUserId),
          )
          .take(200)
    const members = finance
      ? await ctx.db
          .query("organizationMembers")
          .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
          .take(300)
      : []
    return {
      finance,
      cards: cards
        .filter((c) => finance || c.payer === "holder")
        .map(({ holder, ...c }) => ({
          ...c,
          account: finance ? c.account : "",
          mine: holder === org.authUserId,
        })),
      members: members.flatMap((m) =>
        m.status === "active"
          ? [
              {
                _id: m._id,
                name:
                  m.email ??
                  (m.authUserId === org.authUserId ? "Minha conta" : "Membro " + m._id.slice(-6)),
              },
            ]
          : [],
      ),
    }
  },
})
export const save = mutation({
  args: {
    ...orgArg,
    ...cardInput,
    id: v.optional(cardArg.cardId),
    updatedAt: v.optional(v.number()),
  },
  handler: async (ctx, { id, organizationId, updatedAt, ...fields }) => {
    const org = await selectedOrg(ctx, organizationId, true)
    const alias = clean(fields.alias, 55)
    const account = clean(fields.account, 70)
    guard(
      fields.ownership === "personal"
        ? !fields.mixed || fields.payer === "holder"
        : !fields.mixed && fields.payer === "company",
      "Cartão misto exige reembolso pessoal. A empresa paga o cartão empresarial.",
    )
    for (const day of [fields.closes, fields.due])
      guard(Number.isInteger(day) && day > 0 && day <= 31, "Informe os dias entre 1 e 31.")
    guard(
      fields.lastFour === undefined || /^\d{4}$/.test(fields.lastFour),
      "Informe somente os quatro últimos dígitos.",
    )
    if (fields.budgetCents != null) money(fields.budgetCents, true)
    const member = await ctx.db.get(fields.memberId)
    guard(
      member && member.organizationId === organizationId && member.status === "active",
      "Titular indisponível.",
    )
    const existing = await ctx.db
      .query("paymentCards")
      .withIndex("by_organization_and_alias", (q) =>
        q.eq("organizationId", organizationId).eq("alias", alias),
      )
      .unique()
    guard(!existing || existing._id === id, "Escolha outro apelido.")
    const base = {
      ...fields,
      alias,
      account,
      holder: member.authUserId,
      holderName: member.email ?? "Membro " + member._id.slice(-6),
      organizationId,
    }
    if (!id)
      return ctx.db.insert("paymentCards", { ...base, archived: false, updatedAt: Date.now() })
    const previous = await loadCard(ctx, org, id)
    guard(previous.updatedAt === updatedAt, "Cartão atualizado em outra aba.")
    guard(
      previous.holder === base.holder &&
        previous.ownership === base.ownership &&
        previous.mixed === base.mixed &&
        previous.payer === base.payer,
      "Para trocar titular ou modalidade, arquive e crie outro cartão.",
    )
    await ctx.db.replace(id, {
      ...base,
      archived: previous.archived,
      updatedAt: Math.max(Date.now(), previous.updatedAt + 1),
    })
    return id
  },
})
export const archive = mutation({
  args: { ...cardArg, archived: v.boolean(), updatedAt: v.number() },
  handler: async (ctx, args) => {
    const org = await selectedOrg(ctx, args.organizationId, true)
    const card = await loadCard(ctx, org, args.cardId)
    guard(card.updatedAt === args.updatedAt, "Atualize a página e confira novamente.")
    if (args.archived)
      guard(
        !(await activeSubscriptions(ctx, card).first()),
        "Encerre as assinaturas ativas antes de arquivar o cartão.",
      )
    await ctx.db.patch(card._id, {
      archived: args.archived,
      updatedAt: Math.max(card.updatedAt + 1, Date.now()),
    })
  },
})
// Historical declarations are deliberately separate from current invoices.
// No synthetic purchase, approval, payment date or bank transaction.
const historyFields = { month: v.string(), payments: v.array(v.number()) }
export const paidHistory = query({
  args: cardArg,
  returns: v.array(v.object({ ...historyFields, total: v.number(), superseded: v.boolean() })),
  handler: async (ctx, { organizationId, cardId }) => {
    const org = await selectedOrg(ctx, organizationId, true)
    const card = await loadCard(ctx, org, cardId)
    guard(
      card.ownership === "business" && card.payer === "company",
      "Cartão empresarial necessário.",
    )
    const rows = await ctx.db
      .query("cardPaymentHistory")
      .withIndex("by_organizationId_and_cardId_and_month", (q) =>
        q.eq("organizationId", organizationId).eq("cardId", cardId),
      )
      .order("desc")
      .take(120)
    return Promise.all(
      rows.map(async ({ month, payments }) => ({
        month,
        payments,
        total: payments.reduce((n, amount) => n + amount, 0),
        superseded: !!(await findCycle(ctx, card, month)),
      })),
    )
  },
})
export const recordHistory = mutation({
  args: { ...cardArg, ...historyFields },
  returns: v.id("cardPaymentHistory"),
  handler: async (ctx, { organizationId, cardId, month, payments }) => {
    const org = await selectedOrg(ctx, organizationId, true)
    const card = await loadCard(ctx, org, cardId, true)
    guard(
      card.ownership === "business" && card.payer === "company",
      "Cartão empresarial necessário.",
    )
    guard(payments.length > 0 && payments.length <= 20, "Informe de 1 a 20 pagamentos.")
    money(payments.reduce((n, amount) => n + money(amount), 0))
    guard(cycleDay(month, card.due) < businessDay(), "Escolha uma fatura com vencimento passado.")
    const existing = await ctx.db
      .query("cardPaymentHistory")
      .withIndex("by_organizationId_and_cardId_and_month", (q) =>
        q.eq("organizationId", organizationId).eq("cardId", cardId).eq("month", month),
      )
      .unique()
    if (existing) {
      guard(
        existing.payments.length === payments.length &&
          existing.payments.every((amount, i) => amount === payments[i]),
        "Já existe um histórico com outros valores para este mês.",
      )
      return existing._id
    }
    const first = await ctx.db
      .query("cardCycles")
      .withIndex("by_organization_and_card_and_month", (q) =>
        q.eq("organizationId", organizationId).eq("cardId", cardId),
      )
      .first()
    guard(!first || month < first.month, "Escolha um mês anterior à primeira fatura cadastrada.")
    return ctx.db.insert("cardPaymentHistory", {
      organizationId,
      cardId,
      month,
      payments,
      actor: org.authUserId,
    })
  },
})

const cycleArgs = { ...cardArg, from: v.string() }
async function readCycles(
  ctx: QueryCtx,
  args: {
    organizationId: Doc<"organizations">["_id"]
    cardId: Doc<"paymentCards">["_id"]
    from: string
  },
) {
  const org = await selectedOrg(ctx, args.organizationId)
  const card = await loadCard(ctx, org, args.cardId)
  cardDate(args.from + "-01")
  const result = await ctx.db
    .query("cardCycles")
    .withIndex("by_organization_and_card_and_month", (q) =>
      q.eq("organizationId", args.organizationId).eq("cardId", card._id).gte("month", args.from),
    )
    .take(72)
  const cycles = await Promise.all(
    result.map(async (cycle) => {
      const b = await cycleBill(ctx, cycle)
      const task = b?.approvalId ? await ctx.db.get(b.approvalId) : null
      guard(!task || task.organizationId === org.organizationId, "Autorização inválida.")
      return {
        ...cycle,
        billDueDate: b?.dueDate,
        claimedByMe: !!cycle.claimant && cycle.claimant === org.authUserId,
        status:
          b?.status === "paid"
            ? ("paid" as const)
            : b?.paidCents
              ? ("partial" as const)
              : (task?.status ?? ("draft" as const)),
        reasonForReturn: task?.reason,
        paidCents: b?.paidCents ?? 0,
        paidOn: b?.paidOn,
      }
    }),
  )

  return { cycles, card }
}
export const cycles = query({
  args: cycleArgs,
  handler: async (ctx, args) => (await readCycles(ctx, args)).cycles,
})

// Forecasts are a read-only view. Only renewSubscription writes a charge.
export const timeline = query({
  args: cycleArgs,
  handler: async (ctx, args) => {
    const { cycles, card } = await readCycles(ctx, args)
    const subs = (await activeSubscriptions(ctx, card).take(100)).filter((s) => !s.issue && s.runOn)
    const months = new Set(cycles.map((c) => c.month))
    for (const sub of subs) {
      const start = sub.nextDue.slice(0, 7) > args.from ? sub.nextDue.slice(0, 7) : args.from
      for (let n = 0; n < 12 && monthNumber(start) + n <= monthNumber("2099-12"); n++) {
        const m = cycleDay(start, 1, n).slice(0, 7)
        if (cycles.length < 72 || m <= cycles[71].month) months.add(m)
      }
    }
    const result = []
    const budget = forecastBudget()
    for (const month of [...months].sort()) {
      const cycle = cycles.find((c) => c.month === month)
      const forecasts =
        cycle && (cycle.status !== "draft" || cycle.claimant)
          ? []
          : await forecastLines(ctx, card, month, cycle, subs, budget)
      result.push({
        forecastIncomplete: budget.truncated,
        month,
        cycle: cycle ?? null,
        dueDate: cycle?.dueDate ?? forecastDue(card, month, forecasts),
        forecasts,
        total: (cycle?.total ?? 0) + forecasts.reduce((n, f) => n + f.amount, 0),
      })
    }
    return result
  },
})
export const detail = query({
  args: cycleArg,
  handler: async (ctx, args) => {
    const org = await selectedOrg(ctx, args.organizationId)
    const { cycle } = await getCycle(ctx, org, args.cycleId)
    const lines = await ctx.db
      .query("cardLines")
      .withIndex("by_organization_and_cycle", (q) =>
        q.eq("organizationId", args.organizationId).eq("cycleId", args.cycleId),
      )
      .take(501)
    const imports = await ctx.db
      .query("cardImports")
      .withIndex("by_organization_and_cycle", (q) =>
        q.eq("organizationId", args.organizationId).eq("cycleId", args.cycleId),
      )
      .order("desc")
      .take(501)
    const payments = cycle.billId
      ? await ctx.db
          .query("billPayments")
          .withIndex("by_organization_and_bill", (q) =>
            q.eq("organizationId", args.organizationId).eq("billId", cycle.billId!),
          )
          .take(100)
      : []
    return {
      lines: lines
        .filter((l) => !l.voided)
        .map((l) => ({
          ...l,
          recurring: l.requestId.startsWith("subscription:"),
          canReschedule:
            canFinance(org) &&
            l.requestId.startsWith("manual:") &&
            !l.legacyId &&
            !l.credited &&
            !!l.fingerprint &&
            JSON.parse(l.fingerprint)[3] === l.installment - 1,
          actor: undefined,
          requestId: undefined,
          fingerprint: undefined,
          fileId: l.purchaseId && !canFinance(org) ? undefined : l.fileId,
        })),
      imports: imports.map((i) => ({ ...i, actor: undefined, undoneBy: undefined })),
      truncated: lines.length > 500 || imports.length > 500,
      payments: payments.map((p) => ({
        date: p.date,
        amount: p.amount,
        proof: p.proof,
        reversed: p.reversed,
      })),
    }
  },
})
export const add = mutation({
  args: {
    ...cardArg,
    requestId: v.string(),
    title: v.string(),
    date: v.string(),
    amountCents: v.number(),
    installments: v.number(),
    interest: v.number(),
    firstDate: v.optional(v.string()),
    alreadyPaid: v.number(),
    stock: v.boolean(),
    fileId: v.optional(file),
    legacyIds: v.optional(v.array(v.id("transactions"))),
  },
  handler: async (ctx, args) => {
    const org = await selectedOrg(ctx, args.organizationId)
    const card = await loadCard(ctx, org, args.cardId, true)
    guard(canFinance(org) || card.holder === org.authUserId, "Cartão indisponível.")
    await charge(ctx, org, { ...args, requestId: "manual:" + token(args.requestId) })
  },
})
export const claim = mutation({
  args: {
    ...cycleArg,
    updatedAt: v.number(),
    reason: v.string(),
    paidOn: v.string(),
    dueDate: v.string(),
    invoice: file,
    proof: file,
  },
  handler: async (ctx, args) => {
    const org = await selectedOrg(ctx, args.organizationId)
    const { cycle, card } = await getCycle(ctx, org, args.cycleId)
    guard(
      card.payer === "holder" && card.holder === org.authUserId,
      "Somente o titular pode solicitar reembolso.",
    )
    guard(
      cycle.total > 0 && cycle.updatedAt === args.updatedAt && args.proof !== args.invoice,
      "Confira o saldo e os documentos do ciclo.",
    )
    cardDate(args.paidOn)
    cardDate(args.dueDate)
    guard(
      args.paidOn <= businessDay() && args.paidOn <= args.dueDate,
      "Confira a data de pagamento ao emissor.",
    )
    const reason = clean(args.reason, 260)
    const old = await cycleBill(ctx, cycle)
    if (old) {
      const task = old.approvalId ? await ctx.db.get(old.approvalId) : null
      guard(
        !old.paidCents &&
          old.status !== "paid" &&
          (!task || task.status === "returned" || task.status === "rejected"),
        "A solicitação já foi enviada.",
      )
    }
    for (const [id, kind] of [
      [args.invoice, "invoice"],
      [args.proof, "proof"],
    ] as const) {
      guard((await ctx.db.get(id))?.kind === kind, "Tipo de documento inválido.")
      await bindFile(ctx, org, id, "claim:" + cycle._id, card.holder)
    }
    const fields = {
      title: "Reembolso " + cycle._id.slice(-8) + " · " + card.alias + " · " + cycle.month,
      amount: cycle.total / 100,
      dueDate: args.dueDate,
      note: reason,
      type: "other" as const,
      beneficiary: card.holder,
      submittedFile: args.invoice,
      cardCycleId: cycle._id,
      evidenceFile: args.proof,
      stockCents: Math.max(0, cycle.stockCents),
      feeCents: Math.max(0, cycle.feeCents),
    }
    const billId = old ? old._id : await invoice(ctx, org, fields)
    if (old) await ctx.db.patch(billId, fields)
    await ctx.db.patch(cycle._id, {
      claimant: org.authUserId,
      billId,
      sourceFile: args.invoice,
      proofFile: args.proof,
      claimedOn: args.paidOn,
      reason,
      updatedAt: Math.max(Date.now(), cycle.updatedAt + 1),
    })
    const b = (await ctx.db.get(billId))!
    await requestReview(ctx, org, b, card.account, card.holderName, [args.invoice, args.proof], [])
    return billId
  },
})
export const statement = mutation({
  args: { ...cycleArg, fileId: file, updatedAt: v.number() },
  handler: async (ctx, args) => {
    const org = await selectedOrg(ctx, args.organizationId, true)
    const { card, cycle } = await getCycle(ctx, org, args.cycleId)
    guard(
      !card.mixed && cycle.updatedAt === args.updatedAt,
      "Anexo de fatura permitido apenas para cartão exclusivo atualizado.",
    )
    guard((await ctx.db.get(args.fileId))?.kind === "statement", "Anexe a fatura empresarial.")
    const b = await cycleBill(ctx, cycle)
    if (b) {
      await invalidate(ctx, org, b)
      await ctx.db.patch(b._id, {
        submittedFile: args.fileId,
        approvalId: undefined,
        updatedAt: Math.max(Date.now(), b.updatedAt + 1),
      })
    }
    await bindFile(ctx, org, args.fileId, "statement:" + cycle._id)
    await ctx.db.patch(cycle._id, {
      statementId: args.fileId,
      updatedAt: Math.max(Date.now(), cycle.updatedAt + 1),
    })
  },
})
// Allocate principal before interest, identically for manual and imported credits.
function creditAllocation(line: Doc<"cardLines">, amount: number) {
  const credited = (line.credited ?? 0) + money(amount)
  guard(credited <= line.amount, "Crédito acima do saldo da compra.")
  const interest = -Math.max(
    0,
    credited - Math.max(line.amount - line.interest, line.credited ?? 0),
  )
  return { credited, interest }
}

export const credit = mutation({
  args: {
    ...orgArg,
    id: v.id("cardLines"),
    amount: v.number(),
    month: v.string(),
    requestId: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const org = await selectedOrg(ctx, args.organizationId, true)
    const line = await ctx.db.get(args.id)
    guard(
      line?.organizationId === org.organizationId && !line.voided && line.amount > 0,
      "Compra não encontrada.",
    )
    const requestId = "return:" + token(args.requestId)
    const existing = await repeated(ctx, org, requestId)
    if (existing) {
      guard(
        existing.creditFor === line._id &&
          existing.amount === -args.amount &&
          existing.actor === org.authUserId &&
          existing.title === "Estorno · " + args.reason.trim() &&
          (await ctx.db.get(existing.cycleId))?.month === args.month,
        "Referência de estorno já utilizada.",
      )
      return
    }
    const { cycle: prior, card } = await getCycle(ctx, org, line.cycleId)
    const amount = money(args.amount)
    const { credited, interest } = creditAllocation(line, amount)
    guard(args.month >= prior.month, "Crédito ou competência inválida.")
    const original = await cycleBill(ctx, prior)
    const cycle = await ensureCycle(ctx, card, cycleDay(args.month, card.due))
    const reason = clean(args.reason, 88)
    await addLine(ctx, org, card, cycle, {
      amount: -amount,
      interest,
      creditFor: line._id,
      requestId,
      stock: line.stock,
      date: businessDay(),
      title: "Estorno · " + reason,
      count: 1,
      installment: 1,
    })
    await ctx.db.patch(line._id, { credited })
    if (original?.paidCents || prior.claimant)
      await openTask(ctx, org, {
        area: "finance",
        kind: "followup",
        ref: "credit:" + line._id + ":" + requestId,
        title: "Conferir crédito após pagamento",
        amountCents: amount,
        detail: reason,
      })
  },
})

// Check in the same transaction as the CSV change, including a match with no balance change.
async function requireOpenReconciliation(ctx: QueryCtx, cycle: Doc<"cardCycles">) {
  const bill = await cycleBill(ctx, cycle)
  guard(!cycle.claimant && !bill?.paidCents && bill?.status !== "paid", "Conciliação encerrada.")
  if (bill?.approvalId) {
    const task = await ctx.db.get(bill.approvalId)
    guard(task?.organizationId === cycle.organizationId, "Aprovação inválida.")
    guard(task.status !== "approved", "A fatura já foi aprovada. A conciliação está encerrada.")
  }
}

const importRow = v.object({
  date: v.string(),
  description: v.string(),
  source: v.optional(v.string()),
  amount: v.number(),
  lineId: v.optional(v.id("cardLines")),
  creditFor: v.optional(v.id("cardLines")),
  separate: v.boolean(),
  stock: v.boolean(),
})
export const reconcile = mutation({
  args: { ...cardArg, month: v.string(), batch: v.string(), rows: v.array(importRow) },
  handler: async (ctx, args) => {
    const org = await selectedOrg(ctx, args.organizationId)
    const card = await loadCard(ctx, org, args.cardId, true)
    guard(
      !card.mixed || org.authUserId === card.holder,
      "Somente o titular seleciona os gastos do cartão misto.",
    )
    const batch = token(args.batch)
    guard(args.rows.length > 0 && args.rows.length <= 100, "Escolha de 1 a 100 lançamentos.")
    let inserted = 0
    const existingAmounts = new Set<number>()
    let count = 0,
      loaded = false
    const addedKeys = new Set<string>()
    for (const row of args.rows) {
      cardDate(row.date)
      guard(row.date <= businessDay(), "Não importe gastos com data futura.")
      const description = clean(row.description, 120)
      const source = row.source ? row.source.trim() : undefined
      guard(
        !source || (/^[0-9a-zA-Z_.:-]{1,96}$/.test(source) && !/^\d{13,19}$/.test(source)),
        "Identificador inválido. Remova o número de cartão ou use outro identificador.",
      )
      const amount = row.amount
      money(Math.abs(amount))
      guard(
        !row.creditFor || (amount < 0 && !row.lineId && !row.stock && canFinance(org)),
        "Confirme o vínculo do estorno e a permissão financeira.",
      )
      guard(
        amount > 0 || row.lineId || row.creditFor,
        "Vincule o crédito a um estorno ou à compra original.",
      )
      const key = matchKey({ ...row, description, source })
      const duplicates = await ctx.db
        .query("cardImports")
        .withIndex("by_organization_and_card_and_key", (q) =>
          q.eq("organizationId", args.organizationId).eq("cardId", card._id).eq("key", key),
        )
        .take(101)
      guard(duplicates.length <= 100, "Muitas versões desta importação.")
      const previous = duplicates.find((d) => !d.undone)
      if (previous) {
        guard(
          previous.amount === amount &&
            previous.date === row.date &&
            previous.description === description,
          "O identificador do emissor tem dados divergentes.",
        )
        if (source) {
          const prior = await ctx.db.get(previous.cycleId)
          guard(
            prior?.organizationId === args.organizationId &&
              prior.cardId === card._id &&
              prior.month === args.month,
            "Este lançamento já foi conciliado em outra fatura.",
          )
        }
        if (
          (amount < 0 && !!row.creditFor) ||
          !row.separate ||
          source ||
          (!addedKeys.has(key) && duplicates.some((d) => d.batch === batch))
        )
          continue
      }
      const cycle = await ensureCycle(ctx, card, cycleDay(args.month, card.due))
      guard(row.date <= cycle.dueDate, "Registro posterior ao vencimento da fatura.")
      if (!loaded) {
        await requireOpenReconciliation(ctx, cycle)
        const existing = await ctx.db
          .query("cardLines")
          .withIndex("by_organization_and_cycle", (q) =>
            q.eq("organizationId", args.organizationId).eq("cycleId", cycle._id),
          )
          .take(501)
        count = existing.length
        existing.forEach((l) => {
          if (!l.voided) existingAmounts.add(l.amount)
        })
        loaded = true
      }
      let lineId = row.lineId
      if (lineId) {
        const line = await ctx.db.get(lineId)
        guard(
          line?.organizationId === args.organizationId &&
            line.cardId === card._id &&
            line.cycleId === cycle._id &&
            !line.voided &&
            line.amount === amount,
          "Valor ou fatura divergente.",
        )
        const matches = await ctx.db
          .query("cardImports")
          .withIndex("by_organization_and_line", (q) =>
            q.eq("organizationId", org.organizationId).eq("lineId", lineId!),
          )
          .take(101)
        guard(matches.length <= 100 && !matches.some((d) => !d.undone), "Linha já conciliada.")
      } else {
        guard(count < 500, "Revise a fatura manualmente.")
        guard(
          row.separate || !existingAmounts.has(amount),
          amount < 0
            ? "Já existe um crédito de mesmo valor. Confira o estorno antes de incluir outro."
            : "Há uma cobrança de mesmo valor. Vincule-a ou confirme que é outra.",
        )
        existingAmounts.add(amount)
        count++
        let interest = 0,
          stock = row.stock
        if (row.creditFor) {
          const purchase = await ctx.db.get(row.creditFor)
          guard(
            purchase?.organizationId === org.organizationId &&
              purchase.cardId === card._id &&
              purchase.cycleId === cycle._id &&
              !purchase.voided &&
              purchase.amount > 0 &&
              purchase.date <= row.date,
            "Compra original inválida para esta fatura ou data.",
          )
          const allocation = creditAllocation(purchase, -amount)
          interest = allocation.interest
          stock = purchase.stock
          await ctx.db.patch(purchase._id, { credited: allocation.credited })
        }
        lineId = (
          await addLine(ctx, org, card, cycle, {
            amount,
            interest,
            creditFor: row.creditFor,
            title: description,
            stock,
            date: row.date,
            requestId: "csv:" + batch + ":" + inserted,
            count: 1,
            installment: 1,
          })
        ).id
      }
      await ctx.db.insert("cardImports", {
        organizationId: org.organizationId,
        cardId: card._id,
        cycleId: cycle._id,
        actor: org.authUserId,
        batch,
        key,
        lineId,
        amount,
        date: row.date,
        description,
        decision: row.lineId ? "match" : "new",
      })
      addedKeys.add(key)
      inserted++
    }
    return { inserted, skipped: args.rows.length - inserted }
  },
})
export const undoImport = mutation({
  args: { ...orgArg, id: v.id("cardImports") },
  handler: async (ctx, args) => {
    const org = await selectedOrg(ctx, args.organizationId)
    const record = await ctx.db.get(args.id)
    guard(record?.organizationId === args.organizationId && !record.undone, "Vínculo indisponível.")
    const { cycle, card } = await getCycle(ctx, org, record.cycleId)
    guard(!card.mixed || card.holder === org.authUserId, "Ação reservada ao titular.")
    await requireOpenReconciliation(ctx, cycle)
    if (record.decision === "new") {
      const line = await ctx.db.get(record.lineId)
      guard(
        line?.cycleId === cycle._id && !line.voided && !line.credited,
        "Verifique a linha original e os créditos.",
      )
      if (line.creditFor) {
        const original = await ctx.db.get(line.creditFor)
        guard(
          original?.organizationId === org.organizationId &&
            original.cardId === card._id &&
            original.cycleId === cycle._id &&
            !original.voided &&
            line.amount < 0 &&
            (original.credited ?? 0) >= -line.amount,
          "Confira a compra original do estorno.",
        )
        const remaining = (original.credited ?? 0) + line.amount
        const last = creditAllocation({ ...original, credited: remaining }, -line.amount)
        guard(
          last.interest === line.interest,
          "Desfaça os créditos mais recentes antes deste estorno.",
        )
        await ctx.db.patch(original._id, { credited: remaining || undefined })
      }
      await balance(
        ctx,
        org,
        card,
        cycle,
        -line.amount,
        line.stock ? line.interest - line.amount : 0,
        -line.interest,
      )
      await ctx.db.patch(line._id, { voided: true })
    }
    await ctx.db.patch(record._id, { undone: Date.now(), undoneBy: org.authUserId })
  },
})

function following(date: string, firstDate: string, anchor: string, dueDay: number) {
  const nextDate = cycleDay(date.slice(0, 7), cardDate(anchor).getUTCDate(), 1)
  const nextDue = cycleDay(firstDate.slice(0, 7), dueDay, 1)
  return { nextDate, nextDue, runOn: nextDate }
}
async function subscriptionConflict(
  ctx: QueryCtx,
  card: Doc<"paymentCards">,
  due: string,
  date: string,
  titleKey: string,
  amount: number,
) {
  const cycle = await findCycle(ctx, card, due.slice(0, 7))
  if (!cycle) return
  const bill = await cycleBill(ctx, cycle)
  if (cycle.claimant || bill?.paidCents || bill?.status === "paid" || bill?.approvalId)
    return "Fatura já paga ou enviada para aprovação. Confira a cobrança antes de lançar."
  const lines = await ctx.db
    .query("cardLines")
    .withIndex("by_organization_and_cycle", (q) =>
      q.eq("organizationId", card.organizationId).eq("cycleId", cycle._id),
    )
    .take(501)
  if (lines.length > 500) return "Confira o limite de lançamentos da fatura."
  if (lines.some((l) => matchesCharge(l, date, titleKey, amount)))
    return "Existe uma cobrança semelhante nesta fatura. Confira o extrato para evitar duplicidade."
}
export const subscriptions = query({
  args: cardArg,
  handler: async (ctx, args) => {
    const org = await selectedOrg(ctx, args.organizationId)
    const card = await loadCard(ctx, org, args.cardId)
    return (await activeSubscriptions(ctx, card).take(100)).map(
      ({ _id, title, amountCents, nextDate, nextDue, issue }) => ({
        _id,
        title,
        amountCents,
        nextDate,
        nextDue,
        issue,
      }),
    )
  },
})
export const subscribe = mutation({
  args: {
    ...cardArg,
    requestId: v.string(),
    title: v.string(),
    date: v.string(),
    firstDate: v.string(),
    amountCents: v.number(),
  },
  handler: async (ctx, args) => {
    const { organizationId, cardId, date, firstDate } = args
    const org = await selectedOrg(ctx, organizationId)
    const card = await loadCard(ctx, org, cardId, true)
    const title = clean(args.title, 120),
      titleKey = subscriptionName(title)
    const amountCents = money(args.amountCents),
      requestId = token(args.requestId)
    const existing = await ctx.db
      .query("cardSubscriptions")
      .withIndex("by_request", (q) =>
        q
          .eq("organizationId", organizationId)
          .eq("actor", org.authUserId)
          .eq("requestId", requestId),
      )
      .unique()
    if (existing) {
      guard(
        existing.cardId === cardId &&
          existing.title === title &&
          existing.amountCents === amountCents &&
          existing.date === date &&
          existing.firstDate === firstDate,
        "Esta referência já foi usada para outro lançamento.",
      )
      return existing._id
    }
    const day = cardDate(firstDate).getUTCDate()
    const dueDay = cycleDay(firstDate.slice(0, 7), card.due) === firstDate ? card.due : day
    const future = following(date, firstDate, date, dueDay)
    const today = businessDay()
    guard(
      date <= today && future.nextDate > today,
      "Informe a cobrança mensal mais recente, até hoje.",
    )
    guard(firstDate >= date && future.nextDue >= future.nextDate, "Confira o vencimento da fatura.")
    const active = await activeSubscriptions(ctx, card).take(100)
    guard(
      !active.some((s) => s.titleKey === titleKey),
      "Essa assinatura já está ativa neste cartão.",
    )
    guard(active.length < 100, "Limite de assinaturas ativas neste cartão.")
    const issue = await subscriptionConflict(ctx, card, firstDate, date, titleKey, amountCents)
    guard(!issue, issue ?? "Confira a fatura.")
    const id = await ctx.db.insert("cardSubscriptions", {
      organizationId,
      cardId,
      title,
      titleKey,
      amountCents,
      date,
      firstDate,
      dueDay,
      actor: org.authUserId,
      clerkUserId: org.clerkUserId,
      requestId,
      active: true,
      ...future,
    })
    await charge(ctx, org, {
      cardId,
      requestId: "subscription:" + id + ":" + date,
      title,
      date,
      firstDate,
      amountCents,
      installments: 1,
    })
    return id
  },
})
export const cancelSubscription = mutation({
  args: { ...cardArg, id: v.id("cardSubscriptions") },
  handler: async (ctx, { organizationId, cardId, id }) => {
    const org = await selectedOrg(ctx, organizationId)
    await loadCard(ctx, org, cardId)
    const sub = await ctx.db.get(id)
    guard(
      sub && sub.organizationId === organizationId && sub.cardId === cardId,
      "Assinatura não encontrada.",
    )
    if (sub.active)
      await ctx.db.patch(id, {
        active: false,
        runOn: undefined,
        endedAt: Date.now(),
        endedBy: org.authUserId,
      })
    return null
  },
})

// Give each subscription its own transaction. A closed bill must never stop other cards.
export const renewSubscription = internalMutation({
  args: { id: v.id("cardSubscriptions"), today: v.string() },
  handler: async (ctx, { id, today }) => {
    const sub = await ctx.db.get(id)
    if (!sub?.active || !sub.runOn || sub.nextDate > today || sub.nextDate > businessDay())
      return null
    const {
      organizationId,
      cardId,
      actor,
      clerkUserId,
      nextDate: date,
      nextDue: firstDate,
      title,
      titleKey,
      amountCents,
    } = sub
    // Defer only the scheduler cursor. Never fabricate a charge or advance the
    // invoice date, and don't let a suspended company occupy the first 100 slots.
    if (!(await billingAccess(ctx, organizationId)).gestao) {
      const tomorrow = businessDay(new Date(Date.now() + 86_400_000))
      await ctx.db.patch(id, { runOn: tomorrow })
      return null
    }
    const block = (issue: string) => ctx.db.patch(id, { runOn: undefined, issue })
    const user = await findActiveMembership(ctx, actor, organizationId)
    const card = await ctx.db.get(cardId)
    if (!user || !card || card.archived || card.organizationId !== organizationId) {
      await block("Confira o cadastro do cartão e o acesso de quem registrou a assinatura.")
      return null
    }
    const org = { organizationId, authUserId: actor, clerkUserId, role: user.membership.role }
    if (!canFinance(org) && !(card.holder === actor && card.payer === "holder")) {
      await block("A pessoa que registrou a assinatura perdeu o acesso ao cartão.")
      return null
    }
    const issue = await subscriptionConflict(ctx, card, firstDate, date, titleKey, amountCents)
    if (issue || firstDate < date) {
      await block(issue ?? "Confira as datas de cobrança e vencimento.")
      return null
    }
    await charge(ctx, org, {
      cardId,
      requestId: "subscription:" + id + ":" + date,
      title,
      date,
      firstDate,
      amountCents,
      installments: 1,
    })
    await ctx.db.patch(id, following(date, firstDate, sub.date, sub.dueDay))
    return null
  },
})
export const scheduleSubscriptions = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const today = businessDay()
    const due = await ctx.db
      .query("cardSubscriptions")
      .withIndex("by_run", (q) => q.gt("runOn", undefined).lte("runOn", today))
      .take(100)
    for (const { _id: id } of due)
      await ctx.scheduler.runAfter(0, internal.cards.renewSubscription, { id, today })
    return null
  },
})

// Move the original lines atomically. No reversal, payment or new purchase is recorded.
export const reschedule = mutation({
  args: {
    ...cycleArg,
    lineId: v.id("cardLines"),
    date: v.string(),
    firstMonth: v.string(),
    stock: v.boolean(),
    updatedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const org = await selectedOrg(ctx, args.organizationId, true)
    const { cycle, card } = await getCycle(ctx, org, args.cycleId)
    guard(
      !card.archived && card.payer === "company" && cycle.updatedAt === args.updatedAt,
      "Confira a fatura atualizada.",
    )
    const selected = await ctx.db.get(args.lineId)
    guard(
      selected &&
        selected.organizationId === org.organizationId &&
        selected.cardId === card._id &&
        selected.cycleId === cycle._id &&
        selected.requestId.startsWith("manual:"),
      "Compra manual não encontrada.",
    )
    cardDate(args.date)
    const first = cycleDay(args.firstMonth, card.due)
    guard(args.date <= businessDay() && first >= args.date, "Confira a data de compra e a fatura.")
    const lines = (
      await ctx.db
        .query("cardLines")
        .withIndex("by_organization_and_request", (q) =>
          q.eq("organizationId", org.organizationId).eq("requestId", selected.requestId),
        )
        .take(61)
    ).sort((a, b) => a.installment - b.installment)
    guard(
      lines[0]?._id === selected._id &&
        lines.length === selected.count - selected.installment + 1 &&
        lines.length <= 60,
      "Selecione a primeira parcela registrada.",
    )
    const message =
      "Só é possível ajustar faturas abertas sem pagamento, aprovação, extrato ou estorno."
    async function editable(c: Doc<"cardCycles">) {
      const b = await cycleBill(ctx, c)
      guard(
        c.organizationId === org.organizationId &&
          c.cardId === card._id &&
          !c.statementId &&
          !c.claimant &&
          (!b || (b.status === "pending" && !b.approvalId && !b.paidCents)),
        message,
      )
      if (b)
        guard(
          !(await ctx.db
            .query("billPayments")
            .withIndex("by_organization_and_bill", (q) =>
              q.eq("organizationId", org.organizationId).eq("billId", b._id),
            )
            .first()),
          message,
        )
      guard(
        !(await ctx.db
          .query("cardImports")
          .withIndex("by_organization_and_cycle", (q) =>
            q.eq("organizationId", org.organizationId).eq("cycleId", c._id),
          )
          .first()),
        message,
      )
    }
    for (const [i, l] of lines.entries()) {
      guard(
        l.cardId === card._id &&
          l.installment === selected.installment + i &&
          l.count === selected.count &&
          !l.voided &&
          !l.creditFor &&
          !l.credited &&
          !l.legacyId &&
          !l.purchaseId &&
          l.amount > 0,
        message,
      )
      const old = await ctx.db.get(l.cycleId)
      guard(old, message)
      await editable(old)
      const due = cycleDay(args.firstMonth, card.due, i)
      const target = await ensureCycle(ctx, card, due)
      guard(target.dueDate === due, "O vencimento da fatura de destino mudou.")
      const stock = l.amount - l.interest
      if (old._id !== target._id) {
        await editable(target)
        await balance(ctx, org, card, old, -l.amount, l.stock ? -stock : 0, -l.interest)
        await balance(ctx, org, card, target, l.amount, args.stock ? stock : 0, l.interest)
      } else if (l.stock !== args.stock) {
        await balance(ctx, org, card, old, 0, args.stock ? stock : -stock, 0)
      }
      await ctx.db.patch(l._id, { cycleId: target._id, date: args.date, stock: args.stock })
      await ctx.db.insert("cardLineCorrections", {
        organizationId: org.organizationId,
        actor: org.authUserId,
        lineId: l._id,
        previousCycle: old._id,
        nextCycle: target._id,
        previousDate: l.date,
        nextDate: args.date,
        previousStock: l.stock,
        nextStock: args.stock,
      })
    }
  },
})
