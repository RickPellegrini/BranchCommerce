"use client"

import Link from "next/link"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { Fragment, useEffect, useRef, useState, type FormEvent } from "react"
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarClock,
  ChartNoAxesColumn,
  ChevronDown,
  CircleAlert,
  GraduationCap,
  Mail,
  Search,
  TicketPercent,
  TrendingUp,
  WalletCards,
  X,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import { Button, Input, PageHeader, Section } from "@/components/workspace/primitives"
import { ConnectionStatus } from "@/components/organizations/connection-status"
import { PaymentBadge } from "./platform-status"
import { day, money, PaymentHistory, planNames, Status } from "./shared"
import {
  activationSummary,
  activationRate,
  activationFilters,
  matchesActivation,
  suggestedStart,
  businessDate,
  DAY,
  dateAt,
  endingSoon,
  totals,
  type Company,
  type EmailReport,
} from "./overview"
import "./billing.css"
import "./platform-activation.css"
import "./platform-admin.css"

const foldText = (value: string) =>
  value
    .trim()
    .toLocaleLowerCase("pt-BR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")

type Scope = { companyId?: string; section?: "cupons" | "mentorias" }
export function PlatformBilling({ companyId, section }: Scope) {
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
  return (
    <Overview
      key={companyId === undefined ? "section-" + section : "company-" + companyId}
      companyId={companyId}
      section={section}
    />
  )
}

function Overview({ companyId, section }: Scope) {
  const scoped = companyId !== undefined
  const mentorship = section === "mentorias"
  const offers = section === "cupons"
  const general = !scoped && !mentorship && !offers
  const data = useQuery(
    api.billing.overview,
    scoped ? { company: companyId } : offers ? { couponsOnly: true } : {},
  )
  const [now, setNow] = useState(Date.now)
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState("")
  const [activation, setActivation] = useState("")
  const [selected, setSelected] = useState(companyId ?? "")
  const trigger = useRef<HTMLButtonElement | null>(null)
  const [notice, setNotice] = useState("")
  const filtersActive = !!(query || filter || activation)
  function reset(status = "") {
    setQuery("")
    setActivation("")
    setFilter(status)
    setSelected("")
  }
  function closePanel(message?: string) {
    setSelected("")
    setNotice(message ?? "")
    trigger.current?.focus()
  }
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  if (!data) return <ConnectionStatus />
  const companies: Company[] = data.companies.filter((c) =>
    scoped ? c.organizationId === companyId : !mentorship || c.plan === "mentoria",
  )
  const manageable = (c: Company) => !c.suspended && !["internal", "disabled"].includes(c.status)
  const stats = totals(companies, now)
  const search = foldText(query)
  const filtered = companies.filter(
    (c) =>
      matchesActivation(c, activation, now) &&
      (foldText(c.name).includes(search) ||
        (c.plan === "mentoria" && foldText(c.onboarding?.name ?? "").includes(search))) &&
      (!filter ||
        (filter === "ending"
          ? endingSoon(c, now)
          : filter === "waiting"
            ? c.status === "scheduled" && !c.startsAt
            : c.status === filter)),
  )
  const attention = data.checks && (!data.checks.enforced || !data.checks.gateway)
  const waiting = companies.filter((c) => c.status === "scheduled" && !c.startsAt).length
  const title = scoped
    ? (companies[0]?.name ?? "Empresa não encontrada")
    : offers
      ? "Cupons"
      : mentorship
        ? "Mentorias"
        : "Assinaturas da plataforma"
  const description = scoped
    ? "Plano, acesso e pagamentos desta empresa."
    : offers
      ? "Gerencie os descontos oferecidos aos participantes da mentoria."
      : mentorship
        ? "Confirme o início das mentorias e acompanhe os próximos encerramentos."
        : "Acompanhe os planos e pagamentos por empresa. Datas no horário de Brasília."
  return (
    <main className="bc-onboarding pa-admin !block">
      <div className="bc-billing bc-stack bc-content">
        <PageHeader
          title={title}
          description={description}
          action={
            general ? (
              <Link className="pa-link" href="/admin/simulador">
                Testar onboarding <ArrowRight size={15} aria-hidden />
              </Link>
            ) : (
              <Link className="pa-link" href="/admin/assinaturas">
                <ArrowLeft size={15} aria-hidden /> Todas as assinaturas
              </Link>
            )
          }
        />
        {attention && general && (
          <a className="bc-alert pa-link" href="#configuracao-cobranca">
            <CircleAlert size={17} aria-hidden /> Revise a configuração de cobrança e acesso.
          </a>
        )}
        {data.partial && (
          <p className="bc-alert" role="status">
            Visão parcial.{" "}
            {scoped
              ? "Exibindo os 100 pagamentos mais recentes desta empresa."
              : offers
                ? "Exibindo até 100 cupons."
                : "O painel considera até 150 empresas ativas, 100 pagamentos e 100 cupons. Abra a ficha em Empresas para buscar uma conta fora desta lista."}
          </p>
        )}
        {general && (
          <div className="sa-metrics pa-metrics">
            <section>
              <span>
                <TrendingUp aria-hidden />
              </span>
              <h2>Receita mensal prevista</h2>
              <b>{money(stats.mrr)}</b>
              <small>{money(stats.arr)} ao ano</small>
            </section>
            <div>
              <span>
                <WalletCards aria-hidden />
              </span>
              Renovação ativa<b>{stats.hunter + stats.gestao}</b>
              <small>
                {stats.hunter} Hunter · {stats.gestao} Gestão
              </small>
            </div>
            <Link href="/admin/assinaturas?secao=mentorias">
              <span>
                <GraduationCap aria-hidden />
              </span>
              Mentorias em curso<b>{stats.mentoring}</b>
              <small>
                Ver mentorias <ArrowRight aria-hidden />
              </small>
            </Link>
            <button
              type="button"
              aria-pressed={filter === "late"}
              onClick={() => reset(filter === "late" ? "" : "late")}
            >
              <span>
                <CircleAlert aria-hidden />
              </span>
              Empresas em atraso<b>{stats.late}</b>
              <small>
                {filter === "late" ? "Ver todas" : "Ver atrasos"} <ArrowRight aria-hidden />
              </small>
            </button>
          </div>
        )}
        {notice && (
          <p role="status" className="bc-alert">
            {notice}
          </p>
        )}
        {scoped && companies[0]?.suspended && (
          <p className="bc-alert" role="status">
            Empresa suspensa. O acesso foi bloqueado, mas a suspensão não altera as cobranças no
            Mercado Pago.
          </p>
        )}
        {!offers && (
          <Section
            title={
              scoped
                ? "Assinatura"
                : mentorship
                  ? "Acompanhamento das mentorias"
                  : "Planos por empresa"
            }
            icon={<Building2 size={17} />}
          >
            {mentorship && (
              <div className="pa-shortcuts">
                <button
                  type="button"
                  aria-pressed={filter === "waiting"}
                  onClick={() => reset(filter === "waiting" ? "" : "waiting")}
                >
                  A agendar <b>{waiting}</b>
                </button>
                <button
                  type="button"
                  aria-pressed={filter === "ending"}
                  onClick={() => reset(filter === "ending" ? "" : "ending")}
                >
                  Fim em até 30 dias <b>{stats.ending}</b>
                </button>
                <Link className="pa-link" href="/admin/assinaturas?secao=cupons">
                  Ver cupons <ArrowRight size={15} aria-hidden />
                </Link>
              </div>
            )}
            {!scoped && (
              <>
                <div className="pa-filters">
                  <label className="pa-search">
                    <Search size={16} aria-hidden />
                    <Input
                      type="search"
                      aria-label="Buscar empresa"
                      placeholder={mentorship ? "Empresa ou participante" : "Buscar empresa"}
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value)
                        setSelected("")
                      }}
                    />
                  </label>
                  <select
                    aria-label="Filtrar por situação"
                    value={filter}
                    onChange={(e) => {
                      setFilter(e.target.value)
                      setSelected("")
                    }}
                  >
                    <option value="">Todas as situações</option>
                    <option value="waiting">Aguardando agendamento</option>
                    <option value="scheduled">Mentoria antes do início</option>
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
                  <select
                    aria-label="Filtrar por ativação"
                    value={activation}
                    onChange={(event) => {
                      setActivation(event.target.value)
                      setSelected("")
                    }}
                  >
                    <option value="">Todas as etapas</option>
                    {Object.entries(activationFilters).map(([key, label]) => (
                      <option value={key} key={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="pa-count">
                  <span role="status">
                    {filtered.length} de {companies.length}{" "}
                    {companies.length === 1 ? "empresa" : "empresas"}
                  </span>
                  {filtersActive && (
                    <button className="pa-link" type="button" onClick={() => reset()}>
                      <X size={14} aria-hidden /> Limpar filtros
                    </button>
                  )}
                </div>
              </>
            )}
            {!filtered.length ? (
              <p className="bc-empty">
                {filtersActive
                  ? "Nenhuma empresa corresponde à busca e aos filtros."
                  : mentorship
                    ? "Nenhuma mentoria nesta lista."
                    : "Nenhuma empresa encontrada."}
              </p>
            ) : (
              <table className="bc-table pa-companies">
                <thead>
                  <tr>
                    <th>{scoped ? "Plano" : "Empresa e plano"}</th>
                    <th>Situação</th>
                    <th>Cobrança do período</th>
                    <th>Fim do período</th>
                    <th>Ativação</th>
                    <th className="text-right">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((c) => {
                    const expanded = c.organizationId === selected && manageable(c)
                    return (
                      <Fragment key={c.organizationId}>
                        <tr className="pa-company" data-open={expanded}>
                          <td>
                            {scoped ? (
                              <strong>
                                {c.plan
                                  ? planNames[c.plan]
                                  : c.status === "internal"
                                    ? "Uso interno"
                                    : "Sem plano"}
                              </strong>
                            ) : (
                              <>
                                <strong>{c.name}</strong>
                                {c.plan && <small>{planNames[c.plan]}</small>}
                              </>
                            )}
                            {mentorship && c.onboarding?.name && <small>{c.onboarding.name}</small>}
                          </td>
                          <td data-label="Situação">
                            <Status value={c.status} startsAt={c.startsAt} />
                          </td>
                          <td data-label="Cobrança do período">
                            {c.paymentStatus ? (
                              <PaymentBadge value={c.paymentStatus} />
                            ) : (
                              "A confirmar"
                            )}
                            {c.plan && c.amountCents !== null && c.status !== "granted" && (
                              <small>
                                {money(c.amountCents)} {c.plan === "mentoria" ? "· único" : "/ mês"}
                              </small>
                            )}
                          </td>
                          <td data-label="Fim do período">{c.until ? day(c.until) : "—"}</td>
                          <td data-label="Ativação">
                            <ActivationProgress company={c} now={now} />
                          </td>
                          <td>
                            {manageable(c) && (
                              <Button
                                variant="outline"
                                size="sm"
                                aria-label={`${expanded ? "Recolher" : "Gerenciar"} ${c.name}`}
                                aria-expanded={expanded}
                                onClick={(e) => {
                                  trigger.current = e.currentTarget
                                  setNotice("")
                                  setSelected(expanded ? "" : c.organizationId)
                                }}
                              >
                                {expanded ? "Recolher" : "Gerenciar"}
                                <ChevronDown aria-hidden size={14} />
                              </Button>
                            )}
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="pa-inline">
                            <td colSpan={6}>
                              <ManageCompany
                                key={c.organizationId + c.status}
                                company={c}
                                scoped={scoped}
                                now={now}
                                close={closePanel}
                              />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            )}
          </Section>
        )}
        {scoped &&
          companies.length > 0 &&
          (data.payments.length ? (
            <PaymentHistory payments={data.payments} admin />
          ) : (
            <p className="bc-subtle">Nenhum pagamento registrado para esta empresa.</p>
          ))}
        {general && (
          <>
            {data.payments.length > 0 && (
              <details className="pa-fold">
                <summary>
                  Pagamentos recentes ({data.payments.length}) <ChevronDown size={17} aria-hidden />
                </summary>
                <PaymentHistory payments={data.payments} admin />
              </details>
            )}
            <details className="pa-fold" id="configuracao-cobranca" open={!!attention}>
              <summary>
                Ativação e configuração de cobrança <ChevronDown size={17} aria-hidden />
              </summary>
              {data.checks && (
                <div className="bc-row" aria-label="Configuração de assinaturas">
                  <span className={data.checks.enforced ? "bc-tag good" : "bc-tag bad"}>
                    {data.checks.enforced
                      ? "Controle de acesso por plano ativo"
                      : "Confira o controle de acesso das empresas externas"}
                  </span>
                  <span className={data.checks.gateway ? "bc-tag good" : "bc-tag warn"}>
                    {data.checks.gateway
                      ? "Mercado Pago configurado em produção"
                      : "Confira a configuração de produção do Mercado Pago"}
                  </span>
                  <span className="bc-tag">
                    {data.checks.trial
                      ? "Avaliação gratuita habilitada"
                      : "Avaliação gratuita desativada"}
                  </span>
                </div>
              )}

              <p className="bc-subtle">
                A projeção inclui períodos pagos de empresas ativas com renovação autorizada, antes
                das taxas. Exclui mentorias e acessos concedidos. Há {stats.cancelled} planos
                cancelados e {stats.ending} mentorias com fim em até 30 dias.
              </p>
              <Activation companies={companies} now={now} mail={data.mail} />
            </details>
            <details className="pa-fold">
              <summary>
                Cupons da mentoria ({data.coupons.length}) <ChevronDown size={17} aria-hidden />
              </summary>
              <Coupons now={now} coupons={data.coupons} />
            </details>
          </>
        )}
        {offers && <Coupons now={now} coupons={data.coupons} />}
        <Link className="pa-link" href="/admin/organizacoes">
          <ArrowLeft size={15} aria-hidden /> Voltar para empresas
        </Link>
      </div>
    </main>
  )
}

function Activation({
  companies,
  now,
  mail,
}: {
  companies: Company[]
  now: number
  mail?: EmailReport
}) {
  const stats = activationSummary(companies, now)
  const stages = [
    ["Empresas cadastradas", stats.eligible],
    ["Já teve pagamento aprovado", stats.paid],
    ["Primeiro uso registrado", stats.used],
    ["Guia concluído", stats.complete],
  ] as const
  const cancellationRate = activationRate(stats.cancelled, stats.eligible)
  return (
    <Section title="Funil de ativação" icon={<ChartNoAxesColumn size={17} />}>
      <div className="pa-overview">
        <ol className="pa-stages">
          {stages.map(([label, count]) => (
            <li key={label}>
              <span>{label}</span>
              <strong>{count}</strong>
              <span className="bc-subtle">{activationRate(count, stats.eligible)}</span>
              <progress aria-label={label} max={stats.eligible || 1} value={count} />
            </li>
          ))}
        </ol>
        <div className="pa-breakdown">
          <div>
            <strong>{stats.abandoned}</strong>
            <span>Checkouts sem conclusão há pelo menos 24 h</span>
          </div>
          <div>
            <strong>{stats.never}</strong>
            <span>Planos pagos ativos sem uso registrado</span>
          </div>
          <div>
            <strong>{stats.requested}</strong>
            <span>Datas de mentoria para confirmar</span>
          </div>
          <div>
            <strong>{stats.cancelled}</strong>
            <span>Contratos cancelados · {cancellationRate} das empresas</span>
          </div>
        </div>
      </div>
      <p className="bc-subtle mt-4">
        {stats.unknown} sem histórico de visitas. A medição de uso acompanha o titular desde o
        início do rastreamento. Sem histórico, não é possível afirmar que a empresa nunca usou o
        produto.
      </p>
      <details className="pa-source">
        <summary>Como a conversão é calculada</summary>
        <p className="bc-subtle">
          Cada etapa exige a anterior. O percentual usa todas as empresas carregadas com cobrança
          habilitada. A confirmação vem de pelo menos um pagamento aprovado no histórico da empresa.
          O uso vem de uma abertura registrada do produto pelo titular. Os passos opcionais pulados
          contam para a conclusão do guia atual.
        </p>
        <p className="bc-subtle">
          O plano e o cancelamento refletem o contrato atual. Um pagamento aprovado pode ser de um
          contrato anterior. Os indicadores consideram todo o período disponível e os filtros da
          página afetam apenas a lista de empresas.
        </p>
        <div className="pa-plans">
          {(Object.keys(planNames) as Array<keyof typeof planNames>).map((plan) => {
            const group = companies.filter((c) => c.plan === plan && c.onboarding)
            const approved = group.filter((c) => c.onboarding?.paid).length
            return (
              <div key={plan}>
                <strong>{planNames[plan]}</strong>
                <p>
                  {approved} de {group.length} com pagamento aprovado ·{" "}
                  {activationRate(approved, group.length)}
                </p>
              </div>
            )
          })}
        </div>
      </details>
      <div className="pa-mail">
        <Mail aria-hidden size={17} />
        <strong>E-mails de acompanhamento</strong>
        {mail ? (
          <>
            <span className={"bc-tag " + (mail.configured ? "good" : "warn")}>
              {mail.configured ? "Envio configurado" : "Configuração pendente"}
            </span>
            <span className={mail.failed ? "bc-tag bad" : "bc-subtle"}>
              {mail.limited ? "Mais de 100" : mail.failed} {mail.failed === 1 ? "falha" : "falhas"}{" "}
              na fila
            </span>
          </>
        ) : (
          <span>Sem dados da fila</span>
        )}
      </div>
    </Section>
  )
}

function ActivationProgress({ company, now }: { company: Company; now: number }) {
  const info = company.onboarding
  if (!info) return <>—</>
  return (
    <div className="pa-progress">
      {info.percent !== null && (
        <span>
          <progress aria-label={"Progresso de " + company.name} value={info.percent} max={100} />
          <strong>{info.percent}%</strong>
        </span>
      )}
      <span className="bc-subtle">
        {info.firstUseAt !== null
          ? "Primeiro uso em " + day(info.firstUseAt)
          : info.tracking
            ? "Sem uso registrado"
            : "Sem histórico"}
      </span>
      {matchesActivation(company, "abandoned", now) && (
        <span className="bc-tag warn">Checkout há 24 h ou mais</span>
      )}
      {matchesActivation(company, "requested", now) && (
        <span className="bc-tag warn">Data sugerida</span>
      )}
    </div>
  )
}

function CompanyActivity({ company, now }: { company: Company; now: number }) {
  const info = company.onboarding!
  const suggested = info.requestedDate ? dateAt(info.requestedDate) : NaN
  return (
    <div className="pa-details">
      <p>
        Cadastro em {day(info.createdAt)} ·{" "}
        {info.lastSeen ? "Última visita em " + day(info.lastSeen) : "Sem histórico de visitas"}
      </p>
      {company.plan === "mentoria" && (
        <>
          {info.name && (
            <p>
              <strong>Participante</strong> {info.name}
            </p>
          )}
          {info.experience && (
            <p>
              <strong>Experiência</strong> {info.experience}
            </p>
          )}
          {info.goal && (
            <p>
              <strong>Objetivo</strong> {info.goal}
            </p>
          )}
          {info.budget && (
            <p>
              <strong>Investimento previsto</strong> {info.budget}
            </p>
          )}
          {!company.startsAt && Number.isFinite(suggested) && (
            <p>
              <strong>Data sugerida pelo participante</strong> {day(suggested)}.{" "}
              {suggestedStart(company, now)
                ? "Confirme a disponibilidade antes de agendar."
                : "A data está fora do prazo. Combine outro dia."}
            </p>
          )}
        </>
      )}
    </div>
  )
}

function ManageCompany({
  company,
  scoped,
  now,
  close,
}: {
  company: Company
  now: number
  close: (message?: string) => void
  scoped: boolean
}) {
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (scoped) return
    form.current?.focus({ preventScroll: true })
    form.current?.scrollIntoView?.({ block: "nearest" })
  }, [company.organizationId, scoped])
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
      close(
        needsSchedule
          ? `Início de ${name} confirmado para ${day(starts)}.`
          : revoke
            ? `Acesso temporário de ${name} revogado.`
            : `Acesso de ${name} concedido até ${day(until)}.`,
      )
    } catch {
      setError("Não foi possível confirmar a alteração. Confira a data e a situação da empresa.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      onSubmit={submit}
      className="pa-manage bc-stack"
      aria-label={`Acesso de ${name}`}
      tabIndex={-1}
      ref={form}
    >
      <div className="bc-row bc-between">
        <strong>
          {needsSchedule
            ? "Agendar início"
            : revoke || allowGrant
              ? "Acesso temporário"
              : "Detalhes da contratação"}
        </strong>
        <button
          type="button"
          className="pa-link"
          disabled={busy}
          onClick={() => close()}
          aria-label={`Fechar controles de ${name}`}
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      {error && (
        <p role="alert" className="bc-alert error">
          {error}
        </p>
      )}
      {!scoped && (
        <Link
          className="pa-link"
          href={"/admin/assinaturas?empresa=" + encodeURIComponent(organizationId)}
        >
          Ver pagamentos desta empresa <ArrowRight size={15} aria-hidden />
        </Link>
      )}
      {company.onboarding && <CompanyActivity company={company} now={now} />}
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
                  defaultValue={needsSchedule ? suggestedStart(company, now) : undefined}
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
        <p className="bc-subtle">
          O acesso segue o contrato atual. Para conceder uma cortesia, aguarde o fim da vigência e a
          resolução de eventuais pendências.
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
  const [query, setQuery] = useState("")
  const [activeOnly, setActiveOnly] = useState(false)
  const active = coupons.filter((c) => c.until > now).length
  const visible = coupons
    .filter((c) => (!activeOnly || c.until > now) && foldText(c.code).includes(foldText(query)))
    .sort((a, b) => Number(b.until > now) - Number(a.until > now) || a.until - b.until)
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
      if (form) setQuery("")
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
      <form className="pa-coupon-form" onSubmit={submit}>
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
      <div className="pa-shortcuts">
        <button type="button" aria-pressed={!activeOnly} onClick={() => setActiveOnly(false)}>
          Todos <b>{coupons.length}</b>
        </button>
        <button type="button" aria-pressed={activeOnly} onClick={() => setActiveOnly(true)}>
          Ativos <b>{active}</b>
        </button>
        <label className="pa-search">
          <Search size={16} aria-hidden />
          <Input
            type="search"
            aria-label="Buscar cupom"
            placeholder="Buscar por código"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      {!visible.length && (
        <p className="bc-subtle">
          {!coupons.length ? "Nenhum cupom criado." : "Nenhum cupom corresponde aos filtros."}
        </p>
      )}
      {visible.map((c) => (
        <div key={c.code} className="bc-row bc-between pa-coupon">
          <p>
            <strong>{c.code}</strong> · {c.percent}% {c.until > 0 ? `até ${day(c.until)}` : ""}
          </p>
          {c.until > now ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              aria-label={`Desativar ${c.code}`}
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
