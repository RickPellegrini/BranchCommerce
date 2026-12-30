"use client"

import { useMutation, usePaginatedQuery, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { X } from "lucide-react"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { cycleDay } from "@/lib/finance/cards"
import {
  billTypes,
  brDate,
  dasReference,
  dasTitle,
  stepMonth,
} from "@/lib/finance/payment-calendar"
import { formatReais } from "./payable-notice"
import { OpsFileLink, uploadOpsFile } from "./ops-files"
import { Button, Input } from "./primitives"
import type { Payable } from "./workspace-payables"

export type BillAction =
  | { kind: "create"; dasPeriod?: string }
  | { kind: "pay" | "edit" | "remove" | "reopen" | "review" | "history"; row: Payable }

const titles = {
  review: "Conferir e solicitar aprovação",
  history: "Histórico de pagamentos",
  create: "Nova conta a pagar",
  edit: "Editar conta",
  remove: "Excluir conta?",
  pay: "Registrar pagamento",
  reopen: "Reabrir conta?",
}
const actions = {
  review: "Enviar à fila",
  history: "Fechar",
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
  const dasPeriod =
    action.kind === "create"
      ? action.dasPeriod
      : action.kind === "edit"
        ? action.row.dasPeriod
        : undefined
  const initialDueDate = row?.dueDate ?? initialDate
  const dasMonth = dasPeriod && initialDueDate.slice(0, 7)
  const [title, setTitle] = useState(row?.title ?? (dasPeriod ? dasTitle(dasPeriod) : ""))
  const [amount, setAmount] = useState(row ? String(row.amount) : "")
  const [type, setType] = useState<Payable["type"]>(row?.type ?? (dasPeriod ? "tax" : "fixed"))
  const [dueDate, setDueDate] = useState(initialDueDate)
  const legacy =
    action.kind === "edit" && row && !row.paidCents && !dasPeriod ? dasReference(row.title) : null
  const candidate =
    legacy && dueDate && dueDate >= "2000-02-01" ? stepMonth(dueDate.slice(0, 7), -1) : null
  const [confirmed, setConfirmed] = useState<string | null>(null)
  const confirmDasPeriod =
    candidate && candidate === confirmed && (!legacy?.period || legacy.period === candidate)
      ? confirmed
      : undefined
  const [note, setNote] = useState(row?.note ?? "")
  const [repeatCount, setRepeatCount] = useState(1)
  const [paidOn, setPaidOn] = useState(today)
  const [recordCash, setRecordCash] = useState(true)
  const [txId, setTx] = useState("")
  const review = useMutation(api.payables.submit)
  const history = useQuery(
    api.payables.history,
    row && ["pay", "history"].includes(action.kind) ? { organizationId, billId: row._id } : "skip",
  )
  const bank = usePaginatedQuery(
    api.finance.listWorkspaceTransactions,
    action.kind === "pay" && paidOn && history && !history.agendaOnly
      ? { organizationId, startDate: paidOn, endDate: paidOn }
      : "skip",
    { initialNumItems: 50 },
  )
  const options = bank.results.filter(
    (t) =>
      t.amount === Number(amount) &&
      t.kind === "expense" &&
      !t.payableId &&
      !t.installmentPlanId &&
      t.paymentMethod !== "credit" &&
      t.payStatus !== "pending" &&
      !t.linkedSourceTransactionId &&
      !t.externalSource,
  )
  const legacyCard = action.kind === "review" && !row?.managed && row?.type === "card"
  const cardMonth = dueDate.slice(0, 7)
  const [year, month] = cardMonth.split("-").map(Number)
  const cardCash = useQuery(
    api.finance.getWorkspaceSummary,
    legacyCard && /^20\d\d-(0[1-9]|1[0-2])$/.test(cardMonth)
      ? {
          organizationId,
          startDate: cardMonth + "-01",
          endDate: cardMonth + "-" + new Date(year, month, 0).getDate(),
        }
      : "skip",
  )
  const [creditMonth, setCreditMonth] = useState(cardMonth)
  const [selected, setSelected] = useState<
    { _id: Id<"transactions">; description: string; amount: number; date: string }[]
  >([])
  const selectedCents = selected.reduce((sum, entry) => sum + Math.round(entry.amount * 100), 0)
  const overTotal = !!row && selectedCents > Math.round(row.amount * 100)
  const [creditYear, creditNumber] = creditMonth.split("-").map(Number)
  const pending = usePaginatedQuery(
    api.finance.listWorkspaceTransactions,
    legacyCard && /^20\d\d-(0[1-9]|1[0-2])$/.test(creditMonth)
      ? {
          organizationId,
          startDate: creditMonth + "-01",
          endDate: creditMonth + "-" + new Date(creditYear, creditNumber, 0).getDate(),
          pendingCreditOnly: true,
        }
      : "skip",
    { initialNumItems: 50 },
  )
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
          ...(dasPeriod ? { dasPeriod } : {}),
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
          await edit({
            ...target,
            ...fields,
            ...(confirmDasPeriod && {
              confirmDasPeriod,
              title: dasTitle(confirmDasPeriod),
              type: "tax" as const,
            }),
          })
          saved(`Conta atualizada para ${brDate(dueDate)}.`, dueDate)
          break
        case "remove":
          await remove(target)
          saved("Conta excluída.")
          break
        case "history":
          close()
          break
        case "review": {
          const data = new FormData(event.currentTarget)
          const file = data.get("document") as File | null
          const document = file?.size
            ? await uploadOpsFile(organizationId, file, "boleto")
            : undefined
          await review({
            ...target,
            account: String(data.get("account")),
            payee: String(data.get("payee")),
            document,
            installmentIds: selected.map((x) => x._id),
            agendaOnly: !recordCash,
          })
          saved("Enviada à fila de aprovação.")
          break
        }
        case "pay": {
          if (!history) throw new Error()
          const file = new FormData(event.currentTarget).get("proof") as File | null
          requestId.current ||= crypto.randomUUID()
          const proof = file?.size ? await uploadOpsFile(organizationId, file, "proof") : undefined
          await pay({
            ...target,
            paidOn,
            amountCents: Math.round(Number(amount) * 100),
            proof,
            transactionId: options.find((t) => t._id === txId)?._id,
            recordCash: !history.agendaOnly && !txId,
            requestId: requestId.current,
          })
          saved(
            txId
              ? "Saída conciliada."
              : history.agendaOnly
                ? "Baixa registrada na agenda."
                : "Pagamento registrado no caixa.",
          )
          break
        }
        case "reopen":
          await reopen({
            ...target,
            reason: String(new FormData(event.currentTarget).get("reason")),
          })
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
          <h2 id="bill-dialog-title">
            {dasPeriod
              ? action.kind === "create"
                ? "Registrar guia do DAS"
                : "Editar guia do DAS"
              : titles[action.kind]}
          </h2>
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
              {dasPeriod && (
                <p className="bp-note">
                  Informe o valor da guia da competência {brDate(dasPeriod)} e confira o vencimento.
                  Salvar a guia não movimenta o caixa.
                </p>
              )}
              <label>
                Descrição
                <Input
                  required
                  readOnly={!!dasPeriod || !!confirmDasPeriod}
                  maxLength={140}
                  value={confirmDasPeriod ? dasTitle(confirmDasPeriod) : title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex. Aluguel do depósito"
                />
              </label>
              <div className="bp-pair">
                <label>
                  Tipo de despesa
                  <select
                    disabled={!!dasPeriod || !!confirmDasPeriod}
                    value={confirmDasPeriod ? "tax" : type}
                    onChange={(e) => setType(e.target.value as Payable["type"])}
                  >
                    {Object.entries(billTypes).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {dasPeriod ? "Valor da guia (R$)" : "Valor por conta (R$)"}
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
              <div className={dasPeriod ? undefined : "bp-pair"}>
                <label>
                  Vencimento
                  <Input
                    type="date"
                    min={dasMonth ? dasMonth + "-01" : "2000-01-01"}
                    max={dasMonth ? cycleDay(dasMonth, 31) : "2099-12-31"}
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    required
                  />
                </label>
                {action.kind === "create" && !dasPeriod && (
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
              {candidate && (!legacy?.period || legacy.period === candidate) && (
                <label className="bp-check">
                  <input
                    type="checkbox"
                    checked={!!confirmDasPeriod}
                    onChange={(e) => setConfirmed(e.target.checked ? candidate : null)}
                  />
                  Confirmo o valor integral da guia do DAS de {brDate(candidate)}. Usar esta conta
                  na DRE sem criar outra cobrança.
                </label>
              )}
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
                {row.recognitionOnly && (
                  <p className="bp-note">
                    Fornecedor já pago. Apenas conferir e conciliar, sem novo pagamento.
                  </p>
                )}
                {row.sourceFile && (
                  <OpsFileLink organizationId={organizationId} id={row.sourceFile}>
                    Documento da conta
                  </OpsFileLink>
                )}
                {row.reason && <p>Revisão · {row.reason}</p>}
                {action.kind === "history" &&
                  (!history ? (
                    <p>Consultando…</p>
                  ) : !history.payments.length ? (
                    <p>Sem baixas documentadas nesta conta.</p>
                  ) : (
                    history.payments.map((p) => (
                      <div className="bp-review" key={p._id}>
                        <strong>
                          {brDate(p.date)} · {formatReais(p.amount / 100)}
                        </strong>
                        <span>
                          {p.reversed ? "Reaberto" : p.linked ? "Conciliado" : "Registrado"}
                        </span>
                        <small>
                          {p.account} → {p.payee}
                        </small>
                        {p.proof && (
                          <OpsFileLink organizationId={organizationId} id={p.proof}>
                            Comprovante
                          </OpsFileLink>
                        )}
                      </div>
                    ))
                  ))}
                {action.kind === "reopen" && (
                  <label>
                    Motivo da reabertura
                    <Input name="reason" required minLength={3} maxLength={160} />
                  </label>
                )}
                {action.kind === "pay" && (
                  <>
                    <p>
                      Destino aprovado · {row.account} → {row.payee}
                    </p>
                    <label>
                      Valor pago (R$)
                      <Input
                        type="number"
                        required
                        min="0.01"
                        max={row.amount}
                        readOnly={history?.agendaOnly}
                        step="0.01"
                        value={amount}
                        onChange={(e) => {
                          setAmount(e.target.value)
                          setTx("")
                        }}
                      />
                    </label>
                    <label>
                      Data do pagamento
                      <Input
                        type="date"
                        min="2000-01-01"
                        max={today}
                        required
                        value={paidOn}
                        onChange={(e) => {
                          setPaidOn(e.target.value)
                          setTx("")
                        }}
                      />
                    </label>
                    {history?.agendaOnly ? (
                      <p>Baixa autorizada somente na agenda.</p>
                    ) : (
                      <>
                        <label>
                          Movimento de caixa
                          <select value={txId} onChange={(e) => setTx(e.target.value)}>
                            <option value="">Gerar saída de caixa</option>
                            {options.map((t) => (
                              <option key={t._id} value={t._id}>
                                Conciliar · {t.description} · {formatReais(t.amount)}
                              </option>
                            ))}
                          </select>
                        </label>
                        {bank.status === "CanLoadMore" && (
                          <Button type="button" variant="outline" onClick={() => bank.loadMore(50)}>
                            Buscar mais saídas
                          </Button>
                        )}
                        <p>
                          O vínculo exige uma saída disponível de mesmo dia e valor. A baixa não
                          envia dinheiro.
                        </p>
                      </>
                    )}
                    <label>
                      Comprovante {txId ? "(opcional)" : ""}
                      <input
                        type="file"
                        name="proof"
                        required={!txId}
                        accept=".pdf,.jpg,.jpeg,.png"
                      />
                    </label>
                  </>
                )}
                {action.kind === "review" && (
                  <>
                    <label>
                      Conta de pagamento
                      <Input
                        name="account"
                        defaultValue={row.account}
                        readOnly={row.beneficiary}
                        required
                        maxLength={70}
                      />
                    </label>
                    <label>
                      Favorecido
                      <Input
                        name="payee"
                        defaultValue={row.payee}
                        readOnly={row.beneficiary}
                        required
                        maxLength={96}
                      />
                    </label>
                    {!row.beneficiary && (
                      <label>
                        Boleto ou cobrança (opcional)
                        <input type="file" name="document" accept=".pdf,.jpg,.jpeg,.png" />
                      </label>
                    )}
                    {legacyCard && (
                      <section
                        className="grid gap-2 rounded-lg border p-3"
                        aria-label="Parcelas da fatura"
                      >
                        <strong>Parcelas desta fatura</strong>
                        <p>
                          Marque apenas as compras incluídas nesta fatura. Mude o mês para buscar
                          outras parcelas.
                        </p>
                        <label>
                          Mês da parcela
                          <Input
                            type="month"
                            min="2000-01"
                            max="2099-12"
                            value={creditMonth}
                            onChange={(e) => {
                              if (e.target.value) setCreditMonth(e.target.value)
                            }}
                          />
                        </label>
                        <div className="grid gap-2 max-h-48 overflow-y-auto">
                          {pending.status === "LoadingFirstPage" && <p>Buscando parcelas…</p>}
                          {!pending.results.length && pending.status === "Exhausted" && (
                            <p>Nenhuma parcela pendente no mês.</p>
                          )}
                          {pending.results.map((tx) => (
                            <label key={tx._id} className="bp-check">
                              <input
                                type="checkbox"
                                checked={selected.some((item) => item._id === tx._id)}
                                onChange={(e) =>
                                  setSelected(
                                    e.target.checked
                                      ? [...selected, tx]
                                      : selected.filter((item) => item._id !== tx._id),
                                  )
                                }
                              />
                              <span>
                                {tx.description} · {brDate(tx.date)} · {formatReais(tx.amount)}
                              </span>
                            </label>
                          ))}
                          {pending.status === "CanLoadMore" && (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => pending.loadMore(50)}
                            >
                              Buscar mais parcelas
                            </Button>
                          )}
                        </div>
                        {selected
                          .filter((tx) => !pending.results.some((item) => item._id === tx._id))
                          .map((tx) => (
                            <label key={tx._id} className="bp-check">
                              <input
                                type="checkbox"
                                checked
                                onChange={() =>
                                  setSelected(selected.filter((item) => item._id !== tx._id))
                                }
                              />
                              <span>
                                {tx.description} · {brDate(tx.date)} · {formatReais(tx.amount)}
                              </span>
                            </label>
                          ))}
                        <strong>
                          {selected.length === 1
                            ? "1 parcela selecionada"
                            : `${selected.length} parcelas selecionadas`}{" "}
                          · {formatReais(selectedCents / 100)}
                        </strong>
                        {selected.length > 100 && (
                          <p role="alert" className="bp-error">
                            Selecione no máximo 100 parcelas por fatura.
                          </p>
                        )}
                        {overTotal && (
                          <p role="alert" className="bp-error">
                            A soma das parcelas ultrapassa o valor da fatura.
                          </p>
                        )}
                        {selected.length > 0 && (
                          <p>
                            As parcelas selecionadas serão quitadas sem gerar saídas individuais.
                          </p>
                        )}
                      </section>
                    )}
                    {!row.managed && !row.paidCents && (
                      <label className="bp-check">
                        <input
                          type="checkbox"
                          checked={!recordCash}
                          onChange={(e) => setRecordCash(!e.target.checked)}
                        />
                        Somente agenda. Já contabilizada fora do sistema.
                      </label>
                    )}
                    <p>
                      A aprovação é necessária para registrar pagamentos. Para saídas já lançadas no
                      sistema, vincule o movimento na baixa.
                    </p>
                    {cardCash?.hasPaidCredit && (
                      <p role="alert" className="bp-note">
                        Já há parcelas pagas no mês. Confira se os valores não estão duplicados.
                      </p>
                    )}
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
                    {row.installmentsPaid > 0 &&
                      (row.installmentsPaid === 1
                        ? "A parcela vinculada voltará a ficar pendente. "
                        : `As ${row.installmentsPaid} parcelas vinculadas voltarão a ficar pendentes. `)}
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
            disabled={
              busy ||
              overTotal ||
              selected.length > 100 ||
              (action.kind === "pay" &&
                (!history || (!!txId && !options.some((t) => t._id === txId)))) ||
              (legacyCard && pending.status === "LoadingFirstPage")
            }
          >
            {busy
              ? "Salvando…"
              : dasPeriod && action.kind === "create"
                ? "Registrar guia"
                : actions[action.kind]}
          </Button>
        </footer>
      </form>
    </dialog>
  )
}
