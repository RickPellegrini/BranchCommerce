import { NextRequest, NextResponse } from "next/server"

import { api } from "@/convex/_generated/api"
import { getStoreConvexClient } from "@/lib/store/convex-http"
import { getStoreServerKey } from "@/lib/store/server-key"

type MpWebhookPayload = {
  id?: string | number
  type?: string
  topic?: string
  action?: string
  resource?: string
  data?: { id?: string | number }
}

type MpPaymentResponse = {
  id: string | number
  status?: string
  status_detail?: string
  transaction_amount?: number | string
  transaction_amount_refunded?: number | string
  currency_id?: string
  external_reference?: string
  preference_id?: string
}

function getMercadoPagoAccessToken() {
  return process.env.MERCADO_PAGO_STORE_ACCESS_TOKEN ?? process.env.MERCADO_PAGO_ACCESS_TOKEN ?? ""
}

function amountOf(value: number | string | undefined) {
  if (typeof value === "string" && !/^\d+(?:\.\d+)?$/.test(value)) return NaN
  return Number(value)
}

function mapPaymentStatus(payment: MpPaymentResponse) {
  const { status, status_detail, transaction_amount_refunded } = payment
  // Partial returns and disputes must not clear the full sale.
  if (
    status_detail?.startsWith("partially_") ||
    status_detail === "bpp_refunded" ||
    (transaction_amount_refunded !== undefined &&
      amountOf(transaction_amount_refunded) !==
        (status === "refunded" ? amountOf(payment.transaction_amount) : 0))
  )
    return "review" as const
  switch (status) {
    case "approved":
      return "paid" as const
    case "cancelled":
      return "cancelled" as const
    case "rejected":
      return "failed" as const
    case "refunded":
      return "refunded" as const
    case "charged_back":
      return "review" as const
    case "expired":
      return "expired" as const
    default:
      return "pending" as const
  }
}

function extractPaymentId(request: NextRequest, payload: MpWebhookPayload | null) {
  const params = request.nextUrl.searchParams
  const fromResource = payload?.resource?.match(/\/payments\/([^/?]+)/)?.[1]
  return (
    payload?.data?.id?.toString() ??
    params.get("data.id") ??
    params.get("id") ??
    fromResource ??
    payload?.id?.toString() ??
    ""
  )
}

export async function POST(request: NextRequest) {
  try {
    const text = await request.text().catch(() => "")
    const payload = text ? (JSON.parse(text) as MpWebhookPayload) : null
    const topic = payload?.type ?? payload?.topic ?? request.nextUrl.searchParams.get("topic")

    if (topic && topic !== "payment" && topic !== "payments") {
      return NextResponse.json({ ok: true, skipped: topic })
    }

    const paymentId = extractPaymentId(request, payload)
    if (!/^\d{1,32}$/.test(paymentId)) {
      return NextResponse.json({ ok: true, skipped: "missing_payment_id" })
    }

    const accessToken = getMercadoPagoAccessToken()
    if (!accessToken) {
      console.warn("[store/mp-webhook] Mercado Pago token missing; payment not fetched.")
      return NextResponse.json({ ok: false }, { status: 503 })
    }

    const paymentResponse = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      cache: "no-store",
    })

    if (!paymentResponse.ok) {
      console.error("[store/mp-webhook] payment fetch failed:", paymentResponse.status)
      return NextResponse.json({ ok: false }, { status: 502 })
    }

    const payment = (await paymentResponse.json()) as MpPaymentResponse
    if (String(payment.id) !== paymentId) return NextResponse.json({ ok: false }, { status: 502 })
    const amount = amountOf(payment.transaction_amount)
    const client = getStoreConvexClient()
    const serverKey = getStoreServerKey()
    const result = await client.mutation(api.storeCheckout.applyMercadoPagoPayment, {
      serverKey,
      orderNumber: payment.external_reference || undefined,
      mpPreferenceId: payment.preference_id || undefined,
      mpPaymentId: String(payment.id),
      status: mapPaymentStatus(payment),
      rawStatus: payment.status_detail ?? payment.status,
      amount: Number.isFinite(amount) ? amount : 0,
      currency: payment.currency_id,
    })

    return NextResponse.json({ ok: result.ok })
  } catch {
    console.error("[store/mp-webhook] Payment not processed.")
    return NextResponse.json({ ok: false }, { status: 503 })
  }
}

export async function GET(request: NextRequest) {
  const paymentId = extractPaymentId(request, null)
  return NextResponse.json({ ok: true, received: true, paymentId })
}
