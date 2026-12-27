"use client"
import { UserButton } from "@clerk/nextjs"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import {
  Download,
  Home,
  Wallet,
  Briefcase,
  Store,
  Settings,
  Lock,
  ClipboardCheck,
  Boxes,
  PackageCheck,
  Truck,
  CalendarClock,
  Building2,
  ShoppingCart,
  CreditCard,
  HandCoins,
  FolderArchive,
  Menu,
  X,
} from "lucide-react"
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
import { allowedPage, landing, routes } from "@/lib/tenant/navigation"
import { SupplyWorkspace } from "./supply-workspace"
import { FullWorkspace } from "./full-workspace"
import { CardsWorkspace } from "./cards-workspace"
import { TaskQueue, OpsBell, OpsArchive, OpsOverview } from "./ops-workspace"
import "./ops.css"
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
  { key: "home", name: "Início", icon: Home, group: "Geral" },
  { key: "queue", name: "Pendências", icon: ClipboardCheck, group: "Geral" },
  { key: "mercadolivre", name: "Mercado Livre", icon: Store, group: "Geral" },
  { key: "stock", name: "Estoque", icon: Boxes, group: "Operação" },
  { key: "receipts", name: "Recebimentos", icon: PackageCheck, group: "Operação" },
  { key: "full", name: "Envios Full", icon: Truck, group: "Operação" },
  { key: "automation", name: "Reposição e baixas", icon: CalendarClock, group: "Operação" },
  { key: "suppliers", name: "Fornecedores", icon: Building2, group: "Compras" },
  { key: "purchases", name: "Compras", icon: ShoppingCart, group: "Compras" },
  { key: "finance", name: "Caixa e contas", icon: Wallet, group: "Financeiro" },
  { key: "cards", name: "Cartões e faturas", icon: CreditCard, group: "Financeiro" },
  { key: "reimbursements", name: "Reembolsos", icon: HandCoins, group: "Financeiro" },
  { key: "files", name: "Arquivo da operação", icon: FolderArchive, group: "Documentos" },
  { key: "administrative", name: "Administrativo", icon: Briefcase, group: "Documentos" },
] as const
export function Workspace({ module: requested, administrativeCategory }: Props) {
  const { isAuthenticated } = useConvexAuth()
  const current = useQuery(api.organizations.getCurrent, isAuthenticated ? {} : "skip")
  const organizations = useQuery(api.organizations.listMine, isAuthenticated ? {} : "skip")
  const holder = useQuery(
    api.ops.myReimbursements,
    current && !allowedPage(current.membership.role, "reimbursements")
      ? { organizationId: current.organization._id }
      : "skip",
  )
  const setActive = useMutation(api.organizations.setActive)
  const [openMenu, setMenu] = useState(false)
  const [error, setError] = useState("")
  const [switching, setSwitching] = useState(false)
  if (current === undefined || organizations === undefined) return <ConnectionStatus />
  if (!current) return <Onboarding />
  const role = current.membership.role
  const activePage = requested === "home" ? landing(role) : requested
  const showQueue = allowedPage(role, "queue")
  const organizationId = current.organization._id
  const canFinance = ["owner", "admin", "finance"].includes(role)
  const managers = ["owner", "admin"].includes(role)
  const enabled = (key: ModuleKey) =>
    allowedPage(role, key) || (key === "reimbursements" && holder === true)
  const allowed = nav.filter((item) => enabled(item.key))
  const scope = organizationId + ":" + role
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
  if (!enabled(activePage))
    content = (
      <div className="rounded-2xl border bg-card p-8">
        <Lock className="mb-4" />
        <h1 className="text-xl font-semibold">Acesso restrito</h1>
        <p>Solicite a permissão ao proprietário da empresa.</p>
      </div>
    )
  else if (
    activePage === "stock" ||
    activePage === "suppliers" ||
    activePage === "receipts" ||
    activePage === "purchases"
  )
    content = (
      <SupplyWorkspace
        key={scope + activePage}
        organizationId={organizationId}
        section={activePage}
      />
    )
  else if (activePage === "cards" || activePage === "reimbursements")
    content = (
      <CardsWorkspace
        key={scope + activePage}
        organizationId={organizationId}
        section={activePage}
      />
    )
  else if (activePage === "automation" || activePage === "full")
    content = (
      <FullWorkspace
        key={scope + activePage}
        organizationId={organizationId}
        section={activePage}
      />
    )
  else if (activePage === "queue")
    content = <TaskQueue key={scope} organizationId={organizationId} />
  else if (activePage === "files")
    content = <OpsArchive key={scope} organizationId={organizationId} />
  else if (activePage === "finance")
    content = <WorkspaceFinance key={organizationId} organizationId={organizationId} home={false} />
  else if (activePage === "home")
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
        {managers && <OpsOverview organizationId={organizationId} />}
        {canFinance && (
          <WorkspaceFinance key={organizationId} organizationId={organizationId} home />
        )}
      </div>
    )
  else if (activePage === "settings")
    content = <WorkspaceSettings key={organizationId} organizationId={organizationId} role={role} />
  else if (activePage === "administrative")
    content = (
      <WorkspaceDocuments
        key={`${organizationId}:${administrativeCategory ?? "all"}`}
        organizationId={organizationId}
        initialCategory={administrativeCategory}
      />
    )
  else if (activePage === "mercadolivre")
    content = (
      <WorkspaceMarketplace
        key={`${organizationId}:${role}`}
        organizationId={organizationId}
        managers={managers}
        canViewReports={canFinance}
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
      <aside className="bc-sidebar bc-ops-sidebar" data-open={openMenu}>
        <div className="ops-mobile-head">
          <Link href="/dashboard" className="bc-brand">
            <span className="bc-brand-mark">b.</span>branch.
          </Link>
          <button
            className="ops-menu-trigger"
            aria-controls="ops-nav"
            aria-expanded={openMenu}
            aria-label="Menu de módulos"
            onClick={() => setMenu(!openMenu)}
          >
            {openMenu ? <X size={21} /> : <Menu size={21} />} Menu
          </button>
        </div>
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
        <nav id="ops-nav" className="bc-nav" aria-label="Módulos">
          {[...new Set(allowed.map((i) => i.group))].map((group) => (
            <div key={group}>
              <div className="ops-group">{group}</div>
              {allowed
                .filter((i) => i.group === group)
                .map((item) => (
                  <Link
                    key={item.key}
                    onClick={() => setMenu(false)}
                    href={routes[item.key]}
                    aria-current={item.key === activePage ? "page" : undefined}
                  >
                    <item.icon size={17} />
                    {item.key === "reimbursements" && !canFinance
                      ? "Meus reembolsos"
                      : item.key === "purchases" && role === "finance"
                        ? "Conferir compras"
                        : item.name}
                  </Link>
                ))}
            </div>
          ))}
        </nav>
        {(managers || allowedPage(role, "branchhunter")) && (
          <div className="bc-side-bottom">
            {managers && (
              <Link
                href="/organizacoes"
                aria-current={activePage === "settings" ? "page" : undefined}
              >
                <Settings size={18} />
                Configurações
              </Link>
            )}
            {allowedPage(role, "branchhunter") && (
              <a href={extensionDownload}>
                <Download size={18} />
                Baixar extensão
              </a>
            )}
          </div>
        )}
      </aside>
      <div className="min-w-0">
        <header className="bc-header">
          <div>
            <strong>{current.organization.name}</strong>
            <span className="bc-subtle ml-3">
              /{" "}
              {activePage === "settings"
                ? "Configurações"
                : (nav.find((n) => n.key === activePage)?.name ?? "Ferramentas")}
            </span>
          </div>
          <div className="bc-row">
            {showQueue && !switching && <OpsBell organizationId={organizationId} />}
            <AppearanceToggle />
            <UserButton />
          </div>
        </header>
        <main className="bc-content">
          {canFinance && !switching && (
            <PayableNotice
              key={`due:${organizationId}`}
              organizationId={organizationId}
              finance={activePage === "finance"}
            />
          )}
          {switching ? "Trocando empresa…" : <div key={scope}>{content}</div>}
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
