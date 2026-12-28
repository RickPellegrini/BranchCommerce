"use client"

import Link from "next/link"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { Building2, CalendarClock, TicketPercent } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { Button, Input, PageHeader, Section } from "@/components/workspace/primitives"
import { ConnectionStatus } from "@/components/organizations/connection-status"
import { day, money, PaymentHistory, planNames, Status } from "./shared"
import { businessDate, DAY, dateAt, endingSoon, totals, type Company } from "./overview"
import "./billing.css"

export function PlatformBilling() {
  const { isAuthenticated } = useConvexAuth()
  const activate = useMutation(api.platformOrganizations.activateOwner)
  const [access, setAccess] = useState<"checking" | "verified" | "denied">("checking")
  useEffect(() => {
    if (!isAuthenticated) return
    let active = true
    void activate({}).then(
      () => {
        if (active) setAccess("verified")
      },
      () => {
        if (active) setAccess("denied")
      },
    )
    return () => {
      active = false
    }
  }, [isAuthenticated, activate])
  if (!isAuthenticated || access === "checking") return <ConnectionStatus />
  if (access === "denied")
    return <p role="alert">Não foi possível verificar a identidade do titular da plataforma.</p>
  return <Overview />
}

function Overview() {
  const data = useQuery(api.billing.overview, {})
  const [now, setNow] = useState(Date.now)
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState("")
  const [selected, setSelected] = useState("")
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  if (!data) return <ConnectionStatus />
  const companies: Company[] = data.companies
  const stats = totals(companies, now)
  const filtered = companies.filter(
    (c) =>
      c.name.toLowerCase().includes(query.trim().toLowerCase()) &&
      (!filter || (filter === "ending" ? endingSoon(c, now) : c.status === filter)),
  )
  const company = filtered.find((c) => c.organizationId === selected)
  return (
    <main className="bc-onboarding !block">
      <div className="bc-billing bc-stack bc-content">
        <PageHeader
          title="Assinaturas da plataforma"
          description="Cobranças da Branch por empresa. Todos os prazos usam o horário de Brasília."
          action={
            <Button asChild variant="outline">
              <Link href="/admin/organizacoes">Empresas</Link>
            </Button>
          }
        />
        {data.partial && (
          <p className="bc-alert" role="status">
            Visão parcial. Os indicadores consideram apenas as empresas carregadas. Este painel
            mostra até 150 empresas, 100 pagamentos e 100 cupons.
          </p>
        )}
        <div className="bc-billing-grid">
          <div className="bc-panel bc-billing-summary">
            <p>Receita recorrente mensal</p>
            <strong className="bc-billing-price">{money(stats.mrr)}</strong>
            <p className="bc-subtle">Projeção anual de {money(stats.arr)}</p>
          </div>
          <div className="bc-panel">
            <p>Planos mensais ativos</p>
            <strong className="bc-billing-price">{stats.hunter + stats.gestao}</strong>
            <p className="bc-subtle">
              {stats.hunter} Hunter · {stats.gestao} Gestão
            </p>
          </div>
          <div className="bc-panel">
            <p>Mentorias em andamento</p>
            <strong className="bc-billing-price">{stats.mentoring}</strong>
            <p className="bc-subtle">Fim nos próximos 30 dias · {stats.ending}</p>
          </div>
          <div className="bc-panel">
            <p>Empresas em atraso</p>
            <strong className="bc-billing-price">{stats.late}</strong>
            <p className="bc-subtle">Planos cancelados · {stats.cancelled}</p>
          </div>
        </div>
        <p className="bc-subtle">
          A projeção usa as mensalidades ativas com renovação automática, antes das taxas. Exclui
          mentorias e acessos concedidos.
        </p>
        <Section title="Planos por empresa" icon={<Building2 size={17} />}>
          <div className="bc-row mb-4">
            <Input
              type="search"
              aria-label="Buscar empresa"
              placeholder="Buscar empresa"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setSelected("")
              }}
            />
            <select
              aria-label="Filtrar por situação"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value)
                setSelected("")
              }}
            >
              <option value="">Todas as situações</option>
              <option value="scheduled">Mentoria aprovada antes do início</option>
              <option value="ending">Mentoria termina em 30 dias</option>
              <option value="late">Em atraso</option>
              <option value="pending">Pagamento pendente</option>
              <option value="review">Em análise</option>
              <option value="active">Ativo</option>
              <option value="granted">Acesso concedido</option>
              <option value="cancelled">Cancelado</option>
              <option value="expired">Encerrado</option>
              <option value="none">Sem plano</option>
            </select>
          </div>
          {company && (
            <ManageCompany
              key={company.organizationId + company.status}
              company={company}
              now={now}
              close={() => setSelected("")}
            />
          )}
          {!filtered.length ? (
            <p className="bc-empty">Nenhuma empresa encontrada.</p>
          ) : (
            <div className="bc-table-wrap">
              <table className="bc-table">
                <thead>
                  <tr>
                    <th>Empresa</th>
                    <th>Plano</th>
                    <th>Situação</th>
                    <th>Valor</th>
                    <th>Fim do período</th>
                    <th>Acesso</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((c) => (
                    <tr key={c.organizationId}>
                      <td>
                        <strong>{c.name}</strong>
                      </td>
                      <td>{c.plan ? planNames[c.plan] : "—"}</td>
                      <td>
                        <Status value={c.status} startsAt={c.startsAt} />
                      </td>
                      <td>
                        {c.amountCents !== null && c.status !== "granted"
                          ? money(c.amountCents)
                          : "—"}
                      </td>
                      <td>{c.until ? day(c.until) : "—"}</td>
                      <td>
                        {!["internal", "disabled"].includes(c.status) && (
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={`Gerenciar ${c.name}`}
                            aria-expanded={selected === c.organizationId}
                            onClick={() =>
                              setSelected(c.organizationId === selected ? "" : c.organizationId)
                            }
                          >
                            Gerenciar
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
        <PaymentHistory payments={data.payments} admin />
        <Coupons now={now} coupons={data.coupons} />
      </div>
    </main>
  )
}

function ManageCompany({
  company,
  now,
  close,
}: {
  company: Company
  now: number
  close: () => void
}) {
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    form.current?.scrollIntoView?.({ block: "nearest" })
  }, [company.organizationId])
  const schedule = useMutation(api.billing.schedule)
  const grant = useMutation(api.billing.grant)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const { organizationId, status, startsAt, grantedUntil, name } = company
  const needsSchedule = status === "scheduled" && company.plan === "mentoria" && !startsAt
  const revoke = !needsSchedule && !!grantedUntil && grantedUntil > now
  const allowGrant =
    !company.renewing &&
    (status === "none" ||
      status === "expired" ||
      (status === "cancelled" && (!company.until || company.until <= now)))
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const input = new FormData(e.currentTarget)
    const date = String(input.get("date") || "")
    const plan = input.get("plan") === "gestao" ? "gestao" : "hunter"
    const reason = String(input.get("reason") ?? "").trim()
    const until = dateAt(date, true)
    const starts = dateAt(date)
    if (!revoke && !Number.isFinite(starts)) return setError("Confira a data.")
    if (!needsSchedule && reason.length < 5)
      return setError("Informe um motivo com pelo menos cinco caracteres.")
    const question = needsSchedule
      ? `Iniciar os três meses da mentoria de ${name} em ${day(starts)}?`
      : revoke
        ? `Revogar o acesso temporário de ${name} agora?`
        : `Conceder ${planNames[plan]} a ${name} sem cobrança até ${day(until)}?`
    if (!window.confirm(question)) return
    setBusy(true)
    setError("")
    try {
      if (needsSchedule) await schedule({ organizationId, startsAt: starts })
      else
        await grant({
          organizationId,
          plan: revoke ? null : plan,
          until: revoke ? 0 : until,
          reason,
        })
      close()
    } catch {
      setError("Não foi possível confirmar a alteração. Confira a data e a situação da empresa.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="bc-alert bc-stack mb-4" ref={form}>
      <div className="bc-row bc-between">
        <strong>{name}</strong>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          Fechar
        </Button>
      </div>
      {error && (
        <p role="alert" className="bc-alert error">
          {error}
        </p>
      )}
      {startsAt && company.plan === "mentoria" && <p>Início da mentoria em {day(startsAt)}</p>}
      {needsSchedule || revoke || allowGrant ? (
        <>
          {revoke && <p>Concessão atual até {day(grantedUntil)}.</p>}
          <div className="bc-row items-end">
            {!needsSchedule && !revoke && (
              <label className="bc-field">
                Plano temporário
                <select name="plan">
                  <option value="hunter">Hunter</option>
                  <option value="gestao">Gestão</option>
                </select>
              </label>
            )}
            {!revoke && (
              <label className="bc-field">
                {needsSchedule ? "Início combinado" : "Último dia de acesso"}
                <Input
                  name="date"
                  type="date"
                  required
                  min={businessDate(now)}
                  max={businessDate(now + (needsSchedule ? 366 : 365) * DAY)}
                />
              </label>
            )}
            {!needsSchedule && (
              <label className="bc-field">
                Motivo para o histórico
                <Input name="reason" required minLength={5} maxLength={300} />
              </label>
            )}
            <Button variant={revoke ? "destructive" : "default"} disabled={busy}>
              <CalendarClock size={16} />
              {needsSchedule ? "Confirmar início" : revoke ? "Revogar acesso" : "Conceder acesso"}
            </Button>
          </div>
        </>
      ) : (
        <p>
          A empresa já tem uma contratação ou uma pendência. A concessão manual está indisponível.
        </p>
      )}
    </form>
  )
}

type Coupon = { code: string; percent: number; until: number }

function Coupons({ now, coupons }: { now: number; coupons: Coupon[] }) {
  const save = useMutation(api.billing.coupon)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState("")
  async function update(item: Coupon, form?: HTMLFormElement) {
    if (busy) return
    if (
      !window.confirm(
        item.until
          ? `Ativar ${item.code} com ${item.percent}% de desconto na mentoria até ${day(item.until)}?`
          : `Desativar o cupom ${item.code}?`,
      )
    )
      return
    setBusy(true)
    try {
      await save(item)
      form?.reset()
      setFeedback(item.until ? "Cupom salvo." : "Cupom desativado.")
    } catch {
      setFeedback("Não foi possível salvar o cupom. Confira os dados e tente novamente.")
    } finally {
      setBusy(false)
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const input = new FormData(e.currentTarget)
    const code = String(input.get("code")).trim().toUpperCase()
    const percent = Number(input.get("percent"))
    const until = dateAt(String(input.get("date")), true)
    if (
      !/^[A-Z0-9_-]{3,32}$/.test(code) ||
      !Number.isInteger(percent) ||
      percent < 1 ||
      percent > 90
    )
      return setFeedback(
        "Use um código de 3 a 32 caracteres com letras, números, hífen ou sublinhado e um desconto inteiro de 1 a 90%.",
      )
    void update({ code, percent, until }, e.currentTarget)
  }
  return (
    <Section
      title="Cupons da mentoria"
      icon={<TicketPercent size={17} />}
      description="O desconto se aplica somente ao pagamento único da mentoria."
    >
      <form className="bc-row items-end mb-4" onSubmit={submit}>
        <label className="bc-field">
          Código
          <Input required name="code" autoComplete="off" minLength={3} maxLength={32} />
        </label>
        <label className="bc-field">
          Desconto (%)
          <Input name="percent" type="number" min={1} max={90} required />
        </label>
        <label className="bc-field">
          Válido até
          <Input
            required
            type="date"
            name="date"
            min={businessDate(now)}
            max={businessDate(now + 365 * DAY)}
          />
        </label>
        <Button disabled={busy}>Salvar cupom</Button>
      </form>
      {feedback && (
        <p role="status" className="bc-alert">
          {feedback}
        </p>
      )}
      {coupons.map((c) => (
        <div key={c.code} className="bc-row bc-between mt-3">
          <p>
            <strong>{c.code}</strong> · {c.percent}% {c.until > 0 ? `até ${day(c.until)}` : ""}
          </p>
          {c.until > now ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void update({ ...c, until: 0 })}
            >
              Desativar
            </Button>
          ) : (
            <span className="bc-tag">Inativo</span>
          )}
        </div>
      ))}
    </Section>
  )
}
