/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { api, internal } from "./_generated/api"
import {
  cancelSubscription,
  CheckoutRejectedError,
  createCheckout,
  gatewayReady,
} from "./billingGateway"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const reference = "ea1cb29c-304e-45cf-b422-7577b7535114"
const providerId = "sub1"
const settings = {
  MP_BILLING_ACCESS_TOKEN: "test-fixture-only",
  MP_BILLING_WEBHOOK_SECRET: "fixture-for-signature",
  MP_BILLING_COLLECTOR_ID: "987",
  MP_BILLING_ENV: "test",
  APP_URL: "https://branch.invalid",
}
const monthly = {
  email: "buyer@example.invalid",
  reference,
  amountCents: 1990,
  plan: "hunter",
} as const
const hosted = {
  id: providerId,
  collector_id: 987,
  external_reference: reference,
  status: "pending",
  init_point: "https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id=sub1",
}
const now = new Date("2026-12-28T15:00:00Z")
const iso = now.toISOString()
const recurrence = {
  currency_id: "BRL",
  frequency: 1,
  frequency_type: "months",
  transaction_amount: "19.90",
}
const mandate = { ...hosted, status: "authorized", last_modified: iso, auto_recurring: recurrence }
const charge = {
  id: 55,
  preapproval_id: providerId,
  external_reference: reference,
  currency_id: "BRL",
  transaction_amount: "19.90",
  debit_date: iso,
  status: "processed",
  payment: { id: 123, status: "approved" },
}
const approved = {
  id: 123,
  collector_id: 987,
  live_mode: false,
  external_reference: reference,
  currency_id: "BRL",
  transaction_amount: 19.9,
  status: "approved",
  date_approved: iso,
  date_last_updated: iso,
}
const http = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  for (const [k, v] of Object.entries(settings)) vi.stubEnv(k, v)
  vi.stubGlobal("fetch", http)
  http.mockImplementation(async () => Response.json({}, { status: 500 }))
})
afterEach(() => {
  http.mockReset()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("Branch billing • hosted checkout", () => {
  it.each(Object.keys(settings))(
    "fails closed without %s, including when shop credentials are set",
    (key) => {
      vi.stubEnv("MERCADO_PAGO_ACCESS_TOKEN", "shop-fixture")
      vi.stubEnv(key, "")
      expect(gatewayReady()).toBe(false)
      expect(http).not.toHaveBeenCalled()
    },
  )
  it.each([
    "http://branch.invalid",
    "https://other@branch.invalid",
    "https://branch.invalid/?next=https://example.org",
  ])("rejects unsafe APP_URL %s", (url) => {
    vi.stubEnv("APP_URL", url)
    expect(gatewayReady()).toBe(false)
  })
  it.each([
    ["hunter", 1990],
    ["gestao", 5990],
  ] as const)("starts %s pending with no card data or end date", async (plan, amountCents) => {
    http.mockResolvedValueOnce(Response.json(hosted))
    expect(await createCheckout({ ...monthly, plan, amountCents })).toEqual({
      providerId,
      url: hosted.init_point,
    })
    expect(http).toHaveBeenCalledOnce()
    const [url, init] = http.mock.calls[0]
    expect(url).toBe("https://api.mercadopago.com/preapproval")
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Bearer test-fixture-only", "X-Idempotency-Key": reference },
    })
    expect(JSON.parse(String(init.body))).toEqual({
      reason: expect.any(String),
      external_reference: reference,
      payer_email: monthly.email,
      auto_recurring: { ...recurrence, transaction_amount: amountCents / 100 },
      status: "pending",
      back_url: "https://branch.invalid/assinatura",
    })
  })
  it("limits mentorship checkout to one purchase in up to 3 installments for 24h", async () => {
    const url = "https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref1"
    http.mockResolvedValueOnce(Response.json({ ...hosted, id: "pref1", init_point: url }))
    expect(await createCheckout({ ...monthly, amountCents: 75000, plan: "mentoria" })).toEqual({
      providerId: "pref1",
      url,
    })
    const [target, init] = http.mock.calls[0]
    expect(target).toBe("https://api.mercadopago.com/checkout/preferences")
    const body = JSON.parse(String(init.body))
    expect(body).toMatchObject({
      external_reference: reference,
      items: [{ id: "mentoria", unit_price: 750, currency_id: "BRL", quantity: 1 }],
      payment_methods: { installments: 3 },
      expires: true,
      expiration_date_from: iso,
      expiration_date_to: "2026-12-29T15:00:00.000Z",
      back_urls: {
        success: "https://branch.invalid/assinatura",
        failure: "https://branch.invalid/assinatura",
        pending: "https://branch.invalid/assinatura",
      },
    })
    expect(body).not.toHaveProperty("auto_recurring")
  })
  it.each([
    { id: "../other" },
    { collector_id: 999 },
    { external_reference: "other" },
    { init_point: "https://www.mercadopago.com.br.evil.invalid/" },
    { init_point: hosted.init_point + "2" },
  ])("rejects conflicting response %j", async (change) => {
    http.mockResolvedValueOnce(Response.json({ ...hosted, ...change }))
    await expect(createCheckout(monthly)).rejects.toThrow("não confirmou")
  })
  it.each([400, 401, 403, 422])(
    "allows a new reservation after definitive refusal HTTP %s",
    async (status) => {
      http.mockResolvedValueOnce(new Response("secret failure", { status }))
      await expect(createCheckout(monthly)).rejects.toBeInstanceOf(CheckoutRejectedError)
    },
  )
  it.each([408, 409, 429, 503])(
    "does not retry a possibly accepted POST after HTTP %s",
    async (status) => {
      http.mockResolvedValueOnce(new Response("secret failure", { status }))
      await expect(createCheckout(monthly)).rejects.toThrow(
        /^Não foi possível confirmar a operação com o Mercado Pago\.$/,
      )
      expect(http).toHaveBeenCalledOnce()
    },
  )
  it("checks the merchant and reference before a one-way cancellation, tolerating an already cancelled subscription", async () => {
    http.mockResolvedValueOnce(Response.json({ ...mandate, external_reference: "other" }))
    await expect(cancelSubscription(providerId, reference)).rejects.toThrow()
    http.mockResolvedValueOnce(Response.json({ ...mandate, collector_id: 123 }))
    await expect(cancelSubscription(providerId, reference)).rejects.toThrow()
    http
      .mockResolvedValueOnce(Response.json(mandate))
      .mockResolvedValueOnce(Response.json({ ...mandate, status: "cancelled" }))
      .mockResolvedValueOnce(Response.json({ ...mandate, status: "cancelled" }))
    await cancelSubscription(providerId, reference)
    await cancelSubscription(providerId, reference)
    expect(http.mock.calls.map(([, init]) => init.method)).toEqual([
      "GET",
      "GET",
      "GET",
      "PUT",
      "GET",
    ])
    expect(JSON.parse(String(http.mock.calls[3][1].body))).toEqual({ status: "cancelled" })
  })
})

describe("Branch billing • Convex test checkout return", () => {
  // The Convex test runner routes t.fetch() to this origin.
  const site = "https://some.convex.site"
  beforeEach(() => {
    vi.stubEnv("CONVEX_SITE_URL", site)
    vi.stubEnv("APP_URL", site + "/")
  })

  it("returns the same static instructions for any payment status without granting access", async () => {
    const t = convexTest(schema, modules)
    const plain = await t.fetch("/assinatura")
    expect(plain.status).toBe(200)
    expect(plain.headers.get("content-type")).toBe("text/plain; charset=utf-8")
    expect(plain.headers.get("cache-control")).toBe("no-store")
    expect(plain.headers.get("x-content-type-options")).toBe("nosniff")
    expect(plain.headers.get("referrer-policy")).toBe("no-referrer")
    const text = await plain.text()
    expect(text).toContain("Ambiente de teste")
    expect(text).toContain("não confirma o pagamento nem libera o acesso")
    const spoofed = await t.fetch(
      "/assinatura?status=approved&status=rejected&payment_id=123&external_reference=" + reference,
    )
    expect(spoofed.status).toBe(200)
    expect(spoofed.headers.has("location")).toBe(false)
    expect(await spoofed.text()).toBe(text)
    expect(http).not.toHaveBeenCalled()
    await t.run(async (ctx) => {
      expect(await ctx.db.query("billingPayments").first()).toBeNull()
      expect(await ctx.db.query("billingGrants").first()).toBeNull()
      expect(await ctx.db.query("billingEvents").first()).toBeNull()
      expect(await ctx.db.system.query("_scheduled_functions").first()).toBeNull()
    })
  })

  it.each([
    ["MP_BILLING_ENV", "live"],
    ["MP_BILLING_ENV", ""],
    ["MP_BILLING_ACCESS_TOKEN", ""],
    ["MP_BILLING_COLLECTOR_ID", ""],
    ["MP_BILLING_WEBHOOK_SECRET", ""],
    ["CONVEX_SITE_URL", ""],
    ["CONVEX_SITE_URL", "https://other.convex.site"],
    ["APP_URL", ""],
    ["APP_URL", "https://other.convex.site"],
    ["APP_URL", "https://some.convex.site.invalid"],
    ["APP_URL", site + "/other"],
    ["APP_URL", site + "?status=approved"],
    ["APP_URL", "http://some.convex.site"],
  ])("returns an empty 404 when %s is '%s'", async (key, value) => {
    vi.stubEnv(key, value)
    const t = convexTest(schema, modules)
    const response = await t.fetch("/assinatura")
    expect(response.status).toBe(404)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await response.text()).toBe("")
    expect(http).not.toHaveBeenCalled()
  })

  it("does not accept POST requests on the return path", async () => {
    const t = convexTest(schema, modules)
    expect((await t.fetch("/assinatura", { method: "POST" })).status).toBe(404)
  })
})

async function sign(id: string, ts: number) {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(settings.MP_BILLING_WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const bytes = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode("id:" + id.toLowerCase() + ";request-id:req-1;ts:" + ts + ";"),
  )
  return (
    "ts=" +
    ts +
    ",v1=" +
    Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, "0")).join("")
  )
}

describe("Branch billing • signed Convex endpoint", () => {
  const path = "/billing/mercadopago?type=subscription_preapproval&data.id=SUB1"
  const body = JSON.stringify({
    type: "subscription_preapproval",
    data: { id: "sub1" },
    status: "authorized",
  })
  it("rejects tampering, duplicated fields, stale messages and conflicting payloads before scheduling", async () => {
    const t = convexTest(schema, modules)
    const signature = await sign(providerId, now.getTime())
    const headers = { "x-request-id": "req-1", "x-signature": signature }
    for (const override of [
      { "x-signature": "ts=1,v1=0" },
      { "x-request-id": "req-2" },
      { "x-signature": signature + ",v1=bad" },
      { "x-signature": await sign(providerId, now.getTime() - 301000) },
      { "x-signature": await sign(providerId, now.getTime() + 301000) },
    ]) {
      expect(
        (await t.fetch(path, { method: "POST", headers: { ...headers, ...override }, body }))
          .status,
      ).toBe(401)
    }
    expect((await t.fetch(path + "&data.id=sub1", { method: "POST", headers, body })).status).toBe(
      401,
    )
    expect(
      (await t.fetch(path, { method: "POST", headers, body: body.replace("sub1", "sub2") })).status,
    ).toBe(400)
    expect(
      (
        await t.fetch(path, {
          method: "POST",
          headers,
          body: body.replace("subscription_preapproval", "payment"),
        })
      ).status,
    ).toBe(400)
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(http).not.toHaveBeenCalled()
  })
  it.each([now.getTime(), now.getTime() / 1000])(
    "accepts signed alphanumeric IDs with ts=%s and retries a failed GET",
    async (ts) => {
      const t = convexTest(schema, modules)
      http
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(Response.json(mandate))
      const headers = { "x-request-id": "req-1", "x-signature": await sign(providerId, ts) }
      expect((await t.fetch(path, { method: "POST", headers, body })).status).toBe(200)
      await t.finishAllScheduledFunctions(vi.runAllTimers)
      expect(http).toHaveBeenCalledTimes(2)
      for (const [url, init] of http.mock.calls) {
        expect(url).toBe("https://api.mercadopago.com/preapproval/sub1")
        expect(init.method).toBe("GET")
      }
    },
  )
})

async function fixture(plan: "hunter" | "mentoria" = "hunter", known = true) {
  const t = convexTest(schema, modules).withIdentity({
    subject: "billing-fixture",
    issuer: "https://branch.invalid",
  })
  const organizationId = await t.mutation(api.organizations.createOwned, { name: "Branch fixture" })
  await t.run((ctx) =>
    ctx.db.insert("billingContracts", {
      env: "test",
      organizationId,
      plan,
      reference,
      amountCents: plan === "hunter" ? 1990 : 75000,
      providerId: known ? providerId : undefined,
      state: known ? "pending" : "uncertain",
      createdAt: now.getTime() - 120000,
      createdBy: "billing-fixture",
      stateAt: now.getTime() - 60000,
    }),
  )
  return { t, payments: () => t.run((ctx) => ctx.db.query("billingPayments").take(5)) }
}

describe("Branch billing • settlement proof", () => {
  const event = { topic: "subscription_authorized_payment", id: "55" } as const
  it.each([
    { collector_id: 98 },
    { live_mode: true },
    { currency_id: "USD" },
    { transaction_amount: "19.901" },
    { transaction_amount: 1 },
    { external_reference: "other" },
    { date_approved: null },
    { date_last_updated: null },
    { id: 999 },
  ])("does not grant when the fetched payment conflicts %j", async (change) => {
    const { t, payments } = await fixture()
    http
      .mockResolvedValueOnce(Response.json(charge))
      .mockResolvedValueOnce(Response.json(mandate))
      .mockResolvedValueOnce(Response.json({ ...approved, ...change }))
    await t.action(internal.billingGateway.process, event)
    expect(await payments()).toHaveLength(0)
  })
  it("never grants for a preapproval, card validation, or a processed invoice without a payment", async () => {
    const { t, payments } = await fixture()
    http
      .mockResolvedValueOnce(Response.json(mandate))
      .mockResolvedValueOnce(Response.json({ ...charge, payment: null }))
      .mockResolvedValueOnce(Response.json({ ...approved, transaction_amount: 1 }))
      .mockResolvedValueOnce(Response.json({ results: [] }))
    await t.action(internal.billingGateway.process, {
      topic: "subscription_preapproval",
      id: providerId,
    })
    await t.action(internal.billingGateway.process, event)
    await t.action(internal.billingGateway.process, { topic: "payment", id: "123" })
    expect(await payments()).toHaveLength(0)
  })
  it.each([
    [{ status: "in_process" }, "pending"],
    [{ status: "rejected" }, "rejected"],
    [{ status: "charged_back" }, "charged_back"],
    [{ transaction_amount_refunded: 19.9 }, "refunded"],
    [{ transaction_amount_refunded: 2 }, "review"],
    [{ refunds: [{ status: "approved", amount: 2 }] }, "review"],
    [{ captured: false }, "pending"],
    [{ status: "in_mediation" }, "review"],
  ] as const)("does not mistake %j for a paid invoice", async (change, status) => {
    const { t, payments } = await fixture()
    http
      .mockResolvedValueOnce(Response.json(charge))
      .mockResolvedValueOnce(Response.json(mandate))
      .mockResolvedValueOnce(Response.json({ ...approved, ...change }))
    await t.action(internal.billingGateway.process, event)
    expect(await payments()).toMatchObject([{ paymentId: "123", status }])
  })
  it("matches a checkout payment through the order and its exact preference", async () => {
    const { t, payments } = await fixture("mentoria")
    const pay = { ...approved, order: { id: 7 }, transaction_amount: 750 }
    const order = {
      id: 7,
      preference_id: providerId,
      external_reference: reference,
      payments: [{ id: 123 }],
    }
    for (const patch of [{ preference_id: "wrong" }, { payments: [{ id: 999 }] }, { id: 88 }, {}]) {
      http
        .mockResolvedValueOnce(Response.json(pay))
        .mockResolvedValueOnce(Response.json({ ...order, ...patch }))
      await t.action(internal.billingGateway.process, { topic: "payment", id: "123" })
      expect(await payments()).toHaveLength(Object.keys(patch).length ? 0 : 1)
    }
    expect(await payments()).toMatchObject([
      { paymentId: "123", amountCents: 75000, status: "approved" },
    ])
  })
  it("recovers a pending reference and paginates provider invoices without a second POST", async () => {
    const { t, payments } = await fixture("hunter", false)
    http.mockImplementation(async (raw) => {
      const url = new URL(raw)
      if (url.pathname === "/preapproval/search")
        return Response.json({ results: [mandate], paging: { total: 1 } })
      if (url.pathname === "/preapproval/sub1") return Response.json(mandate)
      if (url.pathname === "/authorized_payments/search") {
        if (url.searchParams.get("offset") === "0")
          return Response.json({
            results: [{ ...charge, payment: null }],
            paging: { offset: 0, total: 2 },
          })
        return Response.json({ results: [charge], paging: { offset: 1, total: 2 } })
      }
      if (url.pathname === "/v1/payments/123") return Response.json(approved)
      return Response.json({}, { status: 404 })
    })
    await t.action(internal.billingGateway.reconcile, { cursor: null })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(http.mock.calls.every(([, init]) => init.method === "GET")).toBe(true)
    expect(http.mock.calls.some(([url]) => url.includes("offset=1"))).toBe(true)
    expect(await payments()).toMatchObject([{ paymentId: "123", status: "approved" }])
  })
  it("recovers a mentorship preference after an ambiguous POST and confirms the merchant order", async () => {
    const { t, payments } = await fixture("mentoria", false)
    const item = {
      ...hosted,
      items: [{ id: "mentoria", quantity: 1, unit_price: 750, currency_id: "BRL" }],
    }
    const order = {
      id: 99,
      preference_id: providerId,
      external_reference: reference,
      payments: [{ id: 123 }],
    }
    http
      .mockResolvedValueOnce(Response.json({ elements: [item], total: 1 }))
      .mockResolvedValueOnce(Response.json(item))
      .mockResolvedValueOnce(Response.json({ elements: [order], total: 1 }))
      .mockResolvedValueOnce(
        Response.json({ ...approved, order: { id: 99 }, transaction_amount: 750 }),
      )
    await t.action(internal.billingGateway.reconcile, { cursor: null })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(http.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      "/checkout/preferences/search",
      "/checkout/preferences/sub1",
      "/merchant_orders/search",
      "/v1/payments/123",
    ])
    expect(await payments()).toMatchObject([
      { paymentId: "123", status: "approved", amountCents: 75000 },
    ])
  })
  it.each([
    [{ results: [mandate], paging: { total: 2 } }, mandate],
    [
      { results: [mandate], paging: { total: 1 } },
      { ...mandate, collector_id: 44 },
    ],
    [
      { results: [mandate], paging: { total: 1 } },
      { ...mandate, auto_recurring: { ...recurrence, transaction_amount: 10 } },
    ],
    [
      { results: [mandate], paging: { total: 1 } },
      { ...mandate, external_reference: "not-ours" },
    ],
  ] as const)(
    "keeps an uncertain checkout locked when reference search or verification fails, case %#",
    async (search, proof) => {
      const { t, payments } = await fixture("hunter", false)
      http.mockResolvedValueOnce(Response.json(search)).mockResolvedValueOnce(Response.json(proof))
      await t.action(internal.billingGateway.scan, { reference, offset: 0 })
      const contract = await t.run((ctx) => ctx.db.query("billingContracts").first())
      expect(contract?.state).toBe("uncertain")
      expect(contract?.providerId).toBeUndefined()
      expect(await payments()).toHaveLength(0)
    },
  )
  it("binds a direct payment notification with no reference only through its exact invoice", async () => {
    const { t, payments } = await fixture()
    for (const patch of [
      { payment: { id: 456 } },
      { status: "cancelled" },
      { payment: { id: 123, status: "rejected" } },
      {},
      {},
    ]) {
      http.mockImplementation(async (raw) => {
        const url = new URL(raw)
        if (url.pathname === "/v1/payments/123")
          return Response.json({ ...approved, external_reference: null })
        if (
          url.pathname === "/authorized_payments/search" &&
          url.searchParams.get("payment_id") === "123"
        )
          return Response.json({ results: [{ ...charge, ...patch }] })
        return Response.json(mandate)
      })
      await t.action(internal.billingGateway.process, { topic: "payment", id: "123" })
      expect(await payments()).toHaveLength(Object.keys(patch).length ? 0 : 1)
    }
  })
  it("isolates one failed invoice fetch and retries the failed GET after handling the next invoice", async () => {
    const { t, payments } = await fixture()
    const second = { ...charge, id: 56, payment: { id: 456 } }
    http
      .mockResolvedValueOnce(Response.json(mandate))
      .mockResolvedValueOnce(Response.json({ results: [charge, second], paging: { total: 2 } }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ ...approved, id: 456, status: "rejected" }))
      .mockResolvedValueOnce(Response.json(approved))
      .mockResolvedValueOnce(Response.json({ results: [charge] }))
      .mockResolvedValueOnce(Response.json(mandate))
    await t.action(internal.billingGateway.scan, { reference, offset: 0 })
    expect(await payments()).toMatchObject([{ paymentId: "456", status: "rejected" }])
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await payments()).toContainEqual(
      expect.objectContaining({ paymentId: "123", status: "approved" }),
    )
  })
})

it("drives owner checkout, signed webhook, repeated confirmation and refund through the full access boundary", async () => {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({
    subject: "buyer",
    issuer: settings.APP_URL,
    email: monthly.email,
    emailVerified: true,
  })
  const org = {
    organizationId: await owner.mutation(api.organizations.createOwned, { name: "Branch buyer" }),
  }
  vi.stubEnv("BRANCH_BILLING_MODE", "pilot")
  vi.stubEnv("BRANCH_BILLING_ORG_IDS", org.organizationId)
  let ref: string | undefined
  let status = "pending"
  http.mockImplementation(async (raw, init) => {
    const url = new URL(raw)
    if (url.pathname === "/preapproval" && init.method === "POST") {
      ref = JSON.parse(String(init.body)).external_reference
      return Response.json({ ...hosted, external_reference: ref })
    }
    if (url.pathname === "/authorized_payments/55")
      return Response.json({ ...charge, external_reference: ref })
    if (url.pathname === "/preapproval/sub1")
      return Response.json({ ...mandate, external_reference: ref })
    if (url.pathname === "/v1/payments/123")
      return Response.json({
        ...approved,
        external_reference: ref,
        status,
        date_last_updated: new Date().toISOString(),
      })
    return new Response(null, { status: 404 })
  })
  const checkout = await owner.action(api.billing.checkout, { ...org, plan: "hunter" })
  expect(checkout.url).toBe(hosted.init_point)
  const mine = () => owner.query(api.billing.mine, org)
  expect(await mine()).toMatchObject({ hunter: false, gestao: false, status: "pending" })
  const notify = async () => {
    const res = await t.fetch(
      "/billing/mercadopago?data.id=55&type=subscription_authorized_payment",
      {
        method: "POST",
        headers: { "x-request-id": "req-1", "x-signature": await sign("55", Date.now()) },
        // The webhook claims approval even during pending and refund states.
        body: JSON.stringify({
          type: "subscription_authorized_payment",
          data: { id: 55 },
          status: "approved",
        }),
      },
    )
    expect(res.status).toBe(200)
    await vi.advanceTimersByTimeAsync(0)
    await t.finishInProgressScheduledFunctions()
  }
  await notify()
  expect(await mine()).toMatchObject({ hunter: false, gestao: false, status: "pending" })
  status = "approved"
  await vi.advanceTimersByTimeAsync(1000)
  await notify()
  await notify()
  const active = await mine()
  expect(active).toMatchObject({
    hunter: true,
    gestao: false,
    status: "active",
    until: Date.parse("2027-01-28T15:00:00.000Z"),
  })
  expect(active.payments).toHaveLength(1)
  status = "refunded"
  await vi.advanceTimersByTimeAsync(1000)
  await notify()
  expect(await mine()).toMatchObject({
    hunter: false,
    gestao: false,
    payments: [{ status: "refunded" }],
  })
  expect(http.mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(1)
})

it("checks a mentorship refund beyond merchant-order search retention by payment and order ID", async () => {
  const { t, payments } = await fixture("mentoria")
  const order = {
    id: 99,
    preference_id: providerId,
    external_reference: reference,
    payments: [{ id: 123 }],
  }
  const pay = { ...approved, transaction_amount: 750, order: { id: 99 } }
  http.mockResolvedValueOnce(Response.json(pay)).mockResolvedValueOnce(Response.json(order))
  await t.action(internal.billingGateway.process, { topic: "payment", id: "123" })
  expect(await payments()).toMatchObject([{ status: "approved" }])
  vi.setSystemTime(now.getTime() + 95 * 86400000)
  http
    .mockResolvedValueOnce(
      Response.json({ ...pay, status: "refunded", date_last_updated: new Date().toISOString() }),
    )
    .mockResolvedValueOnce(Response.json(order))
  await t.action(internal.billingGateway.scan, { reference, offset: 0 })
  expect(http.mock.calls.slice(-2).map(([url]) => new URL(url).pathname)).toEqual([
    "/v1/payments/123",
    "/merchant_orders/99",
  ])
  expect(await payments()).toMatchObject([{ status: "refunded" }])
})

it("moves beyond the first ten contracts even when that page contains only failed checkouts", async () => {
  const t = convexTest(schema, modules).withIdentity({
    subject: "paging-fixture",
    issuer: "https://example.invalid",
  })
  const organizationId = await t.mutation(api.organizations.createOwned, { name: "Paging fixture" })
  await t.run(async (ctx) => {
    for (let i = 0; i < 11; i++)
      await ctx.db.insert("billingContracts", {
        env: "test",
        organizationId,
        plan: "hunter",
        reference: i === 10 ? reference : "failed" + i,
        amountCents: 1990,
        providerId: i === 10 ? providerId : undefined,
        state: i === 10 ? "pending" : "failed",
        createdBy: "paging-fixture",
        createdAt: now.getTime() - 120000,
        stateAt: now.getTime() - 60000,
      })
  })
  http
    .mockResolvedValueOnce(Response.json(mandate))
    .mockResolvedValueOnce(Response.json({ results: [], paging: { total: 0 } }))
  await t.action(internal.billingGateway.reconcile, { cursor: null })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  expect(http.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    "/preapproval/sub1",
    "/authorized_payments/search",
  ])
})

describe("Branch billing • production readiness", () => {
  it("checks live ownership and subscription access without writes or exposing identity", async () => {
    const t = convexTest(schema, modules).withIdentity({
      subject: "owner",
      issuer: "https://branch.invalid",
    })
    const organizationId = await t.mutation(api.organizations.createOwned, { name: "Internal" })
    vi.stubEnv("MP_BILLING_ENV", "live")
    vi.stubEnv("BRANCH_BILLING_MODE", "off")
    vi.stubEnv("APP_URL", "https://branchcommercehub.com")
    vi.stubEnv("BRANCH_ORGANIZATION_ID", organizationId)
    http
      .mockResolvedValueOnce(Response.json({ id: 987, site_id: "MLB", tags: ["test_user"] }))
      .mockResolvedValueOnce(Response.json({ id: 789, site_id: "MLB", tags: [] }))
      .mockResolvedValueOnce(Response.json({ id: 987, site_id: "MLB", tags: ["normal"] }))
      .mockResolvedValueOnce(Response.json({ results: [] }))
    for (let i = 0; i < 2; i++)
      expect(await t.action(internal.billingGateway.readiness, {})).toMatchObject({
        collector: false,
        subscriptions: false,
      })
    expect(await t.action(internal.billingGateway.readiness, {})).toEqual({
      internalAccount: true,
      liveConfig: true,
      collector: true,
      subscriptions: true,
      enforced: false,
    })
    expect(http).toHaveBeenCalledTimes(4)
    for (const [, init] of http.mock.calls) expect(init.method).toBe("GET")
  })
  it("doesn't contact the provider before local checks pass", async () => {
    const t = convexTest(schema, modules)
    vi.stubEnv("BRANCH_ORGANIZATION_ID", "")
    expect(await t.action(internal.billingGateway.readiness, {})).toMatchObject({
      liveConfig: false,
      internalAccount: false,
    })
    expect(http).not.toHaveBeenCalled()
  })
})
