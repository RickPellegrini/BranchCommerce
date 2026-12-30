"use client"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { useMutation, usePaginatedQuery, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { ConvexError } from "convex/values"
import {
  CalendarDays,
  ChevronLeft,
  CalendarClock,
  CircleCheck,
  Wallet,
  Paperclip,
  RotateCcw,
  History,
  Settings2,
  FileUp,
  Clock3,
  ShoppingBag,
  ChevronDown,
  CreditCard,
  ReceiptText,
  FilePlus2,
  ChevronRight,
  Banknote,
  Repeat2,
} from "lucide-react"
import Link from "next/link"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  parseCents,
  cycleDay,
  firstDue,
  divideCents,
  readStatement,
  statementDate,
  matchKey,
} from "@/lib/finance/cards"
import { brDate } from "@/lib/finance/payment-calendar"
import { reconciliationSummary } from "@/lib/finance/statement-reconciliation"
import { formatReais, useBusinessDay } from "./payable-notice"
import { Button } from "./primitives"
import { uploadOpsFile, OpsFileLink } from "./ops-files"
import { CardPaidHistory } from "./card-paid-history"
import { Reimbursements } from "./reimbursements"
import "./cards.css"

type Overview = FunctionReturnType<typeof api.cards.overview>
type Card = Overview["cards"][number]
type MonthView = FunctionReturnType<typeof api.cards.timeline>[number]
type Cycle = FunctionReturnType<typeof api.cards.cycles>[number]
type Org = Id<"organizations">
const money = (c: number) => formatReais(c / 100)
const str = (d: FormData, n: string) => String(d.get(n) ?? "").trim()
const accept = ".pdf,.jpg,.jpeg,.png,.webp"
const status = {
  draft: "Aberta",
  paid: "Paga",
  partial: "Parcial",
  open: "Em aprovação",
  approved: "Aprovada",
  returned: "Devolvida",
  rejected: "Recusada",
  closed: "Encerrada",
}
const reconciliationClosed = (cycle: Cycle) =>
  !!cycle.claimedOn || !!cycle.paidCents || cycle.status === "approved" || cycle.status === "paid"
const errorText = (e: unknown) =>
  e instanceof ConvexError && typeof e.data === "string"
    ? e.data
    : e instanceof Error && !e.message.includes("[CONVEX")
      ? e.message
      : "Confira os campos e tente novamente."

// Only remember navigation in this tab. Finance data always comes from Convex.
function linkedInvoice() {
  if (typeof window === "undefined") return
  const search = new URLSearchParams(window.location.hash.slice(1))
  const card = search.get("card"),
    month = search.get("month")
  if (card && month && /^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return { card, month }
}

function useTabSelection(key: string, fallback = "", month = false, initial?: string) {
  const [value, setValue] = useState(() => {
    if (initial) return initial
    try {
      const saved = sessionStorage.getItem(key)
      if (saved && (!month || /^20\d{2}-(0[1-9]|1[0-2])$/.test(saved))) return saved
    } catch {}
    return fallback
  })
  return [
    value,
    (next: string) => {
      setValue(next)
      try {
        sessionStorage.setItem(key, next)
      } catch {}
    },
  ] as const
}

function Entry({
  action,
  run,
  children,
}: {
  action: string
  run: (data: FormData, id: string) => Promise<string | void>
  children?: ReactNode
}) {
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("")
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    if (!dirty && !busy) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty, busy])
  const token = useRef(""),
    lock = useRef(false)
  return (
    <form
      onChange={() => {
        setDirty(true)
        token.current = ""
        setMessage("")
        setError("")
      }}
      onSubmit={async (e) => {
        e.preventDefault()
        if (lock.current) return
        lock.current = true
        const data = new FormData(e.currentTarget)
        setBusy(true)
        setMessage("")
        setError("")
        try {
          token.current ||= crypto.randomUUID()
          const result = await run(data, token.current)
          setDirty(false)
          setMessage(result || "Salvo.")
          token.current = ""
        } catch (ex) {
          setError(errorText(ex))
        } finally {
          lock.current = false
          setBusy(false)
        }
      }}
    >
      <fieldset disabled={busy}>
        {children}
        <Button size="sm" type="submit">
          {busy ? "Salvando…" : action}
        </Button>
      </fieldset>
      {error && (
        <p className="bc-alert" role="alert">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </form>
  )
}

export function CardsWorkspace({
  organizationId,
  section,
}: {
  organizationId: Org
  section: "cards" | "reimbursements"
}) {
  const data = useQuery(api.cards.overview, { organizationId })
  const viewKey = "bc:cards:" + organizationId + ":" + section
  const [requested] = useState(() => (section === "cards" ? linkedInvoice() : undefined))
  const [invoiceMode, setInvoiceMode] = useState(false)
  const [selected, select] = useTabSelection(viewKey, "", false, requested?.card),
    [adding, setAdding] = useState(false)
  if (!data) return <p role="status">Consultando cartões…</p>
  const mine = section === "reimbursements"
  const cards = data.cards.filter((c) => !mine || (c.mine && c.payer === "holder"))
  const card = cards.find((c) => c._id === selected) ?? cards.find((c) => !c.archived) ?? cards[0]
  const finance = !mine && data.finance
  return (
    <section className="bc-cards bc-stack" key={organizationId}>
      <header className="bc-row bc-between">
        <div>
          <h1>{mine ? "Meus reembolsos" : "Cartões e faturas"}</h1>
          {mine && (
            <p className="bc-subtle">Registre somente as despesas da empresa que você pagou.</p>
          )}
        </div>
        {finance && (
          <Button variant="outline" size="sm" onClick={() => setAdding(!adding)}>
            <CreditCard size={16} />
            {adding ? "Cancelar" : "Cadastrar cartão"}
          </Button>
        )}
      </header>
      {finance && adding && (
        <CardForm
          organizationId={organizationId}
          members={data.members}
          onSave={(id) => {
            select(id)
            setAdding(false)
          }}
        />
      )}
      {mine && !!card && (
        <div className="cc-strip" role="group" aria-label="Tipo de reembolso">
          <button type="button" aria-pressed={!invoiceMode} onClick={() => setInvoiceMode(false)}>
            <ReceiptText size={17} />
            Despesa avulsa
          </button>
          <button type="button" aria-pressed={invoiceMode} onClick={() => setInvoiceMode(true)}>
            <CreditCard size={17} />
            Fatura pessoal
          </button>
        </div>
      )}
      {mine && (!invoiceMode || !card) ? (
        <Reimbursements key={organizationId} organizationId={organizationId} />
      ) : !card ? (
        <p className="cc-panel">
          Nenhum cartão disponível. Cadastre o primeiro cartão para começar.
        </p>
      ) : (
        <>
          {cards.length > 1 && (
            <nav className="cc-strip cc-picker" aria-label="Escolher cartão">
              {cards.map((c) => (
                <button
                  type="button"
                  key={c._id}
                  aria-pressed={card._id === c._id}
                  onClick={() => select(c._id)}
                >
                  <CreditCard size={18} />
                  <b>
                    {c.alias} {c.lastFour ? "·· " + c.lastFour : ""}
                  </b>
                  <small>
                    {c.archived
                      ? "Arquivado"
                      : c.payer === "holder"
                        ? "Reembolso"
                        : "Pago pela empresa"}
                  </small>
                </button>
              ))}
            </nav>
          )}
          <Panel
            selectionKey={viewKey}
            viewKey={viewKey + ":" + card._id}
            key={card._id}
            card={card}
            finance={finance}
            members={data.members}
          />
        </>
      )}
    </section>
  )
}
function CardForm({
  organizationId,
  members,
  card,
  onSave,
}: {
  organizationId: Org
  members: Overview["members"]
  card?: Card
  onSave?: (id: string) => void
}) {
  const save = useMutation(api.cards.save)
  const mode =
    card?.ownership === "personal"
      ? card.mixed
        ? "mixed"
        : card.payer === "holder"
          ? "holder"
          : "direct"
      : "business"
  return (
    <div className="cc-panel">
      <p>
        Informe somente os quatro últimos dígitos. Nunca inclua senha, número completo ou código de
        segurança.
      </p>
      <Entry
        action="Salvar cartão"
        run={async (d) => {
          const m = card ? mode : str(d, "mode")
          const id = await save({
            organizationId,
            id: card?._id,
            updatedAt: card?.updatedAt,
            alias: str(d, "alias"),
            memberId: card?.memberId ?? (str(d, "holder") as Id<"organizationMembers">),
            ownership: m === "business" ? "business" : "personal",
            mixed: m === "mixed",
            payer: m === "holder" || m === "mixed" ? "holder" : "company",
            closes: Number(str(d, "closes")),
            due: Number(str(d, "due")),
            account: str(d, "account"),
            lastFour: str(d, "last") || undefined,
            budgetCents: str(d, "budget") ? parseCents(str(d, "budget")) : undefined,
          })
          onSave?.(id)
        }}
      >
        <label>
          Apelido
          <input
            name="alias"
            required
            maxLength={55}
            defaultValue={card?.alias}
            placeholder="Ex. Compras Itaú"
          />
        </label>
        <label>
          Titular
          <select disabled={!!card} name="holder" defaultValue={card?.memberId ?? ""} required>
            <option value="">Selecione…</option>
            {members.map((m) => (
              <option key={m._id} value={m._id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Uso e pagamento
          <select name="mode" disabled={!!card} defaultValue={mode}>
            <option value="business">Empresarial</option>
            <option value="direct">Pessoal exclusivo · empresa paga</option>
            <option value="holder">Pessoal exclusivo · reembolso</option>
            <option value="mixed">Pessoal misto · reembolso</option>
          </select>
        </label>
        <label>
          Conta da empresa
          <input
            name="account"
            maxLength={70}
            required
            defaultValue={card?.account}
            placeholder="Ex. Conta corrente"
          />
        </label>
        <label>
          Dia de fechamento
          <input
            name="closes"
            type="number"
            min="1"
            max="31"
            required
            defaultValue={card?.closes}
          />
        </label>
        <label>
          Dia de vencimento
          <input name="due" type="number" min="1" max="31" required defaultValue={card?.due} />
        </label>
        <label>
          Últimos quatro (opcional)
          <input
            name="last"
            inputMode="numeric"
            maxLength={4}
            pattern="[0-9]{4}"
            defaultValue={card?.lastFour}
          />
        </label>
        <label>
          Limite empresarial (R$)
          <input
            name="budget"
            inputMode="decimal"
            placeholder="Opcional"
            defaultValue={card?.budgetCents != null ? card.budgetCents / 100 : ""}
          />
        </label>
      </Entry>
    </div>
  )
}

const monthName = new Intl.DateTimeFormat("pt-BR", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
})

function CardSummary({
  card,
  view,
  loading,
  today,
}: {
  card: Card
  view?: MonthView
  loading: boolean
  today: string
}) {
  const days = view ? Math.round((Date.parse(view.dueDate) - Date.parse(today)) / 86400000) : 0
  const paid = view?.cycle?.status === "paid"
  const settled = paid || !view || view.total <= 0
  const forecast = (view?.total ?? 0) - (view?.cycle?.total ?? 0)
  const dueText = paid
    ? "Paga"
    : settled
      ? "Sem saldo a pagar"
      : days < 0
        ? "Vencida"
        : days === 0
          ? "Vence hoje"
          : days === 1
            ? "Vence amanhã"
            : "Vence em " + days + " dias"
  return (
    <div className="cc-hero" role="region" aria-label="Resumo da fatura">
      <div className="cc-face">
        <div>
          <CreditCard size={21} />
          <strong>{card.alias}</strong>
        </div>
        <b>
          {card.lastFour
            ? "••••  " + card.lastFour
            : card.ownership === "business"
              ? "Empresarial"
              : "Pessoal"}
        </b>
        <span>
          {card.archived
            ? "Arquivado"
            : card.payer === "holder"
              ? "Reembolso"
              : "Pago pela empresa"}{" "}
          · Fecha dia {card.closes}
        </span>
      </div>
      <div className="cc-balance" aria-live="polite">
        <div>
          <ReceiptText size={16} />
          {view ? "Fatura de " + monthName.format(new Date(view.dueDate)) : "Fatura"}
        </div>
        <strong>{view ? money(view.total) : "—"}</strong>
        <span className={forecast ? "cc-estimate" : ""}>
          {forecast
            ? "Inclui " + money(forecast) + " em assinaturas previstas"
            : view?.cycle
              ? status[view.cycle.status]
              : loading
                ? "Carregando…"
                : "Sem lançamentos neste período"}
        </span>
      </div>
      <div
        className="cc-deadline"
        data-state={settled ? "settled" : days < 0 ? "late" : days <= 7 ? "soon" : "open"}
      >
        <div>
          <CalendarDays size={17} />
          Vencimento
        </div>
        <strong>{view ? brDate(view.dueDate) : "Dia " + card.due}</strong>
        {view && (
          <span>
            {paid ? <CircleCheck size={13} /> : <CalendarClock size={13} />}
            {dueText}
          </span>
        )}
      </div>
    </div>
  )
}

function Panel({
  selectionKey,
  viewKey,
  card,
  finance,
  members,
}: {
  card: Card
  finance: boolean
  viewKey: string
  selectionKey: string
  members: Overview["members"]
}) {
  const today = useBusinessDay()
  const [initialMonth] = useState(() => {
    const link = linkedInvoice()
    return finance && link?.card === card._id ? link.month : undefined
  })
  useEffect(() => {
    // Consume the link only after resolving an authorized card. Reload follows later selections.
    if (!initialMonth) return
    try {
      sessionStorage.setItem(selectionKey, card._id)
      sessionStorage.setItem(viewKey + ":from", initialMonth)
      sessionStorage.setItem(viewKey + ":month", initialMonth)
    } catch {}
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search,
    )
  }, [initialMonth, selectionKey, card._id, viewKey])
  const [from, setFrom] = useTabSelection(viewKey + ":from", today.slice(0, 7), true, initialMonth),
    [month, setMonth] = useTabSelection(viewKey + ":month", "", true, initialMonth),
    [receipt, setReceipt] = useState(""),
    [entry, setEntry] = useState<"purchase" | "subscription" | null>(null),
    [initial, setInitial] = useState<CardEntryProps["initial"]>({}),
    [csv, setCsv] = useState(false)
  const organizationId = card.organizationId
  const archive = useMutation(api.cards.archive)
  const timeline = useQuery(api.cards.timeline, { organizationId, cardId: card._id, from })
  const cycles = timeline?.flatMap((t) => (t.cycle ? [t.cycle] : []))
  const cycle = timeline?.find((c) => c.month === month) ?? timeline?.[0]
  const activeIndex = cycle && timeline ? timeline.indexOf(cycle) : -1
  const strip = useRef<HTMLElement>(null)
  useEffect(() => {
    const nav = strip.current
    const button = nav?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
    if (nav && button && nav.scrollWidth > nav.clientWidth) {
      const edge = nav.getBoundingClientRect(),
        selected = button.getBoundingClientRect()
      if (selected.left < edge.left || selected.right > edge.right)
        nav.scrollLeft += selected.left - edge.left - (nav.clientWidth - selected.width) / 2
    }
  }, [cycle?.month])
  const canAdd = !card.archived && (finance || card.mine)
  function changeEntry(next: typeof entry, form?: HTMLFormElement | null) {
    if (next === entry) return
    if (next) setReceipt("")
    const input = form && new FormData(form)
    const single = input && Number(input.get("installments") ?? 1) === 1
    // Share the basic fields only. Installments, receipts and stock flags belong to purchases.
    setInitial(
      input
        ? {
            title: str(input, "title"),
            date: str(input, "date"),
            amount: single ? str(input, "amount") : "",
            firstDate: single ? str(input, "firstDate") : undefined,
          }
        : {},
    )
    setEntry(next)
  }
  const editor = {
    card,
    today,
    initial,
    show(m: string) {
      setMonth(m)
      if (m < from || (cycles && cycles.length >= 72 && m > cycles[70].month)) setFrom(m)
      setReceipt(
        (entry === "purchase" ? "Compra salva" : "Assinatura registrada") +
          " em " +
          card.alias +
          " · Fatura de " +
          m.slice(5) +
          "/" +
          m.slice(0, 4) +
          ".",
      )
      changeEntry(null)
    },
    controls: (
      <div className="cc-wide bc-row bc-between">
        <div className="cc-entry-mode" role="group" aria-label="Tipo de lançamento">
          <Button
            type="button"
            size="sm"
            variant={entry === "purchase" ? "default" : "ghost"}
            aria-pressed={entry === "purchase"}
            onClick={(e) => changeEntry("purchase", e.currentTarget.form)}
          >
            <FilePlus2 size={15} /> Compra
          </Button>
          <Button
            type="button"
            size="sm"
            variant={entry === "subscription" ? "default" : "ghost"}
            aria-pressed={entry === "subscription"}
            onClick={(e) => changeEntry("subscription", e.currentTarget.form)}
          >
            <Repeat2 size={15} /> Assinatura
          </Button>
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={() => changeEntry(null)}>
          Cancelar
        </Button>
      </div>
    ),
  }
  return (
    <>
      <CardSummary card={card} view={cycle} loading={!timeline} today={today} />
      {canAdd && !entry && (
        <div className="bc-row cc-actions">
          <Button size="sm" onClick={() => changeEntry("purchase")}>
            <FilePlus2 size={15} /> Registrar compra
          </Button>
          <Button size="sm" variant="outline" onClick={() => changeEntry("subscription")}>
            <Repeat2 size={15} /> Assinatura
          </Button>
          {(!card.mixed || card.mine) && (
            <Button size="sm" variant="ghost" aria-expanded={csv} onClick={() => setCsv(!csv)}>
              <FileUp size={15} />
              {csv ? "Fechar extrato" : "Importar CSV"}
            </Button>
          )}
        </div>
      )}
      {canAdd && entry === "purchase" && <Purchase {...editor} finance={finance} />}
      {canAdd && entry === "subscription" && <SubscriptionForm {...editor} />}
      {receipt && (
        <p role="status" className="cc-preview">
          {receipt}
        </p>
      )}

      {canAdd && csv && (!card.mixed || card.mine) && cycles && (
        <Statement
          key={card._id}
          card={card}
          finance={finance}
          from={from}
          initialMonth={cycle?.month ?? from}
          cycles={cycles}
          show={(m) => setMonth(m)}
        />
      )}
      <div className="bc-row bc-between cc-months">
        <h3 className="cc-title">
          <CalendarDays size={18} />
          Faturas por mês
        </h3>
        <div className="bc-row cc-browse">
          <label>
            A partir de
            <input
              type="month"
              min="2000-01"
              max="2099-12"
              value={from}
              onChange={(e) => {
                if (e.target.value && e.target.validity.valid) {
                  setFrom(e.target.value)
                  setMonth("")
                }
              }}
            />
          </label>
          {!!timeline?.length && (
            <div className="cc-steps">
              <Button
                size="sm"
                variant="outline"
                aria-label="Fatura anterior"
                title="Fatura anterior"
                disabled={activeIndex <= 0}
                onClick={() => setMonth(timeline[activeIndex - 1].month)}
              >
                <ChevronLeft size={16} />
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label="Próxima fatura"
                title="Próxima fatura"
                disabled={activeIndex < 0 || activeIndex === timeline.length - 1}
                onClick={() => setMonth(timeline[activeIndex + 1].month)}
              >
                <ChevronRight size={16} />
              </Button>
            </div>
          )}
        </div>
      </div>
      {!timeline ? (
        <p>Consultando…</p>
      ) : !cycle ? (
        <p className="cc-panel">
          Nenhuma fatura neste período. Para consultar meses anteriores, altere o mês inicial.
        </p>
      ) : (
        <>
          {timeline.some((t) => t.forecastIncomplete) && (
            <p role="alert">
              Previsão parcial. Consulte um período menor ou confira os lançamentos.
            </p>
          )}
          <nav ref={strip} className="cc-strip cc-invoices" aria-label="Escolher fatura">
            {timeline.map((c) => (
              <button
                type="button"
                key={c.month}
                aria-pressed={cycle.month === c.month}
                data-kind={
                  c.cycle?.status === "paid"
                    ? "paid"
                    : c.total > 0 && c.dueDate < today
                      ? "late"
                      : c.forecasts.length
                        ? "forecast"
                        : "active"
                }
                onClick={() => setMonth(c.month)}
              >
                {c.cycle?.status === "paid" ? (
                  <CircleCheck size={16} />
                ) : c.forecasts.length ? (
                  <Clock3 size={16} />
                ) : (
                  <ReceiptText size={16} />
                )}
                <b>{brDate(c.dueDate)}</b>
                <small>
                  {c.cycle?.status !== "paid" && c.total > 0 && c.dueDate < today
                    ? "Vencida"
                    : c.total < 0
                      ? "Crédito"
                      : c.forecasts.length || !c.cycle
                        ? "Prevista"
                        : status[c.cycle.status]}{" "}
                  · <strong>{money(c.total)}</strong>
                </small>
              </button>
            ))}
          </nav>
          {cycle.cycle ? (
            <Invoice
              key={cycle.cycle._id}
              card={card}
              cycle={cycle.cycle}
              today={today}
              finance={finance}
              forecasts={cycle.forecasts}
            />
          ) : (
            <article className="cc-panel">
              <h3>Assinaturas previstas</h3>
              <ForecastRows forecasts={cycle.forecasts} />
              {finance && card.payer === "company" && (
                <Link
                  className="bc-row cc-payables"
                  href={"/financeiro?tab=payables&month=" + cycle.month}
                >
                  <Banknote size={16} /> Conferir em Contas a pagar <ChevronRight size={14} />
                </Link>
              )}
            </article>
          )}
        </>
      )}
      {finance && card.ownership === "business" && card.payer === "company" && (
        <CardPaidHistory key={card._id} card={card} today={today} />
      )}
      {canAdd && <Subscriptions card={card} />}
      <details className="cc-panel cc-settings">
        <summary>
          <Settings2 size={16} /> Dados do cartão <ChevronDown size={16} />
        </summary>
        <div>
          <b>
            {card.holderName} ·{" "}
            {card.ownership === "personal"
              ? card.mixed
                ? "Pessoal misto"
                : "Pessoal exclusivo"
              : "Empresarial"}
          </b>
          <p>
            Fecha no dia {card.closes} · vence no dia {card.due}
            {card.budgetCents != null ? " · Limite empresarial " + money(card.budgetCents) : ""}
          </p>
        </div>
        {finance && (
          <details>
            <summary>Editar dados e arquivar</summary>
            <CardForm organizationId={organizationId} members={members} card={card} />
            <Entry
              action={card.archived ? "Reativar cartão" : "Arquivar cartão"}
              run={async () => {
                await archive({
                  organizationId,
                  cardId: card._id,
                  archived: !card.archived,
                  updatedAt: card.updatedAt,
                })
              }}
            >
              <p>O arquivamento mantém faturas e pagamentos anteriores.</p>
            </Entry>
          </details>
        )}
      </details>
    </>
  )
}

type CardEntryProps = {
  card: Card
  today: string
  initial: { title?: string; amount?: string; date?: string; firstDate?: string }
  controls: ReactNode
  show: (month: string) => void
}

function nextBill(today: string, due: number) {
  const month = today.slice(0, 7)
  return cycleDay(month, due, cycleDay(month, due) < today ? 1 : 0)
}
function Purchase({
  card,
  today,
  initial,
  finance,
  show,
  controls,
}: CardEntryProps & { finance: boolean }) {
  const add = useMutation(api.cards.add)
  const organizationId = card.organizationId
  const [amount, setAmount] = useState(initial.amount ?? ""),
    [fees, setFees] = useState("0"),
    [date, setDate] = useState(initial.date || today),
    [count, setCount] = useState(1),
    [paid, setPaid] = useState(0),
    [override, setOverride] = useState(initial.firstDate ?? ""),
    [link, setLink] = useState(false)
  const [ids, setIds] = useState<Id<"transactions">[]>([])
  const pending = usePaginatedQuery(
    api.finance.listWorkspaceTransactions,
    finance && link
      ? { organizationId, startDate: "2000-01-01", endDate: "2099-12-31", pendingCreditOnly: true }
      : "skip",
    { initialNumItems: 50 },
  )
  let preview = "",
    first = ""
  try {
    const start = firstDue(date, card.closes, card.due)
    first = override || (paid > 0 ? nextBill(today, card.due) : start)
    const parts = divideCents(parseCents(amount), count),
      charges = divideCents(parseCents(fees || "0"), count)
    const active = parts.map((a, i) => a + charges[i]).slice(paid)
    if (active.length)
      preview =
        "Parcelas em aberto · " +
        active.map(money).join(" + ") +
        " = " +
        money(active.reduce((n, i) => n + i, 0))
  } catch {}
  return (
    <div className="cc-panel">
      <Entry
        action="Confirmar compra"
        run={async (d, requestId) => {
          if (link && ids.length !== count - paid)
            throw Error("Vincule uma parcela por vencimento.")
          const file = d.get("doc") as File
          const fileId = file?.size
            ? await uploadOpsFile(organizationId, file, "invoice")
            : undefined
          await add({
            organizationId,
            cardId: card._id,
            requestId,
            title: str(d, "title"),
            date,
            amountCents: parseCents(amount),
            installments: count,
            interest: parseCents(fees || "0"),
            firstDate: paid > 0 ? first : override || undefined,
            alreadyPaid: paid,
            stock: d.has("stock"),
            fileId,
            legacyIds: link ? ids : undefined,
          })
          show(first.slice(0, 7))
        }}
      >
        {controls}
        <div className="cc-wide">
          <h3>Registrar compra no cartão</h3>
          <p>
            Para compras de fornecedor já lançadas, confira a fatura antes de incluir novamente.
            Este lançamento não movimenta o estoque.
          </p>
        </div>
        <label>
          Fornecedor ou descrição
          <input name="title" defaultValue={initial.title} required maxLength={120} />
        </label>
        <label>
          Data da compra
          <input
            name="date"
            type="date"
            min="2000-01-01"
            max={today}
            required
            value={date}
            onChange={(e) => {
              setDate(e.target.value)
              setOverride("")
            }}
          />
        </label>
        <label>
          Principal (R$)
          <input
            name="amount"
            inputMode="decimal"
            placeholder="0,00"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          Juros totais (R$)
          <input inputMode="decimal" value={fees} onChange={(e) => setFees(e.target.value)} />
        </label>
        <label>
          Parcelas
          <input
            name="installments"
            type="number"
            required
            min={1}
            max={60}
            value={count || ""}
            onChange={(e) => setCount(Number(e.target.value))}
          />
        </label>
        <label>
          Já pagas
          <input
            type="number"
            min="0"
            max={count - 1}
            required
            value={paid}
            onChange={(e) => setPaid(Number(e.target.value))}
          />
        </label>
        <label>
          1º vencimento pendente
          <input
            name="firstDate"
            type="date"
            min={date}
            max="2099-12-31"
            required
            value={first}
            onChange={(e) => setOverride(e.target.value)}
          />
        </label>
        {paid > 0 && first && (
          <p className="cc-wide">
            A parcela {paid + 1}/{count} entra na fatura de {brDate(first)}. Confira a data da
            compra e altere o primeiro vencimento se necessário.
          </p>
        )}
        <label>
          Nota (opcional)
          <input type="file" accept={accept} name="doc" />
        </label>
        <label>
          <input type="checkbox" name="stock" />
          Mercadoria para revenda
        </label>
        {finance && card.payer === "company" && (
          <label>
            <input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} />
            Vincular parcelas pendentes
          </label>
        )}
        {link && (
          <div className="cc-wide">
            <p>
              Selecione as parcelas pendentes em ordem de vencimento · {ids.length} de{" "}
              {count - paid}
            </p>
            {pending.results.map((t) => (
              <label key={t._id}>
                <input
                  type="checkbox"
                  checked={ids.includes(t._id)}
                  onChange={(e) =>
                    setIds(e.target.checked ? [...ids, t._id] : ids.filter((i) => i !== t._id))
                  }
                />
                {brDate(t.date)} · {t.description} · {formatReais(t.amount)}
              </label>
            ))}
            {pending.status === "CanLoadMore" && (
              <Button type="button" variant="outline" onClick={() => pending.loadMore(50)}>
                Carregar parcelas
              </Button>
            )}
          </div>
        )}
        <p className="cc-wide">
          {preview || "Informe o valor e confira o primeiro vencimento previsto."}
        </p>
      </Entry>
    </div>
  )
}

function nextCharge(date: string) {
  return cycleDay(date.slice(0, 7), Number(date.slice(8)), 1)
}

function SubscriptionForm({ card, today, initial, show, controls }: CardEntryProps) {
  const subscribe = useMutation(api.cards.subscribe)
  const [date, setDate] = useState(initial.date || today)

  const [amount, setAmount] = useState(initial.amount ?? "")
  // Em meses curtos, até uma assinatura do dia 31 pode já ter renovado hoje.
  const month = today.slice(0, 7)
  const previous = cycleDay(month, Math.min(31, Number(today.slice(8)) + 1), -1)
  const earliest = nextCharge(previous) > today ? previous : month + "-01"
  const validDate = date >= earliest && date <= today
  const firstDate = validDate ? firstDue(date, card.closes, card.due) : ""
  const nextDate = validDate ? nextCharge(date) : ""
  const validDue = validDate && firstDate >= date && firstDate < "2099-12-01"
  let amountCents = 0
  try {
    amountCents = parseCents(amount)
  } catch {
    // O usuário ainda está digitando o valor.
  }
  return (
    <div className="cc-panel">
      <Entry
        action="Registrar assinatura"
        run={async (d, requestId) => {
          const title = str(d, "title")
          if (!title) throw Error("Informe o nome da assinatura.")
          if (amountCents <= 0) throw Error("Informe um valor mensal maior que zero.")
          if (!validDue) throw Error("Confira a data da cobrança.")
          await subscribe({
            organizationId: card.organizationId,
            cardId: card._id,
            requestId,
            title,
            date,
            firstDate,
            amountCents,
          })
          show(firstDate.slice(0, 7))
        }}
      >
        {controls}
        <div className="cc-wide">
          <h3>Assinatura mensal</h3>
          <p>
            A Branch registra esta cobrança agora e repete o lançamento todo mês até você desativar
            a cobrança contínua. O pagamento é feito fora da Branch.
          </p>
        </div>
        <label>
          Nome da assinatura
          <input name="title" defaultValue={initial.title} required maxLength={120} />
        </label>
        <label>
          Valor mensal (R$)
          <input
            name="amount"
            inputMode="decimal"
            required
            placeholder="0,00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          Primeira cobrança
          <input
            type="date"
            name="date"
            min={earliest}
            max={today}
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <div className="cc-wide cc-preview" aria-live="polite">
          <Repeat2 size={17} aria-hidden="true" />
          <div>
            {validDue ? (
              <>
                <strong>
                  {amountCents > 0 ? money(amountCents) + " por mês" : "Cobrança mensal"}
                </strong>
                <span>Próxima cobrança em {brDate(nextDate)}</span>
              </>
            ) : (
              <span>
                {validDate
                  ? "Confira a data da cobrança."
                  : `Informe uma cobrança entre ${brDate(earliest)} e ${brDate(today)}.`}
              </span>
            )}
          </div>
        </div>
      </Entry>
    </div>
  )
}

function Subscriptions({ card }: { card: Card }) {
  const scope = { organizationId: card.organizationId, cardId: card._id }
  const subscriptions = useQuery(api.cards.subscriptions, scope)
  const cancel = useMutation(api.cards.cancelSubscription)
  const [ending, setEnding] = useState<Id<"cardSubscriptions"> | null>(null)
  const [notice, setNotice] = useState("")
  if (!subscriptions?.length && !notice) return null
  const confirming = subscriptions?.some((item) => item._id === ending)
  return (
    <section className="cc-panel" aria-label="Assinaturas do cartão">
      {!!subscriptions?.length && (
        <h3 className="cc-title">
          <Repeat2 size={18} />
          Assinaturas ativas
        </h3>
      )}
      {notice && <p role="status">{notice}</p>}
      {subscriptions?.map((item) => (
        <div className="cc-subscription" key={item._id}>
          <div className="bc-row bc-between">
            <div>
              <strong>{item.title}</strong>
              <p>Próxima cobrança em {brDate(item.nextDate)}</p>
              {item.issue && <p role="alert">Lançamento bloqueado. {item.issue}</p>}
            </div>
            <div className="bc-row">
              <strong>{money(item.amountCents)} / mês</strong>
              <label className="cc-continuous">
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={"Cobrança contínua de " + item.title}
                  checked={ending !== item._id}
                  disabled={confirming}
                  onChange={() => {
                    setNotice("")
                    setEnding(item._id)
                  }}
                />
                Cobrança contínua
              </label>
            </div>
          </div>
          {ending === item._id && (
            <Entry
              action="Desativar cobrança contínua"
              run={async () => {
                await cancel({ ...scope, id: item._id })
                setEnding(null)
                setNotice(
                  "Lançamentos futuros de " +
                    item.title +
                    " encerrados. Faturas anteriores preservadas.",
                )
              }}
            >
              <p className="cc-wide">
                Encerrar os próximos lançamentos de {item.title}? As cobranças já lançadas
                permanecem na fatura. Para cancelar o serviço, fale com o fornecedor.
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => setEnding(null)}>
                Manter cobrança contínua
              </Button>
            </Entry>
          )}
        </div>
      ))}
    </section>
  )
}

function ForecastRows({ forecasts }: { forecasts: MonthView["forecasts"] }) {
  if (!forecasts.length) return null
  return (
    <div className="cc-future">
      {forecasts.map((f) => (
        <div key={f.id}>
          <Repeat2 size={16} />
          <b>{f.title}</b>
          <span>Prevista em {brDate(f.date)}</span>
          <strong>{money(f.amount)}</strong>
        </div>
      ))}
      <p>
        O total previsto inclui estas assinaturas. Elas entram no valor a pagar na data de cada
        cobrança.
      </p>
    </div>
  )
}
function Invoice({
  forecasts,
  card,
  cycle,
  today,
  finance,
}: {
  card: Card
  cycle: Cycle
  forecasts: MonthView["forecasts"]
  today: string
  finance: boolean
}) {
  const organizationId = card.organizationId
  const target = { organizationId, cycleId: cycle._id }
  const info = useQuery(api.cards.detail, target)
  const reschedule = useMutation(api.cards.reschedule)
  const [editing, setEditing] = useState<Id<"cardLines"> | null>(null)
  const [notice, setNotice] = useState("")
  const line = info?.lines.find((l) => l._id === editing && l.canReschedule)
  const canEdit = finance && !card.archived && card.payer === "company" && cycle.status === "draft"
  const claim = useMutation(api.cards.claim),
    statement = useMutation(api.cards.statement),
    credit = useMutation(api.cards.credit),
    undo = useMutation(api.cards.undoImport)
  const personal = card.payer === "holder"
  if (!info) return <p>Consultando lançamentos…</p>
  const review =
    personal &&
    card.mine &&
    cycle.total > 0 &&
    ["draft", "returned", "rejected"].includes(cycle.status)
  const closed = cycleDay(cycle.month, card.closes, card.due <= card.closes ? -1 : 0) < today
  const creditable = info.lines.filter((l) => l.amount > (l.credited ?? 0))
  const checked = reconciliationSummary(info.lines, info.imports, cycle.total, info.truncated)
  return (
    <article className="cc-panel">
      <div className="cc-print">
        <h3>
          {cycle.claimedOn
            ? "Solicitação de reembolso nº " + cycle._id.slice(-8)
            : card.alias + " · " + brDate(cycle.dueDate)}
        </h3>
        {cycle.claimedOn && (
          <p>
            {card.holderName} · Vencimento em {brDate(cycle.dueDate)}
          </p>
        )}
        {closed && cycle.status === "draft" && <p>Fatura fechada para conferência.</p>}
        {cycle.claimedOn && (
          <p>
            Pagamento do titular em {brDate(cycle.claimedOn)} · {cycle.reason} · Documento interno
            de controle
          </p>
        )}
        {cycle.reasonForReturn && <p className="bc-alert">{cycle.reasonForReturn}</p>}
        <div className="cc-totals">
          <span>
            <ReceiptText size={15} /> Já lançado<strong>{money(cycle.total)}</strong>
          </span>
          <span>
            <CircleCheck size={15} /> Pago pela empresa<strong>{money(cycle.paidCents)}</strong>
          </span>
          <span>
            <Wallet size={15} />
            {cycle.total < 0 ? "Crédito" : "Em aberto"}
            <strong>{money(Math.abs(cycle.total - cycle.paidCents))}</strong>
          </span>
        </div>
        <ForecastRows forecasts={forecasts} />
        {info.truncated && <p role="alert">Detalhamento parcial. Revise antes de confirmar.</p>}
        {info.imports.length > 0 && !info.truncated && (
          <div className="cc-reconcile" data-complete={checked.complete}>
            <div>
              <strong>
                {checked.complete
                  ? "Todos os lançamentos vinculados ao extrato"
                  : checked.inconsistent
                    ? "Revise as divergências do extrato"
                    : "Conferência do extrato"}
              </strong>
              <p>
                {checked.linked.size} de {info.lines.length} lançamentos vinculados ·{" "}
                {checked.pending} a conferir
              </p>
            </div>
            <div>
              Conciliado<strong>{money(checked.matched)}</strong>
            </div>
            <div>
              Sem vínculo, líquido<strong>{money(checked.difference)}</strong>
            </div>
          </div>
        )}
        <div className="cc-scroll">
          <table className="cc-lines" aria-label="Lançamentos da fatura">
            <thead>
              <tr>
                <th>Compra</th>
                <th>Descrição</th>
                <th>Parcela</th>
                <th>Juros</th>
                <th>Valor</th>
              </tr>
            </thead>
            <tbody>
              {info.lines.map((l) => (
                <tr key={l._id}>
                  <td>{brDate(l.date)}</td>
                  <td>
                    <b>{l.title}</b>{" "}
                    {l.stock && (
                      <small className="cc-badge">
                        <ShoppingBag size={12} />
                        Revenda
                      </small>
                    )}{" "}
                    {l.recurring && (
                      <small className="cc-badge cc-monthly">
                        <Repeat2 size={12} />
                        Assinatura
                      </small>
                    )}
                    {l.legacyId && <small> · Vinculada</small>}
                    {l.fileId && (
                      <>
                        {" "}
                        ·{" "}
                        <OpsFileLink organizationId={organizationId} id={l.fileId}>
                          Nota
                        </OpsFileLink>
                      </>
                    )}
                    {canEdit && l.canReschedule && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        title="Ajustar parcelas"
                        aria-label={"Ajustar parcelas de " + l.title}
                        onClick={() => {
                          setNotice("")
                          setEditing(l._id)
                        }}
                      >
                        <Settings2 size={15} />
                      </Button>
                    )}
                    {!!l.credited && <small> · Estorno de {money(l.credited)}</small>}
                    {info.imports.length > 0 && !info.truncated && (
                      <small className="cc-match" data-linked={checked.linked.has(l._id)}>
                        {checked.linked.has(l._id) ? "Conciliado" : "A conferir"}
                      </small>
                    )}
                  </td>
                  <td>
                    {l.installment}/{l.count}
                  </td>
                  <td data-zero={l.interest === 0}>{money(l.interest)}</td>
                  <td>{money(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {notice && <p role="status">{notice}</p>}
        {canEdit && line && (
          <Entry
            key={line._id}
            action="Salvar ajuste"
            run={async (d) => {
              const firstMonth = str(d, "firstMonth")
              await reschedule({
                ...target,
                lineId: line._id,
                updatedAt: cycle.updatedAt,
                date: str(d, "date"),
                firstMonth,
                stock: d.has("stock"),
              })
              setEditing(null)
              setNotice(
                "Parcelas de " +
                  line.title +
                  " ajustadas a partir de " +
                  firstMonth.slice(5) +
                  "/" +
                  firstMonth.slice(0, 4) +
                  ".",
              )
            }}
          >
            <p className="cc-wide">
              Ajustar {line.title} · da parcela {line.installment}/{line.count} até a última,
              mantendo os valores e os pagamentos anteriores.
            </p>
            <label>
              Data original da compra
              <input
                type="date"
                name="date"
                required
                min="2000-01-01"
                max={today}
                defaultValue={line.date}
              />
            </label>
            <label>
              Fatura da parcela {line.installment}/{line.count}
              <input
                type="month"
                name="firstMonth"
                min="2000-01"
                max="2099-12"
                required
                defaultValue={cycle.month}
              />
            </label>
            <label>
              <input type="checkbox" name="stock" defaultChecked={line.stock} />
              Mercadoria para revenda
            </label>
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
              Cancelar ajuste
            </Button>
          </Entry>
        )}
        <div className="bc-row">
          {cycle.sourceFile && (
            <OpsFileLink organizationId={organizationId} id={cycle.sourceFile}>
              Nota fiscal
            </OpsFileLink>
          )}
          {cycle.proofFile && (
            <OpsFileLink organizationId={organizationId} id={cycle.proofFile}>
              Comprovante do titular
            </OpsFileLink>
          )}
          {cycle.statementId && (
            <OpsFileLink organizationId={organizationId} id={cycle.statementId}>
              Extrato
            </OpsFileLink>
          )}
        </div>
        {info.payments.map((p, i) => (
          <p key={i}>
            {p.reversed ? "Reaberto" : "Pago"} · {brDate(p.date)} · {money(p.amount)}{" "}
            {p.proof && (
              <OpsFileLink organizationId={organizationId} id={p.proof}>
                Comprovante da empresa
              </OpsFileLink>
            )}
          </p>
        ))}
      </div>
      {cycle.claimedOn && (
        <Button size="sm" variant="outline" onClick={() => window.print()}>
          Imprimir ou salvar PDF
        </Button>
      )}
      {review && (
        <details>
          <summary>Solicitar reembolso de {money(cycle.total)}</summary>
          <p>
            Confira todos os itens do ciclo. Use apenas os documentos da empresa e o comprovante
            restrito ao gasto. Outro administrador precisará aprovar.
          </p>
          <Entry
            action="Solicitar reembolso"
            run={async (d) => {
              const invoice = await uploadOpsFile(
                organizationId,
                d.get("invoice") as File,
                "invoice",
              )
              const proof = await uploadOpsFile(organizationId, d.get("proof") as File, "proof")
              await claim({
                ...target,
                updatedAt: cycle.updatedAt,
                reason: str(d, "reason"),
                paidOn: str(d, "date"),
                dueDate: str(d, "due"),
                invoice,
                proof,
              })
            }}
          >
            <label>
              Motivo
              <input required maxLength={260} name="reason" defaultValue={cycle.reason} />
            </label>
            <label>
              Pagamento ao emissor
              <input
                type="date"
                name="date"
                required
                max={today}
                defaultValue={cycle.claimedOn ?? today}
              />
            </label>
            <label>
              Reembolsar até
              <input type="date" name="due" required defaultValue={today} />
            </label>
            <label>
              Nota fiscal
              <input type="file" required name="invoice" accept={accept} />
            </label>
            <label>
              Comprovante restrito
              <input type="file" required name="proof" accept={accept} />
            </label>
          </Entry>
        </details>
      )}
      {finance && !personal && !cycle.paidCents && (
        <details>
          <summary>
            <Paperclip size={15} />
            Anexar fatura empresarial
            <ChevronDown size={15} />
          </summary>
          <p>Ao substituir a fatura, será preciso pedir nova aprovação.</p>
          <Entry
            action="Anexar"
            run={async (d) => {
              const fileId = await uploadOpsFile(organizationId, d.get("doc") as File, "statement")
              await statement({ ...target, updatedAt: cycle.updatedAt, fileId })
            }}
          >
            <label>
              Documento
              <input type="file" name="doc" required accept={accept} />
            </label>
          </Entry>
        </details>
      )}
      {finance && !!creditable.length && (
        <details>
          <summary>
            <RotateCcw size={15} />
            Registrar estorno
            <ChevronDown size={15} />
          </summary>
          <p>
            Informe a fatura em que o crédito foi lançado. Para uma fatura paga ou reembolso
            enviado, use o próximo ciclo disponível.
          </p>
          <Entry
            action="Registrar crédito"
            run={async (d, requestId) => {
              await credit({
                organizationId,
                id: str(d, "id") as Id<"cardLines">,
                amount: parseCents(str(d, "amount")),
                reason: str(d, "reason"),
                month: str(d, "month"),
                requestId,
              })
            }}
          >
            <label>
              Compra
              <select name="id" required>
                {creditable.map((l) => (
                  <option key={l._id} value={l._id}>
                    {l.title} · até {money(l.amount - (l.credited ?? 0))}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Valor (R$)
              <input inputMode="decimal" name="amount" required />
            </label>
            <label>
              Fatura com crédito
              <input
                type="month"
                name="month"
                min={cycle.month}
                required
                defaultValue={cycle.month}
              />
            </label>
            <label>
              Motivo
              <input name="reason" maxLength={88} required />
            </label>
          </Entry>
        </details>
      )}
      {info.imports.length > 0 && (
        <details>
          <summary>
            <History size={15} />
            Histórico do extrato
            <ChevronDown size={15} />
          </summary>
          {info.imports.map((i) => (
            <div className="bc-row bc-between" key={i._id}>
              <p>
                {brDate(i.date)} · {i.description} · {money(i.amount)} ·{" "}
                {i.undone ? "Desfeito" : i.decision === "match" ? "Vinculado" : "Incluído"}
              </p>
              {!i.undone && !reconciliationClosed(cycle) && (
                <Entry
                  action="Desfazer"
                  run={async () => {
                    await undo({ organizationId, id: i._id })
                  }}
                />
              )}
            </div>
          ))}
        </details>
      )}
      {finance && cycle.billId && (
        <Link
          className="bc-row cc-payables"
          href={
            "/financeiro?tab=payables&month=" + (cycle.billDueDate ?? cycle.dueDate).slice(0, 7)
          }
        >
          <Banknote size={16} /> Conferir em Contas a pagar <ChevronRight size={14} />
        </Link>
      )}
    </article>
  )
}

function Statement({
  card,
  finance,
  cycles,
  from,
  initialMonth,
  show,
}: {
  card: Card
  finance: boolean
  cycles: Cycle[]
  from: string
  initialMonth: string
  show: (month: string) => void
}) {
  const [success, setSuccess] = useState("")
  const [csv, setCsv] = useState<ReturnType<typeof readStatement>>(),
    [cols, setCols] = useState([0, 1, 2, -1]),
    [month, setMonth] = useState(initialMonth),
    [error, setError] = useState("")
  const [invert, setInvert] = useState(false)
  const organizationId = card.organizationId
  const cycle = cycles.find((c) => c.month === month)
  const detail = useQuery(api.cards.detail, cycle ? { organizationId, cycleId: cycle._id } : "skip")
  const reconcile = useMutation(api.cards.reconcile)
  const activeImports = detail?.imports.filter((x) => !x.undone) ?? []
  const linked = new Set(activeImports.map((x) => x.lineId))
  const known = new Set(activeImports.map((x) => x.key))
  const rows = (csv?.rows ?? []).map((r) => {
    try {
      const amount = parseCents(r[cols[2]]) * (invert ? -1 : 1),
        description = r[cols[1]]
      if (amount === 0 || !description) return null
      return {
        date: statementDate(r[cols[0]]),
        description,
        amount,
        source: r[cols[3]] || undefined,
      }
    } catch {
      return null
    }
  })
  return (
    <div className="cc-panel">
      <h3>Conferir extrato CSV</h3>
      <p>
        O CSV fica neste navegador. Selecione apenas os lançamentos da empresa. Vincule cada crédito
        a um estorno existente ou, no Financeiro, à compra desta fatura. Para compras de outra
        fatura, registre primeiro o estorno na compra de origem. Deixe pagamentos da fatura fora da
        seleção.
      </p>
      <label>
        Arquivo com cabeçalho
        <input
          type="file"
          accept=".csv"
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0]
            setCsv(undefined)
            setError("")
            setSuccess("")
            if (!file) return
            try {
              if (file.size > 2000000) throw Error("Limite de 2 MB.")
              setCsv(readStatement(await file.text()))
            } catch (ex) {
              setError(errorText(ex))
            }
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {success && <p role="status">{success}</p>}
      {csv && (
        <>
          <div className="cc-grid">
            {["Data da compra", "Descrição", "Valor", "ID do lançamento (opcional)"].map(
              (name, i) => (
                <label key={name}>
                  {name}
                  <select
                    value={cols[i]}
                    onChange={(e) =>
                      setCols(cols.map((c, n) => (n === i ? Number(e.target.value) : c)))
                    }
                  >
                    {i === 3 && <option value={-1}>Sem ID</option>}
                    {csv.columns.map((c, j) => (
                      <option key={j} value={j}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              ),
            )}
            <label>
              Fatura de destino
              <input
                type="month"
                min={from}
                value={month}
                onChange={(e) => {
                  if (e.target.validity.valid && e.target.value) setMonth(e.target.value)
                }}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={invert}
                onChange={(e) => setInvert(e.target.checked)}
              />
              Débitos negativos
            </label>
          </div>
          {cycle && reconciliationClosed(cycle) ? (
            <p role="status">
              Conciliação encerrada. Escolha outra fatura para importar o extrato.
            </p>
          ) : detail?.truncated ? (
            <p role="alert">Fatura incompleta. Confira o detalhamento antes de importar.</p>
          ) : cycle && !detail ? (
            <p>Comparando a fatura…</p>
          ) : (
            <Entry
              key={cols.join() + month + invert}
              action="Confirmar selecionados"
              run={async (d, batch) => {
                const selected = rows.flatMap((r, i) => {
                  if (!r || !d.has("pick" + i)) return []
                  const choice = str(d, "choice" + i)
                  const refund = choice.startsWith("credit:")
                  if (r.amount < 0 && !choice)
                    throw Error("Vincule o crédito na linha " + (i + 2) + ".")
                  return [
                    {
                      ...r,
                      lineId:
                        !refund && choice && choice !== "separate"
                          ? (choice as Id<"cardLines">)
                          : undefined,
                      creditFor: refund ? (choice.slice(7) as Id<"cardLines">) : undefined,
                      separate: choice === "separate" || (refund && d.has("distinct" + i)),
                      stock: r.amount > 0 && d.has("stock" + i),
                    },
                  ]
                })
                const result = await reconcile({
                  organizationId,
                  cardId: card._id,
                  month,
                  batch,
                  rows: selected,
                })
                show(month)
                setCsv(undefined)
                setSuccess(
                  result.inserted +
                    " registros conciliados · " +
                    result.skipped +
                    " repetições ignoradas.",
                )
              }}
            >
              <div className="cc-wide cc-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Incluir</th>
                      <th>Data</th>
                      <th>Descrição</th>
                      <th>Valor</th>
                      <th>Decisão</th>
                      <th>Revenda</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => {
                      if (!r)
                        return (
                          <tr key={i}>
                            <td colSpan={6}>Linha {i + 2} · valor zero ou dados inválidos</td>
                          </tr>
                        )
                      const duplicate = known.has(matchKey(r))
                      const refund = r.amount < 0
                      const candidates =
                        detail?.lines.filter((l) => l.amount === r.amount && !linked.has(l._id)) ??
                        []
                      const purchases =
                        refund && finance && !cycle?.paidCents && !duplicate
                          ? (detail?.lines.filter(
                              (l) => l.date <= r.date && l.amount - (l.credited ?? 0) >= -r.amount,
                            ) ?? [])
                          : []
                      const disabled =
                        !!(duplicate && r.source) ||
                        (refund && !candidates.length && !purchases.length)
                      return (
                        <tr key={i}>
                          <td>
                            <input
                              aria-label={"Incluir linha " + (i + 2)}
                              type="checkbox"
                              disabled={disabled}
                              name={"pick" + i}
                            />
                          </td>
                          <td>{brDate(r.date)}</td>
                          <td>{r.description}</td>
                          <td>{money(r.amount)}</td>
                          <td>
                            <select
                              disabled={disabled}
                              aria-label={"Decisão na linha " + (i + 2)}
                              name={"choice" + i}
                            >
                              <option value="">
                                {duplicate
                                  ? "Já importado"
                                  : disabled
                                    ? "Sem estorno elegível"
                                    : refund || candidates.length
                                      ? "Escolha o vínculo"
                                      : "Nova cobrança"}
                              </option>
                              {candidates.map((c) => (
                                <option key={c._id} value={c._id}>
                                  Vincular · {c.title} {c.installment}/{c.count}
                                </option>
                              ))}
                              {purchases.map((c) => (
                                <option key={c._id} value={"credit:" + c._id}>
                                  Novo estorno · {c.title} {c.installment}/{c.count} ·{" "}
                                  {brDate(c.date)} · {money(c.amount - (c.credited ?? 0))}
                                </option>
                              ))}
                              {!refund && (!duplicate || !r.source) && (
                                <option value="separate">Confirmo outra cobrança</option>
                              )}
                            </select>
                            {purchases.length > 0 &&
                              detail?.lines.some((l) => l.amount === r.amount) && (
                                <label>
                                  <input type="checkbox" name={"distinct" + i} />
                                  Confirmo outro crédito de mesmo valor
                                </label>
                              )}
                          </td>
                          <td>
                            {refund ? (
                              "—"
                            ) : (
                              <input
                                type="checkbox"
                                disabled={disabled}
                                name={"stock" + i}
                                aria-label={"Mercadoria na linha " + (i + 2)}
                              />
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <p className="cc-wide">
                Até 100 lançamentos por vez. Vincular mantém o valor da fatura. Um novo estorno
                reduz o total e usa a classificação da compra original.
              </p>
            </Entry>
          )}
        </>
      )}
    </div>
  )
}
