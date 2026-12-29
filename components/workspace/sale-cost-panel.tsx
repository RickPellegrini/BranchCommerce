"use client"
import type { ProductCostSummary } from "@/lib/mercadolivre/product-costs"
import { brDate } from "@/lib/finance/payment-calendar"
import { formatCurrency } from "@/lib/finance/calculations"
import { useState } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button, Input } from "./primitives"
import { ProductAdsSpend } from "./product-ads-spend"

export type SaleCost = { period: string; merchandise: number; taxes: number; other: number }
export function SaleCostPanel({
  organizationId,
  month,
  costs,
  productCosts,
}: {
  organizationId: Id<"organizations">
  month: string
  costs: SaleCost[]
  productCosts?: ProductCostSummary
}) {
  const save = useMutation(api.finance.setSaleCosts)
  const [period, setPeriod] = useState(month)
  const [open, setOpen] = useState(false)
  const [feedback, setFeedback] = useState("")
  const [busy, setBusy] = useState(false)
  const automaticTax = productCosts?.taxes
  const preview = productCosts?.taxPreview
  const monthly = costs.find((c) => c.period === month)
  const existing = costs.find((c) => c.period === period)
  return (
    <section className="bc-panel">
      <div className="bc-row bc-between">
        <div>
          <h2 className="font-semibold">Custos complementares</h2>
          <p className="bc-subtle">
            Registre despesas que ainda não entraram nos custos dos produtos. Não duplique tarifas,
            frete, embalagem ou impostos já calculados.
          </p>
        </div>
        <Button variant="outline" onClick={() => setOpen(!open)}>
          {open ? "Fechar" : "Registrar custos"}
        </Button>
      </div>
      {monthly && automaticTax != null && monthly.taxes !== automaticTax && (
        <p className="bc-subtle mt-2">
          O resultado usa {formatCurrency(automaticTax)} de impostos calculados por venda. O total
          manual de {formatCurrency(monthly.taxes)} continua salvo e não foi somado.
        </p>
      )}
      {preview && (
        <p className="mt-3 rounded-lg bg-[var(--bc-soft)] p-3 text-sm">
          <strong>Simulação de imposto · {formatCurrency(preview.total)}</strong>. A alíquota de{" "}
          {preview.rate.toLocaleString("pt-BR")}% vale desde {brDate(preview.validFrom)}. A
          simulação usa essa taxa nas vendas anteriores do mês sem alíquota, preservando as exceções
          por anúncio. O resultado continua usando os valores registrados.
        </p>
      )}
      <ProductAdsSpend organizationId={organizationId} month={month} />
      {open && (
        <div className="space-y-3 mt-4">
          <label className="bc-field">
            Período de apuração
            <select value={period} onChange={(e) => setPeriod(e.target.value)}>
              <option value={month}>Total do mês</option>
              {Array.from(
                {
                  length: new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate(),
                },
                (_, i) => month + "-" + String(i + 1).padStart(2, "0"),
              )
                .filter(
                  (d) =>
                    d <=
                    new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
                      new Date(),
                    ),
                )
                .map((d) => (
                  <option key={d} value={d}>
                    {d.slice(8)}/{d.slice(5, 7)}
                  </option>
                ))}
            </select>
          </label>
          <form
            key={period + JSON.stringify(existing)}
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              setBusy(true)
              setFeedback("")
              try {
                await save({
                  organizationId,
                  period,
                  merchandise: Number(form.get("merchandise")),
                  taxes: Number(form.get("taxes")),
                  other: Number(form.get("other")),
                })
                setFeedback("Custos registrados.")
              } catch (err) {
                setFeedback(err instanceof Error ? err.message : "Não foi possível salvar.")
              } finally {
                setBusy(false)
              }
            }}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              {(
                [
                  ["merchandise", "Mercadorias (alternativa manual, R$)"],
                  ["taxes", "Impostos (R$)"],
                  ["other", "Outras despesas / Ads (R$)"],
                ] as const
              ).map(([name, label]) => (
                <label className="bc-field" key={name}>
                  {label}
                  <Input
                    name={name}
                    type="number"
                    min="0"
                    max="1000000000"
                    step="0.01"
                    required
                    defaultValue={existing?.[name]}
                    placeholder="Informe 0 se não houver"
                  />
                </label>
              ))}
            </div>
            <p className="bc-subtle">
              Em cada dia, os valores automáticos completos têm prioridade. Quando faltarem dados,
              informe o total daquele dia. Se também preencher o mês, confira se o total corresponde
              à soma dos dias. Valide as compras pendentes para atualizar o custo médio.
            </p>
            <Button disabled={busy}>Salvar custos reais</Button>
          </form>
          {feedback && <p role="status">{feedback}</p>}
        </div>
      )}
    </section>
  )
}
