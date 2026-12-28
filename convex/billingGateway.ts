import { v } from "convex/values"
import { internal } from "./_generated/api"
import { internalAction, type ActionCtx } from "./_generated/server"

// The Branch app can also process storefront payments. Only use explicitly
// configured billing credentials, never credentials from connected tenants.
function configuration() {
  const token = process.env.MP_BILLING_ACCESS_TOKEN?.trim()
  const secret = process.env.MP_BILLING_WEBHOOK_SECRET?.trim()
  const collector = process.env.MP_BILLING_COLLECTOR_ID?.trim()
  const mode = process.env.MP_BILLING_ENV
  if (
    !token ||
    !secret ||
    !collector ||
    !/^[1-9]\d*$/.test(collector) ||
    (mode !== "live" && mode !== "test") ||
    (mode === "live" && token.startsWith("TEST-"))
  )
    return null
  try {
    const url = new URL(process.env.APP_URL ?? "")
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      return null
    return { token, secret, collector, live: mode === "live", back: url.origin + "/assinatura" }
  } catch {
    return null
  }
}

export function gatewayReady(): boolean {
  return configuration() !== null
}

function config() {
  const settings = configuration()
  if (!settings) throw new Error("Pagamento da Branch indisponível.")
  return settings
}

type Data = Record<string, unknown>
type Checkout = {
  reference: string
  plan: "hunter" | "gestao" | "mentoria"
  amountCents: number
}
type Contract = Checkout & { providerId?: string; paymentId?: string; createdAt: number }
type Bound = Contract & { providerId: string }
type Topic = "payment" | "subscription_preapproval" | "subscription_authorized_payment"

function object(value: unknown): Data {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : {}
}
function rows(value: unknown): Data[] {
  return Array.isArray(value) ? value.map(object) : []
}
function identifier(value: unknown): string {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value)
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(value) ? value : ""
}
function cents(value: unknown) {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    !/^\d+(\.\d{1,2})?$/.test(String(value))
  )
    return -1
  const amount = Math.round(Number(value) * 100)
  return Number.isSafeInteger(amount) ? amount : -1
}
function date(value: unknown) {
  const ms = typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value) ? Date.parse(value) : NaN
  return Number.isFinite(ms) && ms > 0 ? ms : undefined
}
function requireMatch(condition: unknown): asserts condition {
  if (!condition) throw new Error("O Mercado Pago não confirmou os dados da cobrança.")
}

// Only a definitive refusal permits a new reservation. A timeout, malformed
// success, conflict or 5xx may have created a checkout at the provider.
export class CheckoutRejectedError extends Error {}

async function request(
  path: string,
  write?: { method: "POST" | "PUT"; key: string; body: Data },
): Promise<Data> {
  const { token } = config()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetch("https://api.mercadopago.com" + path, {
      method: write?.method ?? "GET",
      headers: {
        Authorization: "Bearer " + token,
        ...(write && { "Content-Type": "application/json", "X-Idempotency-Key": write.key }),
      },
      body: write && JSON.stringify(write.body),
      redirect: "error",
      signal: controller.signal,
    })
    // Never expose response bodies, credentials, email or URLs in action errors.
    if (write?.method === "POST" && [400, 401, 403, 422].includes(response.status)) {
      throw new CheckoutRejectedError("O Mercado Pago recusou a criação do pagamento.")
    }
    if (!response.ok) throw new Error()
    return object(await response.json())
  } catch (error) {
    if (error instanceof CheckoutRejectedError) throw error
    throw new Error("Não foi possível confirmar a operação com o Mercado Pago.")
  } finally {
    clearTimeout(timeout)
  }
}

export async function createCheckout(
  x: Checkout & { email: string },
): Promise<{ providerId: string; url: string }> {
  const { back, collector } = config()
  requireMatch(
    identifier(x.reference) &&
      Number.isSafeInteger(x.amountCents) &&
      x.amountCents > 0 &&
      x.email.trim(),
  )
  const mentorship = x.plan === "mentoria"
  const amount = x.amountCents / 100
  const now = Date.now()
  const data = await request(mentorship ? "/checkout/preferences" : "/preapproval", {
    method: "POST",
    key: x.reference,
    body: mentorship
      ? {
          external_reference: x.reference,
          items: [
            {
              id: "mentoria",
              title: "Branch Seller Growth",
              quantity: 1,
              currency_id: "BRL",
              unit_price: amount,
            },
          ],
          payer: { email: x.email },
          payment_methods: { installments: 3 },
          expires: true,
          expiration_date_from: new Date(now).toISOString(),
          expiration_date_to: new Date(now + 86400000).toISOString(),
          back_urls: { success: back, pending: back, failure: back },
          auto_return: "approved",
        }
      : {
          external_reference: x.reference,
          reason: x.plan === "hunter" ? "Branch Hunter" : "Branch Gestão",
          payer_email: x.email,
          auto_recurring: {
            frequency: 1,
            frequency_type: "months",
            currency_id: "BRL",
            transaction_amount: amount,
          },
          status: "pending",
          back_url: back,
        },
  })
  const providerId = identifier(data.id)
  requireMatch(
    providerId &&
      identifier(data.collector_id) === collector &&
      data.external_reference === x.reference &&
      (mentorship || data.status === "pending") &&
      typeof data.init_point === "string",
  )
  // Mercado Pago instructs using init_point also with test users.
  const url = new URL(data.init_point)
  const ids = url.searchParams.getAll(mentorship ? "pref_id" : "preapproval_id")
  requireMatch(
    ["https://www.mercadopago.com.br", "https://mercadopago.com.br"].includes(url.origin) &&
      !url.username &&
      !url.password &&
      (ids.length === 0 || (ids.length === 1 && ids[0] === providerId)),
  )
  return { providerId, url: url.href }
}

export async function cancelSubscription(providerId: string, reference?: string): Promise<void> {
  const { collector } = config()
  requireMatch(identifier(providerId))
  const path = "/preapproval/" + providerId
  const current = await request(path)
  requireMatch(
    identifier(current.id) === providerId &&
      identifier(current.collector_id) === collector &&
      identifier(current.external_reference) &&
      (!reference || current.external_reference === reference),
  )
  if (current.status === "cancelled") return
  const result = await request(path, {
    method: "PUT",
    key: "cancel-" + providerId,
    body: { status: "cancelled" },
  })
  requireMatch(
    identifier(result.id) === providerId &&
      identifier(result.collector_id) === collector &&
      result.external_reference === current.external_reference &&
      result.status === "cancelled",
  )
}

// Signature covers the query identifier, request ID and timestamp only. Never
// take a payment state, amount, tenant or a URL from a webhook or a redirect.
export async function receiveWebhook(ctx: ActionCtx, req: Request): Promise<Response> {
  const settings = configuration()
  const reply = (status: number) => new Response(null, { status })
  if (!settings) return reply(503)
  const query = new URL(req.url).searchParams
  const id = identifier(query.get("data.id")).toLowerCase()
  const requestId = identifier(req.headers.get("x-request-id"))
  const fields = (req.headers.get("x-signature") ?? "").split(",").map((s) => s.trim())
  const ts = fields.find((s) => s.startsWith("ts="))?.slice(3)
  const digest = fields.find((s) => s.startsWith("v1="))?.slice(3)
  if (
    !id ||
    query.getAll("data.id").length !== 1 ||
    !requestId ||
    fields.length !== 2 ||
    !ts ||
    !/^\d{10}(?:\d{3})?$/.test(ts) ||
    !digest ||
    !/^[0-9a-f]{64}$/i.test(digest)
  )
    return reply(401)
  const timestamp = Number(ts) * (ts.length === 10 ? 1000 : 1)
  if (Math.abs(Date.now() - timestamp) > 5 * 60000) return reply(401)
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(settings.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  )
  const bytes = Uint8Array.from(digest.match(/../g) ?? [], (x) => parseInt(x, 16))
  const manifest = "id:" + id + ";request-id:" + requestId + ";ts:" + ts + ";"
  if (!(await crypto.subtle.verify("HMAC", key, bytes, enc.encode(manifest)))) return reply(401)
  if (Number(req.headers.get("content-length")) > 32768) return reply(413)
  let body: Data
  try {
    const payload = await req.text()
    if (payload.length > 32768) return reply(413)
    body = object(JSON.parse(payload))
  } catch {
    return reply(400)
  }
  const topic = body.type
  if (
    identifier(object(body.data).id).toLowerCase() !== id ||
    (query.has("type") && query.get("type") !== topic)
  )
    return reply(400)
  if (
    topic === "payment" ||
    topic === "subscription_preapproval" ||
    topic === "subscription_authorized_payment"
  ) {
    await ctx.scheduler.runAfter(0, internal.billingGateway.process, { topic, id })
  }
  return reply(200)
}

async function lookup(ctx: ActionCtx, reference: string): Promise<Contract | null> {
  return reference ? ctx.runQuery(internal.billing.lookup, { reference }) : null
}

async function subscription(
  ctx: ActionCtx,
  providerId: string,
  expected?: Contract,
  recover = false,
): Promise<Bound | null> {
  if (!providerId) return null
  const data = await request("/preapproval/" + providerId)
  const reference = identifier(data.external_reference)
  const { status } = data
  const recurring = object(data.auto_recurring)
  const updatedAt = date(data.last_modified)
  const contract = expected ?? (await lookup(ctx, reference))
  if (
    !contract ||
    contract.reference !== reference ||
    contract.plan === "mentoria" ||
    (contract.providerId && contract.providerId !== providerId) ||
    identifier(data.id) !== providerId ||
    identifier(data.collector_id) !== config().collector ||
    !updatedAt ||
    updatedAt < contract.createdAt - 60000 ||
    updatedAt > Date.now() + 300000 ||
    (status !== "pending" &&
      status !== "authorized" &&
      status !== "paused" &&
      status !== "cancelled") ||
    recurring.frequency !== 1 ||
    recurring.frequency_type !== "months" ||
    recurring.currency_id !== "BRL" ||
    cents(recurring.transaction_amount) !== contract.amountCents
  )
    return null
  if (
    !contract.providerId &&
    (!recover ||
      !(await ctx.runMutation(internal.billing.bindUncertain, { reference, providerId })))
  )
    return null
  await ctx.runMutation(internal.billing.recordSubscription, {
    reference,
    providerId,
    status,
    updatedAt,
  })
  return { ...contract, providerId }
}

function paymentStatus(data: Data) {
  if (data.status === "charged_back") return "charged_back"
  const refunded = cents(data.transaction_amount_refunded ?? 0)
  if (data.status === "refunded" || refunded === cents(data.transaction_amount)) return "refunded"
  if (
    refunded !== 0 ||
    rows(data.refunds).some((item) => item.status !== "rejected" && item.status !== "cancelled") ||
    data.status_detail === "partially_refunded" ||
    data.status === "in_mediation"
  )
    return "review"
  if (data.status === "approved" && data.captured !== false) return "approved"
  if (data.status === "rejected" || data.status === "cancelled") return "rejected"
  return "pending"
}

async function fetchPayment(ctx: ActionCtx, id: string) {
  try {
    return await request("/v1/payments/" + id)
  } catch {
    // A transient error for one invoice must not skip the rest of its page.
    await ctx.scheduler.runAfter(15000, internal.billingGateway.process, {
      topic: "payment",
      id,
      attempt: 1,
    })
    return null
  }
}

async function payment(
  ctx: ActionCtx,
  contract: Bound,
  paymentId: string,
  data: Data,
  cycleAt?: number,
) {
  const { collector, live } = config()
  const approvedAt = date(data.date_approved)
  const updatedAt = date(data.date_last_updated)
  const status = paymentStatus(data)
  if (
    !paymentId ||
    identifier(data.id) !== paymentId ||
    identifier(data.collector_id) !== collector ||
    data.live_mode !== live ||
    data.currency_id !== "BRL" ||
    cents(data.transaction_amount) !== contract.amountCents ||
    (data.external_reference != null && data.external_reference !== contract.reference) ||
    !updatedAt ||
    (status === "approved" &&
      (!approvedAt || approvedAt > updatedAt || approvedAt < contract.createdAt - 60000))
  )
    return
  await ctx.runMutation(internal.billing.recordPayment, {
    reference: contract.reference,
    providerId: contract.providerId,
    paymentId,
    status,
    amountCents: contract.amountCents,
    updatedAt,
    approvedAt: status === "approved" ? approvedAt : undefined,
    cycleAt,
  })
}

// A preapproval is a mandate, not a receipt. In particular, the small
// "Recurring payment validation" card check has no matching subscription bill.
async function invoice(ctx: ActionCtx, charge: Data, known?: Bound, supplied?: Data) {
  const providerId = identifier(charge.preapproval_id)
  const paymentId = identifier(object(charge.payment).id)
  const cycleAt = date(charge.debit_date)
  if (!paymentId || !providerId || !cycleAt || (supplied && identifier(supplied.id) !== paymentId))
    return
  const contract = known ?? (await subscription(ctx, providerId))
  if (
    !contract ||
    contract.providerId !== providerId ||
    charge.currency_id !== "BRL" ||
    cents(charge.transaction_amount) !== contract.amountCents ||
    (charge.external_reference != null && charge.external_reference !== contract.reference)
  )
    return
  const data = supplied ?? (await fetchPayment(ctx, paymentId))
  if (!data) return
  const linkedStatus = object(charge.payment).status
  if (
    paymentStatus(data) === "approved" &&
    (charge.status === "cancelled" || (linkedStatus != null && linkedStatus !== "approved"))
  )
    return
  await payment(ctx, contract, paymentId, data, cycleAt)
}

async function merchantOrder(ctx: ActionCtx, contract: Contract, order: Data, supplied?: Data) {
  const providerId = identifier(order.preference_id)
  const orderId = identifier(order.id)
  if (
    !providerId ||
    !orderId ||
    contract.plan !== "mentoria" ||
    (object(order.collector).id != null &&
      identifier(object(order.collector).id) !== config().collector) ||
    order.external_reference !== contract.reference ||
    contract.providerId !== providerId
  )
    return
  for (const entry of rows(order.payments)) {
    const id = identifier(entry.id)
    if (!id || (supplied && identifier(supplied.id) !== id)) continue
    const data = supplied ?? (await fetchPayment(ctx, id))
    if (
      !data ||
      identifier(object(data.order).id) !== orderId ||
      data.external_reference !== contract.reference
    )
      continue
    await payment(ctx, { ...contract, providerId }, id, data)
  }
}

async function handle(ctx: ActionCtx, topic: Topic, id: string) {
  requireMatch(identifier(id))
  if (topic === "subscription_preapproval") {
    await subscription(ctx, id)
    return
  }
  if (topic === "subscription_authorized_payment") {
    const charge = await request("/authorized_payments/" + id)
    if (identifier(charge.id) === id) await invoice(ctx, charge)
    return
  }
  const data = await request("/v1/payments/" + id)
  if (
    identifier(data.id) !== id ||
    identifier(data.collector_id) !== config().collector ||
    data.live_mode !== config().live
  )
    return
  const contract = await lookup(ctx, identifier(data.external_reference))
  if (!contract && data.external_reference != null && data.external_reference !== "") return
  if (contract?.plan === "mentoria") {
    const orderId = identifier(object(data.order).id)
    if (orderId)
      await merchantOrder(ctx, contract, await request("/merchant_orders/" + orderId), data)
    return
  }
  // Payment notifications can omit the subscription reference. Confirm the
  // relation using the authenticated charge search before trusting the payment.
  const charges = await request("/authorized_payments/search?payment_id=" + id)
  for (const charge of rows(charges.results)) await invoice(ctx, charge, undefined, data)
}

const processEvent = internalAction({
  args: {
    topic: v.union(
      v.literal("subscription_preapproval"),
      v.literal("subscription_authorized_payment"),
      v.literal("payment"),
    ),
    id: v.string(),
    attempt: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { topic, id, attempt = 0 }): Promise<null> => {
    try {
      await handle(ctx, topic, id)
    } catch {
      if (attempt >= 3) throw new Error("Falha ao sincronizar a cobrança. Confira a reconciliação.")
      await ctx.scheduler.runAfter(
        [15000, 60000, 300000][attempt],
        internal.billingGateway.process,
        { topic, id, attempt: attempt + 1 },
      )
    }
    return null
  },
})
export { processEvent as process }

// Recovery is read-only at Mercado Pago. Only bind a single independently
// verified resource. Inconclusive searches remain locked for manual review.
async function recoverCheckout(ctx: ActionCtx, contract: Contract) {
  const { reference } = contract
  const mentorship = contract.plan === "mentoria"
  const path = mentorship
    ? "/checkout/preferences/search?external_reference="
    : "/preapproval/search?q="
  const result = await request(path + encodeURIComponent(reference) + "&offset=0&limit=2")
  const entries = rows(mentorship ? result.elements : result.results)
  const total = mentorship ? result.total : object(result.paging).total
  if (
    entries.length !== 1 ||
    total !== 1 ||
    entries[0].external_reference !== reference ||
    identifier(entries[0].collector_id) !== config().collector
  )
    return
  const providerId = identifier(entries[0].id)
  if (!providerId) return
  if (mentorship) {
    const preference = await request("/checkout/preferences/" + providerId)
    const items = rows(preference.items)
    if (
      identifier(preference.id) !== providerId ||
      identifier(preference.collector_id) !== config().collector ||
      preference.external_reference !== reference ||
      items.length !== 1 ||
      items[0].id !== "mentoria" ||
      items[0].currency_id !== "BRL" ||
      items[0].quantity !== 1 ||
      cents(items[0].unit_price) !== contract.amountCents ||
      !(await ctx.runMutation(internal.billing.bindUncertain, { reference, providerId }))
    )
      return
  } else if (!(await subscription(ctx, providerId, contract, true))) return
  if ((await lookup(ctx, reference))?.providerId === providerId)
    await ctx.scheduler.runAfter(0, internal.billingGateway.scan, { reference, offset: 0 })
}

// Page through local contracts independently of the provider's own pages. One
// failing account cannot interrupt the next page or hold a single long action.
export const reconcile = internalAction({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, { cursor }): Promise<null> => {
    if (!gatewayReady()) return null
    const batch: { page: Contract[]; isDone: boolean; continueCursor: string } = await ctx.runQuery(
      internal.billing.toReconcile,
      { cursor },
    )
    for (const [index, entry] of batch.page.entries()) {
      await ctx.scheduler.runAfter(index * 1000, internal.billingGateway.scan, {
        reference: entry.reference,
        offset: 0,
      })
    }
    if (!batch.isDone && batch.continueCursor !== cursor) {
      await ctx.scheduler.runAfter(
        (batch.page.length + 1) * 1000,
        internal.billingGateway.reconcile,
        { cursor: batch.continueCursor },
      )
    }
    return null
  },
})

export const scan = internalAction({
  args: { reference: v.string(), offset: v.number() },
  returns: v.null(),
  handler: async (ctx, { reference, offset }): Promise<null> => {
    const contract = await lookup(ctx, reference)
    if (!contract || !gatewayReady()) return null
    if (!contract.providerId) {
      await recoverCheckout(ctx, contract)
      return null
    }
    // Merchant-order search only covers the last 90 days. Older mentorships
    // still need refund checks by exact payment ID and exact order ID.
    if (
      contract.plan === "mentoria" &&
      contract.paymentId &&
      contract.createdAt <= Date.now() - 89 * 86400000
    ) {
      await handle(ctx, "payment", contract.paymentId)
      return null
    }
    const query = new URLSearchParams({ limit: "10", offset: String(offset) })
    let result: Data
    let entries: Data[]
    let page: Data
    if (contract.plan === "mentoria") {
      query.set("external_reference", reference)
      query.set("preference_id", contract.providerId)
      result = await request("/merchant_orders/search?" + query)
      entries = rows(result.elements)
      page = result
      for (const order of entries) await merchantOrder(ctx, contract, order)
    } else {
      requireMatch(identifier(contract.providerId))
      const bound = await subscription(ctx, contract.providerId, contract)
      if (!bound) return null
      query.set("preapproval_id", bound.providerId)
      result = await request("/authorized_payments/search?" + query)
      entries = rows(result.results)
      page = object(result.paging)
      for (const charge of entries) await invoice(ctx, charge, bound)
    }
    const next = offset + entries.length
    if (
      entries.length &&
      typeof page.total === "number" &&
      next < page.total &&
      (page.offset == null || page.offset === offset) &&
      (page.next_offset == null || page.next_offset === next)
    ) {
      await ctx.scheduler.runAfter(1000, internal.billingGateway.scan, { reference, offset: next })
    }
    return null
  },
})

// Read-only operational check. No checkout, payment, token or identity is returned.
export const readiness = internalAction({
  args: {},
  returns: v.object({
    liveConfig: v.boolean(),
    internalAccount: v.boolean(),
    collector: v.boolean(),
    subscriptions: v.boolean(),
    enforced: v.boolean(),
  }),
  handler: async (
    ctx,
  ): Promise<{
    liveConfig: boolean
    internalAccount: boolean
    collector: boolean
    subscriptions: boolean
    enforced: boolean
  }> => {
    const settings = configuration()
    const result = {
      liveConfig: !!settings?.live && settings.back === "https://branchcommercehub.com/assinatura",
      internalAccount: await ctx.runQuery(internal.billing.internalAccountReady, {}),
      collector: false,
      subscriptions: false,
      enforced: process.env.BRANCH_BILLING_MODE === "enforced",
    }
    if (!settings || !result.liveConfig || !result.internalAccount) return result
    try {
      const profile = await request("/users/me")
      result.collector =
        identifier(profile.id) === settings.collector &&
        profile.site_id === "MLB" &&
        Array.isArray(profile.tags) &&
        !profile.tags.includes("test_user")
      if (result.collector) {
        const page = await request("/preapproval/search?limit=1&offset=0")
        result.subscriptions = Array.isArray(page.results)
      }
    } catch {
      // A refusal or outage never counts as evidence of readiness.
    }
    return result
  },
})
