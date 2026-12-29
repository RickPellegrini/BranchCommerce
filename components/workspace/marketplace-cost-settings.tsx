"use client"
import { HelpHint } from "./help-hint"
import { useMutation, useQuery } from "convex/react"
import { useState } from "react"
import { Coins, Info } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Section, Button, Input } from "./primitives"
export function MarketplaceCostSettings({
  organizationId,
}: {
  organizationId: Id<"organizations">
}) {
  const entries = useQuery(api.finance.getMarketplaceCostDefaults, { organizationId })
  const save = useMutation(api.finance.setMarketplaceCostDefaults)
  const [feedback, setFeedback] = useState("")
  const [busy, setBusy] = useState(false)
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
    new Date(),
  )
  const current = entries?.[0]
  const hasLegacyRates = current && current.packagingFull !== current.packaging
  return (
    <Section
      title="Custos padrão do Mercado Livre"
      icon={<Coins size={17} />}
      description="Defina os valores usados no cálculo do lucro das vendas."
    >
      {entries === undefined ? (
        <p>Carregando custos…</p>
      ) : entries === null ? (
        <p role="alert">Não foi possível conferir o histórico completo de custos da empresa.</p>
      ) : (
        <form
          key={organizationId + JSON.stringify(current)}
          className="bc-stack sf-costs"
          onChange={() => setFeedback("")}
          onSubmit={async (e) => {
            e.preventDefault()
            if (busy) return
            setBusy(true)
            setFeedback("")
            const f = new FormData(e.currentTarget)
            const tax = String(f.get("taxRate") ?? "").trim()
            const flex = String(f.get("flexCost") ?? "").trim()
            try {
              await save({
                organizationId,
                validFrom: String(f.get("validFrom")),
                packaging: Number(f.get("packaging")),
                ...(tax ? { taxRate: Number(tax) } : {}),
                ...(flex ? { flexCost: Number(flex) } : {}),
              })
              setFeedback("Custos padrão salvos.")
            } catch (err) {
              setFeedback(err instanceof Error ? err.message : "Não foi possível salvar.")
            } finally {
              setBusy(false)
            }
          }}
        >
          {hasLegacyRates && (
            <p className="bc-subtle">
              Sua configuração anterior tinha valores diferentes por envio. Ao salvar, o novo valor
              de embalagem valerá para todas as modalidades a partir da data escolhida.
            </p>
          )}
          <fieldset disabled={busy} className="sf-fields" aria-label="Valores e vigência">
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
                defaultValue={current?.packaging.toFixed(2)}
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
                defaultValue={current?.taxRate ?? ""}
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
                defaultValue={current?.flexCost?.toFixed(2) ?? ""}
                placeholder="Opcional"
              />
            </div>
            <div className="bc-field">
              <span className="bc-help-title">
                <label htmlFor="default-valid-from">Válidos desde</label>
                <HelpHint label="Vigência">
                  Os novos valores se aplicam às vendas a partir desse dia. Se escolher uma data
                  passada, confira o impacto nos resultados anteriores.
                </HelpHint>
              </span>
              <Input
                id="default-valid-from"
                type="date"
                name="validFrom"
                required
                max={today}
                defaultValue={today}
              />
            </div>
          </fieldset>
          <p className="sf-tip">
            <Info size={16} aria-hidden />
            Deixe imposto ou Flex em branco para manter a configuração da data escolhida. Use zero
            apenas se não houver custo.
          </p>
          <div className="sf-actions sf-save">
            <Button disabled={busy} type="submit">
              {busy ? "Salvando…" : "Salvar custos padrão"}
            </Button>
            {feedback && <span role="status">{feedback}</span>}
          </div>
        </form>
      )}
    </Section>
  )
}
