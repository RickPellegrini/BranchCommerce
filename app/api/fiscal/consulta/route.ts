import { z } from "zod"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { matchFiscalSale } from "@/lib/fiscal/match"
import { loader, SyncIssue } from "@/lib/mercadolivre/full-reader"
import { getValidMlConnection } from "@/lib/mercadolivre/storage"
import { marketplaceAccess } from "@/lib/mercadolivre/workspace-access"
import { getStoreServerKey } from "@/lib/store/server-key"

export const maxDuration = 60

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
const selection = z
  .object({
    organizationId: id,
    invoiceId: id,
    // Only used for a missing or non-numeric purchase reference. The source of
    // truth for an exact match is still the seller and NF-e key returned by ML.
    lookupId: z
      .string()
      .regex(/^[1-9]\d{0,23}$/)
      .optional(),
  })
  .strict()
function reply(message: string, status = 200, matched = false) {
  return Response.json(
    { message, matched },
    { status, headers: { "Cache-Control": "private, no-store" } },
  )
}

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return reply("Origem inválida.", 403)
  if (
    !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "") ||
    Number(request.headers.get("content-length")) > 1024
  )
    return reply("Solicitação inválida.", 400)

  const userId = await requireAuthenticatedAppUserId().catch(() => null)
  if (!userId) return reply("Faça login para conferir a nota.", 401)
  const body = selection.safeParse(await request.json().catch(() => null))
  if (!body.success) return reply("Selecione a empresa e a nota.", 400)
  try {
    const access = await marketplaceAccess(body.data.organizationId)
    if (!access?.manageIntegrations || access.organizationId !== body.data.organizationId)
      return reply("Acesso restrito à administração.", 403)
    const { organizationId, client } = access
    const scope = {
      organizationId,
      invoiceId: body.data.invoiceId as Id<"fiscalInvoices">,
      serverKey: getStoreServerKey(),
    }
    const target = await client.query(api.fiscal.matchTarget, scope).catch(() => null)
    if (!target)
      return reply("Confira a situação da nota, a referência da compra e a conta vinculada.", 409)
    const hasReference = /^[1-9]\d{0,23}$/.test(target.reference)
    const reference = hasReference ? target.reference : body.data.lookupId
    if (!reference || (hasReference && body.data.lookupId !== undefined))
      return reply("Confira o número do pedido e a referência da nota.", 409)
    const connection = await getValidMlConnection(userId, organizationId)
    if (connection.mlUserId !== target.sellerId)
      return reply("A conta vinculada mudou. Atualize a página.", 409)
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30000)])
    const result = await matchFiscalSale(loader(connection.accessToken, signal), {
      ...target,
      reference,
    })
    if (!(await access.stillCurrent())) return reply("Seu acesso mudou. Recarregue a página.", 403)
    if (!result.matched) return reply(result.message)
    signal.throwIfAborted()
    try {
      await client.mutation(api.fiscal.recordMatch, {
        ...scope,
        key: target.key,
        sellerId: target.sellerId,
        orderId: result.orderId,
        source: result.source,
      })
    } catch {
      return reply("Não foi possível confirmar o vínculo. Atualize a página e confira a nota.", 409)
    }
    return reply("Venda vinculada pela chave completa da NF-e.", 200, true)
  } catch (error) {
    if (error instanceof SyncIssue && error.status === 429)
      return reply("Limite de consultas do Mercado Livre atingido. Aguarde e tente novamente.", 429)
    if (error instanceof SyncIssue && (error.status === 401 || error.status === 403))
      return reply(
        "Confira a conexão e as permissões de Faturamento e Vendas e envios no Mercado Livre.",
        502,
      )
    return reply("Não foi possível concluir a consulta ao Mercado Livre. Tente novamente.", 502)
  }
}
