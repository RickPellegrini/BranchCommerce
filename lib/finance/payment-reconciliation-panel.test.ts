// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { PaymentReconciliation } from "@/components/workspace/payment-reconciliation"

const row = {
  orderId: "123",
  paymentIds: ["9991"],
  reason: "matched",
  deltaCents: 0,
  netCents: 1800,
  releases: [{ paymentId: "9991", amountCents: 1800, date: "2026-03-28", pending: true }],
}
const report = {
  month: "2026-03",
  organizationId: "one",
  complete: false,
  fetchedAt: "2026-03-15T02:00:00Z",
  pendingCents: 1800,
  rows: [
    row,
    {
      ...row,
      orderId: "456",
      paymentIds: ["3200"],
      reason: "refund",
      releases: [],
      deltaCents: null,
    },
  ],
}
const fetchReport = vi.fn()
beforeEach(() => {
  fetchReport.mockReset()
  vi.stubGlobal("fetch", fetchReport)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const panel = (org = "one", month = "2026-03") =>
  createElement(PaymentReconciliation, { organizationId: org as Id<"organizations">, month })
function expand() {
  fireEvent.click(screen.getByText("Conciliação com o Mercado Pago"))
}

it("carrega só ao abrir, detalha os repasses e filtra por pendência e pagamento", async () => {
  fetchReport.mockResolvedValueOnce(Response.json({ ok: true, data: report }))
  render(panel())
  expect(fetchReport).not.toHaveBeenCalled()
  expand()
  await screen.findByText("Pedido #123")
  expect(fetchReport).toHaveBeenCalledWith(
    "/api/mp/workspace-reconciliation?organizationId=one&month=2026-03",
    expect.objectContaining({ cache: "no-store" }),
  )
  screen.getByText(/Conferência parcial/)
  fireEvent.click(screen.getByText("Pedido #123"))
  screen.getByText(/Previsto em 28\/03\/2026/)
  fireEvent.click(screen.getByRole("checkbox", { name: /Só para revisar/ }))
  expect(screen.queryByText("Pedido #123")).toBeNull()
  screen.getByText("Pedido #456")
  const input = screen.getByRole("searchbox")
  fireEvent.change(input, { target: { value: "9991" } })
  screen.getByText("Nenhum pedido com esse filtro.")
  fireEvent.change(input, { target: { value: "3200" } })
  screen.getByText("Pedido #456")
  expect(fetchReport).toHaveBeenCalledTimes(1)
})
it.each([{ organizationId: "other" }, { month: "2026-01" }])(
  "não renderiza resposta de outro escopo, permite nova consulta %#",
  async (change) => {
    fetchReport
      .mockResolvedValueOnce(Response.json({ ok: true, data: { ...report, ...change } }))
      .mockResolvedValueOnce(Response.json({ ok: true, data: report }))
    const view = render(panel())
    expand()
    await screen.findByRole("alert")
    expect(screen.queryByText("Pedido #123")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }))
    await screen.findByText("Pedido #123")
    view.rerender(panel("other"))
    expect(screen.queryByText("Pedido #123")).toBeNull()
  },
)
it("interrompe a consulta em andamento ao trocar o mês", async () => {
  fetchReport.mockReturnValueOnce(new Promise(() => {}))
  const view = render(panel())
  expand()
  await waitFor(() => expect(fetchReport).toHaveBeenCalledTimes(1))
  const signal = fetchReport.mock.calls[0][1].signal
  view.rerender(panel("one", "2026-04"))
  expect(signal.aborted).toBe(true)
})
it("explica a conexão ausente sem exibir zero", async () => {
  fetchReport.mockResolvedValueOnce(
    Response.json({ ok: false, error: "Conecte o Mercado Pago." }, { status: 409 }),
  )
  render(panel())
  expand()
  expect((await screen.findByRole("alert")).textContent).toBe("Conecte o Mercado Pago.")
  expect(screen.queryByText("Líquido liberado")).toBeNull()
})

it("sinaliza ao fechamento apenas o relatório confirmado e limpa a seleção ao atualizar", async () => {
  const onReport = vi.fn()
  fetchReport
    .mockResolvedValueOnce(Response.json({ ok: true, data: report }))
    .mockReturnValueOnce(new Promise(() => {}))
  render(
    createElement(PaymentReconciliation, {
      organizationId: "one" as Id<"organizations">,
      month: report.month,
      onReport,
    }),
  )
  expect(onReport).toHaveBeenLastCalledWith(null)
  const details = document.getElementById("mp-check") as HTMLDetailsElement
  details.open = true
  await screen.findByText("Pedido #123")
  await waitFor(() => expect(onReport).toHaveBeenLastCalledWith(report))
  fireEvent.click(screen.getByRole("button", { name: "Atualizar repasses" }))
  expect(onReport).toHaveBeenLastCalledWith(null)
})
it("mostra o link para reconectar apenas se a integração permitir", async () => {
  fetchReport.mockResolvedValueOnce(
    Response.json(
      { ok: false, error: "Reconecte a conta do vendedor.", details: { code: "MP_RECONNECT" } },
      { status: 409 },
    ),
  )
  render(panel())
  expand()
  expect(
    (await screen.findByRole("link", { name: "Conectar Mercado Pago" })).getAttribute("href"),
  ).toBe("/api/mp/connect")
})
