"use client"

import { useState } from "react"
import { useMutation } from "convex/react"
import { ClipboardPlus } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { ProductCostSummary } from "@/lib/mercadolivre/product-costs"
import { Button, Input } from "./primitives"

type Gaps = ProductCostSummary["missingByListing"]

function bySku(gaps: Gaps) {
  const seen = new Set<string>()
  const ambiguous = new Set<string>()
  for (const gap of gaps) {
    if (seen.has(gap.itemId)) ambiguous.add(gap.itemId)
    seen.add(gap.itemId)
  }
  const groups = new Map<string, Gaps>()
  for (const gap of gaps) {
    if (gap.checkLink || gap.pending || gap.variationId || ambiguous.has(gap.itemId)) continue
    const key = gap.sku.trim().toUpperCase()
    if (!key || /^MLB\d+$/.test(key) || key.startsWith("MANUAL:")) continue
    const group = groups.get(key) ?? []
    group.push(gap)
    groups.set(key, group)
  }
  return [...groups.values()]
}

export function MissingPurchaseCosts({
  organizationId,
  month,
  gaps,
  onSaved,
}: {
  organizationId: Id<"organizations">
  month: string
  gaps: Gaps
  onSaved: (notice: string) => void
}) {
  const fill = useMutation(api.finance.fillMissingPurchaseCosts)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [values, setValues] = useState<Record<string, string>>({})
  const [since, setSince] = useState(month + "-01")
  const groups = bySku(gaps)
  if (!groups.length) return null
  if (!open)
    return (
      <Button type="button" size="sm" className="mt-3" onClick={() => setOpen(true)}>
        <ClipboardPlus size={15} /> Completar custos ausentes
      </Button>
    )
  const entries = groups.flatMap((rows) => {
    const text = values[rows[0].itemId]?.trim()
    if (!text) return []
    const unitCost = /^\d{1,9}([.,]\d{1,2})?$/.test(text) ? Number(text.replace(",", ".")) : NaN
    return rows.map(({ itemId, sku, firstDate }) => ({ itemId, sku, firstDate, unitCost }))
  })
  const invalid = entries.some(
    (x) => !Number.isFinite(x.unitCost) || x.unitCost <= 0 || x.unitCost > 1e8,
  )
  const tooLate = entries.some((x) => x.firstDate < since)
  const disabled =
    busy ||
    invalid ||
    !entries.length ||
    entries.length > 50 ||
    !since ||
    !since.startsWith(month + "-") ||
    tooLate
  return (
    <form
      className="mt-4 space-y-3 rounded-xl border p-4"
      onSubmit={async (e) => {
        e.preventDefault()
        if (disabled) return
        setBusy(true)
        setError("")
        try {
          const result = await fill({
            organizationId,
            entries: entries.map(({ itemId, sku, unitCost }) => ({
              itemId,
              sku,
              unitCost,
              validFrom: since,
            })),
          })
          onSaved(
            "Custos de compra adicionados em " +
              result.inserted +
              " anúncio(s). " +
              (result.skipped
                ? result.skipped + " preservado(s) por histórico ou vínculo existente. "
                : "") +
              "Os custos anteriores foram mantidos.",
          )
          setOpen(false)
          setValues({})
        } catch {
          setError(
            "Não foi possível confirmar a gravação. Atualize a DRE antes de tentar novamente.",
          )
        } finally {
          setBusy(false)
        }
      }}
    >
      <h3 className="font-semibold">Completar custos ausentes</h3>
      <p className="bc-subtle">
        Informe o custo de compra por unidade apenas para os anúncios abaixo. Campos vazios serão
        ignorados. Cada valor vale a partir da data escolhida até o próximo custo cadastrado. Os
        lançamentos existentes serão preservados.
      </p>
      <label className="bc-field max-w-56">
        Início da vigência
        <Input
          type="date"
          required
          min={month + "-01"}
          max={
            month +
            "-" +
            new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()
          }
          value={since}
          disabled={busy}
          onChange={(e) => setSince(e.target.value)}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {groups.map((rows) => {
          const { itemId, sku, title } = rows[0]
          return (
            <label key={itemId} className="bc-field min-w-0">
              <strong className="break-words">{sku}</strong>
              <span className="text-xs truncate" title={title}>
                {title}
              </span>
              <span className="bc-subtle text-xs break-words">
                {rows.map((r) => r.itemId).join(" · ")}
              </span>
              <Input
                aria-label={"Custo de " + sku + " (R$)"}
                inputMode="decimal"
                type="text"
                placeholder="R$ por unidade"
                autoComplete="off"
                disabled={busy}
                value={values[itemId] ?? ""}
                onChange={(e) => setValues({ ...values, [itemId]: e.target.value })}
              />
            </label>
          )
        })}
      </div>
      {invalid && (
        <p role="alert">
          Use um custo positivo com até duas casas decimais, sem separador de milhares.
        </p>
      )}
      {tooLate && (
        <p role="alert">
          A vigência deve cobrir a primeira venda pendente dos anúncios selecionados.
        </p>
      )}
      {entries.length > 50 && <p role="alert">Selecione até 50 anúncios por vez.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="bc-row flex-wrap">
        <Button type="submit" size="sm" disabled={disabled}>
          {busy ? "Salvando…" : "Salvar somente custos ausentes (" + entries.length + ")"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => {
            setOpen(false)
            setError("")
            setValues({})
            setSince(month + "-01")
          }}
        >
          Cancelar
        </Button>
      </div>
    </form>
  )
}
