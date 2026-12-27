import { NextRequest } from "next/server"
import { ConvexHttpClient } from "convex/browser"
import { jsonOk } from "@/lib/mercadolivre/http"
import { api } from "@/convex/_generated/api"
import { getStoreServerKey } from "@/lib/store/server-key"

const ML_NOTIFICATION_IPS = new Set([
  "54.88.218.97",
  "18.215.140.160",
  "18.213.114.129",
  "18.206.34.84",
])
const allowed = new Map([
  ["orders_v2", /^\/orders\/\d{1,24}$/],
  ["shipments", /^\/shipments\/\d{1,24}$/],
  ["fbm_stock_operations", /^\/stock\/fulfillment\/operations\/\d{1,24}$/],
])

// The webhook is only a hint. Never consume seller-provided quantities, delivery status or URLs here.
export async function POST(request: NextRequest) {
  const ip = (
    request.headers.get("x-vercel-forwarded-for") ??
    request.headers.get("x-forwarded-for") ??
    request.headers.get("x-real-ip")
  )
    ?.split(",")[0]
    .trim()
  if (process.env.NODE_ENV === "production" && (!ip || !ML_NOTIFICATION_IPS.has(ip)))
    return new Response("Forbidden", { status: 403 })
  if (Number(request.headers.get("content-length")) > 32768)
    return new Response(null, { status: 413 })
  const payload = await request.json().catch(() => null)
  const sellerId = String(payload?.user_id ?? "")
  const topic = allowed.get(payload?.topic)
  if (
    !topic ||
    typeof payload.resource !== "string" ||
    !topic.test(payload.resource) ||
    !/^\d{1,20}$/.test(sellerId)
  )
    return jsonOk({ received: true })
  const clientId = process.env.MERCADO_LIVRE_CLIENT_ID
  if (!clientId || String(payload.application_id) !== clientId) return jsonOk({ received: true })
  try {
    const url = process.env.NEXT_PUBLIC_CONVEX_URL
    if (!url) return new Response(null, { status: 503 })
    await new ConvexHttpClient(url).mutation(api.fullChanges.notice, {
      serverKey: getStoreServerKey(),
      sellerId,
      resource: payload.resource,
    })
  } catch {
    return new Response(null, { status: 503 })
  }
  return jsonOk({ received: true })
}
export async function GET() {
  return jsonOk({ received: true })
}
