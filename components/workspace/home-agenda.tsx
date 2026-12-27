"use client"
import Link from "next/link"
import type { ReactNode } from "react"
import { useQuery } from "convex/react"
import {
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  PackageCheck,
  TriangleAlert,
  Truck,
  Wallet,
  type LucideIcon,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { routes } from "@/lib/tenant/navigation"
import { brDate, billTypes } from "@/lib/finance/payment-calendar"
import { useBusinessDay, formatReais, PayableNotice } from "./payable-notice"
import { dayGap, upcomingRows } from "./payment-view"
import { useStockSyncStale } from "./use-stock-sync-stale"
import { CompanyAvatar } from "./company-logo"
import "./home-agenda.css"

type Org = Id<"organizations">
function labelDay(date: string, today: string) {
  const n = dayGap(date, today)
  if (n < 0) return "Atrasado · " + brDate(date)
  if (!n) return "Hoje"
  if (n === 1) return "Amanhã"
  return brDate(date)
}

function Group({
  icon: Icon,
  title,
  caption,
  href,
  tone,
  children,
}: {
  icon: LucideIcon
  title: string
  caption: string
  href: string
  tone: string
  children: ReactNode
}) {
  return (
    <section className={"ha-group ha-" + tone} aria-label={title}>
      <Link className="ha-heading" href={href}>
        <span className="ha-icon">
          <Icon size={19} aria-hidden />
        </span>
        <div>
          <h2>{title}</h2>
          <small>{caption}</small>
        </div>
        <ArrowUpRight size={16} aria-hidden />
      </Link>
      {children}
    </section>
  )
}
function Item({
  title,
  detail,
  value,
  href,
  urgent = false,
}: {
  title: string
  detail: string
  value: string
  href: string
  urgent?: boolean
}) {
  return (
    <Link href={href} className="ha-item" data-urgent={urgent}>
      <span>
        <b>{title}</b>
        <small>{detail}</small>
      </span>
      <strong>{value}</strong>
      <ChevronRight size={14} aria-hidden />
    </Link>
  )
}
function BillGroup({ organizationId, today }: { organizationId: Org; today: string }) {
  const data = useQuery(api.payables.upcoming, { organizationId, today, days: 30 })
  const items = upcomingRows(data)
  const href = "/financeiro?tab=payables"
  const monthHref = (d: string) => href + "&month=" + d.slice(0, 7)
  return (
    <Group
      icon={Wallet}
      title="Contas a pagar"
      caption="Em atraso e próximos 30 dias"
      href={href + "&due=1&agenda=1"}
      tone="gold"
    >
      {!data ? (
        <p role="status">Buscando vencimentos…</p>
      ) : !items.length ? (
        <p>Sem contas em aberto neste período.</p>
      ) : (
        items.slice(0, 3).map((r) => {
          const projected = "forecastOnly" in r || !!r.forecast
          return (
            <Item
              key={"forecastOnly" in r ? r.cardId + r.dueDate : r._id}
              title={r.title}
              href={monthHref(r.dueDate)}
              urgent={r.dueDate <= today}
              value={formatReais(r.amount)}
              detail={[labelDay(r.dueDate, today), billTypes[r.type], projected ? "Previsão" : ""]
                .filter(Boolean)
                .join(" · ")}
            />
          )
        })
      )}
      {data && (data.truncated || items.length > 3) && (
        <Link className="ha-more" href={href + "&due=1&agenda=1"}>
          Ver agenda de pagamentos
        </Link>
      )}
    </Group>
  )
}

function Operations({ organizationId, today }: { organizationId: Org; today: string }) {
  const data = useQuery(api.homeAgenda.list, { organizationId, today })
  const stale = useStockSyncStale(data?.stockSyncWatch?.since)
  const syncIssue = data?.stockSyncIssue ?? (stale ? data?.stockSyncWatch : undefined)
  if (!data) return <p role="status">Consultando a operação…</p>
  const { full, receipts } = data
  return (
    <>
      {syncIssue && (
        <Link className="ha-sync-warning" href={routes.automation}>
          <TriangleAlert size={19} aria-hidden />
          <div>
            <strong>
              {stale
                ? "Estoque sem sincronização completa há pelo menos 30 minutos"
                : "Falha na sincronização de estoque"}
            </strong>
            <p>
              {syncIssue.simulation
                ? "A simulação não foi concluída. A baixa automática continua desligada."
                : "Confira os pedidos e o saldo do depósito antes de ajustar o estoque."}
            </p>
          </div>
          <span>
            Ver sincronização <ChevronRight size={16} aria-hidden />
          </span>
        </Link>
      )}
      {full && (
        <Group
          icon={Truck}
          title="Envios Full"
          caption="Próximas retiradas e atrasos"
          href={routes.full}
          tone="blue"
        >
          {full.items.length === 0 ? (
            <p>Nenhum envio agendado.</p>
          ) : (
            full.items
              .slice(0, 3)
              .map((f) => (
                <Item
                  key={f.id}
                  title={f.name}
                  detail={labelDay(f.date, today) + " · " + f.stageLabel}
                  urgent={f.date < today}
                  value={f.units + " un."}
                  href={routes.full + "#envio=" + f.id}
                />
              ))
          )}
          {(full.truncated || full.items.length > 3) && (
            <Link className="ha-more" href={routes.full}>
              Ver todos os envios
            </Link>
          )}
        </Group>
      )}
      {receipts && (
        <Group
          icon={PackageCheck}
          title="Recebimentos"
          caption="Entradas registradas hoje"
          href={routes.receipts}
          tone="green"
        >
          {receipts.items.length === 0 ? (
            <p>
              {receipts.truncated
                ? "Abra Recebimentos para conferir as entradas."
                : "Nenhuma entrada registrada hoje."}
            </p>
          ) : (
            receipts.items
              .slice(0, 3)
              .map((r) => (
                <Item
                  key={r.id}
                  title={r.invoice ? "NF " + r.invoice : "Entrada no depósito"}
                  detail={
                    r.damaged
                      ? r.damaged + " un. avariadas"
                      : r.discrepancy
                        ? "Conferir divergência"
                        : "Recebido hoje"
                  }
                  value={r.units + " un."}
                  urgent={r.discrepancy || r.damaged > 0}
                  href={routes.receipts + "#entrada=" + r.id}
                />
              ))
          )}
          {(receipts.truncated || receipts.items.length > 3) && (
            <Link className="ha-more" href={routes.receipts}>
              Ver todos os recebimentos
            </Link>
          )}
        </Group>
      )}
    </>
  )
}

export function HomeAgenda({
  organizationId,
  name,
  logo,
  finance,
  operations,
}: {
  organizationId: Org
  name: string
  logo?: string
  finance: boolean
  operations: boolean
}) {
  const today = useBusinessDay()
  const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "full", timeZone: "UTC" }).format(
    new Date(today),
  )
  return (
    <div className="ha">
      <div className="ha-top">
        <CompanyAvatar name={name} logo={logo} large />
        <div>
          <small>{name}</small>
          <h1>Agenda do dia</h1>
        </div>
        <time dateTime={today}>
          <CalendarDays size={16} aria-hidden />
          {date}
        </time>
      </div>
      {finance && <PayableNotice organizationId={organizationId} finance={false} home />}
      <div className="ha-grid">
        {finance && <BillGroup organizationId={organizationId} today={today} />}
        {operations && <Operations organizationId={organizationId} today={today} />}
      </div>
    </div>
  )
}
