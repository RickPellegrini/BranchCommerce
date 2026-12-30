import { z } from "zod"
import { api } from "@/convex/_generated/api"
import { marketplaceAccess } from "@/lib/mercadolivre/workspace-access"
import { jsonError, jsonOk } from "@/lib/mercadolivre/http"
import { getStoreServerKey } from "@/lib/store/server-key"
import { monthAudit } from "@/lib/finance/month-audit"
import { salesStatement, statementCsv } from "@/lib/finance/dre-statement"
import { businessDay } from "@/lib/finance/payment-calendar"
import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import type { PaymentReconciliationReport } from "@/lib/finance/payment-reconciliation"
import { GET as sales } from "../workspace-sales-summary/route"
import { GET as payments } from "../../mp/workspace-reconciliation/route"

export const maxDuration = 120
const payload = z
  .object({
    organizationId: z.string().min(1).max(100),
    month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/),
    previous: z.string().nullable(),
    basis: z.string().length(64),
    revision: z.number().int(),
    review: z.string().max(100000),
  })
  .strict()
export async function POST(request: Request) {
  const url = new URL(request.url)
  if (
    request.headers.get("origin") !== url.origin ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return jsonError("Origem inválida.", 403)
  const input = payload.safeParse(await request.json().catch(() => null))
  if (!input.success || input.data.month >= businessDay().slice(0, 7))
    return jsonError("Use um mês anterior já conferido.")
  const { month, previous, basis, revision, review } = input.data
  try {
    const access = await marketplaceAccess(input.data.organizationId)
    if (!access?.reports) return jsonError("Acesso restrito.", 403)
    const { organizationId, client } = access
    const scope = { organizationId, month }
    const latest = await client.query(api.finance.monthClosure, scope)
    if (!latest.canClose || latest.active || previous !== latest.previous)
      return jsonError("Fechamento indisponível. Confira o período e a permissão.", 409)
    const params = new URLSearchParams({ ...scope, detail: "true" })
    const read = new Request(url.origin + "/?" + params)
    // Both readers make fresh, tenant-authorized provider calls. No totals are accepted from the browser.
    const res = await sales(read)
    if (!res.ok) return jsonError("Não foi possível atualizar as vendas.", 409)
    const s: WorkspaceSalesSummary = (await res.json()).data
    const mpRes = await payments(read)
    if (!mpRes.ok) return jsonError("Não foi possível confirmar os repasses do Mercado Pago.", 409)
    const mp: PaymentReconciliationReport = (await mpRes.json()).data
    const [y, m] = month.split("-").map(Number)
    const [cash, costs] = await Promise.all([
      client.query(api.finance.getWorkspaceSummary, {
        organizationId,
        startDate: month + "-01",
        endDate: month + "-" + new Date(Date.UTC(y, m, 0)).getUTCDate(),
        includeDre: true,
      }),
      client.query(api.finance.getSaleCosts, scope),
    ])
    const statement = salesStatement(s, month, costs)
    const guide = s.das?.guideCents ?? null
    const audit = monthAudit(s, statement, cash, mp, guide)
    const csv = statementCsv(month, statement, cash)
    if (
      !audit.ready ||
      s.organizationId !== organizationId ||
      s.month !== month ||
      s.paid !== s.recent.length ||
      !s.financial.gross ||
      !guide ||
      statement.total == null ||
      audit.operating == null ||
      cash.reconciliation?.basis !== basis ||
      cash.reconciliation.revision !== revision ||
      review !== csv ||
      !(await access.stillCurrent())
    )
      return jsonError("A apuração mudou ou tem pendências. Atualize antes de fechar.", 409)
    const cents = (n: number) => Math.round(n * 100)
    await client.mutation(api.finance.closeMonth, {
      ...scope,
      serverKey: getStoreServerKey(),
      cashBasis: basis,
      revision,
      previous: latest.previous,
      orders: s.paid,
      salesCents: cents(s.financial.gross),
      costCents: cents(statement.total),
      taxCents: guide,
      operatingCents: cents(audit.operating),
      adjustmentCents: cents(audit.adjustment),
      mpCheckedAt: mp.fetchedAt,
      taxRevision: s.das!.revision,
      costRevision: JSON.stringify(costs.map((c) => [c._id, c.updatedAt])),
      csv: csv.replace(
        "Repasses do marketplace e apuração fiscal não conciliados.",
        "Repasses conferidos e DAS registrado por competência.",
      ),
    })
    return jsonOk({ month, closed: true })
  } catch {
    return jsonError(
      "O mês não pôde ser fechado. Confira a empresa, os dados e o histórico antes de tentar novamente.",
      409,
    )
  }
}
