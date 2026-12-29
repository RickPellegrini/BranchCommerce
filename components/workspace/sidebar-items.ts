import {
  Home,
  ChartNoAxesCombined,
  CalendarClock,
  FileSpreadsheet,
  FileCheck2,
  type LucideIcon,
  Wallet,
  Briefcase,
  Store,
  ClipboardCheck,
  Boxes,
  PackageCheck,
  Truck,
  Building2,
  ShoppingCart,
  CreditCard,
  HandCoins,
} from "lucide-react"
import { financeTitles, routes, type FinanceTab } from "@/lib/tenant/navigation"

function financeLink(tab: FinanceTab, icon: LucideIcon) {
  return {
    key: "finance",
    tab,
    name: financeTitles[tab],
    icon,
    group: "Financeiro",
    href: tab === "summary" ? routes.finance : `${routes.finance}?tab=${tab}`,
  } as const
}
export const sidebarItems = [
  { key: "home", name: "Início", icon: Home, group: "Geral" },
  { key: "queue", name: "Pendências", icon: ClipboardCheck, group: "Geral" },
  { key: "mercadolivre", name: "Mercado Livre", icon: Store, group: "Geral" },
  { key: "stock", name: "Estoque", icon: Boxes, group: "Operação" },
  { key: "receipts", name: "Recebimentos", icon: PackageCheck, group: "Operação" },
  { key: "fiscal", name: "Notas fiscais", icon: FileCheck2, group: "Operação" },
  { key: "full", name: "Envios Full", icon: Truck, group: "Operação" },
  { key: "suppliers", name: "Fornecedores", icon: Building2, group: "Compras" },
  { key: "purchases", name: "Compras", icon: ShoppingCart, group: "Compras" },
  financeLink("summary", ChartNoAxesCombined),
  financeLink("payables", CalendarClock),
  financeLink("cash", Wallet),
  { key: "cards", name: "Cartões e faturas", icon: CreditCard, group: "Financeiro" },
  { key: "reimbursements", name: "Reembolsos", icon: HandCoins, group: "Financeiro" },
  financeLink("dre", FileSpreadsheet),
  { key: "administrative", name: "Administrativo", icon: Briefcase, group: "Documentos" },
] as const

export function moduleId(item: (typeof sidebarItems)[number]) {
  return item.key === "finance" ? "finance-" + item.tab : item.key
}
export function startSidebarTour(organizationId: string) {
  window.dispatchEvent(new CustomEvent("branch:start-sidebar-tour", { detail: { organizationId } }))
}
