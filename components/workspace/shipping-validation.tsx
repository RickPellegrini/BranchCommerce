"use client"
import { useEffect, useRef, useState } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import type {
  shippingValidationMetrics,
  FreightComparison,
  summarizeComparisons,
  testEarlierCharges,
} from "@/lib/mercadolivre/shipping-validation"
import { LogisticsBadge } from "./marketplace-badges"
import { Button } from "./primitives"

type Result = {
  selected: number
  skipped: number
  reasons?: Record<string, number>
  metrics: ReturnType<typeof shippingValidationMetrics>
  samples: FreightComparison[]
  backtest: ReturnType<typeof testEarlierCharges>
  partial: boolean
  excludedBeforeSelection: number
  summary: ReturnType<typeof summarizeComparisons>
}
const saleTime = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
})
const currency = (v: number | null) =>
  v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
export function ShippingValidation({
  organizationId,
  month,
}: {
  organizationId: Id<"organizations">
  month: string
}) {
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  async function validate() {
    controller.current?.abort()
    const request = new AbortController()
    controller.current = request
    setBusy(true)
    setError("")
    setResult(null)
    try {
      const params = new URLSearchParams({ organizationId, month })
      const response = await fetch(`/api/ml/shipping-validation?${params}`, {
        cache: "no-store",
        signal: request.signal,
      })
      const json = await response.json()
      if (
        !response.ok ||
        !json.ok ||
        json.data.organizationId !== organizationId ||
        json.data.month !== month
      )
        throw new Error(json.error ?? "Não foi possível validar os fretes.")
      if (!request.signal.aborted) setResult(json.data)
    } catch (err) {
      if (!request.signal.aborted)
        setError(err instanceof Error ? err.message : "Falha na validação.")
    } finally {
      if (!request.signal.aborted) setBusy(false)
    }
  }
  const stats = result?.summary
  return (
    <section className="bc-panel space-y-3">
      <div className="bc-row bc-between">
        <div>
          <strong>Validação de fretes</strong>
          <p className="bc-subtle">
            Compare a calculadora com até 50 envios individuais entregues no período.
          </p>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => void validate()}>
          {busy ? "Validando…" : "Validar fretes"}
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {result && stats && (
        <>
          <p className="bc-subtle">
            <strong>
              {stats.overall.exact} de {stats.overall.count} valores exatos
            </strong>{" "}
            · {stats.uniqueListings} anúncios distintos · {result.skipped} envios descartados na
            consulta. {result.partial ? "Amostra parcial. " : ""}A simulação usa o preço da venda e
            as condições atuais. A cobrança histórica permanece intacta.
          </p>
          <p className="bc-subtle">
            {result.excludedBeforeSelection} pedidos fora da seleção inicial, incluindo compras com
            vários itens ou envios compartilhados. O erro percentual considera apenas cobranças
            acima de zero.
          </p>
          {result.reasons && Object.keys(result.reasons).length > 0 && (
            <details>
              <summary>Motivos das exclusões</summary>
              <ul>
                {Object.entries(result.reasons).map(([reason, count]) => (
                  <li key={reason}>
                    {reason}: {count}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr>
                  <th>Método</th>
                  <th>Amostras</th>
                  <th>Exatos</th>
                  <th>Erro médio</th>
                  <th>Erro relativo médio</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ["Calculadora", stats.overall],
                    ["Anúncio", result.metrics.item],
                    ["Dimensões", result.metrics.dimensions],
                    ["Tabela de referência", result.metrics.reference],
                  ] as const
                ).map(([label, m]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    <td>{m.count}</td>
                    <td>{m.exact}</td>
                    <td>{currency(m.meanAbsoluteError)}</td>
                    <td>
                      {m.meanRelativeError == null
                        ? "—"
                        : m.meanRelativeError.toLocaleString("pt-BR") + "%"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.backtest && (
            <details>
              <summary>O histórico ajudaria a prever o frete?</summary>
              <p className="bc-subtle">
                Teste com as três entregas anteriores de mesmo anúncio, variação, preço, plano e
                modalidade dentro da amostra. As três precisam ter o mesmo custo e ter sido
                entregues nos 30 dias anteriores à venda.
              </p>
              {result.backtest.prior.count === 0 ? (
                <p>Sem histórico suficiente nesta amostra.</p>
              ) : (
                <>
                  <p>
                    {result.backtest.prior.count} vendas com histórico suficiente ·{" "}
                    {result.backtest.disagreements} divergências entre histórico e calculadora.
                  </p>
                  <p>
                    Nas mesmas vendas, o histórico acertaria {result.backtest.prior.exact} com erro
                    médio de {currency(result.backtest.prior.meanAbsoluteError)}. A calculadora
                    acertou {result.backtest.equivalent.exact} com erro médio de{" "}
                    {currency(result.backtest.equivalent.meanAbsoluteError)}.
                  </p>
                  <p className="bc-subtle">
                    Combinando o histórico e a calculadora, seriam {result.backtest.combined.exact}{" "}
                    de {result.backtest.combined.count} valores exatos. Este teste não altera suas
                    simulações.
                  </p>
                </>
              )}
            </details>
          )}
          <details>
            <summary>Erros por preço, peso e modalidade</summary>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr>
                    <th>Grupo</th>
                    <th>Exatos</th>
                    <th>Erro médio</th>
                    <th>Erro relativo</th>
                  </tr>
                </thead>
                <tbody>
                  {[...stats.price, ...stats.weight, ...stats.logistics, ...stats.priceChange].map(
                    (group) => (
                      <tr key={group.label}>
                        <td>{group.label}</td>
                        <td>
                          {group.exact} de {group.count}
                        </td>
                        <td>{currency(group.meanAbsoluteError)}</td>
                        <td>
                          {group.meanRelativeError == null
                            ? "—"
                            : group.meanRelativeError.toLocaleString("pt-BR") + "%"}
                        </td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>
          </details>
          <details>
            <summary>Ver comparações por venda</summary>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr>
                    <th>Venda</th>
                    <th>Anúncio</th>
                    <th>Modalidade</th>
                    <th>Preço</th>
                    <th>Peso usado</th>
                    <th>Origem</th>
                    <th>Cobrança</th>
                    <th>Calculadora</th>
                    <th>Diferença</th>
                  </tr>
                </thead>
                <tbody>
                  {result.samples.map((s, index) => (
                    <tr key={s.itemId + "-" + index}>
                      <td className="whitespace-nowrap">
                        {s.soldAt ? saleTime.format(s.soldAt) : "—"}
                      </td>
                      <td>
                        {s.title}
                        <br />
                        {s.itemId}
                      </td>
                      <td>
                        <LogisticsBadge type={s.logisticType} />
                      </td>
                      <td>{currency(s.price)}</td>
                      <td>{s.grams ? (s.grams / 1000).toLocaleString("pt-BR") + " kg" : "—"}</td>
                      <td>
                        {{
                          item: "Anúncio",
                          dimensions: "Embalagem",
                          billable: "Peso faturável",
                          physical: "Peso físico",
                          volume: "Cubagem",
                          package: "Embalagem",
                          specification: "Medidas do produto",
                          assumed: "Peso suposto",
                          profile: "Porte suposto",
                          category: "Categoria",
                          same_product: "Produto equivalente",
                        }[s.source] ?? "Simulação"}
                      </td>
                      <td>{currency(s.actual)}</td>
                      <td>{currency(s.automatic)}</td>
                      <td>{currency(Math.round((s.automatic - s.actual) * 100) / 100)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  )
}
