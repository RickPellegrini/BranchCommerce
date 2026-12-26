"use client"
import { UserButton } from "@clerk/nextjs"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import { Download, Home, Wallet, Briefcase, Store, Settings, Lock } from "lucide-react"
import Link from "next/link"
import { useState, type ReactNode } from "react"
import extensionManifest from "@/extensions/branch-hunter/manifest.json"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { ModuleKey } from "@/components/layout/authenticated-module-page"
import type { AdminDocumentCategory } from "@/lib/administrativo/documents"
import { WorkspaceDocuments } from "./workspace-documents"
import { WorkspaceSettings, Onboarding } from "./workspace-settings"
import { ConnectionStatus } from "@/components/organizations/connection-status"
import { WorkspaceSales } from "./workspace-sales"
import { PayableNotice } from "./payable-notice"
import { WorkspaceFinance } from "./workspace-finance"
import { WorkspaceMarketplace } from "./workspace-marketplace"
import { CompanyAvatar } from "./company-logo"
import { Button } from "./primitives"
import { useTheme } from "next-themes"
import { SunMoon } from "lucide-react"

const extensionDownload = `/api/branch-hunter/download?v=${extensionManifest.version}`

type Props = { module: ModuleKey; administrativeCategory?: AdminDocumentCategory }
const nav = [
  { key: "home", name: "Início", href: "/dashboard", icon: Home },
  { key: "administrative", name: "Administrativo", href: "/administrativo", icon: Briefcase },
  { key: "finance", name: "Financeiro", href: "/financeiro", icon: Wallet },
  { key: "mercadolivre", name: "Mercado Livre", href: "/mercado-livre", icon: Store },
] as const

export function Workspace({ module, administrativeCategory }: Props) {
  const { isAuthenticated } = useConvexAuth()
  const current = useQuery(api.organizations.getCurrent, isAuthenticated ? {} : "skip")
  const organizations = useQuery(api.organizations.listMine, isAuthenticated ? {} : "skip")
  const setActive = useMutation(api.organizations.setActive)
  const [error, setError] = useState("")
  const [switching, setSwitching] = useState(false)
  if (current === undefined || organizations === undefined) return <ConnectionStatus />
  if (!current) return <Onboarding />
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
  else if (module === "finance")
    content = <WorkspaceFinance key={organizationId} organizationId={organizationId} home={false} />
  else if (module === "home")
    content = (
      <div className="bc-stack">
        <div className="bc-welcome">
          <div>
            <span className="bc-welcome-date">
              {new Intl.DateTimeFormat("pt-BR", {
                dateStyle: "full",
                timeZone: "America/Sao_Paulo",
              }).format(new Date())}
            </span>
            <h1>Olá, {current.organization.name}</h1>
            <p>Veja como sua operação está se saindo.</p>
          </div>
          <CompanyAvatar
            name={current.organization.name}
            logo={current.organization.logoDataUrl}
            large
          />
        </div>
        {canFinance && (
          <WorkspaceFinance key={organizationId} organizationId={organizationId} home />
        )}
        {!canFinance && (
          <WorkspaceSales
            key={organizationId}
            organizationId={organizationId}
            managers={managers}
          />
        )}
      </div>
    )
  else if (module === "settings")
    content = <WorkspaceSettings key={organizationId} organizationId={organizationId} role={role} />
  else if (module === "administrative")
    content = (
      <WorkspaceDocuments
        key={`${organizationId}:${administrativeCategory ?? "all"}`}
        organizationId={organizationId}
        initialCategory={administrativeCategory}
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
  else
    content = (
      <div className="space-y-3">
        <h1 className="text-3xl font-semibold">Branch Hunter</h1>
        <p className="text-muted-foreground">
          Analise preços, tarifas e avaliações na página do produto.
        </p>
        <Button asChild>
          <a href={extensionDownload}>
            <Download /> Baixar extensão
          </a>
        </Button>
      </div>
    )

  return (
    <div className="bc-app">
      <aside className="bc-sidebar">
        <Link href="/dashboard" className="bc-brand">
          <span className="bc-brand-mark">b.</span>branch.
        </Link>
        <div className="bc-company">
          <CompanyAvatar name={current.organization.name} logo={current.organization.logoDataUrl} />
          <select
            aria-label="Empresa ativa"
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
        </div>
        {error && <p role="alert">{error}</p>}
        <nav className="bc-nav" aria-label="Módulos">
          {allowed.map((item) => (
            <Link
              key={item.key}
              href={item.href}
              aria-current={item.key === module ? "page" : undefined}
            >
              <item.icon size={19} />
              {item.name}
            </Link>
          ))}
        </nav>
        <div className="bc-side-bottom">
          <Link href="/organizacoes" aria-current={module === "settings" ? "page" : undefined}>
            <Settings size={19} />
            Configurações
          </Link>
          <a href={extensionDownload}>
            <Download size={19} />
            Baixar extensão
          </a>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="bc-header">
          <div>
            <strong>{current.organization.name}</strong>
            <span className="bc-subtle ml-3">
              /{" "}
              {module === "settings"
                ? "Configurações"
                : (nav.find((n) => n.key === module)?.name ?? "Ferramentas")}
            </span>
          </div>
          <div className="bc-row">
            <AppearanceToggle />
            <UserButton />
          </div>
        </header>
        <main className="bc-content">
          {canFinance && !switching && (
            <PayableNotice
              key={`due:${organizationId}`}
              organizationId={organizationId}
              finance={module === "finance"}
            />
          )}
          {switching ? "Trocando empresa…" : content}
        </main>
      </div>
    </div>
  )
}
function AppearanceToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label="Alternar tema"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
    >
      <SunMoon size={18} />
    </Button>
  )
}
