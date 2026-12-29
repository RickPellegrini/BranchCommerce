"use client"

import { useId, useRef, useState } from "react"
import { useMutation, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import { ChevronDown, History, Plus, Trash2 } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Doc } from "@/convex/_generated/dataModel"
import { cycleDay, parseCents } from "@/lib/finance/cards"
import { brDate, stepMonth } from "@/lib/finance/payment-calendar"
import { formatReais } from "./payable-notice"
import { Button } from "./primitives"

type HistoryProps = {
  card: Pick<Doc<"paymentCards">, "_id" | "organizationId" | "alias" | "archived" | "due">
  today: string
}

const money = (cents: number) => formatReais(cents / 100)
const maxPayments = 20
const maxTotal = 99_999_999_999
const notice =
  "Pagamento informado, sem conciliação. Não altera o caixa, a DRE nem as contas a pagar."
const status = (superseded: boolean) =>
  superseded ? "Histórico · confira a fatura cadastrada" : "Paga · informada"

export function CardPaidHistory({ card, today }: HistoryProps) {
  const history = useQuery(api.cards.paidHistory, {
    organizationId: card.organizationId,
    cardId: card._id,
  })
  const [adding, setAdding] = useState(false)
  const [saved, setSaved] = useState("")
  const latest = history?.[0]

  return (
    <details className="cc-panel cc-settings">
      <summary>
        <History size={16} className="shrink-0" />
        <span className="cc-wide">
          <span className="bc-row cc-actions">
            <span>Faturas pagas antes do cadastro</span>
            {latest && (
              <span>
                {brDate(latest.month)} · {money(latest.total)}
                <small className="cc-badge">{status(latest.superseded)}</small>
              </span>
            )}
          </span>
          {latest && <small className="font-normal">{notice}</small>}
        </span>
        <ChevronDown size={16} className="shrink-0" />
      </summary>
      {!latest && <p>{notice}</p>}
      {!history ? (
        <p role="status">Consultando histórico…</p>
      ) : (
        <>
          {!card.archived &&
            (adding ? (
              <HistoryForm
                card={card}
                today={today}
                onClose={(month) => {
                  setSaved(month)
                  setAdding(false)
                }}
              />
            ) : (
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => {
                  setSaved("")
                  setAdding(true)
                }}
              >
                <Plus size={15} /> Informar fatura paga
              </Button>
            ))}
          {saved && (
            <p role="status">
              Fatura de {brDate(saved)} salva no histórico de {card.alias}.
            </p>
          )}
          {!history.length && !adding && <p>Nenhuma fatura informada.</p>}
          {history.map(({ month, payments, total, superseded }) => (
            <div key={month} className="cc-subscription">
              <div className="bc-row bc-between">
                <div>
                  <b>Vencimento em {brDate(month)}</b>
                  <small className="cc-badge">{status(superseded)}</small>
                </div>
                <strong>Total {money(total)}</strong>
              </div>
              {payments.map((amount, i) => (
                <p key={i}>
                  Pagamento informado {i + 1} · {money(amount)}
                </p>
              ))}
            </div>
          ))}
        </>
      )}
    </details>
  )
}

function HistoryForm({
  card,
  today,
  onClose,
}: HistoryProps & { onClose: (month: string) => void }) {
  const record = useMutation(api.cards.recordHistory)
  const [month, setMonth] = useState("")
  const [rows, setRows] = useState([{ id: 1, amount: "" }])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const prefix = useId()
  const nextId = useRef(2)
  const lock = useRef(false)
  const current = today.slice(0, 7)
  const latest = cycleDay(current, card.due) < today ? current : stepMonth(current, -1)
  const payments = rows.map(({ amount }) => {
    try {
      return parseCents(amount)
    } catch {
      return 0
    }
  })
  const total = payments.reduce((sum, cents) => sum + cents, 0)
  const valid = payments.every((cents) => cents > 0) && total <= maxTotal

  return (
    <form
      onChange={() => setError("")}
      onSubmit={async (event) => {
        event.preventDefault()
        if (lock.current || !valid) return
        if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || month > latest) {
          setError("Escolha um mês com vencimento anterior a hoje.")
          return
        }
        lock.current = true
        setBusy(true)
        setError("")
        try {
          await record({ organizationId: card.organizationId, cardId: card._id, month, payments })
          onClose(month)
        } catch (ex) {
          setError(
            ex instanceof ConvexError && typeof ex.data === "string"
              ? ex.data
              : "Não foi possível salvar a fatura. Confira os dados e tente novamente.",
          )
        } finally {
          lock.current = false
          setBusy(false)
        }
      }}
    >
      <fieldset disabled={busy}>
        <p className="cc-wide">
          Informe uma fatura já quitada de {card.alias}, anterior à primeira fatura no sistema.
          Inclua cada pagamento separadamente.
        </p>
        <label>
          Mês de vencimento
          <input
            type="month"
            min="2000-01"
            max={latest}
            placeholder="AAAA-MM"
            value={month}
            required
            onChange={(e) => setMonth(e.target.value)}
          />
        </label>
        {rows.map(({ id, amount }, index) => (
          <div className="bc-field" key={id}>
            <div className="bc-row bc-between">
              <label htmlFor={prefix + id}>Pagamento {index + 1} (R$)</label>
              {rows.length > 1 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={"Remover pagamento " + (index + 1)}
                  onClick={() => {
                    setError("")
                    setRows(rows.filter((row) => row.id !== id))
                  }}
                >
                  <Trash2 size={15} />
                </Button>
              )}
            </div>
            <input
              id={prefix + id}
              inputMode="decimal"
              placeholder="0,00"
              required
              value={amount}
              aria-invalid={!!amount && payments[index] <= 0}
              onChange={(e) =>
                setRows(rows.map((row) => (row.id === id ? { id, amount: e.target.value } : row)))
              }
            />
          </div>
        ))}
        <div className="cc-wide bc-row bc-between">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={rows.length >= maxPayments}
            onClick={() => {
              setError("")
              setRows([...rows, { id: nextId.current++, amount: "" }])
            }}
          >
            <Plus size={15} /> Adicionar pagamento
          </Button>
          <strong aria-live="polite">Total informado · {valid ? money(total) : "—"}</strong>
        </div>
        {rows.some((row, i) => row.amount && payments[i] <= 0) ? (
          <p className="cc-wide" role="alert">
            Informe valores positivos com até duas casas decimais.
          </p>
        ) : total > maxTotal ? (
          <p className="cc-wide" role="alert">
            O total não pode ultrapassar {money(maxTotal)}.
          </p>
        ) : null}
        {error && (
          <p className="cc-wide" role="alert">
            {error}
          </p>
        )}
        <div className="cc-wide bc-row">
          <Button type="submit" size="sm" disabled={!valid || !month}>
            {busy ? "Salvando…" : "Salvar no histórico"}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => onClose("")}>
            Cancelar
          </Button>
        </div>
      </fieldset>
    </form>
  )
}
