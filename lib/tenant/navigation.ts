import type { OrganizationRole } from "@/convex/tenant"
export type OperationsPage =
  | "queue"
  | "suppliers"
  | "purchases"
  | "stock"
  | "receipts"
  | "full"
  | "automation"
  | "cards"
  | "reimbursements"
  | "files"
export type WorkspacePage =
  | OperationsPage
  | "settings"
  | "home"
  | "fiscal"
  | "finance"
  | "administrative"
  | "mercadolivre"
  | "branchhunter"
  | "calculator"
  | "connections"
const sections: Record<OrganizationRole, ReadonlyArray<WorkspacePage>> = {
  owner: [],
  admin: [],
  finance: [
    "queue",
    "finance",
    "fiscal",
    "cards",
    "reimbursements",
    "files",
    "administrative",
    "purchases",
    "home",
    "mercadolivre",
  ],
  purchasing: ["suppliers", "purchases", "receipts", "queue"],
  stock: ["stock", "receipts", "full", "queue"],
  operator: ["mercadolivre", "calculator", "branchhunter"],
  viewer: ["mercadolivre", "calculator", "branchhunter"],
}
export const routes = {
  home: "/dashboard",
  queue: "/pendencias",
  administrative: "/administrativo",
  mercadolivre: "/mercado-livre",
  finance: "/financeiro",
  fiscal: "/notas-fiscais",
  stock: "/estoque",
  receipts: "/recebimentos",
  suppliers: "/fornecedores",
  purchases: "/compras",
  full: "/envios-full",
  automation: "/estoque?aba=sincronizacao",
  cards: "/cartoes",
  reimbursements: "/reembolsos",
  files: "/arquivo-operacional",
  settings: "/organizacoes",
  branchhunter: "/branch-hunter",
  calculator: "/calculadora",
  connections: "/mercado-livre",
} as const

export type SettingsTab = "conta" | "assinatura" | "equipe" | "integracao" | "custos" | "avisos"
export function settingsHref(tab: SettingsTab) {
  return tab === "conta" ? routes.settings : routes.settings + "?aba=" + tab
}

export const financeTitles = {
  summary: "Resultado e custos",
  payables: "Contas a pagar",
  cash: "Caixa",
  dre: "DRE",
} as const
export type FinanceTab = keyof typeof financeTitles

export function resolveFinanceTab(value: string | null): FinanceTab {
  return value === "payables" || value === "cash" || value === "dre" ? value : "summary"
}

export function allowedPage(role: OrganizationRole, page: WorkspacePage) {
  return role === "owner" || role === "admin" || sections[role]?.includes(page) === true
}
export function landing(role: OrganizationRole): WorkspacePage {
  if (role === "owner" || role === "admin") return "home"
  if (role === "finance") return "home"
  return sections[role][0]
}
