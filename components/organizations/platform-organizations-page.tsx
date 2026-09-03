"use client"

import { useAuth } from "@clerk/nextjs"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { Building2, RefreshCw, ShieldCheck, UserPlus } from "lucide-react"
import Link from "next/link"
import { FormEvent, useEffect, useState } from "react"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

function formatDate(timestamp: number) {
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(timestamp))
}

function statusLabel(status: string) {
  if (status === "active") return "Ativa"
  if (status === "suspended") return "Suspensa"
  if (status === "archived") return "Arquivada"
  return status
}

export function PlatformOrganizationsPage() {
  const { isLoaded: isClerkLoaded, isSignedIn } = useAuth()
  const convexAuth = useConvexAuth()
  const canQueryPlatform = isClerkLoaded && isSignedIn && convexAuth.isAuthenticated
  const data = useQuery(api.platformOrganizations.listCustomers, canQueryPlatform ? {} : "skip")
  const createCustomer = useMutation(api.platformOrganizations.createCustomerWithOwnerInvite)
  const suspendOrganization = useMutation(api.platformOrganizations.suspendOrganization)
  const reactivateOrganization = useMutation(api.platformOrganizations.reactivateOrganization)

  const [name, setName] = useState("")
  const [slug, setSlug] = useState("")
  const [ownerEmail, setOwnerEmail] = useState("")
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [authTakingLong, setAuthTakingLong] = useState(false)

  useEffect(() => {
    if (canQueryPlatform || !isSignedIn) {
      setAuthTakingLong(false)
      return
    }

    const timeout = window.setTimeout(() => setAuthTakingLong(true), 8000)
    return () => window.clearTimeout(timeout)
  }, [canQueryPlatform, isSignedIn])

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    setMessage(null)

    try {
      await createCustomer({
        name,
        slug: slug.trim() ? slug : undefined,
        ownerEmail,
      })
      setName("")
      setSlug("")
      setOwnerEmail("")
      setMessage("Empresa criada e convite do owner deixado pendente.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nao foi possivel criar a empresa.")
    } finally {
      setBusy(false)
    }
  }

  async function toggleOrganizationStatus(
    organizationId: Id<"organizations">,
    currentStatus: string,
  ) {
    setError(null)
    setMessage(null)
    try {
      if (currentStatus === "suspended") {
        await reactivateOrganization({ organizationId })
        setMessage("Empresa reativada.")
      } else {
        await suspendOrganization({ organizationId })
        setMessage("Empresa suspensa.")
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Nao foi possivel atualizar a empresa.")
    }
  }

  if (!canQueryPlatform) {
    return (
      <main className="mx-auto min-h-screen w-full max-w-6xl space-y-4 px-4 py-6 sm:px-6">
        <Card>
          <CardHeader>
            <CardTitle>Conectando sua sessão</CardTitle>
            <CardDescription>
              {isClerkLoaded && isSignedIn
                ? "Login encontrado. Aguardando o token do Convex para consultar permissoes."
                : "Verificando seu login antes de consultar permissoes de plataforma."}
            </CardDescription>
          </CardHeader>
          {authTakingLong && (
            <CardContent className="text-sm text-muted-foreground">
              Se esta mensagem continuar, saia e entre novamente na conta da Branch para renovar o
              token de acesso.
            </CardContent>
          )}
        </Card>
      </main>
    )
  }

  if (data === undefined) {
    return (
      <main className="mx-auto min-h-screen w-full max-w-6xl space-y-4 px-4 py-6 sm:px-6">
        <Card>
          <CardHeader>
            <CardTitle>Carregando organizações</CardTitle>
            <CardDescription>Consultando permissoes de plataforma.</CardDescription>
          </CardHeader>
        </Card>
      </main>
    )
  }

  if (!data.authorized) {
    return (
      <main className="mx-auto min-h-screen w-full max-w-3xl space-y-4 px-4 py-6 sm:px-6">
        <Card className="border-warning/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="size-4" />
              Acesso restrito
            </CardTitle>
            <CardDescription>
              Esta tela e apenas para platform_admin da Branch. O login funcionou, mas seu email nao
              esta na allowlist de plataforma.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link href="/dashboard">Voltar ao painel</Link>
            </Button>
          </CardContent>
        </Card>
      </main>
    )
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl space-y-4 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-[0.2em] text-primary">
            Admin Branch
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">Organizações</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Crie clientes SaaS e deixe o primeiro acesso pendente para o owner entrar pelo email
            cadastrado.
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
            <UserPlus className="size-4" />
            Novo cliente
          </CardTitle>
          <CardDescription>
            O email informado vira owner quando fizer login pela primeira vez.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-3 md:grid-cols-[1fr_0.8fr_1fr_auto]" onSubmit={handleCreate}>
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Nome da empresa"
              required
            />
            <Input
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              placeholder="Slug opcional"
            />
            <Input
              value={ownerEmail}
              onChange={(event) => setOwnerEmail(event.target.value)}
              placeholder="email do owner"
              type="email"
              required
            />
            <Button type="submit" disabled={busy}>
              {busy ? "Criando..." : "Criar"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Building2 className="size-4" />
            Clientes cadastrados
          </CardTitle>
          <CardDescription>
            {data.organizations.length} organização(ões) encontradas.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Empresa</TableHead>
                <TableHead>Slug</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Criada em</TableHead>
                <TableHead className="text-right">Ação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.organizations.map((organization) => (
                <TableRow key={organization._id}>
                  <TableCell className="font-medium">{organization.name}</TableCell>
                  <TableCell>{organization.slug}</TableCell>
                  <TableCell>
                    <Badge variant={organization.status === "active" ? "default" : "outline"}>
                      {statusLabel(organization.status)}
                    </Badge>
                  </TableCell>
                  <TableCell>{formatDate(organization.createdAt)}</TableCell>
                  <TableCell className="text-right">
                    {organization.isPlatform ? (
                      <Badge variant="secondary">Plataforma</Badge>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void toggleOrganizationStatus(organization._id, organization.status)
                        }
                      >
                        <RefreshCw className="size-3.5" />
                        {organization.status === "suspended" ? "Reativar" : "Suspender"}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {data.organizations.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground">
                    Nenhuma empresa cadastrada ainda.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </main>
  )
}
