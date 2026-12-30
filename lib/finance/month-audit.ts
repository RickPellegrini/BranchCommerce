import type { WorkspaceSalesSummary } from "../mercadolivre/workspace-sales-summary"
import type { PaymentReconciliationReport } from "./payment-reconciliation"
import { reconcileStatement, type SalesStatement } from "./dre-statement"
import { businessDay } from "./payment-calendar"
type Cash = Parameters<typeof reconcileStatement>[1]
export function monthAudit(
  s: WorkspaceSalesSummary,
  statement: SalesStatement,
  cash: Cash,
  mp: PaymentReconciliationReport | null,
  guide: number | null,
) {
  const { operating, reviewed, adjustment } = reconcileStatement(statement, cash)
  const paid = s.paid ?? 0
  const completed = s.financial.completed
  const rows = mp?.rows.filter((r) => r.reason !== "noCharge") ?? []
  const ids = new Set(rows.map((r) => r.orderId))
  const matches =
    !!mp &&
    mp.month === s.month &&
    mp.organizationId === s.organizationId &&
    mp.complete &&
    rows.length === paid &&
    ids.size === paid &&
    rows.every((r) => r.reason === "matched" && r.amountCents != null) &&
    s.gross != null &&
    rows.reduce((a, r) => a + (r.amountCents ?? 0), 0) === Math.round(s.gross * 100) &&
    s.recent.every((r) => ids.has(r.id))
  const checks = [
    {
      ok: s.month < businessDay().slice(0, 7),
      name: "Período encerrado",
      hint: "O mês ainda está em andamento.",
    },
    {
      ok: !!(
        paid &&
        s.complete &&
        s.monetaryComplete &&
        s.financial.complete &&
        completed === paid &&
        s.gross != null &&
        s.gross === s.financial.gross
      ),
      name: "Pedidos e entregas",
      hint:
        !s.complete || !s.financial.complete
          ? "Atualize os pedidos e as entregas."
          : !paid
            ? "Sem vendas pagas para fechar."
            : (completed ?? 0) + " de " + paid + " entregues. Confira os pedidos.",
    },
    {
      ok:
        statement.profit != null &&
        !statement.conflicts.length &&
        s.productCosts?.covered === completed,
      name: "Custos e margem",
      hint:
        statement.missingCosts
          .map((r) =>
            r.label === "Logística própria Flex / Turbo" ? "Repasse de entrega própria" : r.label,
          )
          .join(" · ") || "Confira os custos dos produtos.",
    },
    {
      ok:
        guide !== null &&
        guide > 0 &&
        statement.breakdown.some((r) => r.label === "Impostos" && r.value === guide / 100),
      name: "DAS da competência",
      hint: "Registre a guia do mês.",
      target: "das-check",
    },
    {
      ok: reviewed && cash.result !== null,
      name: "Conciliação com o caixa",
      hint: "Revise as despesas e confirme a seleção.",
      target: "cash-check",
    },
    {
      ok: matches,
      name: "Conciliação com o Mercado Pago",
      hint: mp
        ? "Revise os repasses e pedidos com divergência."
        : "Consulte o Mercado Pago para conferir os repasses.",
      target: "mp-check",
    },
  ]
  return { checks, operating, adjustment, ready: checks.every((c) => c.ok) && operating !== null }
}
