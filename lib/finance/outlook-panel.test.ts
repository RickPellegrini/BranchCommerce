// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { CashOutlook } from "@/components/workspace/cash-outlook"
import { businessDay, stepMonth } from "./payment-calendar"
import { lastDay, type Horizon } from "./outlook"

const response = vi.hoisted(() => ({ partial: false }))
vi.mock("convex/react", () => ({
  useQuery: (_: unknown, args: { organizationId: string; today: string; days: Horizon }) => ({
    ...args,
    until: lastDay(args.today, args.days),
    inventory: { total: { units: 4, cents: 4000, unpriced: 0 }, full: { cents: 1000 } },
    events: response.partial
      ? null
      : [{ date: args.today, cents: -2099, source: "bill", title: "Financiamento" }],
  }),
}))

const view = (org = "a") =>
  createElement(CashOutlook, { organizationId: org as Id<"organizations"> })
const metric = (text: string | RegExp) =>
  screen.getByText(text).nextElementSibling?.textContent?.replaceAll("\u00a0", " ")
const expand = () =>
  fireEvent.click(screen.getByRole("button", { name: "Simular saldo e capital de giro" }))
const today = businessDay()
const report = (organizationId: string, month: string) =>
  Response.json({
    ok: true,
    data: {
      organizationId,
      month,
      complete: true,
      fetchedAt: new Date().toISOString(),
      receivables: [{ paymentId: "12", orderId: "23", date: today, amountCents: 3000 }],
    },
  })
afterEach(() => {
  cleanup()
  response.partial = false
  vi.unstubAllGlobals()
})

it("mostra o déficit só após o saldo informado e limpa a simulação ao trocar de empresa", () => {
  const { rerender } = render(view())
  expect(metric("Reserva mínima")).toBe("R$ 20,99")
  expand()
  expect(metric(/^Saldo em/)).toBe("—")
  expect(metric("Giro líquido estimado")).toBe("—")
  fireEvent.change(screen.getByLabelText(/Saldo disponível/), { target: { value: "15,00" } })
  expect(metric(/^Saldo em/)).toBe("-R$ 5,99")
  expect(metric("Giro líquido estimado")).toBe("R$ 34,01")
  screen.getByText(/Caixa negativo em/)
  fireEvent.click(screen.getByRole("button", { name: "90 dias" }))
  expect(screen.getByRole("button", { name: "90 dias" }).getAttribute("aria-pressed")).toBe("true")
  rerender(view("b"))
  expand()
  expect(metric(/^Saldo em/)).toBe("—")
  expect(screen.getByLabelText<HTMLInputElement>(/Saldo disponível/).value).toBe("")
})

it("consulta sob demanda e usa cada repasse líquido uma vez só após a inclusão explícita", async () => {
  const month = today.slice(0, 7)
  const request = vi
    .fn()
    .mockResolvedValueOnce(report("a", month))
    .mockResolvedValueOnce(report("a", stepMonth(month, -1)))
  vi.stubGlobal("fetch", request)
  render(view())
  expect(request).not.toHaveBeenCalled()
  expand()
  fireEvent.click(screen.getByText("Consultar repasses"))
  const check = await screen.findByRole("checkbox", { name: /Incluir/ })
  expect(request).toHaveBeenCalledTimes(2)
  expect(metric("A receber")).toBe("R$ 0,00")
  fireEvent.click(check)
  expect(metric("A receber")).toBe("R$ 30,00")
  fireEvent.click(screen.getByText("60 dias"))
  expect(metric("A receber")).toBe("R$ 0,00")
})

it("ignora respostas de outra empresa ou mês e nunca exibe um total truncado", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(report("b", today.slice(0, 7)))
    .mockResolvedValueOnce(report("a", "2000-01"))
  vi.stubGlobal("fetch", request)
  const { rerender } = render(view())
  expand()
  fireEvent.click(screen.getByText("Consultar repasses"))
  await screen.findByText(/Não foi possível consultar/)
  expect(screen.queryByRole("checkbox")).toBeNull()
  response.partial = true
  rerender(view())
  screen.getByText(/Volume acima do limite/)
  expect(screen.queryByText("Giro líquido estimado")).toBeNull()
})
