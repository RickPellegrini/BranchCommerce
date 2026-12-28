import { randomUUID } from "crypto"

import { NextResponse } from "next/server"

import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { api } from "@/convex/_generated/api"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { getMercadoLivreConfig } from "@/lib/mercadolivre/config"
import { buildMlAuthorizationUrl, generatePkce } from "@/lib/mercadolivre/oauth"

const STATE_COOKIE = "ml_oauth_state"
const PKCE_COOKIE = "ml_oauth_pkce_verifier"

export async function GET(request: Request) {
  try {
    const userId = await requireAuthenticatedAppUserId()
    const client = await getConvexHttpClient({ requireAuth: true })
    const current = await client.query(api.organizations.getCurrent, {})
    if (!current?.access?.hunter || !["owner", "admin"].includes(current.membership.role)) {
      return new Response("Sem permissao para conectar integracao.", { status: 403 })
    }

    const selected = new URL(request.url).searchParams.get("organizationId")
    if (!selected || current.organization._id !== selected)
      return NextResponse.redirect(new URL("/organizacoes?ml_error=empresa_alterada", request.url))
    const callback = new URL(getMercadoLivreConfig().redirectUri)
    if (callback.protocol !== "https:" || callback.pathname !== "/api/ml/callback") {
      return NextResponse.redirect(
        new URL("/organizacoes?ml_error=configuracao_oauth", request.url),
      )
    }
    if (new URL(request.url).origin !== callback.origin) {
      return NextResponse.redirect(
        new URL("/organizacoes?ml_error=usar_url_integracao", request.url),
      )
    }
    const state = randomUUID()
    const pkce = generatePkce()
    const authorizationUrl = buildMlAuthorizationUrl(state, pkce.challenge)
    const isHttps = new URL(request.url).protocol === "https:"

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
      "ml_oauth_company",
      JSON.stringify({ userId, organizationId: current.organization._id }),
      cookieOpts,
    )
    response.cookies.set(PKCE_COOKIE, pkce.verifier, cookieOpts)
    return response
  } catch (error) {
    if (error instanceof Error && error.message.includes("nao autenticado")) {
      return NextResponse.redirect(new URL("/sign-in", request.url))
    }

    if (
      error instanceof Error &&
      error.message.includes("Variavel de ambiente obrigatoria ausente")
    ) {
      return NextResponse.redirect(
        new URL("/organizacoes?ml_error=configuracao_oauth", request.url),
      )
    }

    return NextResponse.redirect(new URL("/organizacoes?ml_error=falha_conexao", request.url))
  }
}
