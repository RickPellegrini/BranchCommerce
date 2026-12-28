import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { privateHeaders, fileDisposition } from "@/lib/administrativo/private-files"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { decryptToken, isEncrypted } from "@/lib/crypto/token-cipher"
import { fetchInvoice } from "@/lib/fiscal/fetch-invoice"
import { SyncIssue } from "@/lib/mercadolivre/full-reader"
import { getMlConnectionByAppUser } from "@/lib/mercadolivre/storage"
import { marketplaceAccess } from "@/lib/mercadolivre/workspace-access"
import { getStoreServerKey } from "@/lib/store/server-key"

export const maxDuration = 60
const selection = z
  .object({
    organizationId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    orderId: z.string().regex(/^[1-9]\d{0,23}$/),
  })
  .strict()
const fail = (message: string, status: number) =>
  Response.json({ message }, { status, headers: privateHeaders })

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return fail("Origem inválida.", 403)
  if (
    !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "") ||
    Number(request.headers.get("content-length")) > 1024
  )
    return fail("Solicitação inválida.", 400)
  const userId = await requireAuthenticatedAppUserId().catch(() => null)
  if (!userId) return fail("Faça login para continuar.", 401)
  const body = selection.safeParse(await request.json().catch(() => null))
  if (!body.success) return fail("Confira o número do pedido.", 400)
  try {
    const access = await marketplaceAccess(body.data.organizationId)
    if (!access?.manageIntegrations || access.organizationId !== body.data.organizationId)
      return fail("Acesso restrito à administração.", 403)
    const { organizationId, client } = access
    const scope = () =>
      client.query(api.fiscal.connection, { organizationId, serverKey: getStoreServerKey() })
    const before = await scope()
    const account = await getMlConnectionByAppUser(userId, organizationId)
    if (
      !account?.accessToken ||
      account.mlUserId !== before.sellerId ||
      !Number.isFinite(account.expiresAt) ||
      account.expiresAt <= Date.now() + 35000
    )
      return fail("Confira a conexão do Mercado Livre antes de buscar a nota.", 409)
    const token = isEncrypted(account.accessToken)
      ? decryptToken(account.accessToken)
      : account.accessToken
    const bytes = await fetchInvoice(
      token,
      AbortSignal.any([request.signal, AbortSignal.timeout(30000)]),
      body.data.orderId,
      before,
    )
    const after = await scope()
    if (
      after.sellerId !== before.sellerId ||
      after.issuer !== before.issuer ||
      !(await access.stillCurrent())
    )
      return fail("O acesso mudou. Atualize a página.", 403)
    return new Response(bytes, {
      headers: {
        ...privateHeaders,
        "Content-Disposition": fileDisposition("nota-fiscal.xml"),
        "Content-Type": "application/octet-stream",
      },
    })
  } catch (error) {
    if (error instanceof SyncIssue && error.status === 404)
      return fail(
        "Pedido ou XML não encontrado no Faturador. Confira a venda e a origem da nota.",
        404,
      )
    if (error instanceof SyncIssue && error.status === 429)
      return fail("Limite do Mercado Livre atingido. Aguarde e tente novamente.", 429)
    return fail(
      "Não foi possível confirmar o XML autorizado. Confira a conta, as permissões fiscais e o pedido.",
      502,
    )
  }
}
