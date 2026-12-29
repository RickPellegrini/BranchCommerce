"use client"
import { useSearchParams } from "next/navigation"
import { useConvexAuth, useMutation, usePaginatedQuery } from "convex/react"
import { useEffect, useState, useRef, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  ChevronRight,
  ChevronDown,
  CircleAlert,
  ArrowDownWideNarrow,
  Mail,
  SearchX,
  Plus,
  Search,
  ShieldCheck,
  TrendingUp,
  Users,
  WalletCards,
  X,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import { money } from "@/components/billing/shared"
import { PaymentBadge } from "@/components/billing/platform-status"
import { Button, Input } from "@/components/workspace/primitives"
import { PlatformAudit } from "./platform-audit"
import { ConnectionStatus } from "./connection-status"
import { CompanyDrawer, type CompanyDrawerTab } from "./company-drawer"
import {
  access,
  alerts,
  compareCompanies,
  orders,
  type Order,
  filters,
  matchesCompany,
  nextEvent,
  normalize,
  product,
  roles,
  stats,
  type Client,
  type Filter,
} from "./directory-model"

export function PlatformOrganizationsPage() {
  const { isAuthenticated } = useConvexAuth()
  const activate = useMutation(api.platformOrganizations.activateOwner)
  const [ready, setReady] = useState<boolean | null>(null)
  const section = useSearchParams().get("secao") || "empresas"
  useEffect(() => {
    if (!isAuthenticated) return
    let mounted = true
    void activate({}).then(
      () => {
        if (mounted) setReady(true)
      },
      () => {
        if (mounted) setReady(false)
      },
    )
    return () => {
      mounted = false
    }
  }, [isAuthenticated, activate])
  if (!isAuthenticated || ready === null) return <ConnectionStatus />
  if (!ready)
    return (
      <div className="sa-main" role="alert">
        Não foi possível validar o acesso exclusivo da plataforma.
      </div>
    )
  return (
    <main className="sa-main" data-section={section}>
      {section === "auditoria" ? (
        <>
          <Head section="auditoria" />
          <PlatformAudit />
        </>
      ) : (
        <Directory key={section} section={section} />
      )}
    </main>
  )
}

const headings = {
  empresas: ["Empresas", "Abra uma empresa ou vá direto à cobrança ou à equipe."],
  visao: ["Visão geral", "Acompanhe as assinaturas e as empresas que precisam de atenção."],
  usuarios: ["Usuários", "Consulte os vínculos, cargos e convites de cada empresa."],
  diagnostico: ["Diagnóstico", "Revise acessos, integrações e pendências de cada empresa."],
  auditoria: ["Auditoria", "Consultas de suporte e alterações registradas no Super Admin."],
}
function Head({ section, children }: { section: string; children?: ReactNode }) {
  const [title, subtitle] = Object.hasOwn(headings, section)
    ? headings[section as keyof typeof headings]
    : headings.empresas
  return (
    <header className="sa-heading">
      <div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {children}
    </header>
  )
}
function Directory({ section }: { section: string }) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.platformConsole.directory,
    {},
    { initialNumItems: 15 },
  )
  const [filter, change] = useState<Filter>("todas")
  const [q, search] = useState("")
  const [plan, choose] = useState("")
  const [adding, add] = useState(false)
  const [expanded, expand] = useState(false)
  const [created, notify] = useState<{ id: string; name: string } | null>(null)
  const [order, sortBy] = useState<Order>("priority")
  const [role, chooseRole] = useState("")
  const [membership, chooseMembership] = useState("")
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.key !== "/" ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.defaultPrevented ||
        !input.current ||
        document.querySelector("dialog[open]") ||
        (e.target instanceof Element &&
          e.target.closest("input, textarea, select, [contenteditable]"))
      )
        return
      e.preventDefault()
      input.current.focus()
      input.current.select()
    }
    document.addEventListener("keydown", shortcut)
    return () => document.removeEventListener("keydown", shortcut)
  }, [])
  const [selected, select] = useState<{ id: string; tab: CompanyDrawerTab } | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const ready = status === "Exhausted"
  useEffect(() => {
    if (status === "CanLoadMore") loadMore(15)
  }, [status, loadMore])
  if (status === "LoadingFirstPage") return <ConnectionStatus />
  const clients = results
  const active = clients.find((c) => c.organizationId === selected?.id)
  function open(c: Client, tab: CompanyDrawerTab = "resumo") {
    select({ id: c.organizationId, tab })
  }
  const users = section === "usuarios"
  const directory = !users && section !== "diagnostico"
  const hasFilters = Boolean(q || plan || role || membership || filter !== "todas")
  const invited = clients.find((c) => c.organizationId === created?.id)
  const filtered = clients.filter((c) => matchesCompany(c, q) && (!plan || product(c) === plan))
  const rows = filtered
    .filter(filters[filter].match)
    .sort((a, b) => compareCompanies(a, b, users ? "name" : order))
  const metrics = stats(clients)
  function clear(f: Filter = "todas") {
    change(f)
    chooseRole("")
    chooseMembership("")
    choose("")
    search("")
  }
  const reset = () => {
    clear()
    input.current?.focus()
  }
  return (
    <>
      <Head section={section}>
        {directory && (
          <Button
            onClick={() => {
              notify(null)
              add(true)
            }}
          >
            <Plus size={17} /> Nova empresa
          </Button>
        )}
      </Head>
      {created && (
        <div className="sa-created" role="status">
          <BadgeCheck size={20} />
          <div>
            <strong>{created.name} criada</strong>
            <p>Compartilhe o convite com o proprietário na aba Equipe.</p>
          </div>
          {invited && (
            <button className="sa-link" onClick={() => open(invited, "equipe")}>
              Ver convite <ArrowRight size={14} />
            </button>
          )}
          <button aria-label="Fechar aviso" onClick={() => notify(null)}>
            <X size={17} />
          </button>
        </div>
      )}
      {!ready && (
        <p role="status" className="bc-alert">
          Carregando a carteira completa… {clients.length} empresas consultadas. Resultados ainda
          parciais.
        </p>
      )}
      {metrics.teamPartial && (
        <p className="bc-alert">
          Há equipes grandes com resultados parciais. A contagem e a busca de usuários consideram
          apenas os vínculos carregados.
        </p>
      )}
      {directory && (
        <>
          {section !== "visao" && (
            <button
              className="sa-toggle"
              aria-expanded={expanded}
              aria-controls="sa-indicators"
              onClick={() => expand(!expanded)}
            >
              <TrendingUp size={16} />
              Resumo
              {ready && (
                <>
                  {" "}
                  · {clients.length} {clients.length === 1 ? "empresa" : "empresas"} ·{" "}
                  {metrics.review} a revisar
                </>
              )}
              <ChevronDown size={16} />
            </button>
          )}
          <div
            id="sa-indicators"
            data-expanded={expanded}
            className={section === "visao" ? "sa-metrics" : "sa-metrics sa-condensed"}
          >
            <section>
              <span>
                <TrendingUp />
              </span>
              <h2>Receita mensal prevista</h2>
              <b>{ready && !metrics.unpriced ? money(metrics.mrr) : "—"}</b>
              <small className={metrics.unpriced ? "sa-unpriced" : undefined}>
                {metrics.unpriced
                  ? "Há planos sem preço confirmado"
                  : "Mensalidades com renovação ativa"}
              </small>
            </section>
            <button
              onClick={() => {
                clear("mensais")
                ref.current?.scrollIntoView({ block: "start" })
              }}
            >
              <span>
                <WalletCards />
              </span>
              Assinaturas mensais<b>{ready ? metrics.monthly : "—"}</b>
              <small>
                Ver mensalidades <ArrowRight />
              </small>
            </button>
            <Link href="/admin/organizacoes?secao=usuarios">
              <span>
                <Users />
              </span>
              Membros vinculados
              <b>{ready ? metrics.members + (metrics.teamPartial ? "+" : "") : "—"}</b>
              <small>
                {metrics.pending}{" "}
                {metrics.pending === 1 ? "convite pendente" : "convites pendentes"} <ArrowRight />
              </small>
            </Link>
            <button
              disabled={ready && !metrics.review}
              onClick={() => {
                clear("revisar")
                ref.current?.scrollIntoView({ block: "start" })
              }}
            >
              <span>
                <CircleAlert />
              </span>
              Empresas a revisar<b>{ready ? metrics.review : "—"}</b>
              <small>
                {!ready || metrics.review ? (
                  <>
                    Ver pendências <ArrowRight />
                  </>
                ) : (
                  "Tudo em dia"
                )}
              </small>
            </button>
          </div>
          {section === "visao" && ready && <Dashboard rows={clients} />}
        </>
      )}
      <div className="sa-list" ref={ref}>
        <div className="sa-directory">
          <div className="sa-controls">
            <label className="sa-search">
              <Search size={17} aria-hidden />
              <input
                ref={input}
                type="search"
                aria-keyshortcuts="/"
                placeholder="Buscar empresa, nome ou e-mail"
                aria-label="Buscar empresa, nome ou e-mail"
                value={q}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault()
                    search("")
                  }
                }}
              />
              {!q && <kbd aria-hidden>/</kbd>}
            </label>
            <div className={users ? "sa-selects sa-for-users" : "sa-selects"}>
              <select value={plan} aria-label="Plano" onChange={(e) => choose(e.target.value)}>
                <option value="">Planos</option>
                {["Hunter", "Gestão", "Mentoria", "Sem plano", "Interna"].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              {users ? (
                <>
                  <select
                    aria-label="Cargo"
                    value={role}
                    onChange={(e) => chooseRole(e.target.value)}
                  >
                    <option value="">Cargos</option>
                    {Object.entries(roles).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Vínculo"
                    value={membership}
                    onChange={(e) => chooseMembership(e.target.value)}
                  >
                    <option value="">Vínculos</option>
                    <option value="active">Ativos</option>
                    <option value="pending">Convites pendentes</option>
                    <option value="disabled">Desativados</option>
                  </select>
                </>
              ) : (
                <label className="sa-sort">
                  <ArrowDownWideNarrow size={16} aria-hidden />
                  <select
                    aria-label="Ordenar empresas"
                    title="Na ordem de prioridade, alertas e convites aparecem primeiro"
                    value={order}
                    onChange={(e) => sortBy(e.target.value as Order)}
                  >
                    {Object.entries(orders).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
          <div className="sa-filterbar">
            {!users ? (
              <div className="sa-filter" role="group" aria-label="Filtrar empresas">
                {(Object.keys(filters) as Filter[]).map((k) => (
                  <button
                    type="button"
                    key={k}
                    aria-pressed={filter === k}
                    onClick={() => change(k)}
                  >
                    {filters[k].label}
                    <span>{filtered.filter(filters[k].match).length}</span>
                  </button>
                ))}
              </div>
            ) : (
              <span className="sa-caption">
                Cada linha representa um login ou convite em uma empresa.
              </span>
            )}
            {hasFilters && (
              <button className="sa-reset" onClick={reset}>
                <X size={14} /> Limpar filtros
              </button>
            )}
          </div>
        </div>
        {users ? (
          <People rows={rows} query={q} role={role} membership={membership} open={open} />
        ) : rows.length === 0 ? (
          <div className="sa-none" role="status">
            <SearchX size={23} aria-hidden />
            <strong>
              {!ready
                ? "Buscando empresas…"
                : !clients.length
                  ? "Nenhuma empresa cadastrada"
                  : filter === "revisar" && !metrics.review
                    ? "Nenhuma empresa a revisar"
                    : "Nenhuma empresa encontrada"}
            </strong>
            {hasFilters && (
              <button className="sa-link" onClick={reset}>
                Ver todas as empresas
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="sa-grid-wrap">
              <table className="sa-table">
                <thead>
                  <tr>
                    <th scope="col">Empresa</th>
                    <th>Plano</th>
                    <th>Cobrança</th>
                    <th>Equipe</th>
                    <th>Acesso</th>
                    <th>{section === "diagnostico" ? "Integração e alertas" : "Próximo evento"}</th>
                    <th aria-label="Abrir" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => {
                    const [state, tone] = access(c)
                    const issues = alerts(c)
                    const label =
                      section === "diagnostico"
                        ? c.linked
                          ? "Mercado Livre vinculado"
                          : "Sem vínculo com o Mercado Livre"
                        : nextEvent(c)
                    const openDetail = () =>
                      open(c, section === "diagnostico" ? "diagnostico" : "resumo")
                    return (
                      <tr key={c.organizationId} onClick={openDetail} className="sa-company">
                        <td>
                          <div className="sa-client">
                            <span
                              className="sa-avatar"
                              data-color={
                                c.organizationId.charCodeAt(c.organizationId.length - 1) % 3
                              }
                              aria-hidden
                            >
                              {c.name
                                .split(/\s+/)
                                .slice(0, 2)
                                .map((v) => v[0])
                                .join("")
                                .toUpperCase()}
                            </span>
                            <div>
                              <button type="button" aria-label={"Abrir " + c.name}>
                                {c.name}
                              </button>
                              <small>
                                {c.ownerEmail ??
                                  (c.teamPartial ? "Ver equipe" : "Sem titular ativo")}
                              </small>
                            </div>
                          </div>
                        </td>
                        <td data-label="Plano">
                          <b>{product(c)}</b>
                          {c.amountCents !== null &&
                            c.plan &&
                            !c.isPlatform &&
                            !["internal", "disabled", "granted"].includes(c.status) && (
                              <small>
                                {money(c.amountCents)}
                                {c.plan === "mentoria" ? " · único" : " / mês"}
                              </small>
                            )}
                        </td>
                        <td data-label="Cobrança">
                          <button
                            className="sa-charge"
                            type="button"
                            title="Ver assinatura e pagamentos"
                            onClick={(e) => {
                              e.stopPropagation()
                              open(c, "assinatura")
                            }}
                          >
                            <span className="sr-only">Assinatura de {c.name} · </span>
                            <PaymentBadge value={c.paymentStatus} />
                          </button>
                        </td>
                        <td data-label="Equipe">
                          <button
                            type="button"
                            className="sa-members"
                            title="Ver equipe e convites"
                            aria-label={"Equipe de " + c.name}
                            onClick={(e) => {
                              e.stopPropagation()
                              open(c, "equipe")
                            }}
                          >
                            <Users size={16} /> {c.memberCount}
                            {c.teamPartial ? "+" : ""}
                          </button>
                          {c.pendingCount > 0 && (
                            <button
                              type="button"
                              className="sa-invite"
                              aria-label={"Convites de " + c.name}
                              title="Ver convites pendentes"
                              onClick={(e) => {
                                e.stopPropagation()
                                open(c, "equipe")
                              }}
                            >
                              <Mail size={13} />
                              {c.pendingCount} {c.pendingCount === 1 ? "convite" : "convites"}
                            </button>
                          )}
                        </td>
                        <td data-label="Acesso">
                          <span className={"bc-tag " + tone}>{state}</span>
                        </td>
                        <td
                          data-label={section === "diagnostico" ? "Diagnóstico" : "Próximo evento"}
                        >
                          {issues.length > 0 ? (
                            <>
                              <div className="sa-alert">
                                <CircleAlert size={15} />
                                {issues[0]}
                                {issues.length > 1 ? " +" + (issues.length - 1) : ""}
                              </div>
                              {label !== "Em atraso" && <small>{label}</small>}
                            </>
                          ) : (
                            label
                          )}
                        </td>
                        <td>
                          <ChevronRight size={17} />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <div className="sa-count" role="status">
              {rows.length} de {clients.length} {clients.length === 1 ? "empresa" : "empresas"}
              <span>
                <ShieldCheck size={15} /> Acesso exclusivo
              </span>
            </div>
          </>
        )}
      </div>
      {active && selected && (
        <CompanyDrawer
          key={selected.id}
          company={active}
          initialTab={selected.tab}
          onClose={() => select(null)}
        />
      )}
      {adding && (
        <NewCompany
          rows={clients}
          close={() => add(false)}
          finish={(name, id) => {
            clear()
            notify({ name, id })
            add(false)
          }}
        />
      )}
    </>
  )
}

const timestamp = (n: number) =>
  new Date(n).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  })
function People({
  rows,
  query,
  role,
  membership,
  open,
}: {
  rows: Client[]
  query: string
  role: string
  membership: string
  open: (c: Client, tab: CompanyDrawerTab) => void
}) {
  const term = normalize(query)
  const people = rows.flatMap((c) => {
    const all = [
      ...c.members,
      ...c.invitations.map((m) => ({
        ...m,
        name: null,
        lastAccessAt: null,
        status: "pending" as const,
      })),
    ]
    const companyMatch = normalize(c.name).includes(term) || normalize(c.slug).includes(term)
    return all
      .filter(
        (m) =>
          (!role || m.role === role) &&
          (!membership ||
            (membership === "disabled"
              ? m.status !== "active" && m.status !== "pending"
              : m.status === membership)) &&
          (companyMatch || normalize((m.name ?? "") + " " + (m.email ?? "")).includes(term)),
      )
      .map((m) => ({ ...m, c }))
  })
  const activeCount = people.filter((m) => m.status === "active").length
  const inviteCount = people.filter((m) => m.status === "pending").length
  const disabledCount = people.length - activeCount - inviteCount
  return (
    <>
      <div className="sa-roster" role="status">
        <strong>
          {people.length} {people.length === 1 ? "vínculo" : "vínculos"}
        </strong>
        <span>
          {activeCount} {activeCount === 1 ? "ativo" : "ativos"} · {inviteCount}{" "}
          {inviteCount === 1 ? "convite pendente" : "convites pendentes"}
          {disabledCount > 0 &&
            " · " + disabledCount + (disabledCount === 1 ? " desativado" : " desativados")}
        </span>
      </div>
      {!people.length ? (
        <div className="sa-none">
          <SearchX size={22} />
          <strong>Nenhum vínculo encontrado</strong>
        </div>
      ) : (
        <div className="sa-grid-wrap">
          <table className="sa-table sa-users">
            <thead>
              <tr>
                <th>Pessoa</th>
                <th>Empresa</th>
                <th>Cargo</th>
                <th>Vínculo</th>
                <th>Última visita ao painel</th>
                <th aria-label="Abrir" />
              </tr>
            </thead>
            <tbody>
              {people.map(({ c, id, email, name, role, status, lastAccessAt }) => (
                <tr key={id} onClick={() => open(c, "equipe")}>
                  <td>
                    <button>{name || email || "Sem identificação"}</button>
                    {name && <small>{email}</small>}
                  </td>
                  <td data-label="Empresa">{c.name}</td>
                  <td data-label="Cargo">{roles[role]}</td>
                  <td data-label="Vínculo">
                    <span
                      className={
                        "bc-tag " +
                        (status === "active" ? "good" : status === "pending" ? "warn" : "")
                      }
                    >
                      {status === "active"
                        ? "Ativo"
                        : status === "pending"
                          ? "Convite pendente"
                          : "Desativado"}
                    </span>
                  </td>
                  <td data-label="Última visita">
                    {lastAccessAt ? timestamp(lastAccessAt) : "Sem registro"}
                  </td>
                  <td>
                    <ChevronRight size={17} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="sa-count">
        A última visita considera a abertura ou o retorno ao painel. O horário é atualizado no
        máximo uma vez a cada dez minutos.
      </p>
    </>
  )
}

function Dashboard({ rows }: { rows: Client[] }) {
  const customers = rows.filter((c) => !c.isPlatform && c.status !== "internal")
  const now = new Date()
  const month = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    month: "2-digit",
    year: "numeric",
    day: "2-digit",
  })
  const key = (at: number) => month.format(at).slice(0, 7)
  const thisMonth = key(now.getTime())
  const [y, m] = thisMonth.split("-").map(Number)
  const series = Array.from({ length: 6 }, (_, i) => {
    const date = new Date(Date.UTC(y, m + i - 6, 15))
    const value = customers.filter((c) => key(c.createdAt) === key(date.getTime())).length
    return {
      label: date.toLocaleDateString("pt-BR", {
        month: "short",
        year: "2-digit",
        timeZone: "America/Sao_Paulo",
      }),
      value,
    }
  })
  const tracked = customers.filter((c) => c.onboarding !== null)
  const paid = tracked.filter((c) => c.onboarding?.paid).length
  const active = customers.filter(
    (c) => c.organizationStatus === "active" && c.paymentStatus === "approved",
  )
  const max = Math.max(1, ...series.map((s) => s.value))
  const cancelled = customers.filter((c) => c.renewalStatus === "cancelled").length
  return (
    <div className="sa-charts">
      <section>
        <h2>
          <TrendingUp /> Novas empresas
        </h2>
        <div className="sa-bars">
          {series.map((s) => (
            <div key={s.label}>
              <b>{s.value}</b>
              <span style={{ height: (s.value / max) * 78 + 2 + "px" }} />
              <small>{s.label}</small>
            </div>
          ))}
        </div>
        <p>
          {tracked.length
            ? ((paid * 100) / tracked.length).toLocaleString("pt-BR", {
                maximumFractionDigits: 1,
              }) +
              "% já tiveram um pagamento aprovado (" +
              paid +
              " de " +
              tracked.length +
              " empresas com cobrança habilitada)."
            : "Sem empresas com histórico de cobrança."}
        </p>
      </section>
      <section>
        <h2>
          <BadgeCheck /> Planos pagos em vigor
        </h2>
        {["Hunter", "Gestão", "Mentoria"].map((label) => {
          const count = active.filter((c) => product(c) === label).length
          return (
            <div className="sa-split" key={label}>
              <span>{label}</span>
              <progress max={active.length || 1} value={count} aria-label={label} />
              <b>{count}</b>
            </div>
          )
        })}
        <p>
          {cancelled} com renovação cancelada ·{" "}
          {customers.filter((c) => c.paymentStatus === "late").length} em atraso ·{" "}
          {customers.filter((c) => c.status === "scheduled").length} aguardando início
        </p>
      </section>
    </div>
  )
}
function NewCompany({
  rows,
  close,
  finish,
}: {
  rows: Client[]
  close: () => void
  finish: (name: string, id: string) => void
}) {
  const create = useMutation(api.platformOrganizations.createCustomerWithOwnerInvite)
  const modal = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [name, setName] = useState("")
  const [mail, setMail] = useState("")
  const overlap = rows.filter(
    (c) =>
      (normalize(name) && normalize(c.name) === normalize(name)) ||
      (normalize(mail) && c.ownerEmail?.toLowerCase() === normalize(mail)),
  )
  useEffect(() => {
    const d = modal.current!
    d.showModal()
    return () => d.close()
  }, [])
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const slug = String(new FormData(e.currentTarget).get("slug") ?? "").trim()
    setBusy(true)
    setError("")
    try {
      const created = await create({
        name: name.trim(),
        slug: slug || undefined,
        ownerEmail: mail.trim(),
      })
      finish(name.trim(), created.organizationId)
    } catch {
      setBusy(false)
      setError(
        "Não foi possível confirmar a criação. Confira o nome, o e-mail e se o identificador já está em uso.",
      )
    }
  }
  return (
    <dialog
      ref={modal}
      className="sa-create"
      aria-labelledby="sa-heading"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="sa-heading">
        <h2 id="sa-heading">
          <Building2 size={20} /> Nova empresa
        </h2>
        <button type="button" onClick={close} disabled={busy} aria-label="Fechar cadastro">
          <X size={19} />
        </button>
      </div>
      <form onSubmit={submit}>
        <label className="bc-field">
          Nome da empresa
          <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        </label>
        <label className="bc-field">
          E-mail do proprietário
          <Input
            type="email"
            value={mail}
            onChange={(e) => setMail(e.target.value)}
            required
            maxLength={254}
          />
        </label>
        <label className="bc-field">
          Identificador opcional
          <Input name="slug" placeholder="Gerado a partir do nome" maxLength={100} />
        </label>
        {overlap.length > 0 && (
          <p className="bc-alert" role="status">
            Confira se já existe cadastro em {overlap.map((c) => c.name).join(", ")}.
          </p>
        )}
        <p>
          Depois de criar a empresa, compartilhe o convite por e-mail ou WhatsApp. O proprietário
          escolhe o plano ao entrar.
        </p>
        {error && (
          <p role="alert" className="bc-alert error">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || !name.trim() || !mail.trim()}>
          {busy ? "Criando…" : "Criar empresa e convite"}
        </Button>
      </form>
    </dialog>
  )
}
