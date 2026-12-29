import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import type { SalesStatement } from "@/lib/finance/dre-statement"
import { formatCurrency } from "@/lib/finance/calculations"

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
          {missingFlexCredits === 1
            ? "1 envio Flex aguarda"
            : missingFlexCredits + " envios Flex aguardam"}{" "}
          confirmação do crédito do Mercado Livre. Em Resultado e custos, filtre por “Crédito Flex
          pendente” e abra os detalhes da venda.
        </p>
      )}
      {statement.beforeCredit && (
        <p>
          <strong>
            Resultado antes do crédito Flex · {formatCurrency(statement.beforeCredit.profit)}
          </strong>
          . O custo da transportadora já foi descontado. A DRE aguarda a confirmação do crédito.
        </p>
      )}
    </>
  )
}
