// @vitest-environment jsdom
import { createElement } from "react"
import { render, fireEvent, screen, cleanup, waitFor } from "@testing-library/react"
import { afterEach, it, vi, expect } from "vitest"
import { getFunctionName } from "convex/server"
import { CardsWorkspace } from "@/components/workspace/cards-workspace"
import type { Id } from "@/convex/_generated/dataModel"
vi.mock("@/components/workspace/payable-notice", () => ({
  formatReais: (n: number) => String(n),
  useBusinessDay: () => "2026-12-27",
}))
const save = vi.hoisted(() => vi.fn())
vi.mock("convex/react", () => ({
  useMutation: () => save,
  usePaginatedQuery: () => ({ results: [] }),
  useQuery: (name: Parameters<typeof getFunctionName>[0]) => {
    switch (getFunctionName(name)) {
      case "cards:overview":
        return {
          finance: true,
          members: [],
          cards: ["Um", "Dois"].map((alias) => ({
            _id: alias,
            organizationId: "org",
            holderName: "Teste",
            alias,
            payer: "company",
            ownership: "business",
            closes: 29,
            due: 5,
            archived: false,
          })),
        }
      case "cards:timeline":
        return ["2027-01", "2027-04"].map((month) => ({
          total: 50,
          forecasts: [],
          month,
          dueDate: month + "-05",
          cycle: {
            _id: month,
            month,
            dueDate: month + "-05",
            status: "draft",
            total: 50,
            paidCents: 0,
          },
        }))
      case "cards:detail":
        return { lines: [], payments: [], imports: [] }
      case "cards:subscriptions":
        return [{ _id: "sub", title: "Serviço", nextDate: "2027-01-27", amountCents: 1990 }]
      default:
        return []
    }
  },
}))
afterEach(() => {
  cleanup()
  sessionStorage.clear()
  save.mockReset()
})
const mount = (org = "org") =>
  render(
    createElement(CardsWorkspace, { organizationId: org as Id<"organizations">, section: "cards" }),
  )
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
it("mantém o cartão e a fatura da aba após recarregar e separa empresas", () => {
  mount()
  click(/^Dois/)
  click(/05\/04\/2027/)
  cleanup()
  mount()
  expect(screen.getByText("Dois · 05/04/2027")).toBeTruthy()
  cleanup()
  mount("outra")
  expect(screen.getByText("Um · 05/01/2027")).toBeTruthy()
})
it("calcula a fatura automaticamente e pede confirmação antes de parar a recorrência", async () => {
  mount()
  click("Assinatura")
  expect(screen.queryByLabelText(/1º vencimento/)).toBeNull()
  fill("Nome da assinatura", "Teste")
  fill("Valor mensal (R$)", "19,90")
  click("Registrar assinatura")
  await screen.findByText(/Assinatura registrada em Um/)
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ firstDate: "2027-01-05", date: "2026-12-27", amountCents: 1990 }),
  )
  fireEvent.click(screen.getByRole("switch"))
  click("Manter cobrança contínua")
  expect(save).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole("switch"))
  click("Desativar cobrança contínua")
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith({ organizationId: "org", cardId: "Um", id: "sub" }),
  )
})
it("preserva a edição em caso de erro e só confirma quando salvo", async () => {
  mount()
  click("Registrar compra")
  fill("Fornecedor ou descrição", "Compra teste")
  fill("Principal (R$)", "19,90")
  save.mockRejectedValueOnce(new Error("Falha simulada"))
  click("Confirmar compra")
  await screen.findByText("Falha simulada")
  expect(screen.getByDisplayValue("Compra teste")).toBeTruthy()
  const warn = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }))
  expect(warn()).toBe(true)
  click("Confirmar compra")
  await screen.findByText(/Compra salva em Um/)
  await waitFor(() => expect(warn()).toBe(false))
  expect(save.mock.calls[1][0].requestId).toEqual(save.mock.calls[0][0].requestId)
  expect(JSON.stringify(sessionStorage)).not.toContain("Compra teste")
})
it("sugere a próxima fatura quando já há parcelas pagas", async () => {
  mount()
  click("Registrar compra")
  fill("Fornecedor ou descrição", "Teste")
  fill("Principal (R$)", "700")
  fill("Parcelas", "7")
  fill("Já pagas", "6")
  expect(screen.getByDisplayValue("2027-01-05")).toBeTruthy()
  click("Confirmar compra")
  await screen.findByText(/Compra salva em Um/)
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ firstDate: "2027-01-05", alreadyPaid: 6 }),
  )
})
