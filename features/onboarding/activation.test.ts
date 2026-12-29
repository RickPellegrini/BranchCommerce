// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { createElement } from "react"
import { describe, it, expect, vi, afterEach } from "vitest"

import { PlatformBilling } from "@/components/billing/platform-billing"
import {
  activationRate,
  activationSummary,
  businessDate,
  dateAt,
  DAY,
  matchesActivation,
  suggestedStart,
  type Company,
} from "@/components/billing/overview"

const hooks = vi.hoisted(() => ({
  companies: [] as Company[],
  activate: vi.fn(async () => true),
}))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useQuery: () => ({
    companies: hooks.companies,
    coupons: [],
    payments: [],
    mail: { failed: 100, limited: true, configured: false },
    partial: true,
  }),
  useMutation: () => hooks.activate,
}))

const now = dateAt("2026-12-28")
const defaults: NonNullable<Company["onboarding"]> = {
  paid: true,
  percent: 60,
  tracking: true,
  firstUseAt: null,
  lastSeen: now,
  createdAt: now - DAY,
  abandonedAt: null,
  cancelled: false,
  requestedDate: null,
  name: null,
  experience: null,
  budget: null,
  goal: null,
}
function shop(name: string, overrides: Partial<typeof defaults> = {}, status = "active"): Company {
  return {
    name,
    organizationId: name as Company["organizationId"],
    plan: "gestao",
    amountCents: 5990,
    renewing: false,
    status,
    until: null,
    startsAt: null,
    grantedUntil: null,
    onboarding: { ...defaults, ...overrides },
  }
}
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("Métricas de ativação", () => {
  it("inclui a fronteira de 24h na comparação reativa sem chamar o servidor novamente", () => {
    const pending = shop("pedido", { abandonedAt: now, paid: false }, "pending")
    expect(matchesActivation(pending, "abandoned", now - 1)).toBe(false)
    expect(matchesActivation(pending, "abandoned", now)).toBe(true)
    expect(matchesActivation(pending, "never", now)).toBe(false)
  })
  it("distingue falta de rastreamento de quem tem plano ativo e nunca abriu o produto", () => {
    const unknown = shop("legado", { tracking: false, lastSeen: null })
    expect(matchesActivation(unknown, "never", now)).toBe(false)
    expect(matchesActivation(unknown, "unknown", now)).toBe(true)
    expect(matchesActivation(shop("cliente"), "never", now)).toBe(true)
    expect(matchesActivation(shop("agenda", {}, "scheduled"), "never", now)).toBe(false)
    expect(matchesActivation({ ...shop("antigo"), until: now }, "never", now)).toBe(false)
  })
  it("calcula um funil acumulado e exclui empresas internas e contratos gratuitos da conversão paga", () => {
    const companies = [
      shop("concluiu", { firstUseAt: now, percent: 100 }),
      shop("usou", { firstUseAt: now }),
      shop("gratuito", { paid: false, firstUseAt: now, percent: 100 }, "granted"),
      shop("cancelou", { cancelled: true }, "cancelled"),
      shop("atraso", { paid: false, abandonedAt: now - 1 }, "pending"),
      shop("sem rastreio", { tracking: false, lastSeen: null }),
      shop("primeiro acesso"),
      { ...shop("interna"), onboarding: null, status: "internal" },
    ]
    expect(activationSummary(companies, now)).toEqual({
      eligible: 7,
      paid: 5,
      used: 2,
      complete: 1,
      never: 1,
      unknown: 1,
      abandoned: 1,
      cancelled: 1,
      requested: 0,
    })
    expect(activationRate(2, 3)).toBe("66,7%")
    expect(activationRate(0, 0)).toBe("—")
  })
  it("preenche apenas datas válidas e atuais para mentorias com início pendente", () => {
    const mentor: Company = {
      ...shop("nova", { requestedDate: "2026-12-29" }, "scheduled"),
      plan: "mentoria",
    }
    expect(suggestedStart(mentor, now)).toBe("2026-12-29")
    expect(suggestedStart(mentor, now + 2 * DAY)).toBe("")
    expect(suggestedStart({ ...mentor, startsAt: now }, now)).toBe("")
    expect(
      suggestedStart({ ...mentor, onboarding: { ...defaults, requestedDate: "2027-02-30" } }, now),
    ).toBe("")
  })
  it("mostra dados parciais, falhas da fila, filtros e a preferência de agenda sem confirmar o início", async () => {
    const tomorrow = businessDate(Date.now() + DAY)
    hooks.companies = [
      {
        ...shop(
          "Mentorada",
          {
            requestedDate: tomorrow,
            goal: "Primeira venda",
            experience: "Iniciante",
            budget: "R$ 200",
          },
          "scheduled",
        ),
        plan: "mentoria",
      },
      shop("Sem uso"),
      shop("Sem histórico", { tracking: false, lastSeen: null }),
      shop("Pendente", { abandonedAt: 0, paid: false }, "pending"),
    ]
    render(createElement(PlatformBilling))
    expect(await screen.findByText(/Visão parcial/)).toBeTruthy()
    expect(screen.getByText("Configuração pendente")).toBeTruthy()
    expect(screen.getByText(/Mais de 100 falhas/)).toBeTruthy()
    expect(screen.getByLabelText("Progresso de Mentorada").getAttribute("value")).toBe("60")
    const select = screen.getByLabelText("Filtrar por ativação")
    fireEvent.change(select, { target: { value: "never" } })
    expect(screen.getByText("Sem uso")).toBeTruthy()
    expect(screen.queryByText("Mentorada")).toBeNull()
    fireEvent.change(select, { target: { value: "abandoned" } })
    expect(screen.getByText("Pendente")).toBeTruthy()
    expect(screen.queryByText("Sem uso")).toBeNull()
    fireEvent.change(select, { target: { value: "requested" } })
    fireEvent.click(screen.getByRole("button", { name: "Gerenciar Mentorada" }))
    expect(screen.getByText("Primeira venda", { exact: false })).toBeTruthy()
    expect((screen.getByLabelText("Início combinado") as HTMLInputElement).value).toBe(tomorrow)
    expect(hooks.activate).toHaveBeenCalledTimes(1)
  })
})
