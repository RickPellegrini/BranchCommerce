import { ConvexError } from "convex/values"
import type { Doc, Id } from "./_generated/dataModel"
import type { MutationCtx, QueryCtx } from "./_generated/server"
import type { ActiveOrg } from "./tenant"
import { requireActiveOrg, hasOrgPermission } from "./tenant"
import { bindFile, closeTask, openTask } from "./ops"
import { cardDate, cycleDay, divideCents, firstDue } from "../lib/finance/cards"
import { businessDay } from "../lib/finance/payment-calendar"
import { isPendingCredit } from "../lib/finance/cash"

type Card = Doc<"paymentCards">
type Cycle = Doc<"cardCycles">
type Bill = Doc<"bills">
type FileId = Id<"opsFiles">
export function guard(ok: unknown, message: string): asserts ok {
  if (!ok) throw new ConvexError(message)
}
export function clean(input: string, max = 96) {
  const text = input.trim()
  guard(
    text && text.length <= max && !/[\u0000-\u001f]/u.test(text),
    "Confira o tamanho e o conteúdo dos campos.",
  )
  guard(!/(?:\d[ -]?){13,19}/.test(text), "Nunca informe o número completo do cartão.")
  return text
}
export function money(n: number, allowZero = false) {
  guard(
    Number.isSafeInteger(n) && n >= (allowZero ? 0 : 1) && n <= 99999999999,
    "Valor em centavos inválido.",
  )
  return n
}
export const canFinance = (org: ActiveOrg) => hasOrgPermission(org.role, "finance:manage")
export async function selectedOrg(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
  finance = false,
) {
  const org = await requireActiveOrg(ctx)
  guard(
    org.organizationId === organizationId && (!finance || canFinance(org)),
    "Confirme a empresa ativa e a permissão de acesso.",
  )
  return org
}
export const signed = (org: ActiveOrg) => ({
  organizationId: org.organizationId,
  userId: org.authUserId,
  createdByUserId: org.authUserId,
})
export const paymentRef = (id: Id<"bills">) => "bill:" + id
export async function loadCard(
  ctx: QueryCtx,
  org: ActiveOrg,
  id: Id<"paymentCards">,
  write = false,
) {
  const card = await ctx.db.get(id)
  guard(
    card &&
      card.organizationId === org.organizationId &&
      (canFinance(org) || (card.holder === org.authUserId && card.payer === "holder")),
    "Cartão não encontrado.",
  )
  if (write) guard(!card.archived, "Cartão arquivado.")
  return card
}
export async function getCycle(ctx: QueryCtx, org: ActiveOrg, id: Id<"cardCycles">) {
  const cycle = await ctx.db.get(id)
  guard(cycle?.organizationId === org.organizationId, "Fatura não encontrada.")
  const card = await loadCard(ctx, org, cycle.cardId)
  return { cycle, card }
}
export async function invoice(
  ctx: MutationCtx,
  org: ActiveOrg,
  args: Pick<
    Bill,
    | "title"
    | "amount"
    | "dueDate"
    | "note"
    | "type"
    | "stockCents"
    | "feeCents"
    | "sourcePurchase"
    | "beneficiary"
    | "cardCycleId"
    | "account"
    | "payee"
    | "recognitionOnly"
    | "submittedFile"
  >,
) {
  const name = args.beneficiary
    ? "Reembolsos"
    : args.cardCycleId
      ? "Faturas de cartão"
      : "Compra de mercadorias"
  const existing = await ctx.db
    .query("categories")
    .withIndex("by_organization_and_kind_and_name", (q) =>
      q.eq("organizationId", org.organizationId).eq("kind", "expense").eq("name", name),
    )
    .first()
  const now = Date.now()
  const categoryId =
    existing?._id ??
    (await ctx.db.insert("categories", {
      ...signed(org),
      name,
      kind: "expense",
      createdAt: now,
      updatedAt: now,
    }))
  guard(args.amount > 0 && args.amount <= 999999999.99, "Total da cobrança inválido.")
  cardDate(args.dueDate)
  return ctx.db.insert("bills", {
    ...signed(org),
    ...args,
    categoryId,
    kind: "payable",
    status: "pending",
    createdAt: now,
    updatedAt: now,
  })
}
export async function findCycle(ctx: QueryCtx, card: Card, month: string) {
  return ctx.db
    .query("cardCycles")
    .withIndex("by_organization_and_card_and_month", (q) =>
      q.eq("organizationId", card.organizationId).eq("cardId", card._id).eq("month", month),
    )
    .unique()
}
export async function ensureCycle(ctx: MutationCtx, card: Card, dueDate: string) {
  cardDate(dueDate)
  const month = dueDate.slice(0, 7)
  const existing = await findCycle(ctx, card, month)
  if (existing) return existing
  const id = await ctx.db.insert("cardCycles", {
    organizationId: card.organizationId,
    cardId: card._id,
    month,
    dueDate,
    total: 0,
    stockCents: 0,
    feeCents: 0,
    updatedAt: Date.now(),
  })
  return (await ctx.db.get(id))!
}
export async function cycleBill(ctx: QueryCtx, cycle: Cycle) {
  if (!cycle.billId) return null
  const b = await ctx.db.get(cycle.billId)
  guard(
    b?.organizationId === cycle.organizationId && b.cardCycleId === cycle._id,
    "Vínculo de fatura inválido.",
  )
  return b
}
export async function invalidate(ctx: MutationCtx, org: ActiveOrg, b: Bill) {
  guard(
    b.status !== "paid" && !b.paidCents,
    "O ciclo já possui pagamento. Lance o acerto em outro ciclo.",
  )
  if (b.approvalId) await closeTask(ctx, org, b.approvalId)
}
export async function balance(
  ctx: MutationCtx,
  org: ActiveOrg,
  card: Card,
  cycle: Cycle,
  amount: number,
  inventory: number,
  fee: number,
) {
  guard(
    !cycle.claimant,
    "O pedido de reembolso já foi enviado. Registre o ajuste no próximo ciclo.",
  )
  const total = cycle.total + amount
  const stockCents = cycle.stockCents + inventory,
    feeCents = cycle.feeCents + fee
  money(Math.abs(total), true)
  let billId = cycle.billId
  const old = await cycleBill(ctx, cycle)
  if (old) await invalidate(ctx, org, old)
  if (old && amount < 0) {
    const lines = await ctx.db
      .query("cardLines")
      .withIndex("by_organization_and_cycle", (q) =>
        q.eq("organizationId", org.organizationId).eq("cycleId", cycle._id),
      )
      .take(501)
    const reserved = lines.reduce((n, l) => n + (l.legacyId && !l.voided ? l.amount : 0), 0)
    guard(
      lines.length <= 500 && (!reserved || total >= reserved),
      "Há parcelas vinculadas. Registre o crédito no próximo ciclo.",
    )
  }
  if (total <= 0 && old) {
    await ctx.db.delete(old._id)
    billId = undefined
  } else if (total > 0 && card.payer === "company") {
    const changes = {
      amount: total / 100,
      stockCents: Math.max(0, stockCents),
      feeCents: Math.max(0, feeCents),
    }
    if (old)
      await ctx.db.patch(old._id, {
        ...changes,
        approvalId: undefined,
        approvedInstallments: undefined,
        updatedAt: Math.max(Date.now(), old.updatedAt + 1),
      })
    else
      billId = await invoice(ctx, org, {
        ...changes,
        cardCycleId: cycle._id,
        title: "Fatura · " + card.alias + " · " + cycle.month,
        dueDate: cycle.dueDate,
        type: "card",
        account: card.account,
        payee: card.alias,
      })
  }
  await ctx.db.patch(cycle._id, {
    total,
    stockCents,
    feeCents,
    billId,
    updatedAt: Math.max(Date.now(), cycle.updatedAt + 1),
  })
  return billId
}
export async function addLine(
  ctx: MutationCtx,
  org: ActiveOrg,
  card: Card,
  cycle: Cycle,
  args: Omit<
    Doc<"cardLines">,
    "_id" | "_creationTime" | "organizationId" | "cardId" | "cycleId" | "actor"
  >,
) {
  guard(card._id === cycle.cardId && cycle.organizationId === org.organizationId, "Ciclo inválido.")
  const billId = await balance(
    ctx,
    org,
    card,
    cycle,
    args.amount,
    args.stock ? args.amount - args.interest : 0,
    args.interest,
  )
  const id = await ctx.db.insert("cardLines", {
    ...args,
    actor: org.authUserId,
    organizationId: org.organizationId,
    cardId: card._id,
    cycleId: cycle._id,
  })
  return { id, billId }
}
export async function repeated(ctx: QueryCtx, org: ActiveOrg, requestId: string) {
  return ctx.db
    .query("cardLines")
    .withIndex("by_organization_and_request", (q) =>
      q.eq("organizationId", org.organizationId).eq("requestId", requestId),
    )
    .first()
}
type PurchaseInput = {
  cardId: Id<"paymentCards">
  requestId: string
  title: string
  date: string
  amountCents: number
  installments: number
  firstDate?: string
  interest?: number
  stock?: boolean
  alreadyPaid?: number
  fileId?: FileId
  purchaseId?: string
  legacyIds?: Id<"transactions">[]
}
export async function charge(ctx: MutationCtx, org: ActiveOrg, args: PurchaseInput) {
  const card = await loadCard(ctx, org, args.cardId, true)
  const title = args.purchaseId ? args.title.slice(0, 120) : clean(args.title, 120)
  const fingerprint = JSON.stringify([
    args.amountCents,
    args.interest ?? 0,
    args.stock ?? false,
    args.alreadyPaid ?? 0,
    args.firstDate,
    args.legacyIds,
  ])
  const old = await repeated(ctx, org, args.requestId)
  if (old) {
    guard(
      old.cardId === card._id &&
        old.actor === org.authUserId &&
        old.title === title &&
        old.date === args.date &&
        old.count === args.installments &&
        old.fingerprint === fingerprint,
      "Esta referência já existe.",
    )
    return []
  }
  cardDate(args.date)
  guard(args.date <= businessDay(), "Informe uma data de compra válida.")
  const count = args.installments
  const paid = args.alreadyPaid ?? 0
  guard(
    Number.isInteger(count) &&
      count >= 1 &&
      count <= 60 &&
      Number.isInteger(paid) &&
      paid >= 0 &&
      paid < count,
    "Confira as parcelas em aberto.",
  )
  const total = money(args.amountCents)
  const fees = money(args.interest ?? 0, true)
  guard(total >= count, "Cada parcela deve ter pelo menos um centavo.")
  const parts = divideCents(total, count)
  const charges = divideCents(fees, count)
  const first = args.firstDate ?? firstDue(args.date, card.closes, card.due)
  const day = cardDate(first).getUTCDate()
  guard(first >= args.date, "O vencimento deve ser posterior à compra.")
  const legacy = args.legacyIds ?? []
  guard(
    !legacy.length || (legacy.length === count - paid && new Set(legacy).size === legacy.length),
    "Vincule uma parcela pendente distinta por vencimento.",
  )
  if (args.fileId && !args.purchaseId)
    await bindFile(
      ctx,
      org,
      args.fileId,
      (card.payer === "holder" ? "claim:card:" : "card:") + args.requestId,
      card.payer === "holder" ? card.holder : undefined,
      "invoice",
    )
  const billIds: Id<"bills">[] = []
  for (let i = paid; i < count; i++) {
    const cycle = await ensureCycle(
      ctx,
      card,
      cycleDay(first.slice(0, 7), args.firstDate ? day : card.due, args.firstDate ? i - paid : i),
    )
    const amount = parts[i] + charges[i]
    const legacyId = legacy[i - paid]
    if (legacyId) {
      guard(
        canFinance(org) && card.payer === "company",
        "Vínculo reservado ao Financeiro em fatura da empresa.",
      )
      const previous = await ctx.db.get(legacyId)
      guard(
        previous?.organizationId === org.organizationId &&
          isPendingCredit(previous) &&
          !previous.payableId &&
          Math.round(previous.amount * 100) === amount,
        "Parcela antiga inválida.",
      )
    }
    const { billId } = await addLine(ctx, org, card, cycle, {
      title,
      date: args.date,
      amount,
      interest: charges[i],
      stock: !!args.stock,
      installment: i + 1,
      count,
      fileId: args.fileId,
      purchaseId: args.purchaseId,
      requestId: args.requestId,
      fingerprint,
      legacyId,
    })
    if (billId) billIds.push(billId)
    if (legacyId) {
      guard(billId, "Aguarde um ciclo sem saldo credor para vincular a parcela.")
      await ctx.db.patch(legacyId, { payableId: billId })
    }
  }
  return billIds
}

type SupplyCharge = {
  paidCents?: number
  purchaseId: string
  title: string
  amountCents: number
  method: "paid" | "pending" | "card" | "unknown"
  date: string
  dueDate?: string
  cardId?: Id<"paymentCards">
  installments?: number
  supplier?: string
  fileId?: FileId
}
export async function registerPurchase(ctx: MutationCtx, org: ActiveOrg, args: SupplyCharge) {
  const { organizationId } = org
  guard(canFinance(org), "Somente o Financeiro registra a obrigação.")
  const advance = money(args.paidCents ?? 0, true)
  guard(
    advance === 0 || (args.method === "pending" && advance < args.amountCents),
    "Confira o adiantamento ao fornecedor.",
  )
  const prior = await ctx.db
    .query("supplierCharges")
    .withIndex("by_organization_and_purchase", (q) =>
      q.eq("organizationId", organizationId).eq("purchaseId", args.purchaseId),
    )
    .unique()
  if (prior) {
    guard(
      prior.amount === args.amountCents &&
        (prior.advance ?? 0) === advance &&
        prior.cardId === args.cardId,
      "Valor divergente da compra reconhecida.",
    )
    return prior.billIds
  }
  const amount = money(args.amountCents)
  cardDate(args.date)
  guard(args.method !== "unknown", "Confirme a forma de pagamento.")
  if (args.fileId)
    guard((await ctx.db.get(args.fileId))?.organizationId === organizationId, "Documento inválido.")
  let billIds: Id<"bills">[] = []
  if (args.method === "card") {
    guard(args.cardId, "Selecione o cartão.")
    billIds = await charge(ctx, org, {
      ...args,
      requestId: "supply:" + args.purchaseId,
      cardId: args.cardId,
      installments: args.installments ?? 1,
      firstDate: args.dueDate,
      stock: true,
    })
  } else {
    const paid = args.method === "paid"
    const first = paid ? args.date : args.dueDate
    guard(first, "Informe o vencimento.")
    const day = cardDate(first).getUTCDate()
    const values = divideCents(amount - advance, paid ? 1 : (args.installments ?? 1))
    if (advance)
      billIds.push(
        await invoice(ctx, org, {
          title: ("Conciliar adiantamento · " + args.title).slice(0, 139),
          amount: advance / 100,
          stockCents: advance,
          sourcePurchase: args.purchaseId,
          payee: args.supplier?.slice(0, 96),
          type: "boleto",
          dueDate: args.date,
          recognitionOnly: true,
          submittedFile: args.fileId,
        }),
      )
    for (const [i, value] of values.entries()) {
      billIds.push(
        await invoice(ctx, org, {
          title: ((paid ? "Conciliar compra · " : "Compra · ") + args.title).slice(0, 139),
          amount: value / 100,
          stockCents: value,
          sourcePurchase: args.purchaseId,
          payee: args.supplier?.slice(0, 96),
          type: "boleto",
          dueDate: cycleDay(first.slice(0, 7), day, i),
          recognitionOnly: paid,
          submittedFile: args.fileId,
        }),
      )
    }
  }
  await ctx.db.insert("supplierCharges", {
    organizationId,
    purchaseId: args.purchaseId,
    billIds,
    amount,
    advance,
    cardId: args.cardId,
    fileId: args.fileId,
    actor: org.authUserId,
  })
  return billIds
}

export async function requestReview(
  ctx: MutationCtx,
  org: ActiveOrg,
  b: Bill,
  account: string,
  payee: string,
  files: FileId[],
  ids: Id<"transactions">[],
) {
  const ref = paymentRef(b._id)
  const items = b.cardCycleId
    ? await ctx.db
        .query("cardLines")
        .withIndex("by_organization_and_cycle", (q) =>
          q.eq("organizationId", org.organizationId).eq("cycleId", b.cardCycleId!),
        )
        .take(501)
    : []
  guard(items.length <= 500, "Divida o extrato em ciclos menores.")
  const active = items.filter((i) => !i.voided)
  const documents = [...new Set([...files, ...active.flatMap((i) => (i.fileId ? [i.fileId] : []))])]
  const formatAmount = (value: number) => "R$ " + (value / 100).toFixed(2).replace(".", ",")
  const cycleSummary = active
    .map((i) => i.title + " (" + i.installment + "/" + i.count + ") · " + formatAmount(i.amount))
    .join("\n")

  const amountCents = Math.round(b.amount * 100) - (b.paidCents ?? 0)
  const title = b.title.slice(0, 90)
  const detail = [
    b.agendaOnly
      ? "Somente agenda, sem nova saída."
      : b.recognitionOnly
        ? "Já pago ao fornecedor. Apenas conciliar."
        : "Conferir pagamento.",
    "Conta " + account,
    "Favorecido " + payee,
    ids.length ? ids.length + " parcelas selecionadas." : "",
    b.note ?? "",
    documents.length > 50 ? "Mais documentos disponíveis em Cartões." : "",
    active.length
      ? "\n" +
        active.length +
        " lançamentos · consulte o detalhamento integral em Cartões.\n" +
        cycleSummary
      : "",
  ]
    .join(" · ")
    .slice(0, 11600)
  if (b.approvalId) await closeTask(ctx, org, b.approvalId)
  const approvalId = await openTask(ctx, org, {
    kind: b.beneficiary ? "reimbursement" : "payment",
    ref,
    title,
    detail,
    dueDate: b.dueDate,
    amountCents,
    files: documents.slice(0, 50),
    area: "finance",
    beneficiary: b.beneficiary,
  })
  await ctx.db.patch(b._id, {
    account,
    payee,
    approvalId,
    approvedInstallments: ids,
    updatedAt: Math.max(b.updatedAt + 1, Date.now()),
  })
  return approvalId
}
