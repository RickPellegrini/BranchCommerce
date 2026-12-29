"use client"

import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useMutation, usePaginatedQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import {
  Activity,
  ArrowRight,
  BadgeDollarSign,
  Building2,
  Calculator,
  ChevronDown,
  CircleAlert,
  CirclePause,
  Copy,
  Download,
  Eye,
  FileClock,
  History,
  Mail,
  MessageCircle,
  Plug,
  ReceiptText,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Users,
  WalletCards,
  X,
  type LucideIcon,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import { alerts, normalize, product, roles, type Client as Company } from "./directory-model"
import { allowedPage } from "@/lib/tenant/navigation"
import { billingNavigation } from "@/components/billing/navigation"
import { day, money, planNames, Status } from "@/components/billing/shared"
import { PaymentBadge, renewalLabels } from "@/components/billing/platform-status"
import { Button } from "@/components/workspace/primitives"
import { moduleId, sidebarItems } from "@/components/workspace/sidebar-items"
import { sidebarExplanation } from "@/components/onboarding/sidebar-guide"
import "./company-drawer.css"

type Inspection = FunctionReturnType<typeof api.platformConsole.inspect>
type Member = Company["members"][number]
const sections = {
  resumo: "Resumo",
  assinatura: "Assinatura",
  equipe: "Equipe",
  diagnostico: "Diagnóstico",
  historico: "Histórico",
  suporte: "Suporte",
}
export type CompanyDrawerTab = keyof typeof sections
type Props = { company: Company; onClose: () => void; initialTab?: CompanyDrawerTab }
const sectionKeys = Object.keys(sections) as CompanyDrawerTab[]
type Go = (tab: CompanyDrawerTab, memberId?: string) => void
const states = { active: "Ativa", suspended: "Suspensa", archived: "Arquivada" }
const accountDate = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
})
function when(t: number | null | undefined) {
  return t ? accountDate.format(t) : "Sem registro"
}
function initials(s: string) {
  return s
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.slice(0, 1))
    .join("")
    .toUpperCase()
}
function Card({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon
  title: string
  children: ReactNode
}) {
  return (
    <section className="co-card">
      <h3>
        <Icon size={18} aria-hidden />
        {title}
      </h3>
      {children}
    </section>
  )
}
function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="co-facts">
      {items.map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
function products(c: Company) {
  if (c.organizationStatus !== "active") return "Acesso bloqueado"
  if (!c.loginCount && !c.teamPartial) return "Sem membros ativos"
  return (
    [c.hunter && "Hunter", c.gestao && "Gestão"].filter(Boolean).join(" e ") ||
    "Sem acesso ao produto"
  )
}
function subscriptionLabel(c: Company) {
  return c.plan ? planNames[c.plan] : c.status === "internal" ? "Empresa interna" : "Sem plano"
}
function price(c: Company) {
  if (c.status === "granted") return "Acesso concedido"
  if (c.status === "internal") return "Isenta"
  if (!c.plan || c.amountCents === null) return "—"
  return money(c.amountCents) + (c.plan === "mentoria" ? " · único" : " / mês")
}

export function CompanyDrawer(props: Props) {
  // A different company must never inherit a loaded report or a pending action.
  return <CompanyPanel key={props.company.organizationId} {...props} />
}
function CompanyPanel({ company: c, onClose, initialTab = "resumo" }: Props) {
  const titleId = useId()
  const panelId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const nav = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [{ tab, memberId }, setPage] = useState({ tab: initialTab, memberId: "" })
  const [version, setVersion] = useState(0)
  const [message, setMessage] = useState("")
  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    nav.current
      ?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      ?.focus({ preventScroll: true })
    return () => modal.close()
  }, [])
  function go(next: CompanyDrawerTab, person = "") {
    if (body.current) body.current.scrollTop = 0
    nav.current
      ?.querySelectorAll("button")
      [sectionKeys.indexOf(next)]?.focus({ preventScroll: true })
    setPage({ tab: next, memberId: person })
  }
  function refresh() {
    if (body.current) body.current.scrollTop = 0
    setVersion((v) => v + 1)
  }
  return (
    <dialog
      aria-labelledby={titleId}
      className="co-drawer"
      ref={dialog}
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === dialog.current && e.clientX < e.currentTarget.getBoundingClientRect().left)
          onClose()
      }}
    >
      <div className="co-head">
        <div className="co-line">
          <span className="co-avatar" aria-hidden>
            {initials(c.name)}
          </span>
          <div className="co-grow">
            <h2 id={titleId} title={c.name}>
              {c.name}
            </h2>
            <p>
              <span data-state={c.organizationStatus}>{states[c.organizationStatus]}</span> ·{" "}
              {product(c)}
            </p>
          </div>
          <button
            type="button"
            aria-label="Atualizar ficha"
            title="Atualizar ficha"
            className="co-icon"
            onClick={refresh}
          >
            <RefreshCw size={17} aria-hidden />
          </button>
          <button type="button" aria-label="Fechar ficha" className="co-icon" onClick={onClose}>
            <X size={20} aria-hidden />
          </button>
        </div>
        <nav
          aria-label="Ficha da empresa"
          ref={nav}
          onKeyDown={(event) => {
            if (event.altKey || event.metaKey || event.ctrlKey) return
            const index = Array.from(event.currentTarget.querySelectorAll("button")).findIndex(
              (button) => button === event.target,
            )
            if (index < 0) return
            const targets = new Map([
              ["ArrowRight", index + 1],
              ["ArrowLeft", index - 1],
              ["Home", 0],
              ["End", sectionKeys.length - 1],
            ])
            const target = targets.get(event.key)
            if (target === undefined) return
            event.preventDefault()
            go(sectionKeys[(target + sectionKeys.length) % sectionKeys.length])
          }}
        >
          {sectionKeys.map((k) => (
            <button
              type="button"
              key={k}
              onClick={() => go(k)}
              aria-pressed={k === tab}
              aria-controls={panelId}
            >
              {sections[k]}
            </button>
          ))}
        </nav>
      </div>
      <div
        ref={body}
        className="co-body"
        id={panelId}
        role="region"
        aria-label={sections[tab]}
        tabIndex={0}
      >
        {message && (
          <p role="status" className="bc-alert">
            {message}
          </p>
        )}
        <AuditedReport
          key={version}
          company={c}
          go={go}
          tab={tab}
          memberId={memberId}
          retry={refresh}
          changed={(msg) => {
            setMessage(msg)
            refresh()
          }}
        />
      </div>
    </dialog>
  )
}

function AuditedReport({
  company: c,
  go,
  tab,
  memberId,
  retry,
  changed,
}: {
  company: Company
  go: Go
  tab: CompanyDrawerTab
  memberId: string
  retry: () => void
  changed: (message: string) => void
}) {
  const inspect = useMutation(api.platformConsole.inspect)
  const [data, setData] = useState<Inspection | null>(null)
  const [failed, setFailed] = useState(false)
  const organizationId = c.organizationId
  useEffect(() => {
    let active = true
    // Avoid creating two audit events for React Strict Mode's setup/cleanup cycle.
    void Promise.resolve().then(async () => {
      if (!active) return
      try {
        const result = await inspect({ organizationId })
        if (active) setData(result)
      } catch {
        if (active) setFailed(true)
      }
    })
    return () => {
      active = false
    }
  }, [inspect, organizationId])
  if (failed)
    return (
      <div className="co-card">
        <p role="alert">Não foi possível abrir a ficha. Confirme sua sessão e tente novamente.</p>
        <Button variant="outline" onClick={retry}>
          Tentar novamente
        </Button>
      </div>
    )
  if (!data)
    return (
      <p role="status" className="co-card">
        Carregando a ficha de {c.name}…
      </p>
    )
  switch (tab) {
    case "equipe":
      return c.teamPartial ? <FullTeam c={c} go={go} /> : <Team c={c} go={go} />
    case "assinatura":
      return <Plan c={c} data={data} />
    case "historico":
      return <Timeline data={data} />
    case "diagnostico":
      return <Diagnostics data={data} />
    case "suporte":
      return c.teamPartial ? (
        <FullTeam c={c} go={go} previewId={memberId} />
      ) : (
        <Support c={c} previewId={memberId} />
      )
    case "resumo":
      return <Summary c={c} go={go} changed={changed} />
  }
}

function Summary({ c, go, changed }: { c: Company; go: Go; changed: (message: string) => void }) {
  const onboarding = c.onboarding
  const warnings = alerts(c)
  return (
    <>
      {warnings.length > 0 && (
        <div className="co-warning">
          <CircleAlert size={19} aria-hidden />
          <div>
            <strong>A revisar</strong>
            {warnings.map((alert) => (
              <p key={alert}>{alert}</p>
            ))}
          </div>
        </div>
      )}
      <Card title="Situação da empresa" icon={Building2}>
        <Facts
          items={[
            ["Cadastro", states[c.organizationStatus]],
            ["Criada em", day(c.createdAt)],
            [
              c.ownerPending ? "Convite do titular" : "Proprietário",
              c.ownerEmail || "Sem titular confirmado",
            ],
            [
              "Equipe",
              c.memberCount +
                (c.teamPartial ? "+" : "") +
                (c.memberCount === 1 && !c.teamPartial ? " pessoa · " : " pessoas · ") +
                c.pendingCount +
                (c.teamPartial ? "+" : "") +
                (c.pendingCount === 1 && !c.teamPartial ? " convite" : " convites"),
            ],
            ["Produtos liberados", products(c)],
            ["Mercado Livre", c.linked ? "Conta cadastrada" : "Sem vínculo"],
          ]}
        />
        <button className="co-jump" onClick={() => go("equipe")}>
          Conferir membros e cargos <ArrowRight size={16} aria-hidden />
        </button>
      </Card>
      <Card title="Plano e cobrança" icon={WalletCards}>
        <Facts
          items={[
            ["Plano", subscriptionLabel(c)],
            ["Valor", price(c)],
            ["Pagamento do período", <PaymentBadge key="payment" value={c.paymentStatus} />],
            ["Renovação automática", renewalLabels[c.renewalStatus]],
            ["Fim do período", c.until ? day(c.until) : "—"],
            ["Último pagamento", c.lastPaidAt ? day(c.lastPaidAt) : "Sem registro"],
          ]}
        />
        <button className="co-jump" onClick={() => go("assinatura")}>
          Ver assinatura <ArrowRight size={16} aria-hidden />
        </button>
      </Card>
      <Button variant="outline" onClick={() => go("suporte")}>
        <Eye size={17} aria-hidden />
        Visualizar como cliente
      </Button>
      {onboarding && (
        <Card title="Primeiros passos" icon={Activity}>
          <Facts
            items={[
              ["Primeiro uso", when(onboarding.firstUseAt)],
              ["Última visita do titular", when(onboarding.lastSeen)],
            ]}
          />
          {onboarding.percent != null && (
            <div className="co-progress">
              <progress value={onboarding.percent} max="100" aria-label="Progresso do onboarding" />
              {onboarding.percent}%
            </div>
          )}
        </Card>
      )}
      {!c.isPlatform && c.organizationStatus !== "archived" && (
        <StatusAction key={c.organizationStatus} c={c} changed={changed} />
      )}
      <p className="co-hint">
        A consulta à ficha fica registrada no histórico da empresa. Datas e horários seguem
        Brasília.
      </p>
    </>
  )
}

function StatusAction({ c, changed }: { c: Company; changed: (message: string) => void }) {
  const suspend = useMutation(api.platformOrganizations.suspendOrganization)
  const restore = useMutation(api.platformOrganizations.reactivateOrganization)
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const isActive = c.organizationStatus === "active"
  const action = isActive ? "Suspender" : "Reativar"
  const message = isActive
    ? "A equipe perderá o acesso a esta empresa. A suspensão não cancela as cobranças do Mercado Pago."
    : "O acesso voltará a seguir o plano e as permissões de cada pessoa. A reativação não cria uma nova assinatura."
  async function submit() {
    if (busy || reason.trim().length < 5 || c.isPlatform || c.organizationStatus === "archived")
      return
    if (!window.confirm(action + " " + c.name + "? " + message)) return
    setBusy(true)
    setError("")
    try {
      await (isActive ? suspend : restore)({
        organizationId: c.organizationId,
        reason: reason.trim(),
      })
      changed(
        isActive ? "Empresa suspensa. Confira a renovação no Mercado Pago." : "Empresa reativada.",
      )
    } catch {
      setError("Não foi possível confirmar a alteração. Atualize a ficha e confira o cadastro.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="co-card co-change">
      <summary>
        <CirclePause size={17} aria-hidden />
        {action} empresa <ChevronDown size={16} aria-hidden />
      </summary>
      <p>{message}</p>
      <label>
        Motivo para o histórico
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          disabled={busy}
          minLength={5}
          maxLength={300}
          placeholder="Pelo menos 5 caracteres"
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <Button
        disabled={busy || reason.trim().length < 5}
        variant={isActive ? "destructive" : "default"}
        onClick={() => void submit()}
      >
        {busy ? "Salvando…" : action + " empresa"}
      </Button>
    </details>
  )
}

function Plan({ c, data }: { c: Company; data: Inspection }) {
  const mentorship = c.plan === "mentoria"
  const canManage =
    process.env.NEXT_PUBLIC_BRANCH_BILLING_ENABLED === "true" &&
    c.organizationStatus === "active" &&
    !["internal", "disabled"].includes(c.status)
  return (
    <>
      <Card title={subscriptionLabel(c)} icon={WalletCards}>
        <Facts
          items={[
            ["Situação do plano", <Status key="plan" value={c.status} startsAt={c.startsAt} />],
            ["Pagamento do período", <PaymentBadge key="payment" value={c.paymentStatus} />],
            ["Valor", price(c)],
            ["Renovação automática", renewalLabels[c.renewalStatus]],
            ["Produtos liberados", products(c)],
            ["Período pago até", c.paidUntil ? day(c.paidUntil) : "—"],
            ["Fim do acesso temporário", c.grantedUntil ? day(c.grantedUntil) : "—"],
            ["Cupom", c.coupon || "—"],
          ]}
        />
        {mentorship && (
          <p className="co-hint">
            Mentoria · {c.startsAt ? "Início em " + day(c.startsAt) : "Início a agendar"}
            {c.until && " · Fim em " + day(c.until)}
          </p>
        )}
        {c.renewalStatus === "cancelled" && c.paidUntil && (
          <p className="co-hint">O cancelamento da renovação preserva o período já pago.</p>
        )}
        {canManage && (
          <Link
            prefetch={false}
            href={"/admin/assinaturas?empresa=" + encodeURIComponent(c.organizationId)}
            className="co-jump"
          >
            Gerenciar assinatura <ArrowRight size={16} aria-hidden />
          </Link>
        )}
      </Card>
      <Card title="Pagamentos recentes" icon={ReceiptText}>
        {data.payments.length === 0 ? (
          <p className="co-hint">Nenhum pagamento registrado para esta empresa.</p>
        ) : (
          data.payments.map((p) => (
            <div className="co-item" key={p.paymentId}>
              <div className="co-grow">
                <strong>{money(p.amountCents)}</strong>
                <small>
                  {when(p.at)} · {p.paymentId}
                </small>
              </div>
              <Status value={p.status} />
            </div>
          ))
        )}
        {data.payments.length >= 100 && (
          <p className="co-hint">Exibindo os 100 pagamentos mais recentes.</p>
        )}
      </Card>
    </>
  )
}

// Only fetch additional scoped pages after inspection succeeds and the
// operator opens a relevant tab. The directory contains a bounded sample.
function FullTeam({ c, go, previewId }: { c: Company; go: Go; previewId?: string }) {
  const support = previewId !== undefined
  const args = { organizationId: c.organizationId }
  const members = usePaginatedQuery(api.platformConsole.members, args, { initialNumItems: 50 })
  const invites = usePaginatedQuery(api.platformConsole.invitations, support ? "skip" : args, {
    initialNumItems: 50,
  })
  if (members.status === "LoadingFirstPage" || (!support && invites.status === "LoadingFirstPage"))
    return <p role="status">Carregando a equipe…</p>
  const rows = members.results
  const active = rows.filter((m) => m.status === "active")
  const source = {
    ...c,
    members: rows,
    invitations: invites.results,
    loginCount: active.length,
    memberCount: new Set(active.map((m) => m.email || m.id)).size,
    pendingCount: invites.results.length,
    teamPartial: members.status !== "Exhausted" || (!support && invites.status !== "Exhausted"),
  }
  const moreMembers = members.status !== "Exhausted" && (
    <Button
      variant="outline"
      onClick={() => members.loadMore(50)}
      disabled={members.status !== "CanLoadMore"}
    >
      Carregar mais logins
    </Button>
  )
  if (support)
    return (
      <>
        <Support c={source} previewId={previewId} />
        {moreMembers}
      </>
    )
  return (
    <Team
      c={source}
      go={go}
      moreMembers={moreMembers}
      moreInvites={
        invites.status !== "Exhausted" && (
          <Button
            variant="outline"
            onClick={() => invites.loadMore(50)}
            disabled={invites.status !== "CanLoadMore"}
          >
            Carregar mais convites
          </Button>
        )
      }
    />
  )
}

function Team({
  c,
  go,
  moreMembers,
  moreInvites,
}: {
  c: Company
  go: Go
  moreMembers?: ReactNode
  moreInvites?: ReactNode
}) {
  const [copy, setCopy] = useState("")
  const [search, setSearch] = useState("")
  const [role, setRole] = useState("")
  const searchInput = useRef<HTMLInputElement>(null)
  const signup = "https://branchcommercehub.com/sign-up"
  const emails = new Map<string, number>()
  for (const m of c.members)
    if (m.status === "active" && m.email) emails.set(m.email, (emails.get(m.email) ?? 0) + 1)

  const query = normalize(search)
  const filtering = Boolean(query || role)
  const matches = (person: { role: Member["role"]; email: string | null; name?: string | null }) =>
    (!role || person.role === role) &&
    (!query ||
      [person.name, person.email, roles[person.role]].some(
        (value) => value && normalize(value).includes(query),
      ))
  const members = c.members.filter(matches)
  const invitations = c.invitations.filter(matches)
  const counts = new Map<string, number>()
  for (const person of [...c.members, ...c.invitations])
    counts.set(person.role, (counts.get(person.role) ?? 0) + 1)
  const full = (n: number) => n + (c.teamPartial ? "+" : "")
  return (
    <>
      <Card title="Equipe e permissões" icon={Users}>
        <div className="co-metrics">
          <span>
            Pessoas ativas<b>{full(c.memberCount)}</b>
          </span>
          <span>
            Logins ativos<b>{full(c.loginCount)}</b>
          </span>
          <span>
            Convites<b>{full(c.pendingCount)}</b>
          </span>
        </div>
        {c.teamPartial && (
          <p role="status" className="co-hint">
            A contagem e a busca consideram apenas os logins e convites carregados.
          </p>
        )}
        {c.organizationStatus !== "active" && (
          <p className="co-hint">O cadastro bloqueia o acesso mesmo para vínculos ativos.</p>
        )}
        {(filtering || c.teamPartial || c.members.length + c.invitations.length > 2) && (
          <>
            <div className="co-filters" role="group" aria-label="Filtrar equipe e convites">
              <label>
                <Search size={16} aria-hidden />
                <input
                  ref={searchInput}
                  type="search"
                  placeholder="Nome, e-mail ou cargo"
                  aria-label="Buscar na equipe e nos convites"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              <select
                aria-label="Filtrar por cargo"
                value={role}
                onChange={(event) => setRole(event.target.value)}
              >
                <option value="">Todos os cargos</option>
                {Object.entries(roles).map(([id, label]) =>
                  counts.has(id) || role === id ? (
                    <option key={id} value={id}>
                      {label} ({counts.get(id) ?? 0})
                    </option>
                  ) : null,
                )}
              </select>
            </div>
            <div className="co-results">
              <span role="status">
                {filtering &&
                  `${members.length} de ${c.members.length} ${c.members.length === 1 ? "login" : "logins"} · ${invitations.length} de ${c.invitations.length} ${c.invitations.length === 1 ? "convite" : "convites"}`}
              </span>
              {filtering && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("")
                    setRole("")
                    searchInput.current?.focus()
                  }}
                >
                  Limpar filtros
                </button>
              )}
            </div>
          </>
        )}
        {!members.length && (
          <p className="co-hint">
            {filtering ? "Nenhum membro com esses filtros." : "Nenhum membro cadastrado."}
          </p>
        )}
        {members.map((m) => {
          const duplicate = m.email && m.status === "active" && (emails.get(m.email) ?? 0) > 1
          return (
            <div className="co-item" key={m.id}>
              <span className="co-avatar" aria-hidden>
                {initials(m.name || m.email || "?")}
              </span>
              <div className="co-grow">
                <strong>{m.name || m.email || "Conta sem e-mail"}</strong>
                {m.name && m.email && <small>{m.email}</small>}
                <small>
                  {m.status === "active"
                    ? m.lastAccessAt
                      ? "Último acesso em " + when(m.lastAccessAt)
                      : "Sem acesso registrado"
                    : "Vínculo desativado"}
                </small>
                {duplicate && <small>Mesmo e-mail em outro login ativo</small>}
              </div>
              <div className="co-role">
                <span className="bc-tag">{roles[m.role]}</span>
                {c.organizationStatus === "active" && m.status === "active" && (
                  <button
                    type="button"
                    aria-label={`Ver menu de ${m.name || m.email || "login sem nome"}`}
                    onClick={() => go("suporte", m.id)}
                  >
                    <Eye size={15} aria-hidden /> Ver menu
                  </button>
                )}
              </div>
            </div>
          )
        })}
        {moreMembers}
      </Card>
      <Card title="Convites pendentes" icon={Mail}>
        {!invitations.length ? (
          <p className="co-hint">
            {filtering ? "Nenhum convite com esses filtros." : "Nenhum convite pendente."}
          </p>
        ) : (
          <>
            <p className="co-hint">
              {c.organizationStatus === "active"
                ? "Abra o canal e confira o destinatário antes de enviar."
                : "O aceite fica bloqueado enquanto a empresa estiver inativa."}
            </p>
            {invitations.map((inv) => {
              const subject = encodeURIComponent("Convite para " + c.name)
              const message = encodeURIComponent(
                "Você recebeu um convite para " +
                  c.name +
                  ". Entre ou crie sua conta com o e-mail " +
                  inv.email +
                  " em " +
                  signup,
              )
              return (
                <div key={inv.id} className="co-invite">
                  <div className="co-line">
                    <strong className="co-grow">{inv.email}</strong>
                    <span className="bc-tag">{roles[inv.role]}</span>
                  </div>
                  {c.organizationStatus === "active" && (
                    <div className="co-line">
                      <Button variant="outline" size="sm" asChild>
                        <a
                          href={
                            "mailto:" +
                            encodeURIComponent(inv.email) +
                            "?subject=" +
                            subject +
                            "&body=" +
                            message
                          }
                        >
                          <Mail size={14} aria-hidden />
                          E-mail
                        </a>
                      </Button>
                      <Button variant="outline" size="sm" asChild>
                        <a
                          href={"https://wa.me/?text=" + message}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <MessageCircle size={14} aria-hidden />
                          WhatsApp
                        </a>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(signup)
                            setCopy("Link de cadastro copiado. Envie ao endereço convidado.")
                          } catch {
                            setCopy("Link de cadastro · " + signup)
                          }
                        }}
                      >
                        <Copy size={14} aria-hidden />
                        Copiar link
                      </Button>
                    </div>
                  )}
                </div>
              )
            })}
            {copy && (
              <p className="co-hint" role="status">
                {copy}
              </p>
            )}
          </>
        )}
        {moreInvites}
      </Card>
    </>
  )
}

function Timeline({ data }: { data: Inspection }) {
  return (
    <Card title="Histórico da empresa" icon={History}>
      <p className="co-hint">
        Atividade recente registrada pela plataforma, em horário de Brasília.
      </p>
      {!data.history.length && <p>Nenhum evento disponível.</p>}
      <ol className="co-timeline">
        {data.history.map((entry) => (
          <li key={entry.id}>
            <FileClock size={16} aria-hidden />
            <div className="co-grow">
              <strong>{entry.action}</strong>
              <small>
                {when(entry.at)} · {entry.actor}
              </small>
              {entry.reason && <p>{entry.reason}</p>}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  )
}

const providers = {
  mercado_livre: "Mercado Livre",
  mercado_pago: "Mercado Pago",
  all: "Sincronização geral",
  stock: "Estoque",
}
const syncStatus = {
  idle: "Em espera",
  running: "Em andamento",
  success: "Concluída",
  failed: "Falhou",
}
const asMoney = (n: number) => money(Math.round(n * 100))
function Diagnostics({ data }: { data: Inspection }) {
  const { rule } = data
  return (
    <>
      <Card title="Integrações" icon={Plug}>
        <p>{data.linked ? "Mercado Livre cadastrado" : "Sem conta do Mercado Livre cadastrada"}</p>
        {!data.syncs.length && (
          <p className="co-hint">
            Ainda não há sincronização registrada. O cadastro sozinho não confirma a conexão atual.
          </p>
        )}
        {data.syncs.map((s) => (
          <div className="co-item" key={s.provider}>
            <div className="co-grow">
              <strong>{providers[s.provider]}</strong>
              <small>Atualização em {when(s.updatedAt)}</small>
              <small>Último sucesso · {when(s.lastSuccessAt)}</small>
            </div>
            <span
              className={
                "bc-tag " + (s.status === "failed" ? "bad" : s.status === "success" ? "good" : "")
              }
            >
              {syncStatus[s.status]}
            </span>
          </div>
        ))}
      </Card>
      <Card title="Custos do Mercado Livre" icon={Calculator}>
        <p>
          {data.partial ? "Pelo menos " : ""}
          {data.items}{" "}
          {data.items === 1 ? "anúncio com custo cadastrado" : "anúncios com custo cadastrado"}
        </p>
        {rule ? (
          <>
            <p className="co-hint">
              Regra mais recente · Vigência a partir de{" "}
              {rule.since.slice(0, 10).split("-").reverse().join("/")}
            </p>
            <Facts
              items={[
                ["Embalagem", asMoney(rule.pack)],
                ["Embalagem Full", asMoney(rule.full)],
                [
                  "Imposto",
                  rule.tax === null ? "Não informado" : rule.tax.toLocaleString("pt-BR") + "%",
                ],
                ["Flex / Turbo", rule.flex === null ? "Não informado" : asMoney(rule.flex)],
              ]}
            />
          </>
        ) : (
          <p className="co-hint">Custos padrão ainda não cadastrados.</p>
        )}
      </Card>
    </>
  )
}

// A local projection of the same navigation rules. No workspace is mounted,
// no tenant preference is changed, and no links lead into a customer's account.
function menuFor(c: Company, m: Member) {
  const modules: { name: string; id: string; icon: LucideIcon }[] = []
  if (c.organizationStatus !== "active" || m.status !== "active") return modules
  const { role } = m
  const access = billingNavigation(
    role,
    c,
    process.env.NEXT_PUBLIC_BRANCH_BILLING_ENABLED === "true",
    false,
  )
  if (access.dashboard) {
    for (const item of sidebarItems) {
      const personal =
        item.key === "reimbursements" && !allowedPage(role, "reimbursements") && m.reimbursements
      if (!personal && !allowedPage(role, item.key)) continue
      const name = personal
        ? "Meus reembolsos"
        : item.key === "purchases" && role === "finance"
          ? "Conferir compras"
          : item.name
      modules.push({ name, id: moduleId(item), icon: item.icon })
    }
  }
  if (access.hunter && !access.dashboard)
    modules.push({ name: "Branch Hunter", id: "branchhunter", icon: Calculator })
  if (access.owner) modules.push({ name: "Minha assinatura", id: "billing", icon: BadgeDollarSign })
  if (access.dashboard && (role === "owner" || role === "admin"))
    modules.push({ name: "Configurações", id: "settings", icon: Settings })
  if (access.dashboard && access.hunter)
    modules.push({ name: "Baixar extensão", id: "download", icon: Download })
  return modules
}
function Support({ c, previewId }: { c: Company; previewId: string }) {
  const [selected, setSelected] = useState(previewId)
  const [section, setSection] = useState("")
  const members = c.members.filter((m) => m.status === "active")
  const member = selected
    ? members.find((m) => m.id === selected)
    : (members.find((m) => m.role === "owner") ?? members[0])
  const items = member ? menuFor(c, member) : []
  const active = items.find((m) => m.id === section) || items[0]
  return (
    <>
      <div className="co-support">
        <ShieldCheck size={20} aria-hidden />
        <div>
          <strong>Modo suporte · Somente leitura</strong>
          <p>
            Confira o menu disponível para cada login. Sua sessão continua no Super Admin, sem abrir
            registros do cliente.
          </p>
        </div>
      </div>
      <Card title="Visualizar como cliente" icon={Eye}>
        {c.organizationStatus !== "active" ? (
          <p>O cadastro está bloqueado. Nenhum módulo disponível.</p>
        ) : !member ? (
          selected ? (
            <div>
              <p>Este login não está mais disponível nesta lista.</p>
              {!!members.length && (
                <Button variant="outline" onClick={() => setSelected("")}>
                  Ver outros membros
                </Button>
              )}
            </div>
          ) : (
            <p>Nenhum login ativo para visualizar.</p>
          )
        ) : (
          <>
            <label className="co-select">
              Membro e cargo
              <select
                value={member.id}
                onChange={(e) => {
                  setSelected(e.target.value)
                  setSection("")
                }}
              >
                {members.map((m, i) => (
                  <option key={m.id} value={m.id}>
                    {m.email || m.name || "Login " + (i + 1)} · {roles[m.role]}
                  </option>
                ))}
              </select>
            </label>
            {!active ? (
              <p className="co-hint">
                Nenhum módulo disponível para esta combinação de plano e cargo.
              </p>
            ) : (
              <>
                <div className="co-preview" key={member.id}>
                  <div className="co-list" aria-label="Menu do cliente" role="group">
                    {items.map(({ id, name, icon: Icon }) => (
                      <button
                        type="button"
                        key={id}
                        onClick={() => setSection(id)}
                        aria-pressed={active.id === id}
                      >
                        <Icon size={16} aria-hidden />
                        {name}
                      </button>
                    ))}
                  </div>
                  <div className="co-description" aria-live="polite">
                    <small>
                      {roles[member.role]} · {items.length} {items.length === 1 ? "item" : "itens"}
                    </small>
                    <h4>{active.name}</h4>
                    <p>{sidebarExplanation(active.id, active.name)}</p>
                  </div>
                </div>
              </>
            )}
          </>
        )}
        {c.teamPartial && (
          <p className="co-hint">
            Lista parcial. Carregue mais logins para conferir outros perfis.
          </p>
        )}
      </Card>
    </>
  )
}
