import { expect, it } from "vitest"
import {
  access,
  compareCompanies,
  filters,
  alerts,
  matchesCompany,
  nextEvent,
  stats,
  type Client,
} from "@/components/organizations/directory-model"

function company(overrides: Partial<Client> = {}) {
  return {
    name: "São José",
    slug: "loja",
    status: "active",
    organizationStatus: "active",
    plan: "hunter",
    paymentStatus: "approved",
    renewalStatus: "authorized",
    hunter: true,
    amountCents: 2990,
    memberCount: 1,
    loginCount: 1,
    pendingCount: 1,
    members: [{ role: "owner", status: "active", email: "loja@example.org" }],
    invitations: [{ role: "admin", email: "futuro@example.org" }],
    alerts: [],
    ...overrides,
  } as Client
}

it("conta como receita mensal apenas pagamentos vigentes com renovação autorizada", () => {
  const data = stats([
    company(),
    company({ plan: "gestao", amountCents: 4990 }),
    company({ isPlatform: true }),
    company({ plan: "mentoria" }),
    company({ renewalStatus: "paused" }),
    company({ organizationStatus: "suspended" }),
    company({ status: "granted" }),
    company({ paymentStatus: "review" }),
  ])
  expect(data).toMatchObject({ monthly: 2, mrr: 7980, members: 8, pending: 8 })
})
it("preserva o período pago após cancelar e destaca suspensão da empresa", () => {
  const c = company({
    status: "cancelled",
    renewalStatus: "cancelled",
    paidUntil: Date.UTC(2027, 0, 3, 1),
  })
  expect(nextEvent(c)).toBe("Fim do período em 02/01/2027")
  expect(access(c)[0]).toBe("Liberado")
  expect(access({ ...c, organizationStatus: "suspended" })[0]).toBe("Suspenso")
  expect(stats([c]).monthly).toBe(0)
})
it("localiza empresa, usuário ou convite com acentos e caixa variáveis", () => {
  for (const q of [" sao jose ", "LOJA@exa", "FUTURO@example.org"])
    expect(matchesCompany(company(), q)).toBe(true)
  expect(matchesCompany(company(), "outro@")).toBe(false)
})
it("mantém convites fora da equipe ativa e evita alertas falsos em páginas incompletas", () => {
  const c = company({ loginCount: 2 })
  expect(alerts(c)).toEqual(["Revisar logins da equipe"])
  expect(alerts(company({ members: [], teamPartial: true }))).toEqual([])
  expect(alerts(company({ members: [], invitations: [] }))).toContain("Sem proprietário ativo")
})

it("prioriza alertas, depois empresas com convites, mantendo desempate pelo nome", () => {
  const rows = [
    company({ name: "A", pendingCount: 0 }),
    company({ name: "B" }),
    company({ name: "D", alerts: ["Cobrança em atraso"] }),
    company({ name: "C" }),
  ]
  expect(rows.filter(filters.convites.match).map((c) => c.name)).toEqual(["B", "D", "C"])
  expect(rows.sort((a, b) => compareCompanies(a, b, "priority")).map((c) => c.name)).toEqual([
    "D",
    "B",
    "C",
    "A",
  ])
})
it("permite ordenar por nome, criação ou pessoas ativas sem contar convites", () => {
  const rows = [
    company({ name: "Loja 10", createdAt: 9, memberCount: 3, pendingCount: 20 }),
    company({ name: "Loja 2", createdAt: 2, memberCount: 4 }),
    company({ name: "Outra", createdAt: 15, memberCount: 1 }),
  ]
  expect(rows.sort((a, b) => compareCompanies(a, b, "name"))[0].name).toBe("Loja 2")
  expect(rows.sort((a, b) => compareCompanies(a, b, "newest"))[0].name).toBe("Outra")
  expect(rows.sort((a, b) => compareCompanies(a, b, "team"))[0].name).toBe("Loja 2")
})
