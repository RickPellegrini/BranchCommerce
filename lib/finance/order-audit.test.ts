// @vitest-environment jsdom
import { createElement } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { OrderAudit } from "@/components/workspace/order-audit"
import { summarizeCompleted } from "../mercadolivre/completed-sales"
import { summarizeSales } from "../mercadolivre/workspace-sales-summary"

const scope = { organizationId: "one", month: "2026-03", fetchedAt: "2026-03-15T12:00:00Z" }
const sales = summarizeSales(scope.month, [], true)
const summary = {
  ...sales,
  financial: summarizeCompleted(sales, new Map()),
  ...scope,
  paid: 2,
  gross: 13.3,
}
const report = {
  ...scope,
  fetchedAt: "2026-03-15T13:00:00Z",
  total: { orders: 4, amount: 18.3, units: 7 },
  byStatus: [
    { status: "paid", orders: 2, amount: 13.3, units: 4, buyer: "private" },
    { status: "confirmed", orders: 1, amount: 5, units: 2 },
    { status: "cancelled", orders: 1, amount: 0, units: 1 },
  ],
  details: "private",
}
const button = () => screen.getByRole("button", { name: "Consultar todos os status" })
const view = (changes: Partial<typeof summary> = {}) =>
  createElement(OrderAudit, { summary: { ...summary, ...changes } })
const response = (data = report) => Response.json({ ok: true, data })
const fetchAudit = vi.fn()
beforeEach(() => {
  vi.stubGlobal("fetch", fetchAudit.mockReset())
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("consulta somente ao clicar e separa todos os status sem detalhar pedidos", async () => {
  render(view())
  expect(fetchAudit).not.toHaveBeenCalled()
  fetchAudit.mockResolvedValueOnce(response())
  fireEvent.click(button())
  const data = await screen.findByRole("table", { name: "Pedidos por status no Mercado Livre" })
  expect(fetchAudit).toHaveBeenCalledExactlyOnceWith(
    "/api/ml/workspace-order-audit?organizationId=one&month=2026-03",
    { cache: "no-store", signal: expect.any(AbortSignal) },
  )
  expect(
    [...data.querySelectorAll("tbody tr, tfoot tr")].map((r) =>
      [...r.children].map((c) => c.textContent?.replaceAll("\u00a0", " ")),
    ),
  ).toEqual([
    ["Pagos", "2", "4", "R$ 13,30"],
    ["Confirmados", "1", "2", "R$ 5,00"],
    ["Cancelados", "1", "1", "R$ 0,00"],
    ["Total", "4", "7", "R$ 18,30"],
  ])
  expect(screen.queryByRole("status")).toBeNull()
  expect(document.body.textContent).not.toContain("private")
})

it.each([{ paid: 3 }, { gross: 13.31 }])("indica divergência de pagos %#", async (change) => {
  render(view(change))
  fetchAudit.mockResolvedValueOnce(response())
  fireEvent.click(button())
  expect((await screen.findByRole("status")).textContent).toContain("Atualize as vendas")
})

it.each([{ month: "2026-02" }, { organizationId: "two" }, { fetchedAt: "2026-03-15T14:00:00Z" }])(
  "descarta a consulta em voo ao trocar o resumo %#",
  async (change) => {
    let resolve!: (value: Response) => void
    fetchAudit.mockReturnValueOnce(
      new Promise<Response>((done) => {
        resolve = done
      }),
    )
    const instance = render(view())
    fireEvent.click(button())
    const signal = fetchAudit.mock.calls[0][1].signal
    instance.rerender(view(change))
    expect(signal.aborted).toBe(true)
    await act(async () => {
      resolve(response())
    })
    expect(screen.queryByRole("table")).toBeNull()
    expect(fetchAudit).toHaveBeenCalledTimes(1)
  },
)

it.each([401, 403])("apaga os totais anteriores quando o acesso expira (%i)", async (status) => {
  fetchAudit
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(Response.json({ ok: false, error: "private", data: report }, { status }))
  render(view())
  fireEvent.click(button())
  await screen.findByRole("table")
  fireEvent.click(button())
  expect((await screen.findByRole("alert")).textContent).toContain("sessão")
  expect(document.body.textContent).not.toContain("private")
  expect(screen.queryByRole("table")).toBeNull()
})

it.each([
  { month: "2026-04" },
  { organizationId: "two" },
  { fetchedAt: "2026-03-14T00:00:00Z" },
  { byStatus: [report.byStatus[0], report.byStatus[0]] },
  { total: { ...report.total, amount: 4 } },
])("não mostra uma resposta desatualizada ou incompatível %#", async (change) => {
  fetchAudit.mockResolvedValueOnce(response({ ...report, ...change }))
  render(view())
  fireEvent.click(button())
  await screen.findByRole("alert")
  expect(screen.queryByRole("table")).toBeNull()
  expect(document.body.textContent).not.toContain("private")
})
it("distingue valores ausentes de zero", async () => {
  const values = { orders: 2, amount: null, units: null }
  fetchAudit.mockResolvedValueOnce(
    Response.json({
      ok: true,
      data: { ...report, total: values, byStatus: [{ status: "paid", ...values }] },
    }),
  )
  render(view())
  fireEvent.click(button())
  const table = await screen.findByRole("table")
  expect(table.textContent).not.toContain("R$")
  expect(screen.getAllByText("—")).toHaveLength(4)
  expect(screen.queryByRole("status")).toBeNull()
})
