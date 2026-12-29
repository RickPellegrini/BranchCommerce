// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { FunctionReturnType } from "convex/server"
import type { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { MarketplaceCostSettings } from "@/components/workspace/marketplace-cost-settings"

type Rates = FunctionReturnType<typeof api.finance.getMarketplaceCostDefaults>
const org = "org_one" as Id<"organizations">
const mocks = vi.hoisted(() => ({
  save: vi.fn().mockResolvedValue(undefined),
  rates: undefined as Rates | undefined,
}))
vi.mock("convex/react", () => ({
  useQuery: () => mocks.rates,
  useMutation: () => mocks.save,
}))
const settings = (organizationId = org) =>
  createElement(MarketplaceCostSettings, { organizationId })
const date = () => screen.getByLabelText<HTMLInputElement>("Válidos desde")
const choose = (value: string) => fireEvent.change(date(), { target: { value } })
const field = (label: RegExp) => screen.getByLabelText<HTMLInputElement>(label)
const submit = () => fireEvent.click(screen.getByRole("button", { name: "Salvar custos padrão" }))

beforeEach(() => {
  // It is still February in São Paulo. March 1 cannot be selected yet.
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2024-03-01T01:30:00Z"))
  mocks.rates = [
    { validFrom: "2024-02-26", packaging: 0.5, packagingFull: 0.5, taxRate: 4.5, flexCost: 12.9 },
    { validFrom: "2024-02-25", packaging: 1, packagingFull: 0.3, taxRate: 0, flexCost: 0 },
    { validFrom: "2024-01-30", packaging: 2, packagingFull: 2, taxRate: null, flexCost: null },
  ]
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  mocks.save.mockClear()
})

it("separa a vigência atual, os períodos encerrados e a data de um novo lançamento", () => {
  render(settings())
  const current = within(screen.getByRole("region", { name: "Custos em vigor" }))
  expect(current.getByText("Em vigor desde 26/02/2024")).toBeTruthy()
  expect(current.getByText("R$ 0,50")).toBeTruthy()
  expect(current.getByText("4,5%")).toBeTruthy()
  expect(current.getByText("R$ 12,90")).toBeTruthy()
  const history = screen.getByText("Períodos anteriores (2)")
  expect(history.closest("details")?.open).toBe(false)
  fireEvent.click(history)
  expect(history.closest("details")?.open).toBe(true)
  const [oneDay, prior] = screen.getAllByRole("listitem")
  expect(within(oneDay).getByText("25/02/2024")).toBeTruthy()
  expect(within(oneDay).getByText("Full · R$ 0,30")).toBeTruthy()
  expect(within(oneDay).getByText("0%")).toBeTruthy()
  expect(within(oneDay).getByText("R$ 0,00")).toBeTruthy()
  expect(within(prior).getByText("30/01/2024 a 24/02/2024")).toBeTruthy()
  expect(within(prior).getAllByText("Não definido")).toHaveLength(2)
  expect(screen.getByText(/Antes de 30\/01\/2024/)).toBeTruthy()
  expect(date().value).toBe("")
  expect(date().max).toBe("2024-02-29")
  submit()
  expect(mocks.save).not.toHaveBeenCalled()
})

it("usa a data de São Paulo e troca os valores sugeridos conforme a vigência sem gravar", () => {
  render(settings())
  fireEvent.click(screen.getByRole("button", { name: "Hoje" }))
  expect(date().value).toBe("2024-02-29")
  expect(field(/Custo próprio/).value).toBe("12,90")
  expect(field(/Imposto sobre/).value).toBe("4,5")
  choose("2024-02-10")
  expect(screen.getByText("Período afetado · 10/02/2024 a 24/02/2024")).toBeTruthy()
  expect(field(/Embalagem por unidade/).value).toBe("2,00")
  expect(field(/Custo próprio/).value).toBe("")
  expect(field(/Imposto sobre/).value).toBe("")
  choose("2024-03-01")
  submit()
  expect(mocks.save).not.toHaveBeenCalled()
})

it("não copia custos de uma vigência posterior para as vendas mais antigas", async () => {
  render(settings())
  choose("2023-12-01")
  expect(field(/Embalagem por unidade/).value).toBe("")
  expect(screen.getByText("Período afetado · 01/12/2023 a 29/01/2024")).toBeTruthy()
  fireEvent.change(field(/Embalagem por unidade/), { target: { value: "0,50" } })
  submit()
  await screen.findByText("Custos padrão salvos.")
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith({
    organizationId: org,
    validFrom: "2023-12-01",
    packaging: 0.5,
  })
  expect(date().value).toBe("")
})

it("exige confirmação por vigência antes de substituir os valores, inclusive a embalagem Full antiga", async () => {
  render(settings())
  choose("2024-02-26")
  fireEvent.click(screen.getByRole("checkbox"))
  choose("2024-02-25")
  expect(screen.getByText(/embalagem Full tem um valor diferente/)).toBeTruthy()
  expect(screen.getByText("Período afetado · 25/02/2024")).toBeTruthy()
  submit()
  expect(mocks.save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("checkbox", { checked: false, name: /25\/02\/2024/ }))
  submit()
  await screen.findByText("Custos padrão salvos.")
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith({
    organizationId: org,
    validFrom: "2024-02-25",
    packaging: 1,
    taxRate: 0,
    flexCost: 0,
  })
})

it("isola o rascunho por empresa e não oferece gravação com histórico indisponível", () => {
  const view = render(settings())
  choose("2024-02-26")
  fireEvent.change(field(/Embalagem por unidade/), { target: { value: "4,99" } })
  mocks.rates = []
  view.rerender(settings("org_two" as Id<"organizations">))
  expect(screen.getByText("Nenhum custo padrão cadastrado.")).toBeTruthy()
  expect(field(/Embalagem por unidade/).value).toBe("")
  expect(date().value).toBe("")
  mocks.rates = null
  view.rerender(settings())
  expect(screen.getByRole("alert")).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Salvar custos padrão" })).toBeNull()
  expect(mocks.save).not.toHaveBeenCalled()
})
