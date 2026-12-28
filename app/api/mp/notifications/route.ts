const topics = new Set(["payment", "subscription_preapproval", "subscription_authorized_payment"])
const maximumBytes = 32768

function reply(status = 200) {
  return Response.json(status === 200 ? { ok: true, data: { received: true } } : { ok: false }, {
    status,
    headers: { "Cache-Control": "no-store" },
  })
}

export async function POST(request: Request) {
  if (Number(request.headers.get("content-length")) > maximumBytes) return reply(413)
  const reader = request.body?.getReader()
  if (!reader) return reply(400)
  let payload: { type?: unknown; topic?: unknown; data?: { id?: unknown } }
  try {
    const bytes = new Uint8Array(maximumBytes)
    let offset = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (offset + value.length > maximumBytes) {
        void reader.cancel().catch(() => {})
        return reply(413)
      }
      bytes.set(value, offset)
      offset += value.length
    }
    payload = JSON.parse(new TextDecoder().decode(bytes.subarray(0, offset)))
  } catch {
    return reply(400)
  }
  const query = new URL(request.url).searchParams
  const type = payload?.type ?? payload?.topic
  if (
    !type ||
    typeof type !== "string" ||
    query.getAll("type").length > 1 ||
    (query.has("type") && query.get("type") !== type)
  )
    return reply(400)
  // The existing account also receives dispute, fraud and order notifications.
  if (!topics.has(type)) return reply()
  const signature = request.headers.get("x-signature")
  const requestId = request.headers.get("x-request-id")
  if (!signature || !requestId) return reply(401)
  const id = query.get("data.id")
  const bodyId = payload.data?.id
  if (
    !id ||
    query.getAll("data.id").length !== 1 ||
    !/^[a-zA-Z0-9_-]{1,160}$/.test(id) ||
    !(typeof bodyId === "string" || Number.isSafeInteger(bodyId)) ||
    String(bodyId).toLowerCase() !== id.toLowerCase()
  )
    return reply(400)

  const host = /^https:\/\/([a-z0-9-]+)\.convex\.cloud\/?$/.exec(
    process.env.NEXT_PUBLIC_CONVEX_URL ?? "",
  )
  if (!host) return reply(503)
  // Only Convex holds the signing secret. Forward the original signed fields,
  // never cookies, redirect targets, pricing, or the untrusted payment status.
  const target = new URL("https://" + host[1] + ".convex.site/billing/mercadopago")
  target.searchParams.set("data.id", id)
  target.searchParams.set("type", type)
  try {
    const upstream = await fetch(target, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
      headers: {
        "content-type": "application/json",
        "x-request-id": requestId,
        "x-signature": signature,
      },
      body: JSON.stringify({ type, data: { id: bodyId } }),
    })
    if (upstream.status === 200 || upstream.status === 201) return reply()
    if ([400, 401, 413].includes(upstream.status)) return reply(upstream.status)
  } catch {
    // The provider should retry if the event couldn't be durably scheduled.
  }
  return reply(503)
}

export async function GET() {
  return reply()
}
export async function OPTIONS() {
  return reply()
}
