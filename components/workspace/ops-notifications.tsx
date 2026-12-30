"use client"

import { useId, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useQueries } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import {
  Bell,
  CalendarDays,
  ChevronRight,
  ClipboardCheck,
  FileCheck2,
  ReceiptText,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { OrganizationRole } from "@/convex/tenant"
import { allowedPage, routes } from "@/lib/tenant/navigation"
import { brDate } from "@/lib/finance/payment-calendar"
import { dayGap, upcomingRows } from "./payment-view"
import { dueHref, formatReais, useBusinessDay } from "./payable-notice"
import { useStockSyncStale } from "./use-stock-sync-stale"
import "./ops-notifications.css"

type Queue = FunctionReturnType<typeof api.ops.queue>
export function reviewRows(data: Queue) {
  return data.rows.filter((r) =>
    data.isManager
      ? r.status === "open" && (r.kind !== "reimbursement" || r.canApprove)
      : r.status === "approved" ||
        r.status === "returned" ||
        r.kind === "discrepancy" ||
        r.kind === "followup",
  )
}

type Notice = { title: string; detail: string; href: string; urgent?: boolean }
type Group = {
  label: string
  icon: LucideIcon
  href: string
  empty: string
  items: Notice[]
  count?: number
  partial?: boolean
  loading: boolean
  failed: boolean
}
function dateLabel(date: string, today: string) {
  if (date < today) return "Em atraso · " + brDate(date)
  if (date === today) return "Hoje"
  if (dayGap(date, today) === 1) return "Amanhã"
  return brDate(date)
}

function Notices({ group, close }: { group: Group; close: () => void }) {
  const Icon = group.icon
  const [expanded, setExpanded] = useState(false)
  return (
    <section aria-label={group.label}>
      <h3>
        <Link href={group.href} onClick={close}>
          <Icon size={17} aria-hidden />
          {group.label}
          <ChevronRight size={16} aria-hidden />
        </Link>
      </h3>
      {group.failed ? (
        <p role="status">Avisos indisponíveis. Consulte o módulo.</p>
      ) : group.loading ? (
        <p role="status">Consultando…</p>
      ) : (
        <>
          {!group.items.length && !group.partial && <p>{group.empty}</p>}
          {group.items.slice(0, expanded ? group.items.length : 3).map((item, i) => (
            <Link href={item.href} key={i} data-urgent={item.urgent} onClick={close}>
              <strong>{item.title}</strong>
              <span>{item.detail}</span>
            </Link>
          ))}
          {group.items.length > 3 && (
            <button
              type="button"
              className="ops-more-notices"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "Mostrar menos" : "Mostrar todos (" + group.items.length + ")"}
            </button>
          )}
          {group.partial && (
            <Link href={group.href} className="ops-more-notices" onClick={close}>
              Lista parcial · Abrir módulo
            </Link>
          )}
        </>
      )}
    </section>
  )
}

export function OpsNotifications({
  organizationId,
  role,
}: {
  organizationId: Id<"organizations">
  role: OrganizationRole
}) {
  const today = useBusinessDay()
  const finance = allowedPage(role, "finance")
  const fiscal = allowedPage(role, "fiscal")
  const operations = allowedPage(role, "receipts")
  const full = allowedPage(role, "full")
  const automation = allowedPage(role, "automation")
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => dialog.current?.close()
  // Keep an unavailable module local to its section, even during a role change.
  const queries = useMemo(() => {
    const args = { organizationId }
    const sources: Parameters<typeof useQueries>[0] = { queue: { query: api.ops.queue, args } }
    if (finance) {
      sources.payments = { query: api.payables.upcoming, args: { organizationId, today } }
      sources.preferences = { query: api.ops.preferences, args }
    }
    if (fiscal) sources.invoices = { query: api.fiscal.summary, args }
    if (operations) sources.agenda = { query: api.homeAgenda.list, args: { organizationId, today } }
    return sources
  }, [organizationId, today, finance, fiscal, operations])
  const results = useQueries(queries)
  function status(...names: string[]) {
    return {
      failed: names.some((name) => results[name] instanceof Error),
      loading: names.some((name) => results[name] === undefined),
    }
  }
  const queue: Queue | undefined = status("queue").failed ? undefined : results.queue
  const actionable = queue ? reviewRows(queue) : []
  const claims =
    queue?.isManager && (role === "owner" || role === "admin")
      ? actionable.filter(
          (row) => row.kind === "reimbursement" && row.status === "open" && row.canApprove,
        )
      : []
  const groups: Group[] = [
    {
      label: "Pendências",
      icon: ClipboardCheck,
      href: routes.queue,
      empty: claims.length
        ? "Nenhuma outra pendência para revisar."
        : "Nenhuma pendência para revisar.",
      items: queue
        ? actionable
            .filter((row) => row.kind !== "reimbursement" || row.status !== "open")
            .map((row) => ({
              title: row.title,
              detail: row.dueDate
                ? dateLabel(row.dueDate, today)
                : row.status === "approved"
                  ? "Aprovado"
                  : row.status === "returned"
                    ? "Devolvido"
                    : "Aguardando revisão",
              href: routes.queue,
              urgent: !!row.dueDate && row.dueDate <= today,
            }))
        : [],
      partial: queue?.truncated,
      ...status("queue"),
    },
  ]
  const claimHref = (taskId: string) => routes.queue + "?reembolso=" + encodeURIComponent(taskId)
  if (claims.length)
    groups.unshift({
      label: "Reembolsos para aprovar",
      icon: ReceiptText,
      href: claims.length === 1 ? claimHref(claims[0]._id) : routes.queue,
      empty: "",
      loading: false,
      failed: false,
      items: claims.map((row) => ({
        title: row.title,
        detail: [
          queue?.members.find((member) => member.id === row.author)?.label,
          row.amountCents !== undefined ? formatReais(row.amountCents / 100) : "",
          row.dueDate ? dateLabel(row.dueDate, today) : "Abrir solicitação",
        ]
          .filter(Boolean)
          .join(" · "),
        href: claimHref(row._id),
        urgent: !!row.dueDate && row.dueDate <= today,
      })),
    })
  if (finance) {
    const payments: FunctionReturnType<typeof api.payables.upcoming> | undefined = results.payments
    const prefs: FunctionReturnType<typeof api.ops.preferences> | undefined = results.preferences
    const state = status("payments", "preferences")
    const items =
      state.failed || !payments || !prefs
        ? []
        : upcomingRows(payments)
            .filter((r) => "forecastOnly" in r || !r.beneficiary || r.approval === "approved")
            .filter((r) => r.dueDate <= today || prefs.alertDays.includes(dayGap(r.dueDate, today)))
            .map((r) => ({
              title: r.title,
              detail: [
                dateLabel(r.dueDate, today),
                formatReais(r.amount),
                "forecastOnly" in r || r.forecast ? "Previsão" : "",
              ]
                .filter(Boolean)
                .join(" · "),
              urgent: r.dueDate <= today,
              href: routes.finance + "?tab=payables&month=" + r.dueDate.slice(0, 7),
            }))
    groups.push({
      label: "Pagamentos",
      icon: Wallet,
      href: dueHref,
      empty: "Nenhum vencimento nos dias de aviso.",
      items,
      partial: payments?.truncated,
      ...state,
    })
  }
  if (fiscal) {
    const stats: FunctionReturnType<typeof api.fiscal.summary> | undefined = results.invoices
    const state = status("invoices")
    const count = !state.failed && stats ? Math.max(0, stats.active - stats.matched) : 0
    groups.push({
      label: "NF-e",
      icon: FileCheck2,
      href: routes.fiscal,
      empty: "Nenhuma nota ativa sem vínculo.",
      items: count
        ? [
            {
              title:
                count === 1 ? "1 nota sem pedido vinculado" : count + " notas sem pedido vinculado",
              detail: "Conferir no arquivo fiscal",
              href: routes.fiscal,
            },
          ]
        : [],
      count,
      ...state,
    })
  }
  const agenda: FunctionReturnType<typeof api.homeAgenda.list> | undefined = status("agenda").failed
    ? undefined
    : results.agenda
  const stale = useStockSyncStale(agenda?.stockSyncWatch?.since)
  if (operations) {
    const items: Notice[] = []
    if (automation && (stale || agenda?.stockSyncIssue))
      items.push({
        title: "Sincronização de estoque",
        detail: stale ? "Há 30 minutos ou mais sem concluir" : "Confira a falha de sincronização",
        href: routes.automation,
        urgent: true,
      })
    if (full)
      for (const f of agenda?.full?.items ?? []) {
        items.push({
          title: "Full · " + f.name,
          detail: dateLabel(f.date, today) + " · " + f.stageLabel,
          href: routes.full + "#envio=" + f.id,
          urgent: f.date <= today,
        })
      }
    for (const r of agenda?.receipts?.items ?? []) {
      items.push({
        title: r.invoice ? "Recebimento · NF " + r.invoice : "Entrada no depósito",
        detail: r.damaged
          ? r.damaged === 1
            ? "1 un. avariada"
            : r.damaged + " un. avariadas"
          : r.discrepancy
            ? "Conferir divergência"
            : "Hoje · " + r.units + " un.",
        href: routes.receipts + "#entrada=" + r.id,
        urgent: r.discrepancy || r.damaged > 0,
      })
    }
    groups.push({
      label: "Agenda da operação",
      icon: CalendarDays,
      href: routes.home,
      empty: full ? "Nenhum envio ou recebimento na agenda." : "Nenhum recebimento na agenda.",
      items: items.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent)),
      partial: (full && agenda?.full?.truncated) || agenda?.receipts?.truncated,
      ...status("agenda"),
    })
  }
  const count = groups.reduce((sum, g) => sum + (g.count ?? g.items.length), 0)
  const partial = groups.some((g) => g.partial || g.failed || g.loading)
  const description = count === 1 ? "1 aviso" : count + " avisos"
  return (
    <>
      <button
        type="button"
        className="ops-bell"
        aria-label={
          "Notificações" + (count ? " · " + description : "") + (partial ? " · Lista parcial" : "")
        }
        aria-haspopup="dialog"
        aria-controls={id}
        aria-expanded={open}
        title="Notificações"
        onClick={() => {
          dialog.current?.showModal()
          setOpen(true)
        }}
      >
        <Bell size={18} aria-hidden />
        {count > 0 && <span aria-hidden>{count > 99 ? "99+" : count}</span>}
      </button>
      <dialog
        id={id}
        ref={dialog}
        className="ops-notifications"
        aria-labelledby={id + "-title"}
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) close()
        }}
      >
        <div>
          <div className="ops-notice-head">
            <h2 id={id + "-title"}>Notificações</h2>
            <button type="button" aria-label="Fechar notificações" onClick={close}>
              <X size={19} aria-hidden />
            </button>
          </div>
          <div className="ops-notice-list">
            {groups.map((group) => (
              <Notices key={group.label} group={group} close={close} />
            ))}
          </div>
        </div>
      </dialog>
    </>
  )
}
