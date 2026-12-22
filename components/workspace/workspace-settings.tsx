"use client"
import { useMutation, useQuery } from "convex/react"
import { useUser } from "@clerk/nextjs"
import { UserPlus, Users } from "lucide-react"
import { useState, type FormEvent } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button, Input, Section, PageHeader } from "./primitives"
import { CompanyLogoSettings } from "./company-logo"
import { IntegrationCard } from "./integration-card"

type Role = "owner" | "admin" | "finance" | "stock" | "operator" | "viewer"
const roles: Record<Role, string> = {
  owner: "Proprietário",
  admin: "Administrador",
  finance: "Financeiro",
  stock: "Estoque (legado)",
  operator: "Operador",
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
  const members = useQuery(api.organizations.listMembers, managers ? { organizationId } : "skip")
  const invites = useQuery(
    api.organizations.listInvitations,
    managers ? { organizationId } : "skip",
  )
  const create = useMutation(api.organizations.createOwned),
    invite = useMutation(api.organizations.inviteMember),
    update = useMutation(api.organizations.updateMemberRole),
    disable = useMutation(api.organizations.disableMember),
    cancel = useMutation(api.organizations.cancelInvitation)
  const [name, setName] = useState(""),
    [email, setEmail] = useState(""),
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
  async function createCompany(e: FormEvent) {
    e.preventDefault()
    await run(async () => {
      await create({ name: name.trim() })
      window.location.reload()
    }, "Empresa criada.")
  }
  return (
    <div className="bc-stack">
      <PageHeader
        title="Configurações"
        description="Gerencie a empresa, suas integrações e o acesso da equipe."
      />
      <div className="bc-grid bc-grid-two">
        <Section title="Empresa ativa">
          <CompanyLogoSettings
            organizationId={organizationId}
            name={current?.organization.name ?? ""}
            logo={current?.organization.logoDataUrl}
            managers={managers}
          />
          <p className="bc-subtle">{roles[role]}</p>
        </Section>
        <Section title="Nova empresa">
          <form className="bc-row" onSubmit={createCompany}>
            <Input
              aria-label="Nome da empresa"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nome da empresa"
            />
            <Button disabled={busy || !name.trim()} type="submit">
              Criar empresa
            </Button>
          </form>
        </Section>
      </div>
      <IntegrationCard key={organizationId} organizationId={organizationId} managers={managers} />
      {managers && (
        <>
          <Section
            title="Convidar membro"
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
          <Section title="Membros" description="Permissões restritas à empresa ativa.">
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
                  {members?.map((m) => {
                    const own = m.clerkUserId === user?.id
                    const manageable =
                      !own && (role === "owner" || !["owner", "admin"].includes(m.role))
                    return (
                      <tr key={m._id}>
                        <td>
                          {m.email ??
                            (own
                              ? user?.primaryEmailAddress?.emailAddress
                              : "E-mail não disponível") ??
                            "Sua conta"}
                          {own && <small className="bc-subtle"> · você</small>}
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
                                  (r !== "stock" &&
                                    (role === "owner" || !["admin", "owner"].includes(r))),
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
                                  void run(() => disable({ memberId: m._id }), "Acesso desativado.")
                              }}
                            >
                              Desativar
                            </Button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {!members && <p className="bc-subtle">Carregando membros…</p>}
            </div>
          </Section>
          <Section title="Convites pendentes">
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
export function Onboarding() {
  const list = useQuery(api.organizations.listMine, {})
  const create = useMutation(api.organizations.createOwned)
  const active = useMutation(api.organizations.setActive)
  const [name, setName] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("")
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      await create({ name: name.trim() })
      window.location.reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível criar a empresa.")
      setBusy(false)
    }
  }
  return (
    <main className="bc-onboarding">
      <section className="bc-panel">
        <div className="bc-brand">
          <span className="bc-brand-mark">b.</span> branch.
        </div>
        <PageHeader
          title="Crie seu espaço de trabalho"
          description="Configure a empresa para acessar os seus dados e conectar o Mercado Livre."
        />
        <form className="bc-stack" onSubmit={submit}>
          <label className="bc-field">
            Nome da empresa
            <Input
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Sua empresa"
            />
          </label>
          <Button disabled={busy || !name.trim()}>{busy ? "Criando…" : "Criar empresa"}</Button>
        </form>
        {list?.map((row) => (
          <Button
            key={row.organization._id}
            variant="outline"
            className="mt-3 w-full"
            onClick={() =>
              void active({ organizationId: row.organization._id })
                .then(() => window.location.reload())
                .catch(() => setError("Não foi possível selecionar a empresa."))
            }
          >
            {row.organization.name}
          </Button>
        ))}
        {error && <p className="bc-alert error mt-3">{error}</p>}
      </section>
    </main>
  )
}
