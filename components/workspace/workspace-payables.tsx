"use client"

import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { useState } from "react"
import {
  Barcode,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CreditCard,
  FileText,
  Landmark,
  Pencil,
  Plus,
  ReceiptText,
  Repeat2,
  RotateCcw,
  Search,
  Trash2,
  Wallet,
} from "lucide-react"
import Link from "next/link"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  billTypes,
  billStatus,
  brDate,
  calendarSummary,
  stepMonth,
} from "@/lib/finance/payment-calendar"
import { Button, Input } from "./primitives"
import { dueHref, formatReais, useBusinessDay } from "./payable-notice"
import { BillDialog, type BillAction } from "./bill-dialog"

export type Payable = FunctionReturnType<typeof api.payables.list>["rows"][number]
const icons = { tax: Landmark, boleto: Barcode, card: CreditCard, fixed: Repeat2, other: FileText }
const labels = { pending: "A vencer", late: "Vencida", today: "Vence hoje", paid: "Paga" }
const metrics = [
  ["open", "Em aberto", Wallet],
  ["late", "Vencidas", CircleAlert],
  ["today", "Vencem hoje", CalendarClock],
  ["paid", "Pagas", Check],
] as const
type Filter = (typeof metrics)[number][0] | "all" | "pending"
const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()

export function WorkspacePayables({
  organizationId,
  due,
}: {
  organizationId: Id<"organizations">
  due: boolean
}) {
  const today = useBusinessDay()
  const [month, setMonth] = useState(today.slice(0, 7))
  const [filter, setFilter] = useState<Filter>("all")
  const [search, setSearch] = useState("")
  const [action, setAction] = useState<BillAction | null>(null)
  const [message, setMessage] = useState("")
  const period = useQuery(api.payables.list, due ? "skip" : { organizationId, month, today })
  const upcoming = useQuery(api.payables.upcoming, due ? { organizationId, today } : "skip")
  const data = due ? upcoming : period
  const rows = data?.rows ?? []
  const totals = calendarSummary(rows, today)
  const term = normalize(search)
  const visible = rows.filter((row) => {
    const status = billStatus(row, today)
    return (
      (filter === "all" || (filter === "open" && status !== "paid") || status === filter) &&
      (!term || normalize([row.title, billTypes[row.type], row.note].join(" ")).includes(term))
    )
  })
  const filtered = calendarSummary(visible, today)
  function reset() {
    setFilter("all")
    setSearch("")
  }
  function start(next: BillAction) {
    setMessage("")
    setAction(next)
  }
  function changeMonth(next: string) {
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(next)) return
    setMonth(next)
    setMessage("")
    reset()
  }
  const initialDate = due || month === today.slice(0, 7) ? today : month + "-01"
  return (
    <div className="bc-payables">
      <div className="bp-heading">
        <div>
          <h2>{due ? "Vencimentos próximos e em atraso" : "Contas a pagar"}</h2>
          <p>
            {due
              ? "Pendências até os próximos 7 dias, incluindo outros meses."
              : "Acompanhe as despesas da empresa pelo mês de vencimento."}
          </p>
        </div>
        <Button type="button" onClick={() => start({ kind: "create" })}>
          <Plus size={17} />
          Nova conta
        </Button>
      </div>
      <div className="bp-tools">
        {due ? (
          <Link href="/financeiro?tab=payables" className="bp-link">
            <ChevronLeft size={16} />
            Ver por mês
          </Link>
        ) : (
          <>
            <div className="bp-month">
              <Button
                variant="ghost"
                disabled={month === "2000-01"}
                aria-label="Mês anterior"
                onClick={() => changeMonth(stepMonth(month, -1))}
              >
                <ChevronLeft size={17} />
              </Button>
              <Input
                aria-label="Mês de vencimento"
                type="month"
                min="2000-01"
                max="2099-12"
                value={month}
                onChange={(e) => changeMonth(e.target.value)}
              />
              <Button
                variant="ghost"
                disabled={month === "2099-12"}
                aria-label="Mês seguinte"
                onClick={() => changeMonth(stepMonth(month, 1))}
              >
                <ChevronRight size={17} />
              </Button>
            </div>
            <Link href={dueHref} className="bp-link">
              <CalendarClock size={16} />
              Atrasadas e próximos 7 dias
            </Link>
          </>
        )}
      </div>
      {message && (
        <p role="status" className="bp-success">
          <Check size={16} />
          {message}
        </p>
      )}
      {!data ? (
        <p role="status" className="bc-subtle">
          Buscando contas da empresa…
        </p>
      ) : (
        <>
          {data.truncated && (
            <p role="alert" className="bc-alert">
              A lista é parcial. Totais ocultos para evitar valores incompletos.
            </p>
          )}
          {!data.truncated && (
            <div className="bp-metrics">
              {metrics.map(([key, label, Icon]) =>
                due && key === "paid" ? null : (
                  <button
                    type="button"
                    key={key}
                    className={"bp-stat bp-" + key}
                    aria-pressed={filter === key}
                    onClick={() => setFilter(filter === key ? "all" : key)}
                  >
                    <span>
                      <Icon size={16} aria-hidden="true" />
                      {label}
                      <small>{totals[key].count}</small>
                    </span>
                    <strong>{formatReais(totals[key].cents / 100)}</strong>
                  </button>
                ),
              )}
            </div>
          )}
          <section aria-label="Despesas por vencimento" className="bp-sheet">
            <div className="bp-tools bp-filters">
              <label className="bp-search">
                <Search aria-hidden="true" size={16} />
                <Input
                  type="search"
                  aria-label="Buscar conta"
                  placeholder="Buscar conta, tipo ou nota"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value as Filter)}
                aria-label="Situação da conta"
              >
                <option value="all">Todas as situações</option>
                <option value="open">Em aberto</option>
                <option value="late">Vencidas</option>
                <option value="today">Vencem hoje</option>
                <option value="pending">A vencer</option>
                {!due && <option value="paid">Pagas</option>}
              </select>
            </div>
            {visible.length === 0 ? (
              <div className="bp-empty">
                <ReceiptText size={28} />
                <h3>
                  {rows.length
                    ? "Nenhuma conta corresponde à busca"
                    : due
                      ? "Sem pendências até os próximos 7 dias"
                      : "Nenhuma conta para este mês"}
                </h3>
                {rows.length ? (
                  <Button variant="outline" onClick={reset}>
                    Limpar filtros
                  </Button>
                ) : (
                  !due && <p>Cadastre impostos, boletos, faturas e despesas fixas em Nova conta.</p>
                )}
              </div>
            ) : (
              <>
                <div className="bp-grid bp-columns" aria-hidden="true">
                  <span>Despesa</span>
                  <span>Vencimento</span>
                  <span>Situação</span>
                  <span>Valor</span>
                  <span>Ações</span>
                </div>
                <ul>
                  {visible.map((row) => {
                    const state = billStatus(row, today)
                    const Icon = icons[row.type]
                    return (
                      <li key={row._id} className="bp-grid">
                        <div className="bp-desc">
                          <i className={"bp-icon bp-" + row.type}>
                            <Icon size={17} aria-hidden="true" />
                          </i>
                          <div>
                            <strong>{row.title}</strong>
                            <small>
                              {billTypes[row.type]}
                              {row.repeatCount > 1 && ` · ${row.repeatIndex}/${row.repeatCount}`}
                            </small>
                            {row.note && <p>{row.note}</p>}
                          </div>
                        </div>
                        <div className="bp-date">
                          <time dateTime={row.dueDate}>{brDate(row.dueDate)}</time>
                          {row.paidOn && <small>Pago em {brDate(row.paidOn)}</small>}
                        </div>
                        <div className="bp-state">
                          <span className={"bp-chip bp-" + state}>{labels[state]}</span>
                          {row.paidOn && (
                            <small>{row.recordedCash ? "No caixa" : "Só na agenda"}</small>
                          )}
                        </div>
                        <strong className="bp-amount">{formatReais(row.amount)}</strong>
                        <div className="bp-actions">
                          {state === "paid" ? (
                            row.canReopen ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => start({ kind: "reopen", row })}
                              >
                                <RotateCcw size={14} /> Reabrir
                              </Button>
                            ) : (
                              <span className="bc-subtle">Pago</span>
                            )
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                aria-label={"Marcar como paga · " + row.title}
                                onClick={() => start({ kind: "pay", row })}
                              >
                                <Check size={15} />
                                Marcar paga
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label={"Editar · " + row.title}
                                title="Editar"
                                onClick={() => start({ kind: "edit", row })}
                              >
                                <Pencil size={15} />
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                aria-label={"Excluir · " + row.title}
                                title="Excluir"
                                onClick={() => start({ kind: "remove", row })}
                              >
                                <Trash2 size={15} />
                              </Button>
                            </>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
                <footer>
                  {visible.length} {visible.length === 1 ? "conta" : "contas"}
                  {!data.truncated && (
                    <strong>Total da lista · {formatReais(filtered.all.cents / 100)}</strong>
                  )}
                </footer>
              </>
            )}
          </section>
        </>
      )}
      <p className="bp-help">
        O total em aberto inclui as vencidas e as de hoje. O aviso aparece no painel 7 dias antes do
        vencimento e continua até a baixa. Registrar o pagamento aqui não movimenta sua conta
        bancária.
      </p>
      {action && (
        <BillDialog
          organizationId={organizationId}
          action={action}
          today={today}
          initialDate={initialDate}
          close={() => setAction(null)}
          saved={(info, date) => {
            setAction(null)
            if (date && !due) changeMonth(date.slice(0, 7))
            if (date) reset()
            setMessage(info)
          }}
        />
      )}
    </div>
  )
}
