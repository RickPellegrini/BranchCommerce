// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { unzipSync } from "fflate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { OrganizationRole } from "@/convex/tenant"
import { Workspace } from "@/components/workspace/workspace"
import { GET as context } from "@/app/api/workspace/context/route"
import { GET as download } from "@/app/api/branch-hunter/download/route"
import { GET as account } from "@/app/api/ml/workspace-account/route"
import { GET as connect } from "@/app/api/ml/connect/route"
import { GET as calculator } from "@/app/api/ml/calculator-item/route"
import { GET as quote } from "@/app/api/ml/quote/route"
import { billingNavigation } from "@/components/billing/navigation"
import { canUseHunter } from "@/lib/branch-hunter/access"
import type { WorkspacePage } from "@/lib/tenant/navigation"

const fixtures = vi.hoisted(() => {
  vi.stubEnv("NEXT_PUBLIC_BRANCH_BILLING_ENABLED", "true")
  return {
    company: {
      organization: { _id: "org-A", name: "Empresa A" },
      membership: { role: "owner" as OrganizationRole, authUserId: "member" },
      access: { hunter: true, gestao: false, enforced: true },
    },
    pilot: vi.fn(),
    getMlConnectionByAppUser: vi.fn(),
    getValidMlConnection: vi.fn(),
    fetchMlApi: vi.fn(),
    network: vi.fn(),
  }
})
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }))
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }))
vi.mock("@clerk/nextjs", () => ({ UserButton: () => null }))
vi.mock("@/components/billing/subscription", () => ({ Subscription: () => "Planos da empresa" }))
vi.mock("@/components/onboarding/journey", () => ({ Journey: () => null }))
vi.mock("@/components/onboarding/progress-listener", () => ({ ProgressListener: () => null }))
vi.mock("@/components/workspace/integration-card", () => ({
  IntegrationCard: () => "Conectar vendedor",
}))
vi.mock("@/components/workspace/supply-workspace", () => ({
  SupplyWorkspace: () => "Módulo de estoque",
}))
vi.mock("@/components/workspace/payable-notice", () => ({ PayableNotice: () => null }))
vi.mock("@/components/workspace/ops-workspace", () => ({ OpsBell: () => null }))
vi.mock("@/components/workspace/workspace-finance", () => ({
  WorkspaceFinance: () => "Módulo financeiro",
}))
vi.mock("@/components/workspace/workspace-marketplace", () => ({
  WorkspaceMarketplace: () => "Módulo comercial",
}))
vi.mock("@/components/workspace/company-logo", () => ({ CompanyAvatar: () => null }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => vi.fn(),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined
    switch (getFunctionName(ref)) {
      case "organizations:getCurrent":
        return fixtures.company
      case "organizations:listMine":
        return [fixtures.company]
      case "ops:myReimbursements":
        return false
      default:
        throw Error("Consulta inesperada " + getFunctionName(ref))
    }
  },
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "member" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: async () => fixtures.company }),
}))
vi.mock("@/lib/mercadolivre/storage", () => fixtures)
vi.mock("@/lib/branch-hunter/stock-access", () => ({ canCheckPurchaseLimits: fixtures.pilot }))
vi.mock("@/lib/mercadolivre/config", () => ({
  getMercadoLivreConfig: () => ({ redirectUri: "https://tenant.local/api/ml/callback" }),
}))
vi.mock("@/lib/mercadolivre/oauth", () => ({
  generatePkce: () => ({ challenge: "mock-challenge", verifier: "mock-verifier" }),
  buildMlAuthorizationUrl: () => "https://oauth.local/authorize",
}))
const plans = {
  none: { hunter: false, gestao: false, enforced: true },
  hunter: { hunter: true, gestao: false, enforced: true },
  gestao: { hunter: true, gestao: true, enforced: true },
}
function set(role: OrganizationRole, plan: keyof typeof plans) {
  fixtures.company.membership.role = role
  fixtures.company.access = plans[plan]
}
const request = (params = "") =>
  new Request("https://tenant.local/api/?organizationId=org-A" + params)
const roleCases = [
  ["owner", true, true],
  ["admin", true, true],
  ["operator", true, false],
  ["viewer", true, false],
  ["finance", false, false],
  ["stock", false, false],
  ["purchasing", false, false],
] as const
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal("fetch", fixtures.network.mockRejectedValue(new Error("Sem rede nos testes")))
  set("owner", "hunter")
  fixtures.getMlConnectionByAppUser.mockResolvedValue(null)
  fixtures.pilot.mockResolvedValue(false)
})
afterEach(() => {
  cleanup()
  expect(fixtures.network).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

describe("Plano da empresa e função do membro", () => {
  it.each(roleCases)(
    "mantém painel, extensão e integração coerentes para %s",
    async (role, canInstall, canLink) => {
      for (const plan of ["none", "hunter", "gestao"] as const) {
        set(role, plan)
        const expected = canInstall && plan !== "none"
        const ui = billingNavigation(role, plans[plan], true, false)
        expect(ui.dashboard).toBe(plan === "gestao")
        expect(ui.hunter).toBe(expected)
        expect(ui.owner).toBe(role === "owner")
        expect(ui.billing).toBe(role === "owner" && plan === "none")
        expect((await (await context()).json()).data.access.hunter).toBe(expected)
        expect(canUseHunter(fixtures.company, true)).toBe(
          expected || (role === "finance" && plan === "gestao"),
        )
        const response = await connect(request())
        if (canLink && plan !== "none") {
          expect(response.headers.get("location")).toBe("https://oauth.local/authorize")
        } else expect(response.status).toBe(403)
        if (!expected) {
          expect((await download(request())).status).toBe(403)
          expect((await calculator(request("&item_id=MLB123"))).status).toBe(403)
        }
      }
      expect(fixtures.pilot).not.toHaveBeenCalled()
      expect(fixtures.getValidMlConnection).not.toHaveBeenCalled()
    },
  )

  it("mantém a cotação do financeiro no Gestão sem habilitar o download", async () => {
    set("finance", "gestao")
    expect((await account(request())).status).toBe(200)
    fixtures.getValidMlConnection.mockResolvedValue({ mlUserId: "123", accessToken: "fixture" })
    fixtures.fetchMlApi
      .mockResolvedValueOnce({
        coverage: { all_country: { list_cost: 27.05, currency_id: "BRL", billable_weight: 500 } },
      })
      .mockResolvedValueOnce([
        { listing_type_id: "gold_special", currency_id: "BRL", sale_fee_amount: 46.2 },
      ])
    const input = () =>
      request(
        "&price=420&category_id=MLB123&listing_type_id=gold_special&shipping_mode=me2&logistic_type=drop_off&dimensions=9x17x22,462&free_shipping=true&condition=new",
      )
    expect((await quote(input())).status).toBe(200)
    set("finance", "hunter")
    expect((await quote(input())).status).toBe(403)
    expect((await account(request())).status).toBe(403)
    expect(fixtures.getValidMlConnection).toHaveBeenCalledTimes(1)
    expect(fixtures.getMlConnectionByAppUser).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])(
    "gera o pacote local sem cache e inclui o piloto somente quando autorizado (%s)",
    async (pilot) => {
      vi.stubEnv("VERCEL_ENV", "preview")
      vi.stubEnv("VERCEL_URL", "fixture-local.vercel.app")
      try {
        fixtures.pilot.mockResolvedValue(pilot)
        const response = await download(request())
        expect(response.status).toBe(200)
        expect(response.headers.get("cache-control")).toContain("no-store")
        const zip = unzipSync(new Uint8Array(await response.arrayBuffer()))
        const manifest = JSON.parse(new TextDecoder().decode(zip["branch-hunter/manifest.json"]))
        expect(Object.hasOwn(zip, "branch-hunter/src/purchase-limits.js")).toBe(pilot)
        expect(
          manifest.content_scripts.some((group: { js: string[] }) =>
            group.js.includes("src/purchase-limits.js"),
          ),
        ).toBe(pilot)
        set("owner", "none")
        expect((await download(request())).status).toBe(403)
        expect(fixtures.pilot).toHaveBeenCalledTimes(1)
      } finally {
        vi.unstubAllEnvs()
      }
    },
  )
})

describe("Guias disponíveis nas rotas da empresa", () => {
  beforeEach(() => {
    // JSDOM ainda não implementa os métodos nativos de <dialog>.
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: {
        configurable: true,
        value() {
          this.open = true
        },
      },
      close: {
        configurable: true,
        value() {
          this.open = false
        },
      },
    })
  })
  function page(module: WorkspacePage) {
    return createElement(Workspace, { module })
  }
  function topics() {
    fireEvent.click(screen.getByRole("button", { name: "Central de ajuda" }))
    return Array.from(
      screen.getByRole("dialog").querySelectorAll("summary"),
      (item) => item.textContent,
    )
  }
  it("substitui a ajuda aberta ao trocar o acesso de Gestão para Hunter e para sem plano", () => {
    set("owner", "gestao")
    const view = render(page("finance"))
    expect(topics()).toEqual(
      expect.arrayContaining(["Estoque", "Caixa", "Minha assinatura", "Calculadora Branch Hunter"]),
    )
    set("owner", "hunter")
    view.rerender(page("finance"))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByText("Módulo financeiro")).toBeNull()
    expect(topics().sort()).toEqual(["Calculadora Branch Hunter", "Minha assinatura"])
    set("owner", "none")
    view.rerender(page("finance"))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.queryByText("Conectar vendedor")).toBeNull()
    expect(topics()).toEqual(["Minha assinatura"])
  })
  it.each(["operator", "viewer"] as const)(
    "não oferece cobrança ou conexão ao perfil %s com Hunter",
    (role) => {
      set(role, "hunter")
      render(page("stock"))
      expect(screen.getByRole("heading", { name: "Branch Hunter" })).toBeTruthy()
      expect(screen.queryByText("Conectar vendedor")).toBeNull()
      expect(topics()).toEqual(["Calculadora Branch Hunter"])
    },
  )
  it("mantém os guias operacionais apenas nas áreas autorizadas do estoque", () => {
    set("stock", "gestao")
    render(page("stock"))
    expect(screen.getByText("Módulo de estoque")).toBeTruthy()
    expect(topics().sort()).toEqual(["Envios Full", "Estoque", "Pendências", "Recebimentos"])
  })
})
