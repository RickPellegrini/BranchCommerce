import "server-only"
import type { Id } from "@/convex/_generated/dataModel"
import { getStoreServerKey } from "@/lib/store/server-key"
import { api } from "@/convex/_generated/api"
import { getConvexHttpClient } from "@/lib/auth/convex-http"
import { getMercadoLivreConfig } from "@/lib/mercadolivre/config"
import { withRefreshLease } from "./refresh-lease"
import { refreshMlAccessToken } from "@/lib/mercadolivre/oauth"
import type { MlTokenResponse } from "@/lib/mercadolivre/types"
import { encryptToken, decryptToken, isEncrypted } from "@/lib/crypto/token-cipher"

function safeDecrypt(value: string): string {
  if (!value) return value
  return isEncrypted(value) ? decryptToken(value) : value
}

function safeEncrypt(value: string): string {
  if (!value) return value
  return isEncrypted(value) ? value : encryptToken(value)
}

type MlConnection = Awaited<ReturnType<typeof getMlConnectionByAppUser>>

export async function getMlConnectionByAppUser(
  appUserId: string,
  organizationId?: Id<"organizations">,
  feature?: "hunter",
) {
  const client = await getConvexHttpClient({ requireAuth: true })
  return client.query(api.mercadolivre.getConnectionByAppUser, {
    appUserId,
    organizationId,
    feature,
    serverKey: getStoreServerKey(),
  })
}

export async function getMlConnectionByMlUserId(mlUserId: string) {
  const client = await getConvexHttpClient({ requireAuth: true })
  return client.query(api.mercadolivre.getConnectionByMlUser, {
    mlUserId,
    serverKey: getStoreServerKey(),
  })
}

export async function getAnyMlConnection() {
  const client = await getConvexHttpClient({ requireAuth: true })
  return client.query(api.mercadolivre.getAnyConnection, { serverKey: getStoreServerKey() })
}

export async function upsertMlConnection(params: {
  appUserId: string
  organizationId?: Id<"organizations">
  mlUserId: string
  accessToken: string
  refreshToken: string
  tokenType?: string
  scope?: string
  expiresIn: number
  expiresAt: number
}) {
  const client = await getConvexHttpClient({ requireAuth: true })
  await client.mutation(api.mercadolivre.upsertConnection, {
    ...params,
    serverKey: getStoreServerKey(),
    accessToken: safeEncrypt(params.accessToken),
    refreshToken: safeEncrypt(params.refreshToken),
  })
}

export async function disconnectMlConnection(
  appUserId: string,
  organizationId?: Id<"organizations">,
) {
  const client = await getConvexHttpClient({ requireAuth: true })
  // Convex codegen may be out-of-date until next `npx convex dev`.
  return client.mutation(api.mercadolivre.disconnectConnection, { appUserId, organizationId })
}

function decryptConnection<T extends { accessToken: string; refreshToken: string }>(conn: T): T {
  return {
    ...conn,
    accessToken: safeDecrypt(conn.accessToken),
    refreshToken: safeDecrypt(conn.refreshToken),
  }
}

async function refreshConnection(connection: Exclude<MlConnection, null>) {
  const client = await getConvexHttpClient({ requireAuth: true })
  const scope = { organizationId: connection.organizationId, serverKey: getStoreServerKey() }
  return withRefreshLease(
    connection,
    (guard) => client.mutation(api.mercadolivre.beginTokenRefresh, { ...guard, ...scope }),
    (newer) => decryptConnection(newer),
    async (guard) => {
      const refreshed = await refreshMlAccessToken(connection.refreshToken)
      if (
        String(refreshed.user_id) !== guard.mlUserId ||
        !Number.isSafeInteger(refreshed.expires_in) ||
        refreshed.expires_in <= 0 ||
        typeof refreshed.access_token !== "string" ||
        !refreshed.access_token ||
        typeof refreshed.refresh_token !== "string" ||
        !refreshed.refresh_token
      )
        throw new Error("O Mercado Livre não confirmou a conta e as novas credenciais.")
      const accepted = await client.mutation(api.mercadolivre.updateTokens, {
        ...guard,
        ...scope,
        accessToken: encryptToken(refreshed.access_token),
        refreshToken: encryptToken(refreshed.refresh_token),
        tokenType: refreshed.token_type,
        scope: refreshed.scope,
        expiresIn: refreshed.expires_in,
      })
      if (!accepted) throw new Error("A conexão mudou durante a renovação. Tente novamente.")
      return {
        ...connection,
        accessToken: refreshed.access_token,
        refreshToken: refreshed.refresh_token,
        tokenType: refreshed.token_type,
        scope: refreshed.scope,
        expiresIn: refreshed.expires_in,
        expiresAt: Date.now() + refreshed.expires_in * 1000,
        refreshLease: undefined,
      }
    },
    (guard) => client.mutation(api.mercadolivre.releaseTokenRefresh, { ...guard, ...scope }),
  )
}

const REFRESH_THRESHOLD_MS = 600_000

export async function getValidMlConnection(
  appUserId: string,
  organizationId?: Id<"organizations">,
  feature?: "hunter",
) {
  const raw = await getMlConnectionByAppUser(appUserId, organizationId, feature)
  if (!raw) {
    throw new Error("Conta do Mercado Livre nao conectada.")
  }

  const connection = decryptConnection(raw)
  if (connection.expiresAt <= Date.now() + REFRESH_THRESHOLD_MS) {
    return refreshConnection(connection)
  }

  return connection
}

export async function getValidMlConnectionByMlUserId(mlUserId: string) {
  const raw = await getMlConnectionByMlUserId(mlUserId)
  if (!raw) {
    throw new Error("Conta do Mercado Livre nao conectada.")
  }

  const connection = decryptConnection(raw)
  if (connection.expiresAt <= Date.now() + REFRESH_THRESHOLD_MS) {
    return refreshConnection(connection)
  }

  return connection
}

export async function getAnyValidMlConnection() {
  const raw = await getAnyMlConnection()
  if (!raw) {
    throw new Error("Conta do Mercado Livre nao conectada.")
  }

  const connection = decryptConnection(raw)
  if (connection.expiresAt <= Date.now() + REFRESH_THRESHOLD_MS) {
    return refreshConnection(connection)
  }

  return connection
}

export async function fetchMlApi<T>(
  path: string,
  accessToken: string,
  signal?: AbortSignal,
): Promise<T> {
  return requestMlApi<T>(path, accessToken, { method: "GET", signal })
}

async function doMlRequest<T>(
  path: string,
  accessToken: string,
  init?: {
    method?: "GET" | "PUT" | "POST"
    body?: unknown
    signal?: AbortSignal
  },
): Promise<T> {
  const response = await fetch(`${getMercadoLivreConfig().apiUrl}${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      ...(path.startsWith("/shipments/") ? { "x-format-new": "true" } : {}),
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
    ...(init?.body ? { body: JSON.stringify(init.body) } : {}),
    cache: "no-store",
    signal: init?.signal,
  })

  if (!response.ok) {
    const errorPayload = await response.text()
    throw new MlApiError(response.status, errorPayload)
  }

  return (await response.json()) as T
}

export class MlApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string,
  ) {
    super(`Erro Mercado Livre (${status}): ${body}`)
    this.name = "MlApiError"
  }
}

export async function requestMlApi<T>(
  path: string,
  accessToken: string,
  init?: {
    method?: "GET" | "PUT" | "POST"
    body?: unknown
    signal?: AbortSignal
  },
): Promise<T> {
  return doMlRequest<T>(path, accessToken, init)
}

export function parseTokenToConnection(params: { appUserId: string; token: MlTokenResponse }) {
  const expiresAt = Date.now() + params.token.expires_in * 1000
  return {
    appUserId: params.appUserId,
    mlUserId: String(params.token.user_id),
    accessToken: params.token.access_token,
    refreshToken: params.token.refresh_token,
    tokenType: params.token.token_type,
    scope: params.token.scope,
    expiresIn: params.token.expires_in,
    expiresAt,
  }
}
