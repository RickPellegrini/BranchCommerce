// Shared read-only Mercado Livre validation for the scheduler and admin preview.
// Keep all writes, credentials and scheduler leases outside the order parser.
import { forwardShipment, identifier, lines, movement, object, units } from "./full-api"

export const apiRoot = "https://api.mercadolibre.com"
export type Load = ReturnType<typeof loader>
export class SyncIssue extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
  }
}

export function checkResponse(res: Response) {
  if (res.status === 206)
    throw new SyncIssue("HTTP 206 · O Mercado Livre retornou dados parciais.", 206)
  if (res.ok) return
  const reason =
    res.status === 401
      ? "A autorização expirou ou foi recusada. Confira a conexão com o Mercado Livre."
      : res.status === 403
        ? "O Mercado Livre negou acesso. Confira as permissões da conta."
        : res.status === 429
          ? "Limite de consultas atingido. Aguarde a próxima sincronização."
          : res.status >= 500
            ? "O Mercado Livre está indisponível. Aguarde a próxima sincronização."
            : "O Mercado Livre recusou a consulta."
  throw new SyncIssue("HTTP " + res.status + " · " + reason, res.status)
}

export function loader(token: string, deadline?: AbortSignal) {
  async function read(path: string, association = false): Promise<unknown> {
    const response = await fetch(apiRoot + path, {
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/json",
        ...(path.startsWith("/shipments/") ? { "x-format-new": "true" } : {}),
        ...(association ? { "X-New-Domain": "true" } : {}),
      },
      redirect: "error",
      signal: deadline
        ? AbortSignal.any([deadline, AbortSignal.timeout(9000)])
        : AbortSignal.timeout(9000),
      cache: "no-store",
    })
    checkResponse(response)
    if (response.status === 204 && association) return null
    return await response.json()
  }
  const load = async (path: string) => object(await read(path))
  load.association = (path: string) => read(path, true)
  return load
}

export async function scan(load: Load, seller: string, from: string, to: string, history: boolean) {
  const out = new Map<string, Record<string, unknown>>()
  const field = history ? "order.date_created" : "order.date_last_updated"
  let next = 0
  let expected: number | undefined
  const cap = history ? 2000 : 100
  while (next < cap) {
    const params = new URLSearchParams({
      seller,
      limit: "50",
      offset: String(next),
      sort: "date_desc",
      [field + ".from"]: from,
      [field + ".to"]: to,
    })
    const page = await load("/orders/search?" + params.toString())
    const paging = object(page.paging)
    const total = units(paging.total)
    if (
      !Array.isArray(page.results) ||
      total === undefined ||
      (paging.offset !== undefined && paging.offset !== next) ||
      (expected !== undefined && expected !== total)
    )
      throw new SyncIssue("A lista de pedidos mudou ou está incompleta. Tente novamente.")
    expected = total
    for (const val of page.results) {
      const item = object(val),
        id = identifier(item.id)
      if (!/^\d+$/.test(id) || identifier(object(item.seller).id) !== seller)
        throw new SyncIssue("O Mercado Livre não confirmou o pedido e a conta do vendedor.")
      out.set(id, item)
    }
    next += page.results.length
    if (next >= total) return { rows: [...out.values()], complete: out.size === total }
    if (!page.results.length) break
  }
  return { rows: [...out.values()], complete: false }
}

export async function readOrder(sellerId: string, load: Load, id: string) {
  if (!/^\d+$/.test(id)) throw new SyncIssue("Pedido inválido.")
  const order = await load("/orders/" + id)
  if (identifier(order.id) !== id || identifier(object(order.seller).id) !== sellerId)
    throw new SyncIssue("O pedido não corresponde à conta conectada.")
  const created = Date.parse(String(order.date_created))
  if (!Number.isFinite(created) || created <= 0 || created > Date.now() + 300000)
    throw new SyncIssue("O pedido veio sem uma data de criação válida.")
  const items = lines(order)
  let pack: Record<string, unknown> | null = null
  let kind: ReturnType<typeof movement>
  try {
    const shipping = object(order.shipping)
    const shipment =
      shipping.id != null
        ? identifier(shipping.id)
        : forwardShipment(await load.association("/orders/" + id + "/shipments"))
    if (shipping.id != null && !/^\d+$/.test(shipment))
      throw new SyncIssue("Identificador de envio inválido.")
    if (shipment) pack = await load("/shipments/" + shipment)
    kind = movement(sellerId, { ...order, shipping: { ...shipping, id: shipment } }, pack)
  } catch (cause) {
    if (cause instanceof SyncIssue) throw new SyncIssue("Envio · " + cause.message, cause.status)
    throw new SyncIssue("Não foi possível confirmar o envio e o remetente do pedido.")
  }
  const changed = Math.max(
    Date.parse(String(order.last_updated ?? order.date_last_updated)) || created,
    Date.parse(String(pack?.last_updated)) || 0,
  )
  return { orderId: id, created, changed, kind, lines: items } as const
}

// Each sync creates its own reader. Ads sharing an inventory must see the
// same snapshot even when a sale happens between the two link validations.
// Never reuse a response between cycles, sellers or pages of operations.
export function fullBatchReader(load: Load): Load {
  const reads = new Map<string, ReturnType<Load>>()
  function fetchLink(path: string) {
    if (
      !path.startsWith("/inventories/") &&
      !path.startsWith("/marketplace/fbm/user-products/") &&
      !path.startsWith("/items/")
    )
      return load(path)
    const existing = reads.get(path)
    if (existing) return existing
    const pending = load(path)
    reads.set(path, pending)
    return pending
  }
  fetchLink.association = load.association
  return fetchLink
}
