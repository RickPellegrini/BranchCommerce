import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { getValidMpConnection } from "@/lib/mercadopago/storage"

export type MpConnectionSource = "mp_oauth" | "mp_app_token" | "ml_token_fallback"

export type MpResolvedConnection = {
  appUserId: string
  accessToken: string
  /** Identificador MP. Para fallback ML, e o mlUserId (precisa ser resolvido). */
  accountUserId: string
  source: MpConnectionSource
}

/** Every customer uses the company's own OAuth connection. */
export async function requireMpConnection(): Promise<MpResolvedConnection> {
  return requireMpOAuthConnection()
}

export async function requireMpOAuthConnection(): Promise<MpResolvedConnection> {
  const appUserId = await requireAuthenticatedAppUserId()
  const mpConnection = await getValidMpConnection(appUserId)

  if (!mpConnection) {
    throw new Error("mercado_pago_oauth_required")
  }

  return {
    appUserId,
    accessToken: mpConnection.accessToken,
    accountUserId: mpConnection.mpUserId,
    source: "mp_oauth",
  }
}
