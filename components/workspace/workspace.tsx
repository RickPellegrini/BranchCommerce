"use client"
import { UserButton } from "@clerk/nextjs"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import {
  Building2,
  Calculator,
  Download,
  Home,
  Wallet,
  Briefcase,
  Store,
  Settings,
  ChevronDown,
  ArrowUpRight,
  Lock,
} from "lucide-react"
import Link from "next/link"
import { useState, type ReactNode } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { ModuleKey } from "@/components/layout/authenticated-module-page"
import type { AdminDocumentCategory } from "@/lib/administrativo/documents"
import { AdministrativePage } from "@/components/administrativo/administrative-page"
import { WorkspaceFinance } from "./workspace-finance"
import { WorkspaceMarketplace } from "./workspace-marketplace"
import { WorkspaceCalculator } from "./workspace-calculator"
import { Button } from "@/components/ui/button"
import { ThemeToggle } from "@/components/theme-toggle"

type Props = { module: ModuleKey; administrativeCategory?: AdminDocumentCategory }
const nav = [
  { key: "home", name: "Início", href: "/dashboard", icon: Home },
  { key: "administrative", name: "Administrativo", href: "/administrativo", icon: Briefcase },
  { key: "finance", name: "Financeiro", href: "/financeiro", icon: Wallet },
  { key: "mercadolivre", name: "Mercado Livre", href: "/mercado-livre", icon: Store },
  { key: "calculator", name: "Calculadora", href: "/calculadora", icon: Calculator },
] as const

export function Workspace({ module, administrativeCategory }: Props) {
  const { isAuthenticated } = useConvexAuth()
  const current = useQuery(api.organizations.getCurrent, isAuthenticated ? {} : "skip")
  const organizations = useQuery(api.organizations.listMine, isAuthenticated ? {} : "skip")
  const setActive = useMutation(api.organizations.setActive)
  const [error, setError] = useState("")
  const [switching, setSwitching] = useState(false)
  if (current === undefined || organizations === undefined)
    return (
      <main className="grid min-h-screen place-items-center text-muted-foreground">
        Carregando seu espaço de trabalho…
      </main>
    )
  if (!current)
    return (
      <main className="grid min-h-screen place-items-center p-6">
        <div className="max-w-md space-y-4">
          <Building2 size={32} />
          <h1 className="text-2xl font-semibold">Bem-vindo ao BranchCommerce</h1>
          <p className="text-muted-foreground">Crie ou selecione uma empresa para começar.</p>
          <Button asChild>
            <Link href="/organizacoes">
              Configurar empresa <ArrowUpRight />
            </Link>
          </Button>
        </div>
      </main>
    )
  const role = current.membership.role
  const organizationId = current.organization._id
  const canFinance = ["owner", "admin", "finance"].includes(role)
  const managers = ["owner", "admin"].includes(role)
  const allowed = nav.filter(
    (item) => canFinance || !["finance", "administrative"].includes(item.key),
  )
  async function changeOrganization(value: string) {
    setSwitching(true)
    setError("")
    try {
      await setActive({ organizationId: value as Id<"organizations"> })
      // Reload intentionally to clear all company-scoped client state.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/dashboard")
    } catch {
      setError("Não foi possível trocar a empresa.")
      setSwitching(false)
    }
  }
  let content: ReactNode
  if ((module === "finance" || module === "administrative") && !canFinance)
    content = (
      <div className="rounded-2xl border bg-card p-8">
        <Lock className="mb-4" />
        <h1 className="text-xl font-semibold">Acesso restrito</h1>
        <p>Solicite a permissão ao proprietário da empresa.</p>
      </div>
    )
  else if (module === "finance" || (module === "home" && canFinance))
    content = (
      <WorkspaceFinance
        key={organizationId}
        organizationId={organizationId}
        home={module === "home"}
      />
    )
  else if (module === "home")
    content = (
      <div className="space-y-4">
        <h1 className="text-3xl font-semibold tracking-tight">Olá, {current.organization.name}</h1>
        <p className="text-muted-foreground">Acesse os módulos liberados para você.</p>
        <Link className="rounded-xl border bg-card p-6 block" href="/mercado-livre">
          Consultar pedidos <ArrowUpRight className="inline size-4" />
        </Link>
      </div>
    )
  else if (module === "administrative")
    content = (
      <AdministrativePage
        key={organizationId}
        organizationId={organizationId}
        initialCategory={administrativeCategory}
        compactHeader
      />
    )
  else if (module === "mercadolivre")
    content = (
      <WorkspaceMarketplace
        key={organizationId}
        organizationId={organizationId}
        managers={managers}
      />
    )
  else if (module === "calculator")
    content = <WorkspaceCalculator key={organizationId} organizationId={organizationId} />
  else
    content = (
      <div className="space-y-3">
        <h1 className="text-3xl font-semibold">Branch Hunter</h1>
        <p className="text-muted-foreground">
          Analise preços, tarifas e avaliações na página do produto.
        </p>
        <Button asChild>
          <a href="/api/branch-hunter/download">
            <Download /> Baixar extensão
          </a>
        </Button>
      </div>
    )

  return (
    <div className="min-h-screen bg-muted/40 text-foreground lg:grid lg:grid-cols-[248px_1fr]">
      <aside className="border-b bg-card px-5 py-5 lg:sticky lg:top-0 lg:h-screen lg:border-r lg:border-b-0 lg:flex lg:flex-col">
        <div className="flex items-center gap-2">
          <div className="grid size-9 place-items-center rounded-xl bg-emerald-700 font-bold text-white">
            b.
          </div>
          <span className="text-xl font-semibold tracking-tight">branch.</span>
        </div>
        <label className="mt-6 flex items-center gap-2 rounded-xl border bg-background px-3 py-2.5">
          <Building2 size={18} className="text-muted-foreground" />
          <select
            aria-label="Empresa ativa"
            className="min-w-0 flex-1 bg-transparent font-medium outline-none"
            value={organizationId}
            disabled={switching}
            onChange={(e) => void changeOrganization(e.target.value)}
          >
            {organizations.map((row) => (
              <option key={row.organization._id} value={row.organization._id}>
                {row.organization.name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <nav className="mt-6 flex gap-2 overflow-x-auto lg:flex-col" aria-label="Módulos">
          {allowed.map((item) => (
            <Link
              key={item.key}
              href={item.href}
              aria-current={item.key === module ? "page" : undefined}
              className={`flex shrink-0 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${module === item.key ? "bg-emerald-700 text-white" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
            >
              <item.icon size={18} />
              {item.name}
            </Link>
          ))}
        </nav>
        <div className="mt-5 flex gap-2 items-center lg:mt-auto lg:flex-col lg:items-stretch">
          <Link
            href="/organizacoes"
            className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium"
          >
            <Settings size={18} />
            Configurações
          </Link>
          <a
            href="/api/branch-hunter/download"
            className="flex items-center justify-center gap-2 rounded-lg bg-emerald-100 px-3 py-2.5 text-sm font-semibold text-emerald-900"
          >
            <Download size={16} />
            Baixar extensão
          </a>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="flex items-center justify-between border-b bg-card px-5 py-4 sm:px-8">
          <span className="text-sm text-muted-foreground">{current.organization.name}</span>
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <UserButton />
          </div>
        </header>
        <main className="mx-auto max-w-7xl p-5 sm:p-8">
          {switching ? "Trocando empresa…" : content}
        </main>
      </div>
    </div>
  )
}
