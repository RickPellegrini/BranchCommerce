"use client"

import { useSyncExternalStore } from "react"
import { useQuery } from "convex/react"
import { ArrowRight, BellRing } from "lucide-react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { brDate, businessDay, calendarSummary } from "@/lib/finance/payment-calendar"
import "./payables.css"

function subscribe(refresh: () => void) {
  const timer = window.setInterval(refresh, 30_000)
  document.addEventListener("visibilitychange", refresh)
  window.addEventListener("focus", refresh)
  return () => {
    clearInterval(timer)
    document.removeEventListener("visibilitychange", refresh)
    window.removeEventListener("focus", refresh)
  }
}

// A query is renewed only if the local business date changed, including after sleep.
export const useBusinessDay = () => useSyncExternalStore(subscribe, businessDay, businessDay)
export const dueHref = "/financeiro?tab=payables&due=1"

export function PayableNotice({
  organizationId,
  finance,
}: {
  organizationId: Id<"organizations">
  finance: boolean
}) {
  const today = useBusinessDay()
  const params = useSearchParams()
  const inReminders = finance && params.get("tab") === "payables" && params.get("due") === "1"
  const data = useQuery(api.payables.upcoming, inReminders ? "skip" : { organizationId, today })
  const prefs = useQuery(api.ops.preferences, inReminders ? "skip" : { organizationId })
  const rows = data?.rows.filter(
    (r) =>
      r.dueDate <= today ||
      (prefs?.alertDays ?? [7, 3, 1]).includes(
        (Date.parse(r.dueDate) - Date.parse(today)) / 86400000,
      ),
  )
  if (!data || !rows?.length || inReminders) return null
  const { late, today: due, pending, open } = calendarSummary(rows, today)
  const items = [
    late.count ? late.count + (late.count === 1 ? " vencida" : " vencidas") : "",
    due.count ? due.count + (due.count === 1 ? " vence hoje" : " vencem hoje") : "",
    pending.count ? pending.count + " a vencer" : "",
  ].filter(Boolean)
  const first = rows[0]
  return (
    <div className={`bc-due-banner ${late.count ? "is-late" : ""}`} role="status">
      <BellRing size={20} aria-hidden="true" />
      <div>
        <strong>Contas a pagar</strong>
        <span>
          {data.truncated ? "Lista parcial · " : ""}
          {items.join(" · ")}
        </span>
        <p>
          {first.title} · {brDate(first.dueDate)}
          {!data.truncated && <> · {formatReais(open.cents / 100)} em aberto neste aviso</>}
        </p>
      </div>
      <Link href={dueHref}>
        Ver pendências <ArrowRight size={15} aria-hidden="true" />
      </Link>
    </div>
  )
}
const currency = new Intl.NumberFormat("pt-BR", { currency: "BRL", style: "currency" })
export const formatReais = (value: number) => currency.format(value)
