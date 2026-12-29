// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, expect, it, vi } from "vitest"
import { SaleCostPanel, type SaleCost } from "@/components/workspace/sale-cost-panel"
import type { Id } from "@/convex/_generated/dataModel"

const save = vi.hoisted(() => vi.fn().mockResolvedValue(null))
vi.mock("convex/react", () => ({
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => {
    if (getFunctionName(ref) !== "finance:setSaleCosts") throw Error("Mutação inesperada")
    return save
  },
}))

const organizationId = "org_one" as Id<"organizations">
const period = "2024-02"
const row = { period, merchandise: 45.25, taxes: 5, other: 0, updatedAt: 72 }
const panel = (costs: SaleCost[], month = period, org = organizationId) =>
  createElement(SaleCostPanel, { organizationId: org, month, costs })
const submit = () => screen.getByRole<HTMLButtonElement>("button", { name: "Salvar custos reais" })
const field = (name: RegExp) => screen.getByLabelText<HTMLInputElement>(name)
const type = (name: RegExp, value: string) => fireEvent.change(field(name), { target: { value } })
function open(costs: SaleCost[] = []) {
  const view = render(panel(costs))
  fireEvent.click(screen.getByRole("button", { name: "Registrar custos" }))
  return view
}
afterEach(() => {
  cleanup()
  save.mockClear()
  vi.restoreAllMocks()
})

it("permite confirmar só o investimento em Ads, sem zerar imposto e mercadorias", async () => {
  open()
  expect(submit().disabled).toBe(true)
  for (const input of screen.getAllByRole<HTMLInputElement>("textbox")) {
    expect(input.required).toBe(false)
    expect(input.value).toBe("")
  }
  expect(screen.getByText(/competência das vendas/)).toBeTruthy()
  type(/Outras despesas/, "17,95")
  fireEvent.click(submit())
  await screen.findByText("Custos registrados.")
  expect(save).toHaveBeenCalledExactlyOnceWith({
    organizationId,
    period,
    expectedUpdatedAt: null,
    other: 17.95,
  })
})

it("manda somente os números alterados e aceita zero explícito em um registro parcial", async () => {
  open([{ period, merchandise: 25, updatedAt: 0 }])
  type(/Mercadorias/, "25,00")
  expect(submit().disabled).toBe(true)
  type(/Impostos/, "0")
  type(/Outras despesas/, "2.50")
  fireEvent.click(submit())
  await screen.findByText("Custos registrados.")
  expect(save).toHaveBeenCalledExactlyOnceWith({
    organizationId,
    period,
    expectedUpdatedAt: 0,
    taxes: 0,
    other: 2.5,
  })
})

it("preserva os valores salvos ao cancelar e só envia null para os campos removidos após confirmar", async () => {
  open([row])
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true)
  type(/Impostos/, "")
  type(/Outras despesas/, "")
  fireEvent.click(submit())
  expect(confirm).toHaveBeenCalledOnce()
  const message = confirm.mock.calls[0][0]?.replace(/\s/g, " ")
  expect(message).toContain("02/2024")
  expect(message).toContain("Impostos · R$ 5,00")
  expect(message).toContain("Outras despesas / Ads · R$ 0,00")
  expect(message).not.toContain("Mercadorias")
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(submit())
  await screen.findByText("Custos registrados.")
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(save).toHaveBeenCalledExactlyOnceWith({
    organizationId,
    period,
    expectedUpdatedAt: 72,
    taxes: null,
    other: null,
  })
})

it("impede remover o único custo informado ou salvar campos inválidos ou sem alteração", () => {
  open([{ period, other: 0, updatedAt: 42 }])
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true)
  type(/Outras despesas/, "")
  expect(screen.getByRole("alert").textContent).toContain("pelo menos um valor")
  for (const value of ["", ",", "1000000001"]) {
    type(/Impostos/, value)
    expect(submit().disabled).toBe(true)
    fireEvent.submit(submit().form!)
  }
  type(/Impostos/, "")
  type(/Outras despesas/, "0,00")
  expect(submit().disabled).toBe(true)
  expect(confirm).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})

it("aceita corrigir um único lançamento trocando de campo ao confirmar a remoção", async () => {
  open([{ period, taxes: 9.75, updatedAt: 18 }])
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true)
  type(/Impostos/, "")
  type(/Outras despesas/, "9,75")
  fireEvent.click(submit())
  await screen.findByText("Custos registrados.")
  expect(confirm).toHaveBeenCalledOnce()
  expect(save).toHaveBeenCalledExactlyOnceWith({
    organizationId,
    period,
    expectedUpdatedAt: 18,
    taxes: null,
    other: 9.75,
  })
})

it("troca o mês pelo dia sem levar a edição anterior nem a versão de outro período", async () => {
  const day = period + "-29"
  open([row, { period: day, other: 9, updatedAt: 77 }])
  type(/Mercadorias/, "45")
  fireEvent.change(screen.getByLabelText("Período de apuração"), { target: { value: day } })
  expect(field(/Mercadorias/).value).toBe("")
  expect(field(/Outras despesas/).value).toBe("9")
  type(/Outras despesas/, "0")
  fireEvent.click(submit())
  await screen.findByText("Custos registrados.")
  expect(save).toHaveBeenCalledExactlyOnceWith({
    organizationId,
    period: day,
    expectedUpdatedAt: 77,
    other: 0,
  })
})

it("bloqueia a gravação ao receber uma versão mais nova até recarregar os valores", async () => {
  const view = open([row])
  type(/Outras despesas/, "87,50")
  view.rerender(panel([{ ...row, other: 31, updatedAt: 73 }]))
  expect(screen.getByRole("alert").textContent).toContain("mudaram")
  fireEvent.submit(submit().form!)
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Recarregar valores" }))
  expect(field(/Outras despesas/).value).toBe("31")
  expect(submit().disabled).toBe(true)
  type(/Outras despesas/, "87,50")
  fireEvent.click(submit())
  await screen.findByText("Custos registrados.")
  expect(save).toHaveBeenCalledExactlyOnceWith({
    organizationId,
    period,
    expectedUpdatedAt: 73,
    other: 87.5,
  })
})

it("preserva os valores digitados após falha e separa rascunhos por empresa e mês", async () => {
  save.mockRejectedValueOnce(new Error("Custos alterados em outra aba."))
  const view = open([row])
  type(/Impostos/, "5,50")
  fireEvent.click(submit())
  await screen.findByText("Custos alterados em outra aba.")
  expect(field(/Impostos/).value).toBe("5,50")
  view.rerender(panel([], "2024-03"))
  expect(screen.queryByRole("textbox")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Registrar custos" }))
  expect(field(/Impostos/).value).toBe("")
  type(/Mercadorias/, "1,15")
  view.rerender(panel([], "2024-03", "org_two" as Id<"organizations">))
  expect(screen.queryByRole("textbox")).toBeNull()
  expect(save).toHaveBeenCalledOnce()
})
