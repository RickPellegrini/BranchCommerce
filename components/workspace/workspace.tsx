"use client"
import { Journey } from "@/components/onboarding/journey"
import { ProgressListener } from "@/components/onboarding/progress-listener"
import { WorkspaceSupport } from "./workspace-support"
import { ModuleGuide } from "@/components/onboarding/module-guide"
import { UserButton } from "@clerk/nextjs"
import { useConvexAuth, useMutation, useQuery } from "convex/react"
import {
  Download,
  Calculator,
  BadgeDollarSign,
  FileCheck2,
  ChevronRight,
  Settings,
  Lock,
  Menu,
  X,
  Compass,
  SunMoon,
} from "lucide-react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useEffect, useState, type ReactNode } from "react"
import extensionManifest from "@/extensions/branch-hunter/manifest.json"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { ModuleKey } from "@/components/layout/authenticated-module-page"
import type { AdminDocumentCategory } from "@/lib/administrativo/documents"
import { WorkspaceDocuments } from "./workspace-documents"
import { WorkspaceSettings, Onboarding } from "./workspace-settings"
import { ConnectionStatus } from "@/components/organizations/connection-status"
import { allowedPage, landing, resolveFinanceTab, routes } from "@/lib/tenant/navigation"
import { SupplyWorkspace } from "./supply-workspace"
import { FiscalWorkspace } from "./fiscal-workspace"
import { FullWorkspace } from "./full-workspace"
import { CardsWorkspace } from "./cards-workspace"
import { TaskQueue, OpsBell, OpsOverview } from "./ops-workspace"
import "./ops.css"
import { scrollableTables } from "./scrollable-tables"
import { HomeAgenda } from "./home-agenda"
import { PayableNotice } from "./payable-notice"
import { WorkspaceFinance } from "./workspace-finance"
import { WorkspaceMarketplace } from "./workspace-marketplace"
import { CompanyAvatar } from "./company-logo"
import { Button } from "./primitives"
import { IntegrationCard } from "./integration-card"
import { billingNavigation } from "@/components/billing/navigation"
import { Subscription } from "@/components/billing/subscription"
import { useTheme } from "next-themes"
import { sidebarItems as nav, moduleId, startSidebarTour } from "./sidebar-items"

const extensionDownload = `/api/branch-hunter/download?v=${extensionManifest.version}`

const billingEnabled = process.env.NEXT_PUBLIC_BRANCH_BILLING_ENABLED === "true"

type Props = {
  subscriptionPage?: boolean
  module: ModuleKey
  administrativeCategory?: AdminDocumentCategory
}
export function Workspace({
  module: requested,
  administrativeCategory,
  subscriptionPage = false,
}: Props) {
  const params = useSearchParams()
  const { isAuthenticated } = useConvexAuth()
  const current = useQuery(api.organizations.getCurrent, isAuthenticated ? {} : "skip")
  const organizations = useQuery(api.organizations.listMine, isAuthenticated ? {} : "skip")
  const view =
    current &&
    billingNavigation(current.membership.role, current.access, billingEnabled, subscriptionPage)
  const holder = useQuery(
    api.ops.myReimbursements,
    current &&
      view?.dashboard &&
      !view.billing &&
      !allowedPage(current.membership.role, "reimbursements")
      ? { organizationId: current.organization._id }
      : "skip",
  )
  const setActive = useMutation(api.organizations.setActive)
  const visit = useMutation(api.platformConsole.visit)
  const visitedOrg = current?.organization._id
  const visitor = current?.membership._id
  useEffect(() => {
    if (!visitedOrg || !visitor) return
    let last = 0
    function record() {
      if (document.hidden || !visitedOrg || Date.now() - last < 600000) return
      last = Date.now()
      void visit({ organizationId: visitedOrg }).catch(() => {
        last = 0
      })
    }
    record()
    document.addEventListener("visibilitychange", record)
    return () => document.removeEventListener("visibilitychange", record)
  }, [visit, visitedOrg, visitor])
  const [openMenu, setMenu] = useState(false)
  const [error, setError] = useState("")
  const [switching, setSwitching] = useState(false)
  if (current === undefined || organizations === undefined) return <ConnectionStatus />
  if (!current || !view) return <Onboarding />
  const role = current.membership.role
  const activePage =
    !view.dashboard && view.hunter
      ? "branchhunter"
      : requested === "stock" &&
          params.get("aba") === "sincronizacao" &&
          allowedPage(role, "automation")
        ? "automation"
        : requested === "home"
          ? landing(role)
          : requested === "files"
            ? "administrative"
            : requested
  const showQueue = view.dashboard && allowedPage(role, "queue")
  const organizationId = current.organization._id
  const canFinance = ["owner", "admin", "finance"].includes(role)
  const managers = ["owner", "admin"].includes(role)
  const enabled = (key: ModuleKey) =>
    allowedPage(role, key) || (key === "reimbursements" && holder === true)
  const allowed = nav.filter((item) => view.dashboard && enabled(item.key))
  const financeTab = resolveFinanceTab(params.get("tab"))
  const activeKey = activePage === "automation" ? "stock" : activePage
  const activeItem =
    !subscriptionPage &&
    allowed.find(
      (item) => item.key === activeKey && (item.key !== "finance" || item.tab === financeTab),
    )
  function itemName(item: (typeof nav)[number]) {
    if (item.key === "reimbursements" && !canFinance) return "Meus reembolsos"
    if (item.key === "purchases" && role === "finance") return "Conferir compras"
    return item.name
  }
  const guides: string[] = allowed.map((item) => item.key)
  if (view.dashboard && managers) guides.push("settings")
  if (view.dashboard && enabled("automation")) guides.push("automation")
  if (view.owner || (billingEnabled && view.dashboard && role === "owner")) guides.push("billing")
  if (view.hunter) guides.push("branchhunter")
  const guidePage = view.billing ? "billing" : activePage
  const showGuide =
    !switching && !view.restricted && guides.includes(guidePage) && !!current.membership.authUserId
  const onboard = role === "owner" && current.access?.enforced && !view.restricted
  const placement = view.billing
    ? null
    : activePage === "home"
      ? "home"
      : activePage === "branchhunter"
        ? "hunter"
        : null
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
  if (view.billing)
    content = (
      <Subscription
        key={organizationId}
        organizationId={organizationId}
        name={current.organization.name}
      >
        {onboard && !switching && (
          <Journey organizationId={organizationId} placement="subscription" />
        )}
      </Subscription>
    )
  else if (
    view.restricted ||
    (!view.dashboard && !view.hunter) ||
    !enabled(activePage) ||
    (activePage === "branchhunter" && !view.hunter)
  )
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
  else if (activePage === "fiscal")
    content = <FiscalWorkspace key={scope} organizationId={organizationId} canImport={managers} />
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
    content = (
      <div className="bc-stack">
        <TaskQueue key={scope} organizationId={organizationId} />
        {managers && <FiscalShortcut organizationId={organizationId} />}
      </div>
    )
  else if (activePage === "finance")
    content = (
      <WorkspaceFinance
        key={JSON.stringify([organizationId, financeTab, params.get("month")])}
        organizationId={organizationId}
        home={false}
        canConfigure={managers}
        tab={financeTab}
      />
    )
  else if (activePage === "home")
    content = (
      <div className="home-board">
        {canFinance && (
          <WorkspaceFinance
            key={organizationId}
            organizationId={organizationId}
            home
            canConfigure={managers}
          />
        )}
        <HomeAgenda organizationId={organizationId} finance={canFinance} operations={managers}>
          {managers && <OpsOverview organizationId={organizationId} />}
          {managers && <FiscalShortcut organizationId={organizationId} compact />}
        </HomeAgenda>
      </div>
    )
  else if (activePage === "settings")
    content = (
      <WorkspaceSettings
        key={scope}
        organizationId={organizationId}
        role={role}
        billingEnabled={billingEnabled}
        guide={
          onboard && !switching ? (
            <Journey organizationId={organizationId} placement="settings" />
          ) : null
        }
      />
    )
  else if (activePage === "administrative")
    content = (
      <div className="bc-stack">
        {canFinance && <FiscalShortcut organizationId={organizationId} archive />}
        <WorkspaceDocuments
          key={`${scope}:${administrativeCategory ?? "all"}`}
          organizationId={organizationId}
          initialCategory={administrativeCategory}
        />
      </div>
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
      <div className="bc-hunter-tools space-y-3">
        <h1 className="text-3xl font-semibold">Branch Hunter</h1>
        <p className="text-muted-foreground">
          Analise preços, tarifas e avaliações na página do produto.
        </p>
        <Button asChild>
          <a href={extensionDownload}>
            <Download /> Baixar extensão
          </a>
        </Button>
        {!view.dashboard && managers && (
          <IntegrationCard organizationId={organizationId} managers />
        )}
      </div>
    )

  return (
    <div className="bc-app">
      <aside
        className="bc-sidebar bc-ops-sidebar"
        data-open={openMenu}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || !openMenu) return
          setMenu(false)
          event.currentTarget.querySelector<HTMLButtonElement>(".ops-menu-trigger")?.focus()
        }}
      >
        <div className="ops-mobile-head">
          <Link href="/dashboard" className="bc-brand">
            <span className="bc-brand-mark">b.</span>branch.
          </Link>
          {showGuide && (
            <button
              type="button"
              className="bc-sidebar-tour"
              aria-label="Tour do menu lateral"
              title="Conheça os módulos"
              aria-haspopup="dialog"
              onClick={() => startSidebarTour(organizationId)}
            >
              <Compass size={16} aria-hidden />
              Tour
            </button>
          )}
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
                .map((item) => {
                  const href = item.key === "finance" ? item.href : routes[item.key]
                  return (
                    <Link
                      key={href}
                      data-tour-module={moduleId(item)}
                      data-tour-group={item.group}
                      onClick={() => setMenu(false)}
                      href={href}
                      aria-current={item === activeItem ? "page" : undefined}
                    >
                      <item.icon size={17} />
                      {itemName(item)}
                    </Link>
                  )
                })}
            </div>
          ))}
          {view.hunter && !view.dashboard && (
            <Link
              href={routes.branchhunter}
              data-tour-module="branchhunter"
              onClick={() => setMenu(false)}
              aria-current={!subscriptionPage ? "page" : undefined}
            >
              <Calculator size={17} /> Branch Hunter
            </Link>
          )}
        </nav>
        {((managers && view.dashboard) || view.hunter || view.owner) && (
          <div className="bc-side-bottom">
            {view.owner && (
              <Link
                href="/assinatura"
                data-tour-module="billing"
                onClick={() => setMenu(false)}
                aria-current={view.billing ? "page" : undefined}
              >
                <BadgeDollarSign size={18} /> Minha assinatura
              </Link>
            )}
            {managers && view.dashboard && (
              <Link
                href="/organizacoes"
                data-tour-module="settings"
                onClick={() => setMenu(false)}
                aria-current={!view.billing && activePage === "settings" ? "page" : undefined}
              >
                <Settings size={18} />
                Configurações
              </Link>
            )}
            {view.hunter && view.dashboard && (
              <a href={extensionDownload} data-tour-module="download">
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
              {view.billing
                ? "Minha assinatura"
                : view.restricted || (!view.dashboard && !view.hunter)
                  ? "Acesso restrito"
                  : activePage === "branchhunter"
                    ? "Branch Hunter"
                    : activePage === "settings"
                      ? "Configurações"
                      : activePage === "automation"
                        ? "Estoque · Sincronização"
                        : activeItem
                          ? itemName(activeItem)
                          : "Ferramentas"}
            </span>
          </div>
          <div className="bc-row">
            {showQueue && !switching && (
              <OpsBell key={scope} organizationId={organizationId} role={role} />
            )}
            {showGuide && (
              <ModuleGuide
                key={scope + guidePage + financeTab}
                organizationId={organizationId}
                userId={current.membership.authUserId}
                page={guidePage}
                allowed={guides}
                financeTab={financeTab}
                menuOpen={openMenu}
                onMenuChange={setMenu}
              />
            )}
            <AppearanceToggle />
            <UserButton />
          </div>
        </header>
        <main className="bc-content" ref={scrollableTables}>
          {onboard && !switching && (
            <>
              <ProgressListener
                key={organizationId}
                organizationId={organizationId}
                product={!view.billing && (view.dashboard || view.hunter)}
                dashboard={view.dashboard}
              />
              {placement && (
                <Journey
                  key={organizationId + placement}
                  organizationId={organizationId}
                  placement={placement}
                />
              )}
            </>
          )}
          {view.dashboard &&
            !subscriptionPage &&
            canFinance &&
            activePage !== "home" &&
            activePage !== "settings" &&
            !(activePage === "finance" && (financeTab === "summary" || financeTab === "dre")) &&
            !switching && (
              <PayableNotice
                key={`due:${organizationId}`}
                organizationId={organizationId}
                finance={activePage === "finance"}
              />
            )}
          {view.dashboard &&
            !subscriptionPage &&
            !switching &&
            requested === "home" &&
            (role === "stock" || role === "purchasing") && (
              <div className="mb-6" key={scope + "agenda"}>
                <HomeAgenda organizationId={organizationId} finance={false} operations />
              </div>
            )}
          {switching ? "Trocando empresa…" : <div key={scope}>{content}</div>}
        </main>
        {showGuide && !openMenu && (
          <WorkspaceSupport
            key={scope + ":" + visitor}
            allowed={guides}
            page={guidePage}
            tab={financeTab}
          />
        )}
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

function FiscalShortcut({
  organizationId,
  archive = false,
  compact = false,
}: {
  organizationId: Id<"organizations">
  archive?: boolean
  compact?: boolean
}) {
  const stats = useQuery(api.fiscal.summary, { organizationId })
  if (!stats || !stats.total) return null
  const pending = stats.active - stats.matched
  if (!archive && !pending) return null
  if (compact)
    return (
      <Link href={routes.fiscal} className="ha-item ha-green">
        <span className="ha-icon">
          <FileCheck2 size={18} aria-hidden />
        </span>
        <span>
          <b>Notas fiscais</b>
          <small>
            {pending === 1
              ? "1 nota sem pedido vinculado"
              : pending + " notas sem pedido vinculado"}
          </small>
        </span>
        <ChevronRight size={16} aria-hidden />
      </Link>
    )
  return (
    <Link href={routes.fiscal} className="bc-panel bc-row bc-between">
      <span className="bc-row">
        <FileCheck2 className="text-emerald-600" size={19} aria-hidden />
        <strong>Notas fiscais</strong>
        <span className="bc-subtle">
          {archive
            ? "XMLs de saída e cancelamentos"
            : pending === 1
              ? "1 nota ativa sem vínculo com pedido do ML"
              : pending + " notas ativas sem vínculo com pedidos do ML"}
        </span>
      </span>
      <span className="text-sm font-semibold underline">
        {archive ? "Abrir arquivo fiscal" : "Conferir notas"}
      </span>
    </Link>
  )
}
