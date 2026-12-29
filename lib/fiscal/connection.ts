import "server-only"

import { api } from "@/convex/_generated/api"
import { privateHeaders } from "@/lib/administrativo/private-files"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { SyncIssue } from "@/lib/mercadolivre/full-reader"
import { getValidMlConnection } from "@/lib/mercadolivre/storage"
import { marketplaceAccess } from "@/lib/mercadolivre/workspace-access"
import { getStoreServerKey } from "@/lib/store/server-key"

export function fiscalError(message: string, status: number) {
  return Response.json({ message }, { status, headers: privateHeaders })
}

const reconnect = () =>
  fiscalError("Reconecte a conta em Configurações → Mercado Livre e tente novamente.", 409)

export const accessChanged = () => fiscalError("O acesso mudou. Atualize a página.", 403)

// Keep provider bodies and credential errors off the browser, including in failures.
export function fiscalReadError(error: unknown, fallback: string) {
  if (error instanceof SyncIssue) {
    if (error.status === 401) return reconnect()
    if (error.status === 403)
      return fiscalError(
        "O Mercado Livre negou a consulta. Confira as permissões da conta e do Faturador.",
        403,
      )
    if (error.status === 429)
      return fiscalError("Limite do Mercado Livre atingido. Aguarde e tente novamente.", 429)
  }
  return fiscalError(fallback, 502)
}

// The requested company is a guard. The signed-in session determines the actual tenant.
export async function fiscalConnection(organizationId: string) {
  const userId = await requireAuthenticatedAppUserId().catch(() => null)
  if (!userId) return fiscalError("Faça login para continuar.", 401)
  const access = await marketplaceAccess(organizationId).catch(() => null)
  if (!access?.manageIntegrations || access.organizationId !== organizationId)
    return fiscalError("Acesso restrito à administração.", 403)
  const readScope = () =>
    access.client.query(api.fiscal.connection, {
      organizationId: access.organizationId,
      serverKey: getStoreServerKey(),
    })
  const scope = await readScope().catch(() => null)
  if (!scope || !/^[1-9]\d{0,19}$/.test(scope.sellerId))
    return fiscalError("Confira a conta vinculada em Configurações → Mercado Livre.", 409)

  // Share the single-use refresh lease with the rest of the app. Never repeat a rejected
  // request automatically or switch sellers when a connection changes during rotation.
  let account: Awaited<ReturnType<typeof getValidMlConnection>>
  try {
    account = await getValidMlConnection(userId, access.organizationId)
  } catch (error) {
    if (error instanceof SyncIssue)
      return fiscalError("A conexão mudou ou está em renovação. Aguarde e tente novamente.", 409)
    return fiscalError(
      "Falha na conexão. Tente de novo ou reconecte em Configurações → Mercado Livre.",
      409,
    )
  }
  if (
    !account?.accessToken ||
    !Number.isFinite(account.expiresAt) ||
    account.expiresAt <= Date.now() + 35000
  )
    return reconnect()
  if (
    account.organizationId !== organizationId ||
    !(await access.stillCurrent().catch(() => false))
  )
    return accessChanged()
  if (account.mlUserId !== scope.sellerId)
    return fiscalError("A conta vinculada mudou. Atualize a página.", 409)

  const recheck = async () => {
    const after = await readScope().catch(() => null)
    return (
      !!after &&
      after.branch === scope.branch &&
      after.sellerId === scope.sellerId &&
      after.issuer === scope.issuer &&
      (await access.stillCurrent().catch(() => false))
    )
  }
  return { userId, access, account, scope, recheck }
}
