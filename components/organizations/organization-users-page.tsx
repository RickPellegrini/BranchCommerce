"use client"

import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { Building2, Send, Users } from "lucide-react"
import Link from "next/link"
import { FormEvent, useState } from "react"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

type Role = "owner" | "admin" | "finance" | "stock" | "operator" | "viewer"

const roleOptions: { value: Role; label: string }[] = [
  { value: "admin", label: "Admin" },
  { value: "finance", label: "Financeiro" },
  { value: "stock", label: "Estoque (legado)" },
  { value: "operator", label: "Operador" },
  { value: "viewer", label: "Leitura" },
  { value: "owner", label: "Owner" },
]

function roleLabel(role: Role) {
  return roleOptions.find((option) => option.value === role)?.label ?? role
}

function statusLabel(status: string) {
  if (status === "active") return "Ativo"
  if (status === "invited") return "Convidado"
  if (status === "disabled") return "Desativado"
  if (status === "pending") return "Pendente"
  if (status === "accepted") return "Aceito"
  if (status === "cancelled") return "Cancelado"
  return status
}

export function OrganizationUsersPage() {
  const { isAuthenticated } = useConvexAuth()
  const current = useQuery(api.organizations.getCurrent, isAuthenticated ? {} : "skip")
  const organizations = useQuery(api.organizations.listMine, isAuthenticated ? {} : "skip")
  const organizationId = current?.organization._id
  const canManageMembers =
    current?.membership.role === "owner" || current?.membership.role === "admin"

  const members = useQuery(
    api.organizations.listMembers,
    organizationId && canManageMembers ? { organizationId } : "skip",
  )
  const invitations = useQuery(
    api.organizations.listInvitations,
    organizationId && canManageMembers ? { organizationId } : "skip",
  )

  const setActive = useMutation(api.organizations.setActive)
  const createOwned = useMutation(api.organizations.createOwned)
  const [companyName, setCompanyName] = useState("")
  const inviteMember = useMutation(api.organizations.inviteMember)
  const cancelInvitation = useMutation(api.organizations.cancelInvitation)
  const updateMemberRole = useMutation(api.organizations.updateMemberRole)
  const disableMember = useMutation(api.organizations.disableMember)

  const [email, setEmail] = useState("")
  const [role, setRole] = useState<Role>("viewer")
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await createOwned({ name: companyName.trim() })
      // Reload intentionally to clear all company-scoped client state.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/dashboard")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível criar empresa.")
      setBusy(false)
    }
  }

  async function handleInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!organizationId) return
    setBusy(true)
    setError(null)
    setMessage(null)

    try {
      await inviteMember({ organizationId, email, role })
      setEmail("")
      setRole("viewer")
      setMessage("Convite pendente criado. A pessoa entra automaticamente ao logar com este email.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nao foi possivel criar o convite.")
    } finally {
      setBusy(false)
    }
  }

  async function handleSetActive(nextOrganizationId: string) {
    setError(null)
    setMessage(null)
    try {
      await setActive({ organizationId: nextOrganizationId as Id<"organizations"> })
      // Reload intentionally to clear all company-scoped client state.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/dashboard")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nao foi possivel trocar a organizacao.")
    }
  }

  async function handleUpdateRole(memberId: Id<"organizationMembers">, nextRole: Role) {
    setError(null)
    setMessage(null)
    try {
      await updateMemberRole({ memberId, role: nextRole })
      setMessage("Role atualizada.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nao foi possivel atualizar a role.")
    }
  }

  async function handleDisableMember(memberId: Id<"organizationMembers">) {
    setError(null)
    setMessage(null)
    try {
      await disableMember({ memberId })
      setMessage("Membro desativado.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nao foi possivel desativar o membro.")
    }
  }

  async function handleCancelInvitation(invitationId: Id<"organizationInvitations">) {
    setError(null)
    setMessage(null)
    try {
      await cancelInvitation({ invitationId })
      setMessage("Convite cancelado.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nao foi possivel cancelar o convite.")
    }
  }

  if (current === undefined || organizations === undefined) {
    return (
      <main className="mx-auto min-h-screen w-full max-w-6xl space-y-4 px-4 py-6 sm:px-6">
        <Card>
          <CardHeader>
            <CardTitle>Carregando organização</CardTitle>
            <CardDescription>Conferindo seu tenant ativo.</CardDescription>
          </CardHeader>
        </Card>
      </main>
    )
  }

  if (!current) {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-6 p-6">
        <h1 className="text-3xl font-semibold tracking-tight">Sua empresa, suas informações.</h1>
        <p className="text-muted-foreground">
          Crie seu espaço de trabalho privado ou selecione uma empresa para a qual você já recebeu
          acesso.
        </p>
        {organizations.length > 0 && (
          <div className="grid gap-2">
            {organizations.map(({ organization }) => (
              <Button
                key={organization._id}
                variant="outline"
                onClick={() => void handleSetActive(organization._id)}
              >
                {organization.name}
              </Button>
            ))}
          </div>
        )}
        <form onSubmit={handleCreate} className="grid gap-3 rounded-xl border bg-card p-6">
          <label htmlFor="company-name" className="font-medium">
            Nome da empresa
          </label>
          <Input
            id="company-name"
            required
            maxLength={120}
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            placeholder="Minha empresa"
          />
          <Button disabled={busy || !companyName.trim()} type="submit">
            {busy ? "Criando..." : "Criar empresa"}
          </Button>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </form>
        <p className="text-sm text-muted-foreground">
          Recebeu um convite? Entre com o e-mail verificado que foi convidado.
        </p>
      </main>
    )
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl space-y-4 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-[0.2em] text-primary">
            Organização atual
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">{current.organization.name}</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Gerencie o tenant ativo, membros e convites da empresa.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/dashboard">Voltar ao painel</Link>
        </Button>
      </div>

      {(message || error) && (
        <Card className={error ? "border-destructive/30" : "border-primary/30"}>
          <CardContent className={error ? "text-destructive" : "text-primary"}>
            {error ?? message}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Building2 className="size-4" />
            Tenant ativo
          </CardTitle>
          <CardDescription>
            As queries e mutations usam esta organização como escopo de dados.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <Select value={current.organization._id} onValueChange={handleSetActive}>
            <SelectTrigger className="min-w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {organizations.map((row) => (
                <SelectItem key={row.organization._id} value={row.organization._id}>
                  {row.organization.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Badge variant="secondary">Sua role: {roleLabel(current.membership.role)}</Badge>
          <Badge variant="outline">Slug: {current.organization.slug}</Badge>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Criar outra empresa</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="flex flex-wrap gap-3">
            <Input
              aria-label="Nome da nova empresa"
              required
              maxLength={120}
              value={companyName}
              onChange={(event) => setCompanyName(event.target.value)}
              placeholder="Nome da empresa"
              className="max-w-sm"
            />
            <Button type="submit" disabled={busy || !companyName.trim()}>
              Criar empresa
            </Button>
          </form>
        </CardContent>
      </Card>

      {!canManageMembers ? (
        <Card className="border-warning/40">
          <CardHeader>
            <CardTitle>Acesso de leitura</CardTitle>
            <CardDescription>
              Apenas owner/admin conseguem gerenciar usuarios e convites desta organização.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Send className="size-4" />
                Convidar usuário
              </CardTitle>
              <CardDescription>
                Sem envio automático de e-mail: avise a pessoa para logar com exatamente este email.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form className="grid gap-3 md:grid-cols-[1fr_auto_auto]" onSubmit={handleInvite}>
                <Input
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="email@empresa.com"
                  type="email"
                  required
                />
                <Select value={role} onValueChange={(value) => setRole(value as Role)}>
                  <SelectTrigger className="min-w-40">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roleOptions
                      .filter(
                        (option) =>
                          option.value !== "stock" &&
                          (current.membership.role === "owner" ||
                            !["owner", "admin"].includes(option.value)),
                      )
                      .map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
                <Button type="submit" disabled={busy}>
                  {busy ? "Convidando..." : "Convidar"}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Users className="size-4" />
                Membros
              </CardTitle>
              <CardDescription>Usuarios com acesso real ao tenant atual.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Ação</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(members ?? []).map((member) => (
                    <TableRow key={member._id}>
                      <TableCell className="font-medium">
                        {member.email ?? member.authUserId}
                      </TableCell>
                      <TableCell>
                        <Select
                          value={member.role}
                          onValueChange={(value) =>
                            void handleUpdateRole(member._id, value as Role)
                          }
                          disabled={member.status !== "active"}
                        >
                          <SelectTrigger className="min-w-36">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {roleOptions
                              .filter(
                                (option) =>
                                  option.value !== "stock" &&
                                  (current.membership.role === "owner" ||
                                    !["owner", "admin"].includes(option.value)),
                              )
                              .map((option) => (
                                <SelectItem key={option.value} value={option.value}>
                                  {option.label}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        <Badge variant={member.status === "active" ? "default" : "outline"}>
                          {statusLabel(member.status)}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={member.status !== "active"}
                          onClick={() => void handleDisableMember(member._id)}
                        >
                          Desativar
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Convites pendentes</CardTitle>
              <CardDescription>Entram automaticamente quando o usuario logar.</CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Ação</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(invitations ?? []).map((invitation) => (
                    <TableRow key={invitation._id}>
                      <TableCell className="font-medium">{invitation.email}</TableCell>
                      <TableCell>{roleLabel(invitation.role)}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{statusLabel(invitation.status)}</Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleCancelInvitation(invitation._id)}
                        >
                          Cancelar
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                  {(invitations ?? []).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center text-muted-foreground">
                        Nenhum convite pendente.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </main>
  )
}
