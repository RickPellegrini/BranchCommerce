"use client"
import { useEffect, useRef, useState } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import type {
  shippingValidationMetrics,
  ValidationSample,
} from "@/lib/mercadolivre/shipping-validation"
import { Button } from "./primitives"

type Result = {
  selected: number
  skipped: number
  reasons?: Record<string, number>
  metrics: ReturnType<typeof shippingValidationMetrics>
  samples: ValidationSample[]
}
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
  return (
    <section className="bc-panel space-y-3">
      <div className="bc-row bc-between">
        <div>
          <strong>Validação de fretes</strong>
          <p className="bc-subtle">Compara até 50 anúncios com envios entregues no período.</p>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => void validate()}>
          {busy ? "Validando…" : "Validar fretes"}
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {result && (
        <>
          <p className="bc-subtle">
            {result.selected} anúncios selecionados · {result.skipped} não comparáveis. As cotações
            são atuais e podem diferir das regras na data da venda.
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
          <details>
            <summary>Ver comparações por anúncio</summary>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr>
                    <th>Anúncio</th>
                    <th>Logística</th>
                    <th>Histórico</th>
                    <th>Cotação</th>
                    <th>Dimensões</th>
                    <th>Referência</th>
                  </tr>
                </thead>
                <tbody>
                  {result.samples.map((s) => (
                    <tr key={s.itemId}>
                      <td>{s.itemId}</td>
                      <td>{s.logisticType ?? "—"}</td>
                      <td>{currency(s.actual)}</td>
                      <td>{currency(s.itemQuote)}</td>
                      <td>{currency(s.dimensionsQuote)}</td>
                      <td>{currency(s.reference)}</td>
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
