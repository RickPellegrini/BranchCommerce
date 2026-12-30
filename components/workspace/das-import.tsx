"use client"
import { useState } from "react"
import { useMutation, useQuery } from "convex/react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { parseDasGuide, readDasPdf } from "@/lib/finance/das-guide"
import { brDate, dasTitle } from "@/lib/finance/payment-calendar"
import { formatCurrency } from "@/lib/finance/calculations"
import { Button } from "./primitives"
export function DasImport({
  organizationId,
  month,
  registered,
}: {
  organizationId: Id<"organizations">
  month: string
  registered?: number | null
}) {
  const profile = useQuery(api.fiscal.summary, { organizationId })
  const create = useMutation(api.payables.create)
  const [preview, setPreview] = useState<ReturnType<typeof parseDasGuide> | null>(null)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const issuer = profile?.issuer
  async function read(file: File) {
    if (!issuer || busy) return
    setPreview(null)
    setNote("")
    setBusy(true)
    try {
      const text = await readDasPdf(file).catch(() => "")
      setPreview(parseDasGuide(text, issuer, month))
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Confira o arquivo.")
    } finally {
      setBusy(false)
    }
  }
  async function save() {
    if (registered != null || !preview || preview.issuer !== issuer || busy) return
    setBusy(true)
    try {
      await create({
        organizationId,
        requestId: crypto.randomUUID(),
        dasPeriod: month,
        guideIssuer: issuer,
        repeatCount: 1,
        title: dasTitle(month),
        type: "tax",
        dueDate: preview.dueDate,
        amount: preview.cents / 100,
        note:
          "DAS mensal · conferido no PDF · válido até " +
          brDate(preview.payUntil) +
          (preview.principal != null
            ? " · principal " +
              formatCurrency(preview.principal / 100) +
              " · encargos " +
              formatCurrency((preview.cents - preview.principal) / 100)
            : ""),
      })
      setNote("Guia registrada em Contas a pagar.")
    } catch {
      setNote(
        "Não foi possível registrar a guia. Confira se já há um DAS ou pagamento desse mês em Contas a pagar.",
      )
    } finally {
      setBusy(false)
    }
  }
  if (!profile) return <p role="status">Conferindo o cadastro fiscal…</p>
  if (!issuer)
    return (
      <p>
        Vincule o CNPJ em Notas fiscais para importar o PDF ou cadastre a guia em Contas a pagar.
      </p>
    )
  return (
    <div className="das-copy">
      <label>
        {registered != null ? "Conferir PDF sem novo lançamento" : "Importar guia em PDF"}
        <input
          style={{ width: "100%", maxWidth: "100%" }}
          type="file"
          accept="application/pdf,.pdf"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ""
            if (file) void read(file)
          }}
        />
      </label>
      <small>
        A leitura é feita neste aparelho. Só os dados confirmados entram em Contas a pagar.
      </small>
      {preview && preview.issuer === issuer && (
        <div className="das-tools">
          <p>
            Competência {brDate(month)} · CNPJ {issuer} · vencimento em {brDate(preview.dueDate)} ·{" "}
            <b>{formatCurrency(preview.cents / 100)}</b>
          </p>
          {preview.payUntil !== preview.dueDate && (
            <p>
              Guia atualizada para pagamento até {brDate(preview.payUntil)}. O vencimento original
              fica preservado.
            </p>
          )}
          {preview.principal != null && preview.principal < preview.cents && (
            <p>
              Principal {formatCurrency(preview.principal / 100)} · encargos{" "}
              {formatCurrency((preview.cents - preview.principal) / 100)}
            </p>
          )}
          {registered != null ? (
            <b role="status">
              {preview.cents === registered
                ? "Valor já registrado e conferido."
                : "Consulte a guia registrada antes de corrigir o valor."}
            </b>
          ) : (
            <Button type="button" size="sm" disabled={busy} onClick={save}>
              Confirmar guia em aberto
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            disabled={busy}
            variant="outline"
            onClick={() => setPreview(null)}
          >
            Descartar
          </Button>
        </div>
      )}
      {(busy || note) && <p role="status">{busy ? "Conferindo guia…" : note}</p>}
    </div>
  )
}
