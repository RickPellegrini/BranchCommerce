// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { CardsWorkspace } from "@/components/workspace/cards-workspace"

const { save, history } = vi.hoisted(() => ({
  save: vi.fn(),
  history: vi.fn(),
}))
vi.mock("convex/react", () => ({
  useMutation: () => save,
  usePaginatedQuery: () => ({ results: history() ?? [], status: "Exhausted" }),
  useQuery: () => ({ finance: false, cards: [], members: [] }),
}))
vi.mock("@/components/workspace/payable-notice", () => ({
  formatReais: (n: number) => String(n),
  useBusinessDay: () => "2026-11-03",
}))
const mount = (org = "org") =>
  createElement(CardsWorkspace, {
    organizationId: org as Id<"organizations">,
    section: "reimbursements",
  })
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  save.mockReset()
  history.mockReset()
})

it("permite enviar sem cartão e compartilhar um link restrito sem a despesa ou dados pessoais", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal("navigator", { clipboard: { writeText } })
  save.mockResolvedValue("task_1234")
  const view = render(mount())
  const form = screen.getByRole("form") as HTMLFormElement
  expect(form.checkValidity()).toBe(false)
  expect(screen.queryByText("Fatura pessoal")).toBeNull()
  fill("Categoria", "Transporte")
  fill("Valor (R$)", "123,49")
  fill("Data do pagamento", "2026-11-01")
  fill("Descrição e motivo", "Táxi para visitar o cliente Carlos")
  expect(form.checkValidity()).toBe(false)
  fireEvent.click(screen.getByRole("checkbox"))
  expect(form.checkValidity()).toBe(true)
  click("Enviar para aprovação")
  await screen.findByText("Pedido enviado")
  expect(save).toHaveBeenCalledTimes(1)
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      organizationId: "org",
      amountCents: 12349,
      category: "Transporte",
      description: "Táxi para visitar o cliente Carlos",
      date: "2026-11-01",
      personalPayment: true,
      requestId: expect.any(String),
    }),
  )
  expect(writeText).not.toHaveBeenCalled()
  click("Copiar mensagem para o gestor")
  await screen.findByText("Mensagem copiada")
  const text = writeText.mock.calls[0][0]
  expect(text).toContain(location.origin + "/pendencias?reembolso=task_1234")
  expect(text).not.toMatch(/Carlos|Táxi|Transporte|123,49|2026-|comprovante/)
  view.rerender(mount("outra"))
  expect(screen.queryByText("Pedido enviado")).toBeNull()
  expect(screen.getByLabelText("Descrição e motivo")).toHaveProperty("value", "")
})

it("preserva o pedido e a versão em correção e oferece cópia manual sem acesso à área de transferência", async () => {
  vi.stubGlobal("navigator", {})
  save.mockResolvedValue("task_77")
  history.mockReturnValue([
    {
      id: "task_77",
      version: 4,
      amountCents: 1510,
      category: "Serviços",
      date: "2026-11-02",
      status: "returned",
      reason: "Confirme a categoria",
      description: "Transporte de uma peça",
    },
  ])
  render(mount())
  expect(screen.getByText("Ajuste solicitado")).toBeTruthy()
  click("Corrigir pedido")
  expect(screen.getByLabelText("Valor (R$)")).toHaveProperty("value", "15,10")
  expect(screen.getByLabelText("Descrição e motivo")).toHaveProperty(
    "value",
    "Transporte de uma peça",
  )
  fill("Categoria", "Frete e entregas")
  fireEvent.click(screen.getByRole("checkbox"))
  history.mockReturnValue([])
  click("Reenviar para aprovação")
  await screen.findByText("Pedido enviado")
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      category: "Frete e entregas",
      revision: { id: "task_77", version: 4 },
      amountCents: 1510,
    }),
  )
  click("Copiar mensagem para o gestor")
  const field = await screen.findByLabelText("Selecione e copie a mensagem")
  expect((field as HTMLTextAreaElement).value).toContain("/pendencias?reembolso=task_77")
})
