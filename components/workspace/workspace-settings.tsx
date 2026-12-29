"use client"
import { useAction, useMutation, useQuery } from "convex/react"
import { useUser, useClerk } from "@clerk/nextjs"
import { UserPlus, Users, Building2, Mail, ShieldCheck, MessageCircle, Copy } from "lucide-react"
import { Fragment, useState, type FormEvent } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button, Input, Section, PageHeader } from "./primitives"
import { planIntent, clearIntent } from "@/components/onboarding/intent"
import { CompanyLogoSettings } from "./company-logo"
import { AccessProgress } from "@/components/onboarding/access-progress"
import { planNames, type Plan } from "@/components/billing/shared"
import { MarketplaceCostSettings } from "./marketplace-cost-settings"
import { IntegrationCard } from "./integration-card"
import { OpsPreferences } from "./ops-workspace"

type Role = "owner" | "admin" | "finance" | "stock" | "purchasing" | "operator" | "viewer"
const roles: Record<Role, string> = {
  owner: "Proprietário",
  admin: "Administrador",
  finance: "Financeiro",
  stock: "Operador de estoque",
  purchasing: "Compras",
  operator: "Operador comercial",
  viewer: "Somente leitura",
}
export function WorkspaceSettings({
  organizationId,
  role,
}: {
  organizationId: Id<"organizations">
  role: Role
}) {
  const managers = role === "owner" || role === "admin"
  const { user } = useUser()
  const current = useQuery(api.organizations.getCurrent, {})
  const myCompanies = useQuery(api.organizations.listMine, {})
  const platformCompanies = useQuery(
    api.platformOrganizations.listCustomers,
    managers ? {} : "skip",
  )
  const members = useQuery(api.organizations.listMembers, managers ? { organizationId } : "skip")
  const invites = useQuery(
    api.organizations.listInvitations,
    managers ? { organizationId } : "skip",
  )
  const invite = useMutation(api.organizations.inviteMember),
    update = useMutation(api.organizations.updateMemberRole),
    disable = useMutation(api.organizations.disableMember),
    cancel = useMutation(api.organizations.cancelInvitation)
  const [email, setEmail] = useState(""),
    [nextRole, setNextRole] = useState<Role>("viewer"),
    [feedback, setFeedback] = useState(""),
    [busy, setBusy] = useState(false)
  async function run(fn: () => Promise<unknown>, success: string) {
    setBusy(true)
    setFeedback("")
    try {
      await fn()
      setFeedback(success)
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : "Não foi possível concluir.")
    } finally {
      setBusy(false)
    }
  }
  // Keep separate identities visible to managers without showing duplicate email rows.
  const grouped = new Map<string, NonNullable<typeof members>>()
  for (const member of members ?? []) {
    const key = member.normalizedEmail || member.email?.trim().toLowerCase() || member._id
    grouped.set(key, [...(grouped.get(key) ?? []), member])
  }
  const groups = [...grouped.values()].map((group) =>
    group.sort(
      (a, b) =>
        Number(b._id === current?.membership._id) - Number(a._id === current?.membership._id) ||
        Number(b.status === "active") - Number(a.status === "active") ||
        b.updatedAt - a.updatedAt,
    ),
  )
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  return (
    <div className="bc-stack bc-settings">
      <PageHeader
        title="Configurações"
        description="Gerencie a empresa, suas integrações e o acesso da equipe."
      />
      <Section title="Empresa ativa" icon={<Building2 size={17} />}>
        <CompanyLogoSettings
          organizationId={organizationId}
          name={current?.organization.name ?? ""}
          logo={current?.organization.logoDataUrl}
          managers={managers}
        />
        <p className="bc-subtle">{roles[role]}</p>
      </Section>
      <IntegrationCard key={organizationId} organizationId={organizationId} managers={managers} />
      {managers && <OpsPreferences organizationId={organizationId} />}
      {(managers || role === "finance") && (
        <MarketplaceCostSettings organizationId={organizationId} />
      )}
      {managers && (
        <>
          <Section title="Acessos da empresa" icon={<ShieldCheck size={17} />}>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <small className="bc-subtle">Pessoas ativas</small>
                <strong className="block text-xl">
                  {members
                    ? new Set(
                        members
                          .filter((m) => m.status === "active")
                          .map((m) => m.normalizedEmail || m.email || m._id),
                      ).size
                    : "—"}
                </strong>
              </div>
              <div>
                <small className="bc-subtle">Logins ativos</small>
                <strong className="block text-xl">
                  {members?.filter((m) => m.status === "active").length ?? "—"}
                </strong>
              </div>
              <div>
                <small className="bc-subtle">Suas empresas</small>
                <strong className="block text-xl">{myCompanies?.length ?? "—"}</strong>
              </div>
            </div>
            {myCompanies && myCompanies.length > 1 && (
              <p className="bc-subtle">
                Empresas vinculadas à sua conta:{" "}
                {myCompanies.map((c) => c.organization.name).join(", ")}.
              </p>
            )}
            {!platformCompanies?.authorized &&
              user?.primaryEmailAddress?.verification?.status === "verified" &&
              user.primaryEmailAddress.emailAddress.toLowerCase() ===
                "ricardo@branchcommercehub.com" && (
                <a className="bc-button bc-button-outline" href="/admin">
                  Super Admin
                </a>
              )}
            {platformCompanies?.authorized && (
              <p className="bc-subtle">
                Empresas na plataforma:{" "}
                {platformCompanies.organizations.filter((o) => o.status === "active").length}{" "}
                ativas.{" "}
                <a href="/admin/organizacoes" className="underline">
                  Super Admin · Conferir empresas
                </a>
              </p>
            )}
            {members &&
              members.filter((m) => m.status === "active").length >
                new Set(
                  members
                    .filter((m) => m.status === "active")
                    .map((m) => m.normalizedEmail || m.email || m._id),
                ).size && (
                <p className="bc-alert">
                  Há mais de uma identidade de login associada ao mesmo e-mail. Revise os vínculos
                  antigos antes de desativá-los.
                </p>
              )}
          </Section>
          <Section
            title="Convidar membro"
            icon={<UserPlus size={17} />}
            description="A pessoa deverá entrar com o e-mail convidado."
          >
            <form
              className="bc-row"
              onSubmit={(e) => {
                e.preventDefault()
                void run(async () => {
                  await invite({ organizationId, email, role: nextRole })
                  setEmail("")
                }, "Convite criado.")
              }}
            >
              <Input
                aria-label="E-mail"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nome@empresa.com"
              />
              <select
                aria-label="Permissão"
                value={nextRole}
                onChange={(e) => setNextRole(e.target.value as Role)}
              >
                {(
                  [
                    "stock",
                    "purchasing",
                    "viewer",
                    "operator",
                    "finance",
                    ...(role === "owner" ? ["admin", "owner"] : []),
                  ] as Role[]
                ).map((r) => (
                  <option key={r} value={r}>
                    {roles[r]}
                  </option>
                ))}
              </select>
              <Button disabled={busy}>
                <UserPlus size={16} /> Convidar
              </Button>
            </form>
          </Section>
          <Section
            icon={<ShieldCheck size={17} />}
            title="Membros"
            description="Permissões restritas à empresa ativa."
          >
            <div className="bc-table-wrap">
              <table className="bc-table">
                <thead>
                  <tr>
                    <th>Pessoa</th>
                    <th>Permissão</th>
                    <th>Status</th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => {
                    const m = group[0]
                    const own = m._id === current?.membership._id
                    const manageable =
                      !own && (role === "owner" || !["owner", "admin"].includes(m.role))
                    return (
                      <Fragment key={m._id}>
                        <tr>
                          <td>
                            {m.email ??
                              (own
                                ? user?.primaryEmailAddress?.emailAddress
                                : "E-mail não disponível") ??
                              "Sua conta"}
                            {own && <small className="bc-subtle"> · você</small>}
                            {group.length > 1 && (
                              <div>
                                <button
                                  className="text-xs text-primary underline mt-1"
                                  onClick={() => setOpenGroup(openGroup === m._id ? null : m._id)}
                                >
                                  {group.filter((x) => x.status === "active").length} logins ativos
                                  · revisar histórico
                                </button>
                              </div>
                            )}
                          </td>
                          <td>
                            <select
                              aria-label="Permissão do membro"
                              disabled={!manageable || busy}
                              value={m.role}
                              onChange={(e) =>
                                void run(
                                  () => update({ memberId: m._id, role: e.target.value as Role }),
                                  "Permissão atualizada.",
                                )
                              }
                            >
                              {(Object.keys(roles) as Role[])
                                .filter(
                                  (r) =>
                                    r === m.role ||
                                    role === "owner" ||
                                    !["admin", "owner"].includes(r),
                                )
                                .map((r) => (
                                  <option key={r} value={r}>
                                    {roles[r]}
                                  </option>
                                ))}
                            </select>
                          </td>
                          <td>
                            <span className={`bc-tag ${m.status === "active" ? "good" : ""}`}>
                              {m.status === "active" ? "Ativo" : "Desativado"}
                            </span>
                          </td>
                          <td>
                            {manageable && m.status === "active" && (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={busy}
                                onClick={() => {
                                  if (window.confirm("Desativar o acesso deste membro?"))
                                    void run(
                                      () => disable({ memberId: m._id }),
                                      "Acesso desativado.",
                                    )
                                }}
                              >
                                Desativar
                              </Button>
                            )}
                          </td>
                        </tr>
                        {openGroup === m._id &&
                          group.slice(1).map((other) => (
                            <tr key={other._id}>
                              <td>
                                <strong>
                                  Login anterior · {other.email ?? "e-mail não disponível"}
                                </strong>
                                <p className="bc-subtle">
                                  Criado em {new Date(other.createdAt).toLocaleDateString("pt-BR")}
                                </p>
                              </td>
                              <td>{roles[other.role]}</td>
                              <td>
                                <span
                                  className={`bc-tag ${other.status === "active" ? "warn" : ""}`}
                                >
                                  {other.status === "active" ? "Ativo" : "Desativado"}
                                </span>
                              </td>
                              <td>
                                {other.status === "active" &&
                                  other._id !== current?.membership._id &&
                                  (role === "owner" ||
                                    !["owner", "admin"].includes(other.role)) && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={busy}
                                      onClick={() => {
                                        if (
                                          window.confirm(
                                            "Desativar este outro vínculo? A sua sessão atual não será alterada.",
                                          )
                                        )
                                          void run(
                                            () => disable({ memberId: other._id }),
                                            "Vínculo desativado.",
                                          )
                                      }}
                                    >
                                      Desativar vínculo
                                    </Button>
                                  )}
                              </td>
                            </tr>
                          ))}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
              {!members && <p className="bc-subtle">Carregando membros…</p>}
            </div>
          </Section>
          <Section icon={<Mail size={17} />} title="Convites pendentes">
            {!invites?.filter((i) => i.status === "pending").length ? (
              <div className="bc-empty">
                <Users size={24} />
                <p>Nenhum convite pendente.</p>
              </div>
            ) : (
              <div className="bc-table-wrap">
                <table className="bc-table">
                  <thead>
                    <tr>
                      <th>E-mail</th>
                      <th>Permissão</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {invites
                      .filter((i) => i.status === "pending")
                      .map((i) => (
                        <tr key={i._id}>
                          <td>{i.normalizedEmail}</td>
                          <td>{roles[i.role]}</td>
                          <td>
                            <div className="bc-row" style={{ flexWrap: "wrap" }}>
                              <a
                                className="bc-button bc-button-outline bc-button-size-sm"
                                href={
                                  "https://wa.me/?text=" +
                                  encodeURIComponent(
                                    "Você foi convidado para " +
                                      (current?.organization.name ?? "Branch Commerce") +
                                      ". Entre ou crie sua conta com o e-mail " +
                                      i.normalizedEmail +
                                      ": https://branchcommercehub.com/sign-up",
                                  )
                                }
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <MessageCircle size={14} /> WhatsApp
                              </a>
                              <a
                                className="bc-button bc-button-outline bc-button-size-sm"
                                href={
                                  "mailto:" +
                                  encodeURIComponent(i.normalizedEmail) +
                                  "?subject=" +
                                  encodeURIComponent(
                                    "Convite para " +
                                      (current?.organization.name ?? "Branch Commerce"),
                                  ) +
                                  "&body=" +
                                  encodeURIComponent(
                                    "Entre ou crie sua conta usando este e-mail para aceitar o convite: https://branchcommercehub.com/sign-up",
                                  )
                                }
                              >
                                <Mail size={14} /> E-mail
                              </a>
                              <Button
                                size="sm"
                                variant="outline"
                                type="button"
                                onClick={() =>
                                  void run(
                                    () =>
                                      navigator.clipboard.writeText(
                                        "https://branchcommercehub.com/sign-up",
                                      ),
                                    "Link copiado. Envie para o e-mail convidado.",
                                  )
                                }
                              >
                                <Copy size={14} /> Copiar link
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() =>
                                  void run(
                                    () => cancel({ invitationId: i._id }),
                                    "Convite cancelado.",
                                  )
                                }
                              >
                                Cancelar
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>
        </>
      )}
      {feedback && (
        <p role="status" className="bc-alert">
          {feedback}
        </p>
      )}
    </div>
  )
}
type SignupData = { name: string; person: string; experience: string }

export function Onboarding() {
  const { user } = useUser()
  const clerk = useClerk()
  const list = useQuery(api.organizations.listMine, {})
  const [selected] = useState(() => planIntent())
  const confirm = useAction(api.verifiedIdentity.confirm)
  const create = useMutation(api.organizations.createOwned)
  const active = useMutation(api.organizations.setActive)
  return (
    <SignupForm
      list={list}
      selected={selected}
      firstName={user?.firstName ?? ""}
      verified={user?.primaryEmailAddress?.verification?.status === "verified"}
      onVerify={() => clerk.openUserProfile()}
      onSelect={async (organizationId) => {
        await active({ organizationId })
        window.location.reload()
      }}
      onCreate={async ({ name, person, experience }) => {
        if (!(await confirm({}))) throw new Error("email-verification")
        await create({
          name,
          profile: { name: person, experience, selected: planIntent() },
        })
        clearIntent()
        window.location.reload()
      }}
    />
  )
}

export function PracticeSignup({
  onCreated,
  selected,
  initialName,
}: {
  selected?: Plan
  onCreated: (data: SignupData) => void
  initialName: string
}) {
  return (
    <SignupForm
      practice
      list={[]}
      initialName={initialName}
      selected={selected}
      firstName="Ana"
      verified
      onCreate={(data) => onCreated(data)}
    />
  )
}

function SignupForm({
  list,
  firstName,
  verified,
  onVerify,
  onSelect,
  onCreate,
  selected,
  practice = false,
  initialName = "",
}: {
  list: { organization: { _id: Id<"organizations">; name: string } }[] | undefined
  firstName: string
  verified: boolean
  onVerify?: () => void
  onSelect?: (organizationId: Id<"organizations">) => Promise<void>
  selected?: Plan
  onCreate: (data: SignupData) => void | Promise<void>
  practice?: boolean
  initialName?: string
}) {
  const [person, setPerson] = useState<string | null>(null)
  const [experience, setExperience] = useState(practice ? "Vou começar do zero" : "")
  const guided = practice || process.env.NEXT_PUBLIC_BRANCH_BILLING_ENABLED === "true"
  const display = person ?? firstName
  const [name, setName] = useState(initialName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !verified || !name.trim() || !display.trim() || !experience) return
    setBusy(true)
    setError("")
    try {
      await onCreate({ name: name.trim(), person: display.trim(), experience })
      if (practice) setBusy(false)
    } catch (e) {
      setError(
        e instanceof Error && e.message === "email-verification"
          ? "Não foi possível confirmar seu e-mail. Confira sua conta e tente novamente."
          : e instanceof Error && /Slug/.test(e.message)
            ? "Esse nome já está em uso. Acrescente algo que identifique sua loja."
            : "Não foi possível criar a empresa. Confira os dados e tente novamente.",
      )
      setBusy(false)
    }
  }
  return (
    <main className="bc-onboarding bc-signup">
      <section className="bc-panel">
        <div className="bc-signup-banner">
          <div className="bc-brand">
            <span className="bc-brand-mark">b.</span> branch.
          </div>
          {guided && selected && list?.length === 0 && (
            <span className="bc-signup-plan">{planNames[selected]}</span>
          )}
        </div>
        {guided && list?.length === 0 && <AccessProgress stage="signup" />}
        {list === undefined ? (
          <p role="status">Buscando suas empresas…</p>
        ) : (
          <PageHeader
            title={list?.length ? "Escolha a empresa" : "Vamos preparar sua loja"}
            description={
              list?.length
                ? "Selecione onde deseja trabalhar."
                : "O cadastro é gratuito. Você pode começar sem CNPJ e conectar o Mercado Livre depois."
            }
          />
        )}
        {list?.length === 0 && (
          <form className="bc-stack" onSubmit={submit}>
            <label className="bc-field">
              Como podemos chamar você?
              <Input
                required
                maxLength={100}
                autoComplete="given-name"
                value={display}
                placeholder="Seu nome"
                onChange={(e) => setPerson(e.target.value)}
              />
            </label>
            <label className="bc-field">
              Nome da empresa
              <Input
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="organization"
                placeholder="Sua empresa"
              />
            </label>
            <label className="bc-field">
              Sua experiência no Mercado Livre
              <select
                className="bc-input"
                required
                value={experience}
                onChange={(e) => setExperience(e.target.value)}
              >
                <option value="" disabled>
                  Selecione uma opção
                </option>
                <option>Vou começar do zero</option>
                <option>Já fiz minhas primeiras vendas</option>
                <option>Vendo com frequência</option>
              </select>
            </label>
            {!verified && (
              <p className="bc-alert" role="alert">
                Confirme seu e-mail para continuar.{" "}
                <button type="button" className="underline" onClick={onVerify}>
                  Verificar e-mail
                </button>
              </p>
            )}
            {guided && (
              <p className="bc-signup-next">
                <ShieldCheck size={18} aria-hidden />
                {selected
                  ? "Confira o plano e o valor antes de pagar."
                  : "Na próxima etapa você escolhe um plano."}
              </p>
            )}
            {error && (
              <p role="alert" className="bc-alert error">
                {error}
              </p>
            )}
            <Button disabled={busy || !verified || !name.trim() || !display.trim() || !experience}>
              {busy ? "Aguarde…" : guided ? "Criar empresa e ver planos" : "Criar empresa"}
            </Button>
            <p className="bc-subtle text-center">
              {practice ? (
                "Simulação local. Nenhuma empresa será criada."
              ) : (
                <>
                  Sem cartão nesta etapa ·{" "}
                  <a className="underline" href="/privacidade" target="_blank" rel="noreferrer">
                    Privacidade
                  </a>
                </>
              )}
            </p>
          </form>
        )}
        {list?.map((row) => (
          <Button
            key={row.organization._id}
            variant="outline"
            className="mt-3 w-full"
            onClick={() =>
              void onSelect?.(row.organization._id).catch(() =>
                setError("Não foi possível selecionar a empresa."),
              )
            }
          >
            {row.organization.name}
          </Button>
        ))}
        {!!list?.length && error && (
          <p role="alert" className="bc-alert error mt-3">
            {error}
          </p>
        )}
      </section>
    </main>
  )
}
