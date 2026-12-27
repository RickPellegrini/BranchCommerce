"use client"
import { HelpHint } from "./help-hint"
import { useMutation, useQuery } from "convex/react"
import { useState } from "react"
import { Coins } from "lucide-react"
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
      title="Mercado Livre · custos padrão"
      icon={<Coins size={17} />}
      description="O custo de embalagem vale para todos os envios. Você pode ajustar cada SKU em Anúncios."
    >
      {entries === undefined ? (
        <p>Carregando custos…</p>
      ) : entries === null ? (
        <p role="alert">Não foi possível conferir o histórico completo de custos da empresa.</p>
      ) : (
        <form
          key={organizationId + JSON.stringify(current)}
          className="bc-stack"
          onSubmit={async (e) => {
            e.preventDefault()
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
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="bc-field">
              Embalagem por unidade (R$)
              <Input
                type="number"
                name="packaging"
                required
                min="0"
                step="0.01"
                defaultValue={current?.packaging.toFixed(2)}
                placeholder="0 se não houver"
              />
            </label>
            <label className="bc-field">
              Imposto sobre produtos (%)
              <Input
                type="number"
                name="taxRate"
                min="0"
                max="100"
                step="0.01"
                defaultValue={current?.taxRate ?? ""}
                placeholder="Alíquota definida com contador"
              />
            </label>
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
            <label className="bc-field">
              Válidos desde
              <Input type="date" name="validFrom" required max={today} defaultValue={today} />
            </label>
          </div>
          <div className="bc-subtle">
            <p>
              Deixe imposto e Flex em branco para manter os valores vigentes ou pendentes. Informe
              zero apenas quando não houver custo. A data define quais vendas usam esses valores.
            </p>
          </div>
          <div>
            <Button disabled={busy} type="submit">
              Salvar custos padrão
            </Button>
          </div>
          {feedback && <p role="status">{feedback}</p>}
        </form>
      )}
    </Section>
  )
}
