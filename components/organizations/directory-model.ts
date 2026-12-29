import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import { day } from "@/components/billing/shared"

export type Client = FunctionReturnType<typeof api.platformConsole.directory>["page"][number]
export const roles = {
  owner: "Proprietário",
  admin: "Administrador",
  finance: "Financeiro",
  stock: "Estoque",
  purchasing: "Compras",
  operator: "Operador comercial",
  viewer: "Somente leitura",
}
export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
export function matchesCompany(c: Client, q: string) {
  const k = normalize(q)
  return (
    !k ||
    [
      c.name,
      c.slug,
      c.ownerEmail,
      ...c.members.flatMap((m) => [m.name, m.email]),
      ...c.invitations.map((i) => i.email),
    ].some((v) => v && normalize(v).includes(k))
  )
}
export function recurring(c: Client) {
  return (
    !c.isPlatform &&
    c.organizationStatus === "active" &&
    c.status === "active" &&
    c.paymentStatus === "approved" &&
    c.renewalStatus === "authorized" &&
    (c.plan === "hunter" || c.plan === "gestao")
  )
}
export function alerts(c: Client) {
  const alerts = [...c.alerts]
  if (!c.members.some((m) => m.role === "owner" && m.status === "active") && !c.teamPartial) {
    const waiting = c.invitations.some((i) => i.role === "owner")
    alerts.push(waiting ? "Aguardando proprietário" : "Sem proprietário ativo")
  }
  if (c.loginCount > c.memberCount) alerts.push("Revisar logins da equipe")
  return Array.from(new Set(alerts))
}
export const filters = {
  todas: { label: "Todas", match: () => true },
  revisar: { label: "A revisar", match: (c: Client) => alerts(c).length > 0 },
  convites: { label: "Com convite", match: (c: Client) => c.pendingCount > 0 },
  mensais: { label: "Mensais", match: recurring },
  suspensas: { label: "Suspensas", match: (c: Client) => c.organizationStatus === "suspended" },
}
export type Filter = keyof typeof filters
export const orders = {
  priority: "Prioridade",
  name: "Nome de A a Z",
  newest: "Mais recentes",
  team: "Maior equipe",
}
export type Order = keyof typeof orders
function priority(c: Client) {
  return alerts(c).length > 0 ? 2 : c.pendingCount > 0 ? 1 : 0
}
export function compareCompanies(a: Client, b: Client, order: Order) {
  const delta =
    order === "priority"
      ? priority(b) - priority(a)
      : order === "team"
        ? b.memberCount - a.memberCount
        : order === "newest"
          ? b.createdAt - a.createdAt
          : 0
  return delta || a.name.localeCompare(b.name, "pt-BR", { numeric: true })
}
export function stats(rows: Client[]) {
  const monthly = rows.filter(recurring)
  return {
    mrr: monthly.reduce((v, c) => v + (c.amountCents ?? 0), 0),
    monthly: monthly.length,
    unpriced: monthly.some((c) => c.amountCents === null),
    members: rows.reduce((v, c) => v + c.memberCount, 0),
    pending: rows.reduce((v, c) => v + c.pendingCount, 0),
    review: rows.filter(filters.revisar.match).length,
    teamPartial: rows.some((c) => c.teamPartial),
  }
}
export function nextEvent(c: Client) {
  if (c.status === "internal" || c.isPlatform) return "Uso interno"
  if (c.paymentStatus === "scheduled" || c.status === "scheduled")
    return c.startsAt ? "Início em " + day(c.startsAt) : "Agendar mentoria"
  if (c.status === "granted" && c.grantedUntil) return "Cortesia até " + day(c.grantedUntil)
  if (c.paymentStatus === "late") return "Em atraso"
  if (c.status === "cancelled" && c.paidUntil) return "Fim do período em " + day(c.paidUntil)
  if (c.renewalStatus === "paused") return "Renovação pausada"
  if (c.renewalStatus === "pending") return "Aguardando autorização"
  if (c.until && c.status === "active")
    return (
      (c.renewalStatus === "authorized" ? "Renovação prevista em " : "Fim do período em ") +
      day(c.until)
    )
  if (c.renewalStatus === "authorized") return "Renovação ativa"
  if (c.status === "expired") return "Período encerrado"
  if (c.renewalStatus === "cancelled") return "Renovação cancelada"
  if (c.status === "disabled") return "Cobrança desativada"
  return c.plan ? "Sem data confirmada" : "Sem contratação"
}
export function access(c: Client) {
  if (c.organizationStatus === "suspended") return ["Suspenso", "bad"]
  if (c.organizationStatus === "archived") return ["Arquivado", ""]
  if (!c.memberCount && !c.teamPartial) return ["Sem membros", "warn"]
  if (c.gestao || c.hunter) return ["Liberado", "good"]
  if (c.status === "pending" || c.status === "scheduled") return ["Pendente", "warn"]
  return ["Sem acesso", ""]
}
export function product(c: Client) {
  if (c.status === "internal" || c.isPlatform) return "Interna"
  return c.plan
    ? ({ gestao: "Gestão", hunter: "Hunter", mentoria: "Mentoria" } as const)[c.plan]
    : "Sem plano"
}
