import { api } from "@/convex/_generated/api"
import { requireAuthenticatedAppUserId } from "@/lib/auth/server"
import { decryptToken, isEncrypted } from "@/lib/crypto/token-cipher"
import { identifier } from "@/lib/mercadolivre/full-api"
import { loader, readOrder, scan, SyncIssue } from "@/lib/mercadolivre/full-reader"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import { getMlConnectionByAppUser } from "@/lib/mercadolivre/storage"
import { marketplaceAccess } from "@/lib/mercadolivre/workspace-access"

export const maxDuration = 60

// Independent read-only preview. No scheduler calls, credential refresh,
// reservations or writes. Only aggregate units can leave this route.
export async function POST(request: Request) {
  const url = new URL(request.url)
  if (request.headers.get("origin") !== url.origin) return jsonError("Origem inválida.", 403)
  const requested = url.searchParams.get("organizationId")
  if (!requested) return jsonError("Escolha a empresa.", 400)
  try {
    const userId = await requireAuthenticatedAppUserId()
    const access = await marketplaceAccess(requested)
    if (!access?.manageIntegrations || requested !== access.organizationId)
      return jsonError("Acesso restrito à administração.", 403)
    const { client, organizationId } = access
    async function scope() {
      const state = await client.query(api.full.dashboard, { organizationId })
      const { cfg, sellerId } = state
      if (
        !state.admin ||
        state.accountConflict ||
        !cfg?.enabled ||
        cfg.liveAt != null ||
        !sellerId ||
        cfg.sellerId !== sellerId
      )
        return null
      const keys = state.products
        .flatMap((p) => (p.links ?? []).map((l) => l.itemId + ":" + l.variationId))
        .sort()
      return { sellerId, keys }
    }
    const before = await scope()
    if (!before) return jsonError("Confira a conta e o modo de simulação.", 409)
    const seller = before.sellerId
    const connection = await getMlConnectionByAppUser(userId, organizationId)
    const now = Date.now()
    if (
      !connection?.accessToken ||
      connection.mlUserId !== seller ||
      !Number.isFinite(connection.expiresAt) ||
      connection.expiresAt <= now + 45000
    )
      return jsonError("Confira a conexão do Mercado Livre antes do teste.", 409)
    const token = connection.accessToken
    const load = loader(
      isEncrypted(token) ? decryptToken(token) : token,
      AbortSignal.any([request.signal, AbortSignal.timeout(38000)]),
    )
    if (identifier((await load("/users/me")).id) !== seller)
      return jsonError("A conta conectada mudou.", 409)
    const timestamp = (t: number) => new Date(t).toISOString().replace(/Z$/, "-00:00")
    const page = await scan(load, seller, timestamp(now - 86400000), timestamp(now), false)
    const keys = new Set(before.keys)
    const totals = {
      scanned: page.rows.length,
      checked: 0,
      complete: page.complete && page.rows.length <= 10,
      full: 0,
      sent: 0,
      reserve: 0,
      unlinked: 0,
      review: 0,
      cancel: 0,
    }
    for (const row of page.rows.slice(0, 10)) {
      const order = await readOrder(seller, load, identifier(row.id))
      totals.checked++
      for (const line of order.lines) {
        if (order.kind === "full") totals.full += line.quantity
        else if (!keys.has(line.itemId + ":" + line.variationId)) totals.unlinked += line.quantity
        else if (order.kind === "return") totals.review += line.quantity
        else totals[order.kind] += line.quantity
      }
    }
    if (!(await access.stillCurrent()) || JSON.stringify(await scope()) !== JSON.stringify(before))
      return jsonError("A conta, a simulação ou os vínculos mudaram. Atualize a página.", 409)
    return jsonOk(totals)
  } catch (e) {
    return jsonError(
      e instanceof SyncIssue
        ? e.message
        : "A consulta de teste não foi concluída. Confira a conta e tente novamente.",
      502,
    )
  }
}
