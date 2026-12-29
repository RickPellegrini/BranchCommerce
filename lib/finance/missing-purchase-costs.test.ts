// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { MissingPurchaseCosts } from "@/components/workspace/missing-purchase-costs"
import type { Id } from "@/convex/_generated/dataModel"
const save = vi.hoisted(() => vi.fn())
vi.mock("convex/react", () => ({ useMutation: () => save }))
const org = "company" as Id<"organizations">
const gap = (itemId: string, sku: string) => ({
  itemId,
  sku,
  title: "Item " + sku,
  variationId: "",
  pending: false,
  checkLink: false,
  orderCount: 2,
  firstDate: "2024-03-07",
  lastDate: "2024-03-20",
})
const gaps = [
  gap("MLB101", "abc"),
  gap("MLB102", "ABC"),
  gap("MLB103", "def"),
  { ...gap("MLB104", "xyz"), checkLink: true },
  { ...gap("MLB105", "xyz"), variationId: "5" },
  { ...gap("MLB106", "abc"), pending: true },
  gap("MLB107", ""),
  gap("MLB108", "duplo"),
  gap("MLB108", "outro"),
]
const onSaved = vi.fn()
function mount() {
  render(
    createElement(MissingPurchaseCosts, { organizationId: org, month: "2024-03", gaps, onSaved }),
  )
  fireEvent.click(screen.getByRole("button", { name: "Completar custos ausentes" }))
}
const submit = () => screen.getByRole("button", { name: /Salvar somente/ }) as HTMLButtonElement
const change = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } })
afterEach(() => {
  cleanup()
  save.mockReset()
  onSaved.mockReset()
})
it("agrupa pelo SKU exato, ignora vazios, variações, conflitos e outros custos e só grava após confirmar", async () => {
  save.mockResolvedValue({ inserted: 1, skipped: 1 })
  mount()
  expect(screen.getAllByRole("textbox")).toHaveLength(2)
  expect(submit().disabled).toBe(true)
  change("Custo de abc (R$)", "34,90")
  expect(save).not.toHaveBeenCalled()
  expect(submit().textContent).toContain("(2)")
  fireEvent.click(submit())
  await screen.findByRole("button", { name: "Completar custos ausentes" })
  expect(save).toHaveBeenCalledTimes(1)
  expect(save).toHaveBeenCalledWith({
    organizationId: org,
    entries: [
      { sku: "abc", itemId: "MLB101", unitCost: 34.9, validFrom: "2024-03-01" },
      { sku: "ABC", itemId: "MLB102", unitCost: 34.9, validFrom: "2024-03-01" },
    ],
  })
  expect(onSaved).toHaveBeenCalledWith(expect.stringContaining("1 preservado"))
})
it("rejeita custos inválidos e vigência posterior à venda e permite descartar o lote", () => {
  mount()
  for (const x of ["0", "-1", "10,101", "2.000,00", "1e3", "Infinity"]) {
    change("Custo de def (R$)", x)
    expect(submit().disabled).toBe(true)
  }
  change("Custo de def (R$)", "10.10")
  change("Início da vigência", "2024-03-08")
  expect(submit().disabled).toBe(true)
  change("Início da vigência", "2024-03-07")
  expect(submit().disabled).toBe(false)
  fireEvent.click(screen.getByText("Cancelar"))
  expect(save).not.toHaveBeenCalled()
})
it("preserva o rascunho se o servidor recusar o lançamento", async () => {
  save.mockRejectedValue(new Error("recusado"))
  mount()
  change("Custo de def (R$)", "70")
  fireEvent.click(submit())
  await screen.findByText(/Não foi possível confirmar/)
  expect(screen.getByDisplayValue("70")).toBeTruthy()
  expect(onSaved).not.toHaveBeenCalled()
})
