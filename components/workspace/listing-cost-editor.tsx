"use client"
import { HelpHint } from "./help-hint"
import { useState } from "react"
import { useMutation } from "convex/react"
import { Coins, Pencil } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button, Input } from "./primitives"
import type { ListingCost } from "@/lib/mercadolivre/listing-margin"

export type CostListing = { itemId: string; sku?: string; catalogId?: string }
export type CostInfo = {
  itemId: string
  pending?: boolean
  current: ListingCost | null
  legacy: number | null
  reference: number | null
  conflict: boolean
}
const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
export function ListingCostEditor({
  organizationId,
  listings,
  info,
  canShare,
}: {
  organizationId: Id<"organizations">
  listings: CostListing[]
  info: CostInfo[]
  canShare: boolean
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const save = useMutation(api.finance.saveProductCosts)
  if (info.some((x) => x.pending))
    return (
      <div className="bc-product-cost" role="status">
        <strong>Custo médio a conferir</strong>
        <p className="bc-subtle">
          Valide o preço da compra recebida para atualizar o custo deste anúncio.
        </p>
      </div>
    )
  const current = info.map((x) => x.current?.unitCost ?? null)
  const uniform =
    current.length === listings.length && current.every((v) => v !== null && v === current[0])
      ? current[0]
      : null
  const activeDates = new Set(info.flatMap((x) => (x.current ? [x.current.validFrom] : [])))
  const legacy = [...new Set(info.flatMap((x) => (x.legacy === null ? [] : [x.legacy])))]
  const references = [...new Set(info.flatMap((x) => (x.reference === null ? [] : [x.reference])))]
  const candidate =
    uniform ??
    (legacy.length === 1 && !info.some((x) => x.conflict) ? legacy[0] : null) ??
    (references.length === 1 ? references[0] : null)
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
    new Date(),
  )
  const hasReference = canShare && listings.some((x) => x.catalogId) && references.length === 0
  return (
    <div className="bc-product-cost">
      <div className="bc-row bc-between">
        <div className="bc-row">
          <span className="bc-stat-icon positive">
            <Coins size={17} />
          </span>
          <div>
            <small className="bc-subtle">
              {listings.length > 1 ? "Custo do grupo por unidade" : "Custo de compra por unidade"}
            </small>
            <strong className="block">
              {uniform != null
                ? money(uniform)
                : current.some((v) => v != null)
                  ? "Custos diferentes ou pendentes"
                  : legacy.length === 1 && !info.some((x) => x.conflict)
                    ? money(legacy[0]) + " · custo anterior"
                    : references.length === 1
                      ? money(references[0]) + " · referência"
                      : "Sem custo"}
            </strong>
            {uniform !== null && activeDates.size === 1 && (
              <small className="bc-subtle">
                Desde {[...activeDates][0].split("-").reverse().join("/")}
              </small>
            )}
          </div>
        </div>
        <Button
          size="sm"
          variant={uniform != null ? "outline" : "default"}
          onClick={() => {
            setOpen(!open)
            setError("")
          }}
        >
          <Pencil size={14} />
          {open ? "Fechar" : uniform != null ? "Editar custo" : "Configurar custo"}
        </Button>
      </div>
      {open && (
        <form
          className="bc-cost-edit"
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            setError("")
            const f = new FormData(e.currentTarget)
            try {
              await save({
                organizationId,
                listings,
                unitCost: Number(f.get("cost")),
                validFrom: String(f.get("date")),
                shareReference: f.get("share") === "on",
                ...Object.fromEntries(
                  ["packaging", "taxRate", "flexCost"].flatMap((key) =>
                    String(f.get(key) ?? "").trim() !== "" ? [[key, Number(f.get(key))]] : [],
                  ),
                ),
              })
              setOpen(false)
            } catch (err) {
              setError(err instanceof Error ? err.message : "Não foi possível salvar.")
            } finally {
              setBusy(false)
            }
          }}
        >
          <p className="bc-subtle">
            {listings.length > 1 ? "O custo será aplicado aos anúncios deste grupo. " : ""}
            {legacy.length === 1
              ? "Valor recuperado do estoque anterior. Confirme se ainda é válido. "
              : ""}
            {references.length === 1
              ? "Ajuste a referência compartilhada ao que sua empresa realmente pagou. "
              : ""}
            {info.some((x) => x.conflict) || legacy.length > 1
              ? "Há custos antigos diferentes. Confira o valor antes de salvar."
              : ""}
          </p>
          <div className="bc-cost-fields">
            <label className="bc-field">
              Custo unitário (R$)
              <Input
                name="cost"
                type="number"
                min="0"
                max="100000000"
                step="0.01"
                required
                defaultValue={candidate ?? ""}
              />
            </label>
            <label className="bc-field">
              Válido a partir de
              <Input name="date" type="date" max={today} required defaultValue={today} />
            </label>
          </div>
          <div className="bc-help-title">
            <strong>Custos adicionais</strong>
            <HelpHint label="Custos por SKU">
              Deixe vazio para usar o padrão da empresa. Preencha para substituir o padrão neste
              produto.
            </HelpHint>
          </div>
          <div>
            <p className="bc-subtle">
              Campos vazios usam o padrão da empresa. Para voltar ao padrão de embalagem, apague o
              valor e salve. Informe zero se este SKU não tiver custo de embalagem.
            </p>
            <div className="bc-cost-fields mt-3">
              <label className="bc-field">
                Embalagem por unidade (R$)
                <Input
                  name="packaging"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Padrão da empresa"
                  defaultValue={info[0]?.current?.packaging ?? ""}
                />
              </label>
              <label className="bc-field">
                Imposto (%)
                <Input
                  name="taxRate"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  placeholder="Padrão da empresa"
                  defaultValue={info[0]?.current?.taxRate ?? ""}
                />
              </label>
              <label className="bc-field">
                Custo próprio Flex por envio (R$)
                <Input
                  name="flexCost"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Padrão da empresa"
                  defaultValue={info[0]?.current?.flexCost ?? ""}
                />
              </label>
            </div>
          </div>
          {hasReference && (
            <label className="bc-row text-sm">
              <input type="checkbox" name="share" /> Permitir que outras empresas usem este custo
              como referência de catálogo
            </label>
          )}
          <p className="bc-subtle">
            Para apurar vendas já realizadas, escolha uma vigência igual ou anterior à data da
            venda, somente se o custo informado era válido naquela data.
          </p>
          {error && (
            <p role="alert" className="bc-alert error">
              {error}
            </p>
          )}
          <Button disabled={busy} type="submit">
            Salvar custo
          </Button>
        </form>
      )}
    </div>
  )
}
