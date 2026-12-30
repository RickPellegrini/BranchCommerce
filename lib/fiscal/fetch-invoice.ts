import { resolveFiscalOrder } from "./order-reference"
import { identifier, object } from "../mercadolivre/full-api"
import { apiRoot, checkResponse, loader, SyncIssue } from "../mercadolivre/full-reader"
import { findFullInvoice } from "./fulfillment-invoice"
import { parseFiscalUpload, type ParsedFiscal } from "./parse"

const limit = 300 * 1024
const numericId = /^[1-9]\d{0,23}$/

async function readXml(response: Response) {
  checkResponse(response)
  if (
    response.status !== 200 ||
    !response.body ||
    Number(response.headers.get("content-length")) > limit
  ) {
    await response.body?.cancel()
    throw new SyncIssue("Confira o tamanho do arquivo XML.")
  }
  const reader = response.body.getReader()
  const bytes = new Uint8Array(limit)
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (size + value.length > limit) {
      await reader.cancel()
      throw new SyncIssue("O XML ultrapassa o limite de 300 KiB.")
    }
    bytes.set(value, size)
    size += value.length
  }
  // The preview accepts a single original XML here, never a ZIP or a rendered document.
  if (!size || bytes[0] === 0x50) throw new SyncIssue("XML não disponível.")
  return bytes.slice(0, size)
}

export async function fetchInvoice(
  token: string,
  signal: AbortSignal,
  reference: string,
  scope: { sellerId: string; issuer?: string },
) {
  const { sellerId } = scope
  const invalid = new SyncIssue("Não foi possível confirmar a nota de venda no Faturador.")
  signal.throwIfAborted()
  if (!numericId.test(reference) || !numericId.test(sellerId)) throw invalid
  const load = loader(token, signal)
  if (identifier((await load("/users/me")).id) !== sellerId) throw invalid
  const resolved = await resolveFiscalOrder(load, sellerId, reference, true)
  if (!resolved) throw invalid
  const { orderId, order } = resolved
  if (order.status === "cancelled" || order.status === "canceled" || order.cancel_detail != null)
    throw invalid
  const root = "/users/" + sellerId + "/invoices/"
  const shipmentId = identifier(object(order.shipping).id)
  const invoice = await load(root + "orders/" + orderId).catch(async (error: unknown) => {
    if (!(error instanceof SyncIssue && error.status === 404 && numericId.test(shipmentId)))
      throw error
    const byShipment = await findFullInvoice(load, sellerId, orderId, shipmentId)
    if (!byShipment) throw error
    return byShipment
  })
  return downloadAuthorizedXml(token, signal, scope, invoice, orderId, shipmentId)
}

// Used after the individual or automatic lookup has validated the account,
// order and shipment. Both paths apply the same URL and signed XML checks.
export async function downloadAuthorizedXml(
  token: string,
  signal: AbortSignal,
  scope: { sellerId: string; issuer?: string },
  invoice: Record<string, unknown>,
  orderId: string,
  shipmentId: string,
  onValidated?: (invoice: ParsedFiscal) => void,
) {
  signal.throwIfAborted()
  const { sellerId } = scope
  const invalid = new SyncIssue("Não foi possível confirmar a nota de venda no Faturador.")
  if (!numericId.test(sellerId) || !numericId.test(orderId)) throw invalid
  const root = "/users/" + sellerId + "/invoices/"
  const attrs = object(invoice.attributes)
  const issuer = object(invoice.issuer)
  const id = identifier(invoice.id)
  const cnpj = object(issuer.identifications).cnpj
  const key = attrs.invoice_key
  // Never issue a request to a URL from provider data. Even an absolute URL
  // must agree exactly with the known endpoint for this seller and invoice.
  const path = root + "documents/xml/" + id + "/authorized"
  if (
    !numericId.test(id) ||
    typeof key !== "string" ||
    !/^\d{6}[0-9A-Z]{12}\d{26}$/.test(key) ||
    invoice.status !== "authorized" ||
    (invoice.transaction_status != null && invoice.transaction_status !== "authorized") ||
    object(invoice.fiscal_data).transaction_type !== "sale" ||
    (attrs.invoice_source != null && attrs.invoice_source !== "internal") ||
    (attrs.environment_type != null && attrs.environment_type !== "production") ||
    (attrs.status_code != null && !["100", "150"].includes(String(attrs.status_code))) ||
    attrs.cancellation_protocol != null ||
    (invoice.order_id != null && identifier(invoice.order_id) !== orderId) ||
    (Array.isArray(invoice.items) &&
      invoice.items.some(
        (entry) =>
          object(entry).external_order_id != null &&
          identifier(object(entry).external_order_id) !== orderId,
      )) ||
    [invoice.shipment_id, object(invoice.shipment).id].some(
      (id) => id != null && (!numericId.test(shipmentId) || identifier(id) !== shipmentId),
    ) ||
    (invoice.seller_id != null && identifier(invoice.seller_id) !== sellerId) ||
    (issuer.user_id != null && identifier(issuer.user_id) !== sellerId) ||
    (cnpj != null && String(cnpj).replace(/[./-]/g, "") !== key.slice(6, 20)) ||
    (scope.issuer && key.slice(6, 20) !== scope.issuer) ||
    (attrs.xml_location !== path && attrs.xml_location !== apiRoot + path)
  )
    throw invalid

  const bytes = await readXml(
    await fetch(apiRoot + path, {
      method: "GET",
      cache: "no-store",
      redirect: "error",
      signal,
      headers: { Authorization: "Bearer " + token, Accept: "application/xml" },
    }),
  )
  signal.throwIfAborted()
  const [file, extra] = parseFiscalUpload(bytes)
  if (
    extra ||
    file?.kind !== "invoice" ||
    file.key !== key ||
    file.issuer !== key.slice(6, 20) ||
    (attrs.protocol != null && String(attrs.protocol) !== file.protocol)
  )
    throw invalid
  onValidated?.(file)
  return bytes
}
