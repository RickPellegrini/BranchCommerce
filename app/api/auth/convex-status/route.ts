import { auth } from "@clerk/nextjs/server"
import { ConvexHttpClient } from "convex/browser"
import { NextResponse } from "next/server"

import { api } from "@/convex/_generated/api"
import { getClerkConvexToken } from "@/lib/auth/convex-http"

function result(code: string, status = 200) {
  if (code !== "ok") console.warn("[convex-auth-status]", code)
  return NextResponse.json({ code }, { status, headers: { "Cache-Control": "no-store" } })
}

export async function GET() {
  const session = await auth()
  if (!session.userId) return result("not_signed_in", 401)

  let token: string | null
  try {
    token = await getClerkConvexToken(session)
  } catch {
    return result("clerk_token_unavailable")
  }
  if (!token) return result("clerk_token_unavailable")

  const url = process.env.NEXT_PUBLIC_CONVEX_URL
  if (!url) return result("convex_not_configured")

  try {
    const client = new ConvexHttpClient(url, { logger: false })
    client.setAuth(token)
    // Check a real authorized read; never return organization data or credentials.
    await client.query(api.organizations.getCurrent, {})
    return result("ok")
  } catch {
    return result("convex_auth_or_connection_failed")
  }
}
