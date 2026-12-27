"use client"

import { useSyncExternalStore } from "react"
import { useQuery } from "convex/react"
import { ArrowRight, BellRing } from "lucide-react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { brDate, businessDay, calendarSummary } from "@/lib/finance/payment-calendar"
import { dayGap, upcomingRows } from "./payment-view"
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
  home = false,
}: {
  organizationId: Id<"organizations">
  finance: boolean
  home?: boolean
}) {
  const today = useBusinessDay()
  const params = useSearchParams()
  const inReminders = finance && params.get("tab") === "payables" && params.get("due") === "1"
  const data = useQuery(
    api.payables.upcoming,
    inReminders ? "skip" : home ? { organizationId, today, days: 30 } : { organizationId, today },
  )
  const prefs = useQuery(api.ops.preferences, inReminders ? "skip" : { organizationId })
  const rows = upcomingRows(data).filter(
    (r) => r.dueDate <= today || (prefs?.alertDays ?? [7, 3, 1]).includes(dayGap(r.dueDate, today)),
  )
  if (!data || !prefs || !rows.length || inReminders) return null
  const { late, today: due, pending, open } = calendarSummary(rows, today)
  const items = [
    late.count ? late.count + (late.count === 1 ? " vencida" : " vencidas") : "",
    due.count ? due.count + (due.count === 1 ? " vence hoje" : " vencem hoje") : "",
    pending.count ? pending.count + " a vencer" : "",
  ].filter(Boolean)
  const forecast = rows.some((r) => "forecastOnly" in r || r.forecast)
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
          {rows
            .slice(0, 2)
            .map((r) => r.title + " · " + brDate(r.dueDate))
            .join("  /  ")}
          {rows.length > 2 && " e mais " + (rows.length - 2)}
          {!data.truncated && (
            <>
              {" "}
              · {formatReais(open.cents / 100)} {forecast ? "com previsões" : "em aberto"}
            </>
          )}
        </p>
      </div>
      <Link href={dueHref}>
        Ver contas <ArrowRight size={15} aria-hidden="true" />
      </Link>
    </div>
  )
}
const currency = new Intl.NumberFormat("pt-BR", { currency: "BRL", style: "currency" })
export const formatReais = (value: number) => currency.format(value)
