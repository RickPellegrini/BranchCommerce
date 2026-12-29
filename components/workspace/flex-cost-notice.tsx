import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import type { SalesStatement } from "@/lib/finance/dre-statement"

export function FlexCostNotice({
  summary,
  statement,
}: {
  summary: WorkspaceSalesSummary
  statement: SalesStatement
}) {
  const costs = summary.productCosts
  if (!summary.financial.complete || !costs || costs.flex != null) return null
  if (summary.flexCreditsAvailable === false)
    return (
      <p>
        Não foi possível consultar os ajustes de envio Flex. Atualize as vendas para tentar
        novamente.
      </p>
    )
  const { missingContracts, missingFlexCredits } = costs
  return (
    <>
      {missingContracts > 0 && (
        <p>
          Confira o custo do contrato Flex/Turbo na data da venda em{" "}
          {missingContracts === 1 ? "1 envio" : missingContracts + " envios"}. Verifique a vigência
          e os valores por anúncio.
        </p>
      )}
      {missingFlexCredits > 0 && (
        <p>
          O Mercado Livre ainda precisa confirmar quanto repassa pelo frete de{" "}
          {missingFlexCredits === 1 ? "1 envio" : missingFlexCredits + " envios"}.
          {statement.beforeCredit &&
            " O custo da transportadora já foi descontado. Se houver repasse, o resultado aumenta."}
        </p>
      )}
    </>
  )
}
