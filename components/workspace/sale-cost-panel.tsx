"use client"
import type { ProductCostSummary } from "@/lib/mercadolivre/product-costs"
import { brDate, businessDay } from "@/lib/finance/payment-calendar"
import { formatCurrency } from "@/lib/finance/calculations"
import { decimalValidation } from "@/lib/decimal-input"
import { useState } from "react"
import { useMutation } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button, Input } from "./primitives"
import { ProductAdsSpend } from "./product-ads-spend"

const fields = [
  ["merchandise", "Mercadorias", "Mercadorias (alternativa manual, R$)"],
  ["taxes", "Impostos", "Impostos (R$)"],
  ["other", "Outras despesas / Ads", "Outras despesas / Ads (R$)"],
] as const
type Field = (typeof fields)[number][0]
export type SaleCost = { period: string; updatedAt?: number } & Partial<Record<Field, number>>
type Draft = { version: number | null; values: Partial<Record<Field, string>> }
type PanelProps = {
  organizationId: Id<"organizations">
  month: string
  costs: SaleCost[]
  guideCents?: number | null
  productCosts?: ProductCostSummary
}

export function SaleCostPanel(props: PanelProps) {
  return <PeriodCosts key={props.organizationId + "/" + props.month} {...props} />
}

function PeriodCosts({ organizationId, month, costs, productCosts, guideCents }: PanelProps) {
  const save = useMutation(api.finance.setSaleCosts)
  const [period, setPeriod] = useState(month)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<Draft>()
  const [feedback, setFeedback] = useState("")
  const [busy, setBusy] = useState(false)
  const automaticTax = productCosts?.taxes
  const preview = guideCents == null ? productCosts?.taxPreview : null
  const monthly = costs.find((c) => c.period === month)
  const existing = costs.find((c) => c.period === period)
  const version = existing?.updatedAt ?? null
  const stale = !busy && draft !== undefined && draft.version !== version
  const changes: Partial<Record<Field, number | null>> = {}
  const removals: string[] = []
  let populated = false
  let invalid = false
  for (const [name, title] of fields) {
    if (guideCents != null && name === "taxes") continue
    const saved = existing?.[name]
    const text = draft?.values[name] ?? String(saved ?? "")
    if (text === "") {
      if (saved != null) {
        changes[name] = null
        removals.push(title + " · " + formatCurrency(saved))
      }
      continue
    }
    populated = true
    if (decimalValidation(text, 0, 1e9)) invalid = true
    else if (Number(text) !== saved) changes[name] = Number(text)
  }
  const canSave = !busy && !stale && !invalid && populated && Object.keys(changes).length > 0
  function clearDraft() {
    setDraft(undefined)
    setFeedback("")
  }
  const today = businessDay()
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
        <Button
          type="button"
          variant="outline"
          aria-expanded={open}
          disabled={busy}
          onClick={() => {
            clearDraft()
            setOpen(!open)
          }}
        >
          {open ? "Fechar" : "Registrar custos"}
        </Button>
      </div>
      {guideCents != null && (
        <p className="bc-subtle mt-2">
          O DAS de {formatCurrency(guideCents / 100)} já está na DRE. Inclua apenas tributos fora da
          guia em Outras despesas / Ads, sem repetir custos.
        </p>
      )}
      {guideCents == null &&
        monthly?.taxes != null &&
        automaticTax != null &&
        monthly.taxes !== automaticTax && (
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
            <select
              value={period}
              disabled={busy}
              onChange={(e) => {
                clearDraft()
                setPeriod(e.target.value)
              }}
            >
              <option value={month}>Total do mês</option>
              {Array.from(
                {
                  length: new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate(),
                },
                (_, i) => month + "-" + String(i + 1).padStart(2, "0"),
              )
                .filter((d) => d <= today)
                .map((d) => (
                  <option key={d} value={d}>
                    {d.slice(8)}/{d.slice(5, 7)}
                  </option>
                ))}
            </select>
          </label>
          <form
            key={period}
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault()
              if (!canSave) return
              if (
                removals.length &&
                !window.confirm(
                  `Remover estes valores manuais de ${brDate(period)}?\n\n${removals.join("\n")}\n\nQuando houver cálculo automático, ele será usado. Caso contrário, o custo ficará pendente.`,
                )
              )
                return
              setBusy(true)
              setFeedback("")
              try {
                await save({
                  organizationId,
                  period,
                  expectedUpdatedAt: version,
                  ...changes,
                })
                setDraft(undefined)
                setFeedback("Custos registrados.")
              } catch (err) {
                setFeedback(err instanceof Error ? err.message : "Não foi possível salvar.")
              } finally {
                setBusy(false)
              }
            }}
          >
            <p className="bc-subtle">
              Preencha apenas o que souber. Use 0 para confirmar que não houve custo.
              {guideCents == null &&
                " Em impostos, use a competência das vendas, mesmo que a guia seja paga em outro mês."}
            </p>
            <fieldset disabled={busy || stale} className="grid gap-3 sm:grid-cols-3">
              {fields
                .filter(([name]) => guideCents == null || name !== "taxes")
                .map(([name, , label]) => (
                  <label className="bc-field" key={name}>
                    {label}
                    <Input
                      name={name}
                      type="number"
                      min="0"
                      max="1000000000"
                      step="0.01"
                      value={draft?.values[name] ?? existing?.[name] ?? ""}
                      onChange={(event) => {
                        const value = event.currentTarget.value
                        setFeedback("")
                        setDraft({ version, values: { ...draft?.values, [name]: value } })
                      }}
                      placeholder="Opcional"
                    />
                  </label>
                ))}
            </fieldset>
            <p className="bc-subtle">
              Em cada dia, os valores automáticos completos têm prioridade. Quando faltarem dados,
              informe o total daquele dia. Se também preencher o mês, confira se o total corresponde
              à soma dos dias. Valide as compras pendentes para atualizar o custo médio.
            </p>
            {stale ? (
              <div className="bc-row">
                <p role="alert">
                  Os custos deste período mudaram durante a edição. Confira os valores atualizados.
                </p>
                <Button type="button" variant="outline" onClick={clearDraft}>
                  Recarregar valores
                </Button>
              </div>
            ) : !populated && removals.length > 0 ? (
              <p role="alert">Mantenha pelo menos um valor preenchido para salvar.</p>
            ) : removals.length > 0 ? (
              <p className="bc-subtle" role="status">
                A remover · {removals.join(" · ")}
              </p>
            ) : null}
            <Button type="submit" disabled={!canSave}>
              {busy ? "Salvando…" : "Salvar custos reais"}
            </Button>
          </form>
          {feedback && <p role="status">{feedback}</p>}
        </div>
      )}
    </section>
  )
}
