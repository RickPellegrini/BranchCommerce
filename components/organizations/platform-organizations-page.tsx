"use client"
import Link from "next/link"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { useEffect, useState, type FormEvent } from "react"
import { api } from "@/convex/_generated/api"
import { Button, Input, PageHeader, Section } from "@/components/workspace/primitives"
import { ConnectionStatus } from "./connection-status"
export function PlatformOrganizationsPage() {
  const { isAuthenticated } = useConvexAuth()
  const activate = useMutation(api.platformOrganizations.activateOwner)
  const inspect = useMutation(api.platformOrganizations.inspectCosts)
  const [report, setReport] = useState<Awaited<ReturnType<typeof inspect>> | null>(null)
  const [failure, setFailure] = useState("")
  useEffect(() => {
    if (!isAuthenticated) return
    let active = true
    void activate({}).catch(() => {
      if (active)
        setFailure(
          "Não foi possível confirmar o e-mail verificado e a identidade vinculada no Convex. Confira a sessão do Clerk.",
        )
    })
    return () => {
      active = false
    }
  }, [isAuthenticated, activate])
  const data = useQuery(api.platformOrganizations.listCustomers, isAuthenticated ? {} : "skip")
  const create = useMutation(api.platformOrganizations.createCustomerWithOwnerInvite),
    suspend = useMutation(api.platformOrganizations.suspendOrganization),
    reactivate = useMutation(api.platformOrganizations.reactivateOrganization)
  const [name, setName] = useState(""),
    [slug, setSlug] = useState(""),
    [email, setEmail] = useState(""),
    [busy, setBusy] = useState(false),
    [feedback, setFeedback] = useState("")
  async function run(fn: () => Promise<unknown>, message: string) {
    setBusy(true)
    try {
      await fn()
      setFeedback(message)
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : "Não foi possível concluir.")
    } finally {
      setBusy(false)
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    void run(async () => {
      await create({ name, slug: slug.trim() || undefined, ownerEmail: email })
      setName("")
      setSlug("")
      setEmail("")
    }, "Empresa criada.")
  }
  if (data === undefined) return <ConnectionStatus />
  return (
    <main className="bc-onboarding !block">
      <div className="bc-content bc-stack">
        <PageHeader
          title="Super Admin · Plataforma"
          description="Gerencie as organizações cadastradas."
          action={
            <div className="bc-row">
              {process.env.NEXT_PUBLIC_BRANCH_BILLING_ENABLED === "true" && data.authorized && (
                <Link className="bc-button bc-button-default" href="/admin/assinaturas">
                  Assinaturas
                </Link>
              )}
              <Link className="bc-button bc-button-outline" href="/dashboard">
                Voltar ao painel
              </Link>
            </div>
          }
        />
        {!data.authorized ? (
          <Section title="Acesso restrito">
            <p>{failure || "Verificando identidade do titular…"}</p>
          </Section>
        ) : (
          <>
            <Section title="Nova empresa">
              <form className="bc-row" onSubmit={submit}>
                <Input
                  aria-label="Nome da empresa"
                  required
                  value={name}
                  placeholder="Nome da empresa"
                  onChange={(e) => setName(e.target.value)}
                />
                <Input
                  aria-label="Identificador"
                  value={slug}
                  placeholder="Identificador opcional"
                  onChange={(e) => setSlug(e.target.value)}
                />
                <Input
                  aria-label="E-mail do proprietário"
                  type="email"
                  required
                  value={email}
                  placeholder="E-mail do proprietário"
                  onChange={(e) => setEmail(e.target.value)}
                />
                <Button disabled={busy}>Criar</Button>
              </form>
            </Section>
            {report && (
              <Section title={"Diagnóstico · " + report.name}>
                <p>
                  Mercado Livre · {report.linked ? "Conta cadastrada" : "Sem conta cadastrada"} ·{" "}
                  {report.partial ? "Pelo menos " : ""}
                  {report.items} anúncios com custo cadastrado
                </p>
                {report.rule ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <p>Vigência desde {report.rule.since.split("-").reverse().join("/")}</p>
                    <p>
                      Imposto ·{" "}
                      {report.rule.tax == null
                        ? "Pendente"
                        : report.rule.tax.toLocaleString("pt-BR") + "%"}
                    </p>
                    {(
                      [
                        ["Embalagem", report.rule.pack],
                        ["Flex / Turbo", report.rule.flex],
                      ] as const
                    ).map(([label, value]) => (
                      <p key={label}>
                        {label} ·{" "}
                        {value == null
                          ? "Pendente"
                          : value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
                      </p>
                    ))}
                  </div>
                ) : (
                  <p>Custos padrão ainda não cadastrados.</p>
                )}
                <p className="bc-subtle">
                  Consulta registrada. O vínculo cadastrado não confirma a sincronização atual.
                </p>
                <Button variant="outline" onClick={() => setReport(null)}>
                  Fechar diagnóstico
                </Button>
              </Section>
            )}
            <Section title="Empresas">
              <div className="bc-table-wrap">
                <table className="bc-table">
                  <thead>
                    <tr>
                      <th>Empresa</th>
                      <th>Status</th>
                      <th>Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.organizations.map((o) => (
                      <tr key={o._id}>
                        <td>{o.name}</td>
                        <td>
                          <span className={`bc-tag ${o.status === "active" ? "good" : ""}`}>
                            {o.status === "active"
                              ? "Ativa"
                              : o.status === "suspended"
                                ? "Suspensa"
                                : "Arquivada"}
                          </span>
                        </td>
                        <td>
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                              setReport(null)
                              void run(async () => {
                                setReport(await inspect({ organizationId: o._id }))
                              }, "Diagnóstico carregado.")
                            }}
                          >
                            Ver custos
                          </Button>{" "}
                          {o.isPlatform ? (
                            "Plataforma"
                          ) : o.status === "archived" ? null : (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    o.status === "suspended"
                                      ? "Reativar empresa?"
                                      : "Suspender empresa?",
                                  )
                                )
                                  void run(
                                    () =>
                                      o.status === "suspended"
                                        ? reactivate({ organizationId: o._id })
                                        : suspend({ organizationId: o._id }),
                                    "Status atualizado.",
                                  )
                              }}
                            >
                              {o.status === "suspended" ? "Reativar" : "Suspender"}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          </>
        )}
        {feedback && (
          <p role="status" className="bc-alert">
            {feedback}
          </p>
        )}
      </div>
    </main>
  )
}
