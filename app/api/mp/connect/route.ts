import { randomUUID } from "crypto"

import { NextResponse } from "next/server"

import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { api } from "@/convex/_generated/api"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { buildMpAuthorizationUrl, generateMpPkce } from "@/lib/mercadopago/oauth"

const STATE_COOKIE = "mp_oauth_state"
const PKCE_COOKIE = "mp_oauth_pkce_verifier"

export async function GET(request: Request) {
  const url = new URL(request.url)

  try {
    const userId = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current?.access?.gestao || !["owner", "admin"].includes(current.membership.role)) {
      return new Response("Sem permissao para conectar integracao.", { status: 403 })
    }

    const state = randomUUID()
    const pkce = generateMpPkce()
    const authorizationUrl = buildMpAuthorizationUrl(state, pkce.challenge)
    const isHttps = url.protocol === "https:"

    const cookieOpts = {
      httpOnly: true,
      secure: isHttps,
      sameSite: "lax" as const,
      path: "/",
      maxAge: 60 * 10,
    }

    const response = NextResponse.redirect(authorizationUrl)
    response.cookies.set(STATE_COOKIE, state, cookieOpts)
    response.cookies.set(
      "mp_oauth_company",
      JSON.stringify({ userId, organizationId: current.organization._id }),
      cookieOpts,
    )
    response.cookies.set(PKCE_COOKIE, pkce.verifier, cookieOpts)
    return response
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("[mp/connect] falha ao montar OAuth:", message)

    if (message.includes("nao autenticado")) {
      return NextResponse.redirect(new URL("/sign-in", request.url))
    }
    if (
      message.includes("Variavel de ambiente obrigatoria ausente") ||
      message.includes("MERCADO_PAGO_CLIENT_ID invalido") ||
      message.includes("MERCADO_PAGO_CLIENT_ID parece")
    ) {
      return NextResponse.redirect(new URL("/dashboard?mp_error=configuracao_oauth", request.url))
    }
    return NextResponse.redirect(new URL("/dashboard?mp_error=falha_conexao", request.url))
  }
}
