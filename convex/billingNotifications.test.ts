/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { POST } from "../app/api/mp/notifications/route"
import { api } from "./_generated/api"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const iso = "2026-12-28T15:00:00.000Z"
const secret = "fixture-webhook-only"
const reference = "b45256f0-9377-4078-ab18-59640ec46b17"
const price = { currency_id: "BRL", transaction_amount: 19.9 }
const approved = {
  ...price,
  collector_id: 987,
  live_mode: true,
  status: "approved",
  date_approved: iso,
  date_last_updated: iso,
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

async function fixture() {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(iso))
  vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://qa-branch.convex.cloud")
  vi.stubEnv("APP_URL", "https://branch.invalid")
  vi.stubEnv("MP_BILLING_ENV", "live")
  vi.stubEnv("MP_BILLING_WEBHOOK_SECRET", secret)
  vi.stubEnv("MP_BILLING_ACCESS_TOKEN", "fixture-token-only")
  vi.stubEnv("MP_BILLING_COLLECTOR_ID", "987")
  vi.stubEnv("BRANCH_BILLING_MODE", "enforced")
  const t = convexTest(schema, modules)
  const owner = t.withIdentity({
    subject: "owner",
    issuer: "https://branch.invalid",
    email: "owner@example.invalid",
    emailVerified: true,
  })
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Fixture" })
  await t.run((ctx) =>
    ctx.db.insert("billingContracts", {
      env: "live",
      organizationId,
      plan: "hunter",
      amountCents: 1990,
      reference,
      providerId: "sub1",
      state: "pending",
      createdBy: "owner",
      createdAt: Date.now() - 60000,
      stateAt: Date.now() - 60000,
    }),
  )

  const mp = vi.fn((path: string) => {
    switch (path) {
      case "/authorized_payments/55":
        return Response.json({
          ...price,
          id: 55,
          preapproval_id: "sub1",
          external_reference: reference,
          status: "processed",
          debit_date: iso,
          payment: { id: 123, status: "approved" },
        })
      case "/preapproval/sub1":
        return Response.json({
          id: "sub1",
          collector_id: 987,
          external_reference: reference,
          status: "authorized",
          last_modified: iso,
          auto_recurring: { ...price, frequency: 1, frequency_type: "months" },
        })
      case "/v1/payments/123":
        return Response.json({ ...approved, id: 123, external_reference: reference })
      case "/v1/payments/345":
        return Response.json({ ...approved, id: 345, external_reference: "BC-345" })
      case "/authorized_payments/search?payment_id=345":
        return Response.json({ results: [] })
      default:
        throw new Error("Unexpected Mercado Pago call " + path)
    }
  })
  const forwarded: Request[] = []
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init)
    const url = new URL(req.url)
    const path = url.pathname + url.search
    if (url.origin === "https://api.mercadopago.com" && req.method === "GET") return mp(path)
    if (url.origin !== "https://qa-branch.convex.site") throw new Error("Unexpected host")
    forwarded.push(req)
    return t.fetch(path, { method: req.method, headers: req.headers, body: await req.text() })
  })

  async function notify(type: string, id: number, signedId = id) {
    const ts = Date.now()
    const enc = new TextEncoder()
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    )
    const manifest = `id:${signedId};request-id:req-1;ts:${ts};`
    const signature = await crypto.subtle.sign("HMAC", key, enc.encode(manifest))
    const hex = Array.from(new Uint8Array(signature), (x) => x.toString(16).padStart(2, "0")).join(
      "",
    )
    const headers = {
      "content-type": "application/json",
      "x-request-id": "req-1",
      "x-signature": `ts=${ts},v1=${hex}`,
    }
    const count = forwarded.length
    const res = await POST(
      new Request(`https://branch.invalid/api/mp/notifications?type=${type}&data.id=${id}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ type, data: { id } }),
      }),
    )
    expect(forwarded).toHaveLength(count + 1)
    const req = forwarded[count]
    const url = new URL(req.url)
    expect(url.pathname).toBe("/billing/mercadopago")
    expect(url.searchParams.get("type")).toBe(type)
    expect(url.searchParams.get("data.id")).toBe(String(id))
    expect(req.headers.get("x-signature")).toBe(headers["x-signature"])
    expect(req.headers.get("x-request-id")).toBe(headers["x-request-id"])
    return res.status
  }
  const mine = () => owner.query(api.billing.mine, { organizationId })
  return { t, mine, notify, mp }
}

describe("Shared Mercado Pago webhook • Next to Convex", () => {
  it("checks the charge, mandate and payment before granting Hunter once across deliveries", async () => {
    const { t, mine, notify, mp } = await fixture()
    for (let delivery = 1; delivery <= 2; delivery++) {
      expect(await notify("subscription_authorized_payment", 55)).toBe(200)
      if (delivery === 1) expect(await mine()).toMatchObject({ hunter: false, payments: [] })
      await t.finishAllScheduledFunctions(vi.runAllTimers)
      expect(await mine()).toMatchObject({
        hunter: true,
        gestao: false,
        status: "active",
        until: Date.parse("2027-01-28T15:00:00Z"),
        payments: [{ paymentId: "123", amountCents: 1990, status: "approved" }],
      })
    }
    expect(mp).toHaveBeenCalledWith("/authorized_payments/55")
    expect(mp).toHaveBeenCalledWith("/preapproval/sub1")
    expect(mp).toHaveBeenCalledWith("/v1/payments/123")
  })

  it("keeps an approved BC- shop payment for the same price out of subscription access", async () => {
    const { t, mine, notify, mp } = await fixture()
    expect(await notify("payment", 345)).toBe(200)
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(mp).toHaveBeenCalledWith("/v1/payments/345")
    expect(await mine()).toMatchObject({ hunter: false, gestao: false, payments: [] })
  })

  it("returns 401 for a signature covering a different resource without scheduling work", async () => {
    const { t, notify, mp } = await fixture()
    expect(await notify("subscription_authorized_payment", 55, 56)).toBe(401)
    expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").first())).toBeNull()
    expect(mp).not.toHaveBeenCalled()
  })
})

describe("Shared Mercado Pago webhook • forwarding rules", () => {
  const upstream = vi.fn<typeof fetch>()
  const endpoint = "https://branch.invalid/api/mp/notifications"
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://qa-branch.convex.cloud")
    vi.stubGlobal("fetch", upstream.mockReset().mockResolvedValue(new Response(null)))
  })

  function payment(query = "", padding = "") {
    return POST(
      new Request(endpoint + "?type=payment&data.id=123" + query, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-request-id": "req-1",
          "x-signature": `ts=${Date.now()},v1=${"0".repeat(64)}`,
          cookie: "session=fixture",
          authorization: "Bearer private-fixture",
        },
        body: JSON.stringify({ type: "payment", data: { id: 123 }, padding }),
      }),
    )
  }

  it("returns 503 when Convex cannot be reached so Mercado Pago can retry", async () => {
    upstream.mockRejectedValueOnce(new TypeError("Unavailable"))
    expect((await payment()).status).toBe(503)
    expect(upstream).toHaveBeenCalledOnce()
  })

  it("returns 503 without contacting an invalid Convex host", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://qa-branch.convex.cloud.invalid")
    expect((await payment()).status).toBe(503)
    expect(upstream).not.toHaveBeenCalled()
  })

  it("does not forward cookies or authorization to Convex", async () => {
    expect((await payment()).status).toBe(200)
    expect(upstream).toHaveBeenCalledOnce()
    const { headers } = new Request(...upstream.mock.calls[0])
    expect(headers.has("cookie")).toBe(false)
    expect(headers.has("authorization")).toBe(false)
  })

  it("acknowledges unsigned merchant_order events without forwarding", async () => {
    const response = await POST(
      new Request(endpoint + "?type=merchant_order&data.id=123", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "merchant_order", data: { id: 123 } }),
      }),
    )
    expect(response.status).toBe(200)
    expect(upstream).not.toHaveBeenCalled()
  })

  it("rejects duplicate data.id parameters before forwarding", async () => {
    expect((await payment("&data.id=456")).status).toBe(400)
    expect(upstream).not.toHaveBeenCalled()
  })

  it("rejects payloads over 32768 bytes even without a content-length header", async () => {
    expect((await payment("", "x".repeat(32768))).status).toBe(413)
    expect(upstream).not.toHaveBeenCalled()
  })
})
