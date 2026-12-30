"use client"

import { useMutation, useQuery } from "convex/react"
import { useState } from "react"
import Link from "next/link"
import { CalendarClock, Landmark } from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { brDate, expectedDasDate, stepMonth } from "@/lib/finance/payment-calendar"
import { dayGap } from "./payment-view"
import { Button } from "./primitives"

type Props = {
  organizationId: Id<"organizations">
  month: string
  today: string
  days?: 7 | 30
  register: (period: string) => void
}

// A reminder is not a payable. Only a confirmed guide enters the financial totals.
export function DasReminder({ organizationId, month, today, days, register }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const setStart = useMutation(api.payables.setDasReminder)
  const current = today.slice(0, 7)
  const selected = days ? current : month
  const data = useQuery(
    api.payables.dasReminder,
    selected < "2000-02" ? "skip" : { organizationId, month: selected },
  )
  const next = stepMonth(selected, 1)
  const showNext =
    selected === current &&
    next <= "2099-12" &&
    !!data?.startMonth &&
    data.startMonth <= next &&
    dayGap(expectedDasDate(next), today) <= (days ?? 30)
  const following = useQuery(
    api.payables.dasReminder,
    showNext ? { organizationId, month: next } : "skip",
  )
  if (!data) return null
  const first = selected < current ? current : selected
  const enabled = !!data.startMonth
  async function toggle() {
    if (busy) return
    setError("")
    setBusy(true)
    try {
      await setStart({ organizationId, startMonth: enabled ? null : first })
    } catch {
      setError(
        "Não foi possível salvar o lembrete da empresa. Confira sua permissão e tente novamente.",
      )
    } finally {
      setBusy(false)
    }
  }
  function pending(target: string, state: typeof data | undefined) {
    if (!state?.startMonth || target < state.startMonth || state.covered) return null
    const date = expectedDasDate(target)
    if (days && dayGap(date, today) > days) return null
    const period = stepMonth(target, -1)
    return (
      <section
        className={"bc-due-banner bp-das" + (date < today ? " is-late" : "")}
        aria-label={"DAS de " + brDate(period)}
      >
        <Landmark size={19} aria-hidden="true" />
        <div>
          <strong>DAS · {brDate(period)}</strong>
          <span>
            {state.partial
              ? "Conferir lançamentos"
              : date < today
                ? "Verificar guia"
                : "Aguardando guia"}
          </span>
          <p>
            Vencimento previsto em {brDate(date)} ·{" "}
            {state.partial
              ? "Histórico incompleto. Confira o caixa e as contas do mês."
              : "Valor a confirmar, fora dos totais."}
          </p>
        </div>
        {period <= current && (
          <Link
            className="bc-button bc-button-outline bc-button-size-sm"
            href={"/financeiro?tab=dre&month=" + period + "&das=1"}
          >
            Conferir DAS
          </Link>
        )}
        {!state.partial && (
          <Button variant="outline" size="sm" type="button" onClick={() => register(period)}>
            Registrar guia
          </Button>
        )}
      </section>
    )
  }
  return (
    <>
      {!days && (
        <details className="bp-das-control">
          <summary>
            <CalendarClock size={16} aria-hidden="true" />
            DAS mensal · {enabled ? "Lembrete ativo" : "Configurar lembrete"}
          </summary>
          <div className="bp-tools">
            <p className="bp-help">
              A partir de {brDate(data.startMonth ?? first)}, a empresa vê um aviso por mês sobre o
              Simples Nacional do mês anterior. O valor entra nas contas quando você registrar a
              guia. Desativar preserva as contas já lançadas.
            </p>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={toggle}>
              {busy ? "Salvando…" : enabled ? "Desativar lembrete" : "Ativar lembrete mensal"}
            </Button>
          </div>
          {error && <p role="alert">{error}</p>}
        </details>
      )}
      {pending(selected, data)}
      {showNext && pending(next, following)}
    </>
  )
}
