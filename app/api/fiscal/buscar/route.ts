import { z } from "zod"
import { privateHeaders, fileDisposition } from "@/lib/administrativo/private-files"
import {
  accessChanged,
  fiscalConnection,
  fiscalError,
  fiscalReadError,
} from "@/lib/fiscal/connection"
import { fetchInvoice } from "@/lib/fiscal/fetch-invoice"
import { SyncIssue } from "@/lib/mercadolivre/full-reader"
export const maxDuration = 60
const selection = z
  .object({
    organizationId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    orderId: z.string().regex(/^[1-9]\d{0,23}$/),
  })
  .strict()
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return fiscalError("Origem inválida.", 403)
  if (
    !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "") ||
    Number(request.headers.get("content-length")) > 1024
  )
    return fiscalError("Solicitação inválida.", 400)
  const body = selection.safeParse(await request.json().catch(() => null))
  if (!body.success) return fiscalError("Confira o número do pedido.", 400)
  try {
    const connection = await fiscalConnection(body.data.organizationId)
    if (connection instanceof Response) return connection
    const bytes = await fetchInvoice(
      connection.account.accessToken,
      AbortSignal.any([request.signal, AbortSignal.timeout(30000)]),
      body.data.orderId,
      connection.scope,
    )
    if (!(await connection.recheck())) return accessChanged()
    return new Response(bytes, {
      headers: {
        ...privateHeaders,
        "Content-Disposition": fileDisposition("nota-fiscal.xml"),
        "Content-Type": "application/octet-stream",
      },
    })
  } catch (error) {
    if (error instanceof SyncIssue && error.status === 404)
      return fiscalError(
        "Pedido ou XML não encontrado no Faturador. Confira a venda e a origem da nota.",
        404,
      )
    return fiscalReadError(
      error,
      "Não foi possível confirmar o XML autorizado. Confira a conta, as permissões fiscais e o pedido.",
    )
  }
}
