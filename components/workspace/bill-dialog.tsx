"use client"

import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { X } from "lucide-react"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { billTypes, brDate } from "@/lib/finance/payment-calendar"
import { formatReais } from "./payable-notice"
import { Button, Input } from "./primitives"
import type { Payable } from "./workspace-payables"

export type BillAction =
  | { kind: "create" }
  | { kind: "pay" | "edit" | "remove" | "reopen"; row: Payable }

const titles = {
  create: "Nova conta a pagar",
  edit: "Editar conta",
  remove: "Excluir conta?",
  pay: "Registrar pagamento",
  reopen: "Reabrir conta?",
}
const actions = {
  create: "Cadastrar",
  edit: "Salvar alterações",
  remove: "Excluir conta",
  pay: "Confirmar pagamento",
  reopen: "Reabrir conta",
}

export function BillDialog({
  organizationId,
  action,
  today,
  initialDate,
  close,
  saved,
}: {
  organizationId: Id<"organizations">
  action: BillAction
  today: string
  initialDate: string
  close: () => void
  saved: (message: string, date?: string) => void
}) {
  const create = useMutation(api.payables.create)
  const edit = useMutation(api.payables.edit)
  const remove = useMutation(api.payables.remove)
  const pay = useMutation(api.payables.pay)
  const reopen = useMutation(api.payables.reopen)
  const row = action.kind === "create" ? null : action.row
  const [title, setTitle] = useState(row?.title ?? "")
  const [amount, setAmount] = useState(row ? String(row.amount) : "")
  const [type, setType] = useState<Payable["type"]>(row?.type ?? "fixed")
  const [dueDate, setDueDate] = useState(row?.dueDate ?? initialDate)
  const [note, setNote] = useState(row?.note ?? "")
  const [repeatCount, setRepeatCount] = useState(1)
  const [paidOn, setPaidOn] = useState(today)
  const [recordCash, setRecordCash] = useState(row?.type !== "card")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const requestId = useRef("")
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setError("")
    try {
      const fields = {
        title: title.trim(),
        type,
        amount: Number(amount),
        dueDate,
        note: note.trim(),
      }
      if (action.kind === "create") {
        requestId.current ||= crypto.randomUUID()
        const count = await create({
          organizationId,
          ...fields,
          repeatCount,
          requestId: requestId.current,
        })
        saved(
          count === 1
            ? `Conta cadastrada para ${brDate(dueDate)}.`
            : `${count} contas mensais cadastradas a partir de ${brDate(dueDate)}.`,
          dueDate,
        )
        return
      }
      const target = {
        organizationId,
        billId: action.row._id,
        expectedUpdatedAt: action.row.updatedAt,
      }
      switch (action.kind) {
        case "edit":
          await edit({ ...target, ...fields })
          saved(`Conta atualizada para ${brDate(dueDate)}.`, dueDate)
          break
        case "remove":
          await remove(target)
          saved("Conta excluída.")
          break
        case "pay":
          await pay({ ...target, paidOn, recordCash })
          saved(
            recordCash
              ? "Pagamento registrado no caixa."
              : "Pagamento registrado apenas na agenda.",
          )
          break
        case "reopen":
          await reopen(target)
          saved(
            action.row.recordedCash
              ? "Conta reaberta e saída vinculada desfeita."
              : "Conta reaberta.",
          )
      }
    } catch (err) {
      setError(
        err instanceof ConvexError && typeof err.data === "string"
          ? err.data
          : "Não foi possível confirmar a operação. Confira a lista antes de tentar novamente.",
      )
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <dialog
      className="bp-dialog"
      ref={dialog}
      aria-labelledby="bill-dialog-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) close()
      }}
    >
      <form
        onSubmit={submit}
        onChange={() => {
          requestId.current = ""
          setError("")
        }}
      >
        <header>
          <h2 id="bill-dialog-title">{titles[action.kind]}</h2>
          <Button
            variant="ghost"
            type="button"
            aria-label="Fechar"
            size="sm"
            disabled={busy}
            onClick={close}
          >
            <X size={18} />
          </Button>
        </header>
        <fieldset disabled={busy}>
          {action.kind === "create" || action.kind === "edit" ? (
            <>
              <label>
                Descrição
                <Input
                  required
                  maxLength={140}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex. Aluguel do depósito"
                />
              </label>
              <div className="bp-pair">
                <label>
                  Tipo de despesa
                  <select value={type} onChange={(e) => setType(e.target.value as Payable["type"])}>
                    {Object.entries(billTypes).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Valor por conta (R$)
                  <Input
                    type="number"
                    required
                    min="0.01"
                    max="999999999.99"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0,00"
                  />
                </label>
              </div>
              <div className="bp-pair">
                <label>
                  Vencimento
                  <Input
                    type="date"
                    min="2000-01-01"
                    max="2099-12-31"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    required
                  />
                </label>
                {action.kind === "create" && (
                  <label>
                    Repetição
                    <select
                      value={repeatCount}
                      onChange={(e) => setRepeatCount(Number(e.target.value))}
                    >
                      <option value={1}>Uma vez</option>
                      {Array.from({ length: 11 }, (_, i) => (
                        <option key={i} value={i + 2}>
                          Mensal por {i + 2} meses
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              {repeatCount > 1 && (
                <p className="bp-note">
                  {repeatCount} vencimentos, incluindo o primeiro mês. Nos meses mais curtos, usamos
                  o último dia disponível. Cada conta pode ser ajustada separadamente.
                </p>
              )}
              <label>
                Observações (opcional)
                <textarea
                  maxLength={500}
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Fornecedor ou referência da cobrança"
                />
              </label>
            </>
          ) : (
            row && (
              <>
                <div className="bp-review">
                  <strong>{row.title}</strong>
                  <strong>{formatReais(row.amount)}</strong>
                  <small>
                    {billTypes[row.type]} · Vencimento em {brDate(row.dueDate)}
                  </small>
                </div>
                {action.kind === "pay" && (
                  <>
                    <label>
                      Data do pagamento
                      <Input
                        type="date"
                        min="2000-01-01"
                        max={today}
                        required
                        value={paidOn}
                        onChange={(e) => setPaidOn(e.target.value)}
                      />
                    </label>
                    <label className="bp-check">
                      <input
                        type="checkbox"
                        checked={recordCash}
                        onChange={(e) => setRecordCash(e.target.checked)}
                      />
                      Registrar saída no caixa
                    </label>
                    <p>
                      Se já registrou {row.type === "card" ? "as compras da fatura" : "a despesa"}{" "}
                      no caixa, deixe a opção desmarcada para evitar duplicidade. A baixa não envia
                      dinheiro.
                    </p>
                  </>
                )}
                {action.kind === "remove" && (
                  <p>Esta conta será excluída da agenda. A ação não pode ser desfeita.</p>
                )}
                {action.kind === "reopen" && (
                  <p>
                    {row.recordedCash
                      ? "A saída gerada por este pagamento será retirada do caixa. "
                      : ""}
                    A conta voltará a ficar em aberto.
                  </p>
                )}
              </>
            )
          )}
          {row && row.repeatCount > 1 && (
            <p className="bp-note">
              Esta ação afeta somente o vencimento {row.repeatIndex} de {row.repeatCount}.
            </p>
          )}
        </fieldset>
        {error && (
          <p role="alert" className="bp-error">
            {error}
          </p>
        )}
        <footer>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>
            Cancelar
          </Button>
          <Button
            type="submit"
            variant={action.kind === "remove" ? "destructive" : "default"}
            disabled={busy}
          >
            {busy ? "Salvando…" : actions[action.kind]}
          </Button>
        </footer>
      </form>
    </dialog>
  )
}
