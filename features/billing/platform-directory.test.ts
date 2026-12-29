import { expect, it } from "vitest"
import {
  access,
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
