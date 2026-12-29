import { createHmac, timingSafeEqual } from "node:crypto"
import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { privateHeaders } from "@/lib/administrativo/private-files"
import {
  accessChanged,
  fiscalConnection,
  fiscalError,
  fiscalReadError,
} from "@/lib/fiscal/connection"
import { inspectSale, requestInvoice, type FiscalFinding } from "@/lib/fiscal/faturador"
import { loader, SyncIssue } from "@/lib/mercadolivre/full-reader"
import { getStoreServerKey } from "@/lib/store/server-key"

export const maxDuration = 60
const scopeFields = {
  organizationId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  orderId: z.string().regex(/^[1-9]\d{0,23}$/),
}
const requestSchema = z.discriminatedUnion("action", [
  z.object({ ...scopeFields, action: z.literal("check") }).strict(),
  z
    .object({
      ...scopeFields,
      action: z.literal("issue"),
      confirm: z.literal(true),
      ticket: z.string().regex(/^\d{13}\.[a-f0-9]{64}$/),
    })
    .strict(),
])
function send(finding: FiscalFinding) {
  return Response.json(finding, { headers: privateHeaders })
}
const stale = () =>
  fiscalError("A conferência expirou ou a venda mudou. Confira o pedido novamente.", 409)
const duration = 5 * 60 * 1000

export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return fiscalError("Origem inválida.", 403)
  if (
    !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "") ||
    Number(request.headers.get("content-length")) > 1024
  )
    return fiscalError("Solicitação inválida.", 400)
  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return fiscalError("Confira o pedido e a ação selecionada.", 400)
  const input = parsed.data
  const { organizationId, orderId } = input
  let reserved = false
  try {
    const connection = await fiscalConnection(organizationId)
    if (connection instanceof Response) return connection
    const { userId, account, access, scope, recheck } = connection
    const { sellerId, issuer } = scope
    const { client } = access
    const current = await client.query(api.organizations.getCurrent, {})
    const owner =
      current?.organization._id === access.organizationId && current.membership.role === "owner"
    // Only Convex identifies the internal tenant. A legacy pin can narrow access, never grant it.
    const pin = process.env.ML_NFE_PILOT_ORDER
    const enabled =
      scope.branch === true &&
      process.env.VERCEL_ENV === "production" &&
      !!issuer &&
      (pin === undefined || pin === [organizationId, sellerId, issuer, orderId].join(":"))
    if (input.action === "issue" && (!owner || !enabled))
      return fiscalError("Emissão não liberada para este pedido.", 403)
    const deadline = AbortSignal.any([request.signal, AbortSignal.timeout(26000)])
    const { finding, candidate } = await inspectSale(
      loader(account.accessToken, deadline),
      scope,
      orderId,
      input.action === "check",
    )
    if (!(await recheck())) return accessChanged()
    if (finding.resolvedOrderId || !candidate || finding.state !== "ready" || !issuer)
      return send(finding)
    const hold = (message: string) => send({ ...finding, state: "review", message })
    if (!owner) return hold("A conferência terminou. Só o proprietário pode confirmar uma emissão.")
    if (!enabled)
      return hold(
        "A emissão assistida está desativada para este pedido. Consulte o Faturador do Mercado Livre.",
      )
    const { shipmentId, packId, fingerprint } = candidate
    const serverKey = getStoreServerKey()
    const sale = {
      organizationId: access.organizationId,
      sellerId,
      issuer,
      orderId,
      shipmentId,
      ...(packId ? { packId } : {}),
    }
    const args = { ...sale, serverKey }
    const { revision, blocked } = await client.query(api.fiscal.issueCheck, args)
    if (blocked === "history")
      return hold(
        "O histórico já contém uma nota para esta venda ou pacote. Confira antes de continuar.",
      )
    if (blocked)
      return hold(
        blocked === "confirmed"
          ? "Uma emissão já foi confirmada. Aguarde o XML e consulte a venda de novo."
          : "Já existe uma tentativa. Confira o retorno do Faturador sem reenviar.",
      )
    const sign = (time: number) =>
      createHmac("sha256", serverKey)
        .update(JSON.stringify(["ml-nfe-v2", time, sale, fingerprint, revision, userId]))
        .digest("hex")
    const now = Date.now()
    if (input.action === "check") return send({ ...finding, ticket: now + "." + sign(now) })
    const [when, signature] = input.ticket.split(".")
    const issued = Number(when)
    if (
      issued > now ||
      now - issued >= duration ||
      !timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(sign(issued), "hex"))
    )
      return stale()
    deadline.throwIfAborted()
    const claim = await client
      .mutation(api.fiscal.issueClaim, { ...args, revision, fingerprint })
      .catch(() => null)
    if (!claim)
      return fiscalError(
        "A reserva não foi confirmada. Consulte a situação antes de prosseguir.",
        409,
      )
    reserved = true
    if (!(await recheck())) return accessChanged()
    deadline.throwIfAborted()
    const result = await requestInvoice(account.accessToken, scope, orderId, shipmentId)
    // An interrupted final write leaves the original reservation in place.
    await client.mutation(api.fiscal.issueFinish, {
      ...args,
      attemptId: claim.attemptId,
      fingerprint,
      outcome: result.state,
    })
    if (!(await recheck())) return accessChanged()
    return send(result)
  } catch (error) {
    if (reserved)
      return send({
        orderId,
        state: "uncertain",
        message:
          "Há uma tentativa reservada. Confira o Faturador antes de prosseguir. A Branch não vai reenviar.",
      })
    if (error instanceof SyncIssue && error.status === 404)
      return fiscalError(
        "Pedido ou pacote não encontrado nesta conta. Confira o número ou escolha uma venda recente.",
        404,
      )
    return fiscalReadError(
      error,
      "Não foi possível conferir todos os dados fiscais. A emissão permanece bloqueada.",
    )
  }
}
