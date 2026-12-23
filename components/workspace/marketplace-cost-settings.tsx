"use client"
import { HelpHint } from "./help-hint"
import { useMutation, useQuery } from "convex/react"
import { useState } from "react"
import { Coins } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { ShippingReference } from "./shipping-reference"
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
  return (
    <Section
      title="Mercado Livre · custos padrão"
      icon={<Coins size={17} />}
      description="Configure uma vez. Cada SKU pode ter valores próprios em Anúncios."
    >
      <ShippingReference />
      {entries === undefined ? (
        <p>Carregando custos…</p>
      ) : (
        <form
          key={JSON.stringify(current)}
          className="bc-stack"
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            setFeedback("")
            const f = new FormData(e.currentTarget)
            try {
              await save({
                organizationId,
                validFrom: String(f.get("validFrom")),
                packaging: Number(f.get("packaging")),
                packagingFull: Number(f.get("packagingFull")),
                taxRate: Number(f.get("taxRate")),
                flexCost: Number(f.get("flexCost")),
              })
              setFeedback("Custos padrão salvos.")
            } catch (err) {
              setFeedback(err instanceof Error ? err.message : "Não foi possível salvar.")
            } finally {
              setBusy(false)
            }
          }}
        >
          <div className="bc-help-title">
            <strong>Custos da empresa</strong>
            <HelpHint label="Custos padrão">
              Aplicados aos produtos sem configuração própria. Em Anúncios, personalize um SKU
              quando precisar.
            </HelpHint>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="bc-field">
              Embalagem por unidade (R$)
              <Input
                type="number"
                name="packaging"
                required
                min="0"
                step="0.01"
                defaultValue={current?.packaging}
                placeholder="0 se não houver"
              />
            </label>
            <label className="bc-field">
              Embalagem Full por unidade (R$)
              <Input
                type="number"
                name="packagingFull"
                required
                min="0"
                step="0.01"
                defaultValue={current?.packagingFull}
                placeholder="0 se não houver"
              />
            </label>
            <label className="bc-field">
              Imposto sobre produtos (%)
              <Input
                type="number"
                name="taxRate"
                required
                min="0"
                max="100"
                step="0.01"
                defaultValue={current?.taxRate}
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
                required
                min="0"
                step="0.01"
                defaultValue={current?.flexCost}
                placeholder="0 se não houver"
              />
            </div>
            <label className="bc-field">
              Válidos desde
              <Input type="date" name="validFrom" required max={today} defaultValue={today} />
            </label>
          </div>
          <p className="bc-subtle">
            Se o custo já era válido em vendas anteriores, informe a data de vigência
            correspondente. O frete cobrado pelo Mercado Livre é separado do custo pago à sua
            transportadora Flex. Informe apenas custos adicionais, sem duplicar valores. Impostos
            calculados pela alíquota configurada, não substituem notas fiscais ou apuração fiscal.
          </p>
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
