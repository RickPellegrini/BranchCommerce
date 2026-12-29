import { z } from "zod"
import { privateHeaders } from "@/lib/administrativo/private-files"
import {
  accessChanged,
  fiscalConnection,
  fiscalError,
  fiscalReadError,
} from "@/lib/fiscal/connection"
import { identifier, object } from "@/lib/mercadolivre/full-api"
import { loader } from "@/lib/mercadolivre/full-reader"
import { buildMlOrdersSearchPath } from "@/lib/mercadolivre/orders-pagination"

export const maxDuration = 60
const limit = 20
const sale = z.object({
  date_created: z.iso.datetime({ offset: true }),
  currency_id: z.literal("BRL"),
  total_amount: z.number().nonnegative(),
  order_items: z.array(z.object({ item: z.object({ title: z.string().nullish() }) })).min(1),
})

// This is a picker, not evidence that an order needs a new invoice. Only return
// display fields and an exact ID. The next step must check the order again.
function projectSales(results: unknown, sellerId: string) {
  if (!Array.isArray(results) || results.length > limit) throw Error("Página inválida.")
  const sales: { orderId: string; date: string; title: string; amountCents: number }[] = []
  const seen = new Set<string>()
  for (const item of results) {
    const row = object(item)
    if (identifier(object(row.seller).id) !== sellerId) throw Error("Vendedor divergente.")
    if (row.status !== "paid" || row.cancel_detail != null) continue
    const orderId = identifier(row.id)
    if (!/^[1-9]\d{0,23}$/.test(orderId) || seen.has(orderId)) throw Error("Pedido inválido.")
    seen.add(orderId)
    const { total_amount, date_created, order_items } = sale.parse(row)
    const amountCents = Math.round(total_amount * 100)
    if (!Number.isSafeInteger(amountCents) || amountCents / 100 !== total_amount)
      throw Error("Valor inválido.")
    const first = order_items[0].item.title?.trim().slice(0, 120) || "Produto sem título"
    sales.push({
      orderId,
      title: order_items.length > 1 ? first + " +" + (order_items.length - 1) : first,
      amountCents,
      date: new Date(date_created).toISOString(),
    })
  }
  return sales
}

export async function GET(request: Request) {
  const { origin, searchParams } = new URL(request.url)
  const source = request.headers.get("origin")
  if (source !== null && source !== origin) return fiscalError("Origem inválida.", 403)
  const organizationId = searchParams.get("organizationId")
  if (searchParams.size !== 1 || !organizationId || !/^[a-zA-Z0-9_-]{1,64}$/.test(organizationId))
    return fiscalError("Escolha a empresa para consultar as vendas.", 400)
  try {
    const connection = await fiscalConnection(organizationId)
    if (connection instanceof Response) return connection
    const {
      scope: { sellerId },
      account,
      recheck,
    } = connection
    const load = loader(
      account.accessToken,
      AbortSignal.any([request.signal, AbortSignal.timeout(20000)]),
    )
    if (identifier((await load("/users/me")).id) !== sellerId) return accessChanged()
    const path = buildMlOrdersSearchPath({ sellerId, limit, offset: 0 }) + "&order.status=paid"
    const { results } = await load(path)
    const sales = projectSales(results, sellerId)
    if (!(await recheck())) return accessChanged()
    return Response.json({ sales }, { headers: privateHeaders })
  } catch (error) {
    return fiscalReadError(
      error,
      "Não foi possível confirmar as vendas desta conta no Mercado Livre.",
    )
  }
}
