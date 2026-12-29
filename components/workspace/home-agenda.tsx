"use client"
import Link from "next/link"
import type { ReactNode } from "react"
import { useQuery } from "convex/react"
import {
  ChevronRight,
  CircleCheck,
  PackageCheck,
  TriangleAlert,
  Truck,
  Wallet,
  type LucideIcon,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { routes } from "@/lib/tenant/navigation"
import { brDate, billTypes, calendarSummary } from "@/lib/finance/payment-calendar"
import { useBusinessDay, formatReais, dueHref } from "./payable-notice"
import { dayGap, upcomingRows } from "./payment-view"
import { useStockSyncStale } from "./use-stock-sync-stale"
import "./home-agenda.css"

type Org = Id<"organizations">
function labelDay(date: string, today: string) {
  const n = dayGap(date, today)
  if (n < 0) return "Em atraso · " + brDate(date)
  if (!n) return "Hoje"
  if (n === 1) return "Amanhã"
  return brDate(date)
}

function Item({
  icon: Icon,
  title,
  detail,
  value,
  href,
  urgent = false,
  alert,
}: {
  icon: LucideIcon
  title: string
  detail: string
  value: string
  href: string
  urgent?: boolean
  alert?: string
}) {
  return (
    <Link href={href} className="ha-item" data-urgent={urgent}>
      <span className="ha-icon">
        <Icon size={18} aria-hidden />
      </span>
      <span>
        <b>{title}</b>
        <small>{detail}</small>
      </span>
      <strong>
        {value}
        {alert && <small>{alert}</small>}
      </strong>
      <ChevronRight size={16} aria-hidden />
    </Link>
  )
}

function Bills({ organizationId, today }: { organizationId: Org; today: string }) {
  const data = useQuery(api.payables.upcoming, { organizationId, today, days: 30 })
  const prefs = useQuery(api.ops.preferences, { organizationId })
  if (!data) return <p role="status">Buscando vencimentos…</p>
  const items = upcomingRows(data)
  const flagged = items.filter(
    (r) =>
      r.dueDate <= today ||
      (prefs && (prefs.alertDays ?? [7, 3, 1]).includes(dayGap(r.dueDate, today))),
  )
  const { late, today: due, pending } = calendarSummary(flagged, today)
  const notice = [
    late.count ? late.count + (late.count === 1 ? " vencida" : " vencidas") : "",
    due.count ? due.count + (due.count === 1 ? " vence hoje" : " vencem hoje") : "",
    pending.count ? pending.count + " a vencer" : "",
  ]
    .filter(Boolean)
    .join(" · ")
  // Keep reminders in the same list, even if an earlier unflagged bill falls between reminders.
  const visible = [...flagged, ...items.filter((r) => !flagged.includes(r))].slice(0, 3)
  if (!items.length && !data.truncated) return null
  return (
    <section className="ha-group ha-gold" aria-label="Contas a pagar">
      {visible.map((r, i) => {
        const projected = "forecastOnly" in r || !!r.forecast
        return (
          <Item
            key={"forecastOnly" in r ? r.cardId + r.dueDate : r._id}
            icon={Wallet}
            title={r.type === "card" ? r.title.replace(/ · \d{4}-\d{2}$/, "") : r.title}
            detail={[labelDay(r.dueDate, today), billTypes[r.type], projected ? "Previsão" : ""]
              .filter(Boolean)
              .join(" · ")}
            href={"/financeiro?tab=payables&month=" + r.dueDate.slice(0, 7)}
            urgent={r.dueDate <= today}
            value={formatReais(r.amount)}
            alert={i === 0 && flagged.length === 1 ? notice : undefined}
          />
        )
      })}
      {(notice || data.truncated || items.length > 3) && (
        <div className="ha-more">
          {data.truncated && <span>Lista parcial</span>}
          {flagged.length > 1 && <span>{notice}</span>}
          {notice && <Link href={dueHref}>Ver contas</Link>}
          {(data.truncated || items.length > 3) && (
            <Link href={dueHref + "&agenda=1"}>Agenda de pagamentos</Link>
          )}
        </div>
      )}
    </section>
  )
}

function Operations({ organizationId, today }: { organizationId: Org; today: string }) {
  const data = useQuery(api.homeAgenda.list, { organizationId, today })
  const stale = useStockSyncStale(data?.stockSyncWatch?.since)
  const issue = data?.stockSyncIssue ?? (stale ? data?.stockSyncWatch : undefined)
  if (!data) return <p role="status">Consultando a operação…</p>
  const { full, receipts } = data
  const pickups = full?.items.filter((f, i) => i < 3 || f.date === today) ?? []
  return (
    <>
      {issue && (
        <Link className="ha-item ha-warning" href={routes.automation}>
          <span className="ha-icon">
            <TriangleAlert size={18} aria-hidden />
          </span>
          <span>
            <b>
              {stale
                ? "Estoque sem sincronização completa há pelo menos 30 minutos"
                : "Falha na sincronização de estoque"}
            </b>
            <small>
              {issue.simulation
                ? "A simulação não foi concluída. A baixa automática continua desligada."
                : "Confira os pedidos e o saldo do depósito antes de ajustar o estoque."}
            </small>
          </span>
          <ChevronRight size={16} aria-hidden />
        </Link>
      )}
      {full && (pickups.length > 0 || full.truncated) && (
        <section className="ha-group ha-blue" aria-label="Envios Full">
          {pickups.map((f) => (
            <Item
              key={f.id}
              icon={Truck}
              title={"Full · " + f.name}
              detail={labelDay(f.date, today) + " · " + f.stageLabel}
              urgent={f.date < today}
              value={f.units + " un."}
              href={routes.full + "#envio=" + f.id}
            />
          ))}
          {(full.truncated || full.items.length > pickups.length) && (
            <Link className="ha-more" href={routes.full}>
              Ver todos os envios
            </Link>
          )}
        </section>
      )}
      {receipts && (receipts.items.length > 0 || receipts.truncated) && (
        <section className="ha-group ha-green" aria-label="Recebimentos">
          {receipts.items.slice(0, 3).map((r) => (
            <Item
              key={r.id}
              icon={PackageCheck}
              title={r.invoice ? "Recebimento · NF " + r.invoice : "Entrada no depósito"}
              detail={
                r.damaged
                  ? r.damaged === 1
                    ? "1 un. avariada"
                    : r.damaged + " un. avariadas"
                  : r.discrepancy
                    ? "Conferir divergência"
                    : "Recebido hoje"
              }
              value={r.units + " un."}
              urgent={r.discrepancy || r.damaged > 0}
              href={routes.receipts + "#entrada=" + r.id}
            />
          ))}
          {(receipts.truncated || receipts.items.length > 3) && (
            <Link className="ha-more" href={routes.receipts}>
              Ver todos os recebimentos
            </Link>
          )}
        </section>
      )}
    </>
  )
}

export function HomeAgenda({
  organizationId,
  finance,
  operations,
  children,
}: {
  organizationId: Org
  finance: boolean
  operations: boolean
  children?: ReactNode
}) {
  const today = useBusinessDay()
  const date = new Intl.DateTimeFormat("pt-BR", {
    day: "numeric",
    month: "short",
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(today))
  return (
    <section className="ha">
      <div className="ha-top">
        <h2>Agenda do dia</h2>
        <time dateTime={today}>{date}</time>
      </div>
      <div className="ha-list">
        {finance && <Bills organizationId={organizationId} today={today} />}
        {operations && <Operations organizationId={organizationId} today={today} />}
        {children}
        <p className="ha-empty">
          <CircleCheck size={18} aria-hidden />
          Nada pendente na agenda.
        </p>
      </div>
    </section>
  )
}
