"use client"
import { HelpHint } from "./help-hint"
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { useState } from "react"
import { Coins, Info } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { formatCurrency } from "@/lib/finance/calculations"
import { brDate, businessDay } from "@/lib/finance/payment-calendar"
import { Section, Button, Input } from "./primitives"

type Rates = NonNullable<FunctionReturnType<typeof api.finance.getMarketplaceCostDefaults>>

function period(start: string, next: string) {
  // Consecutive local calendar dates, independent of the browser's timezone.
  const end = new Date(Date.parse(next) - 86_400_000).toISOString().slice(0, 10)
  return start === end ? brDate(start) : `${brDate(start)} a ${brDate(end)}`
}

function RateValues({ rate }: { rate: Rates[number] }) {
  return (
    <dl className="grid gap-2 text-sm tabular-nums sm:grid-cols-3">
      <div>
        <dt className="bc-subtle">Embalagem por unidade</dt>
        <dd className="font-semibold">
          {formatCurrency(rate.packaging)}
          {rate.packagingFull !== rate.packaging && (
            <span className="block">Full · {formatCurrency(rate.packagingFull)}</span>
          )}
        </dd>
      </div>
      <div>
        <dt className="bc-subtle">Imposto</dt>
        <dd className="font-semibold">
          {rate.taxRate == null ? "Não definido" : `${rate.taxRate.toLocaleString("pt-BR")}%`}
        </dd>
      </div>
      <div>
        <dt className="bc-subtle">Flex/Turbo por envio</dt>
        <dd className="font-semibold">
          {rate.flexCost == null ? "Não definido" : formatCurrency(rate.flexCost)}
        </dd>
      </div>
    </dl>
  )
}

function CostHistory({ rates }: { rates: Rates }) {
  const current = rates[0]
  if (!current) return <p className="bc-subtle">Nenhum custo padrão cadastrado.</p>
  return (
    <div className="space-y-2">
      <section
        className="space-y-2 rounded-xl bg-[var(--bc-soft)] p-4"
        aria-label="Custos em vigor"
      >
        <h3 className="font-semibold text-[var(--bc-accent)]">
          Em vigor desde {brDate(current.validFrom)}
        </h3>
        <RateValues rate={current} />
      </section>
      {rates.length > 1 && (
        <details>
          <summary className="cursor-pointer py-1 text-sm font-medium">
            Períodos anteriores ({rates.length - 1})
          </summary>
          <ol className="max-h-72 overflow-y-auto">
            {rates.slice(1).map((rate, index) => (
              <li key={rate.validFrom} className="space-y-1 border-t border-[var(--bc-line)] py-3">
                <p className="text-sm font-medium">
                  {period(rate.validFrom, rates[index].validFrom)}
                </p>
                <RateValues rate={rate} />
              </li>
            ))}
          </ol>
        </details>
      )}
      <p className="bc-subtle">
        Antes de {brDate(rates[rates.length - 1].validFrom)}, as vendas não têm custo padrão. Os
        valores específicos de cada anúncio têm prioridade.
      </p>
    </div>
  )
}

export function MarketplaceCostSettings({
  organizationId,
}: {
  organizationId: Id<"organizations">
}) {
  const entries = useQuery(api.finance.getMarketplaceCostDefaults, { organizationId })
  const today = businessDay()
  return (
    <Section
      title="Custos padrão do Mercado Livre"
      icon={<Coins size={17} />}
      description="Cada venda usa os valores em vigor na data do pedido."
    >
      {entries === undefined ? (
        <p>Carregando custos…</p>
      ) : entries === null ? (
        <p role="alert">Não foi possível conferir o histórico completo de custos da empresa.</p>
      ) : (
        <CostEditor
          key={organizationId}
          organizationId={organizationId}
          today={today}
          rates={entries.filter((rate) => rate.validFrom <= today)}
        />
      )}
    </Section>
  )
}

function CostEditor({
  organizationId,
  today,
  rates,
}: {
  organizationId: Id<"organizations">
  today: string
  rates: Rates
}) {
  const save = useMutation(api.finance.setMarketplaceCostDefaults)
  const [feedback, setFeedback] = useState("")
  const [busy, setBusy] = useState(false)
  const [validFrom, setValidFrom] = useState("")
  const [draft, setDraft] = useState<{ packaging?: string; taxRate?: string; flexCost?: string }>(
    {},
  )
  // Convex returns newest first. Only untouched fields follow the selected date.
  const selected = rates.find((r) => r.validFrom <= validFrom)
  const next = rates.filter((r) => r.validFrom > validFrom).at(-1)
  const validDate = validFrom >= "2000-01-01" && validFrom <= today
  const replacing = selected?.validFrom === validFrom
  const hasLegacyRates = selected && selected.packagingFull !== selected.packaging
  return (
    <div className="bc-stack sf-costs">
      <CostHistory rates={rates} />
      <form
        className="bc-stack sf-costs border-t border-[var(--bc-line)] pt-4"
        onChange={() => setFeedback("")}
        onSubmit={async (e) => {
          e.preventDefault()
          const f = new FormData(e.currentTarget)
          if (busy || !validDate || (replacing && !f.has("replace"))) return
          setBusy(true)
          setFeedback("")
          const tax = String(f.get("taxRate") ?? "").trim()
          const flex = String(f.get("flexCost") ?? "").trim()
          try {
            await save({
              organizationId,
              validFrom,
              packaging: Number(f.get("packaging")),
              ...(tax ? { taxRate: Number(tax) } : {}),
              ...(flex ? { flexCost: Number(flex) } : {}),
            })
            setDraft({})
            setValidFrom("")
            setFeedback("Custos padrão salvos.")
          } catch (err) {
            setFeedback(err instanceof Error ? err.message : "Não foi possível salvar.")
          } finally {
            setBusy(false)
          }
        }}
      >
        <h3 className="font-semibold">Definir custos por data</h3>
        <fieldset disabled={busy} className="sf-fields" aria-label="Valores e vigência">
          <div className="bc-field">
            <span className="bc-help-title">
              <label htmlFor="default-valid-from">Válidos desde</label>
              <HelpHint label="Vigência">
                Selecione o primeiro dia em que estes valores valeram. Uma data passada pode mudar o
                resultado de vendas anteriores.
              </HelpHint>
            </span>
            <div className="flex gap-2">
              <Input
                id="default-valid-from"
                type="date"
                name="validFrom"
                required
                min="2000-01-01"
                max={today}
                value={validFrom}
                onChange={(e) => setValidFrom(e.currentTarget.value)}
                aria-describedby="cost-period"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setFeedback("")
                  setValidFrom(today)
                }}
              >
                Hoje
              </Button>
            </div>
          </div>
          <div className="bc-field">
            <span className="bc-help-title">
              <label htmlFor="default-packaging">Embalagem por unidade (R$)</label>
              <HelpHint label="Embalagem">
                Vale para todas as modalidades de envio. Em Anúncios, você pode definir um valor
                diferente para cada produto.
              </HelpHint>
            </span>
            <Input
              id="default-packaging"
              type="number"
              name="packaging"
              required
              min="0"
              step="0.01"
              value={draft.packaging ?? selected?.packaging.toFixed(2) ?? ""}
              onChange={(e) => setDraft({ ...draft, packaging: e.currentTarget.value })}
              placeholder="0,00"
            />
          </div>
          <div className="bc-field">
            <span className="bc-help-title">
              <label htmlFor="default-tax-rate">Imposto sobre produtos (%)</label>
              <HelpHint label="Imposto">
                Informe a alíquota orientada pelo seu contador. Para 4%, por exemplo, digite 4.
              </HelpHint>
            </span>
            <Input
              id="default-tax-rate"
              type="number"
              name="taxRate"
              min="0"
              max="100"
              step="0.01"
              value={draft.taxRate ?? selected?.taxRate ?? ""}
              onChange={(e) => setDraft({ ...draft, taxRate: e.currentTarget.value })}
              placeholder="Opcional"
            />
          </div>
          <div className="bc-field">
            <span className="bc-help-title">
              <label htmlFor="default-flex-cost">Custo próprio Flex/Turbo (R$)</label>
              <HelpHint label="Custo Flex">
                Valor cobrado pela transportadora contratada por envio. O crédito recebido do
                Mercado Livre é considerado separadamente.
              </HelpHint>
            </span>
            <Input
              type="number"
              id="default-flex-cost"
              name="flexCost"
              min="0"
              step="0.01"
              value={draft.flexCost ?? selected?.flexCost?.toFixed(2) ?? ""}
              onChange={(e) => setDraft({ ...draft, flexCost: e.currentTarget.value })}
              placeholder="Opcional"
            />
          </div>
        </fieldset>
        <p className="sf-tip">
          <Info size={16} aria-hidden />
          <span>
            <strong id="cost-period" className="block" aria-live="polite">
              {!validFrom
                ? "Escolha a data em que os custos começaram a valer."
                : !validDate
                  ? "Escolha uma data válida até hoje."
                  : next
                    ? `Período afetado · ${period(validFrom, next.validFrom)}`
                    : `Vendas a partir de ${brDate(validFrom)}`}
            </strong>
            Se deixar imposto ou Flex em branco, vale o que já estava salvo nessa data. Sem valor
            anterior, o campo fica sem definição. Use zero apenas se não houver custo.
          </span>
        </p>
        {hasLegacyRates && (
          <p className="bc-subtle">
            Nesse período a embalagem Full tem um valor diferente. Ao salvar, o valor informado
            valerá para todas as modalidades no período indicado.
          </p>
        )}
        {replacing && (
          <label key={JSON.stringify(selected)} className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="replace" required disabled={busy} className="mt-1" />
            Confirmo a alteração dos custos já cadastrados em {brDate(validFrom)}.
          </label>
        )}
        <div className="sf-actions sf-save">
          <Button disabled={busy} type="submit">
            {busy ? "Salvando…" : "Salvar custos padrão"}
          </Button>
          {feedback && <span role="status">{feedback}</span>}
        </div>
      </form>
    </div>
  )
}
