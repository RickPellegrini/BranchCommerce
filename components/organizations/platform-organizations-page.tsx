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
  CircleAlert,
  History,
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
import { ConnectionStatus } from "./connection-status"
import { CompanyDrawer, type CompanyDrawerTab } from "./company-drawer"
import {
  access,
  alerts,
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
    <main className="sa-main">
      {section === "auditoria" ? <Audit /> : <Directory key={section} section={section} />}
    </main>
  )
}

const headings = {
  empresas: ["Empresas", "Confira cobranças, acessos e equipes em um só lugar."],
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
  const [notice, notify] = useState("")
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
  const directory = section !== "usuarios" && section !== "diagnostico"
  const filtered = clients.filter((c) => matchesCompany(c, q) && (!plan || product(c) === plan))
  const rows = filtered
    .filter(filters[filter].match)
    .sort(
      (a, b) =>
        Number(alerts(b).length > 0) - Number(alerts(a).length > 0) ||
        a.name.localeCompare(b.name, "pt-BR"),
    )
  const metrics = stats(clients)
  function clear(f: Filter = "todas") {
    change(f)
    choose("")
    search("")
  }
  return (
    <>
      <Head section={section}>
        {directory && (
          <Button
            onClick={() => {
              notify("")
              add(true)
            }}
          >
            <Plus size={17} /> Nova empresa
          </Button>
        )}
      </Head>
      {notice && (
        <p className="bc-alert" role="status">
          {notice}
        </p>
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
          <div className="sa-metrics">
            <section>
              <span>
                <TrendingUp />
              </span>
              <h2>Receita mensal prevista</h2>
              <b>{ready && !metrics.unpriced ? money(metrics.mrr) : "—"}</b>
              <small>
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
                Ver planos ativos <ArrowRight />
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
                Ver pendências <ArrowRight />
              </small>
            </button>
          </div>
          {section === "visao" && ready && <Dashboard rows={clients} />}
        </>
      )}
      <div className="sa-list" ref={ref}>
        <div className="sa-tools">
          {section !== "usuarios" && (
            <div className="sa-filter" role="group" aria-label="Filtrar empresas">
              {(Object.keys(filters) as Filter[]).map((k) => (
                <button type="button" key={k} aria-pressed={filter === k} onClick={() => change(k)}>
                  {filters[k].label}
                  <span>{filtered.filter(filters[k].match).length}</span>
                </button>
              ))}
            </div>
          )}
          <div className="sa-fields">
            <label>
              <Search size={16} />
              <input
                type="search"
                placeholder="Empresa, nome ou e-mail"
                aria-label="Buscar empresa, nome ou e-mail"
                value={q}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <select value={plan} aria-label="Plano" onChange={(e) => choose(e.target.value)}>
              <option value="">Todos os planos</option>
              {["Hunter", "Gestão", "Mentoria", "Sem plano", "Interna"].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </div>
        </div>
        {section === "usuarios" ? (
          <People rows={rows} query={q} open={open} />
        ) : rows.length === 0 ? (
          <div className="bc-empty">
            {clients.length
              ? "Nenhuma empresa corresponde à busca."
              : "Nenhuma empresa cadastrada."}
            {clients.length > 0 && (
              <button className="sa-link" onClick={() => clear()}>
                Limpar filtros
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="sa-grid-wrap">
              <table className="sa-table">
                <thead>
                  <tr>
                    <th>Empresa</th>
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
                      <tr key={c.organizationId} onClick={openDetail}>
                        <td>
                          <div className="sa-client">
                            <span className="sa-avatar">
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
                          <PaymentBadge value={c.paymentStatus} />
                        </td>
                        <td data-label="Equipe">
                          <button
                            type="button"
                            className="sa-members"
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
                            <small>
                              + {c.pendingCount} {c.pendingCount === 1 ? "convite" : "convites"}
                            </small>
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
                              <small>{label}</small>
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
            <div className="sa-count">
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
          finish={(name) => {
            clear()
            notify(
              "Empresa " +
                name +
                " criada. O convite do proprietário está pendente. Abra a equipe para compartilhar o acesso.",
            )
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
  open,
}: {
  rows: Client[]
  query: string
  open: (c: Client, tab: CompanyDrawerTab) => void
}) {
  const [role, filter] = useState("")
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
          (companyMatch || normalize((m.name ?? "") + " " + (m.email ?? "")).includes(term)),
      )
      .map((m) => ({ ...m, c }))
  })
  return (
    <>
      <div className="sa-roster">
        <label>
          Cargo{" "}
          <select aria-label="Cargo" value={role} onChange={(e) => filter(e.target.value)}>
            <option value="">Todos os cargos</option>
            {Object.entries(roles).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <span>Um registro por login ou convite em cada empresa.</span>
      </div>
      {!people.length ? (
        <div className="bc-empty">Nenhum vínculo encontrado.</div>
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
        As visitas são registradas a partir da atualização do painel, em intervalos de até dez
        minutos.
      </p>
    </>
  )
}

function Audit() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.platformConsole.audit,
    {},
    { initialNumItems: 15 },
  )
  return (
    <>
      <Head section="auditoria" />
      <div className="sa-list">
        {results.map((item) => (
          <div key={item.id} className="sa-record">
            <History size={17} />
            <div>
              <b>{item.action}</b>
              <p>
                {item.name} · {item.actor}
              </p>
              {item.reason && <p>{item.reason}</p>}
            </div>
            <time>{timestamp(item.at)}</time>
          </div>
        ))}
        {status === "Exhausted" && !results.length && (
          <p className="bc-empty">O histórico ainda não tem registros.</p>
        )}
        {status !== "Exhausted" && (
          <div className="sa-count">
            <Button
              variant="outline"
              disabled={status !== "CanLoadMore"}
              onClick={() => loadMore(15)}
            >
              {status === "CanLoadMore" ? "Ver mais registros" : "Carregando…"}
            </Button>
          </div>
        )}
      </div>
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
  finish: (name: string) => void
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
      await create({ name: name.trim(), slug: slug || undefined, ownerEmail: mail.trim() })
      finish(name.trim())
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
          O cadastro gera um convite pendente. A assinatura depende de contratação pelo
          proprietário.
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
