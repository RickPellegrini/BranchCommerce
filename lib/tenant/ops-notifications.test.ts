// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { getFunctionName, type FunctionReference } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { OrganizationRole } from "@/convex/tenant"
import type { Id } from "@/convex/_generated/dataModel"
import { OpsBell, TaskQueue } from "@/components/workspace/ops-workspace"

const subscriptions = vi.hoisted(() => vi.fn())
const mocks = vi.hoisted(() => ({ query: vi.fn(), decide: vi.fn() }))
vi.mock("convex/react", () => ({
  useQueries: subscriptions,
  useQuery: mocks.query,
  useMutation: () => mocks.decide,
}))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(location.search) }))
vi.mock("next/link", () => ({ default: "a" }))
const organizationId = "one" as Id<"organizations">
const bell = (role: OrganizationRole) => createElement(OpsBell, { organizationId, role })
const queue = {
  isManager: false,
  rows: [
    { kind: "payment", status: "open", title: "Aprovar conta" },
    { kind: "payment", status: "returned", title: "Rever comprovante" },
  ],
}
const bills = {
  rows: [
    { title: "Condomínio", amount: 100, status: "overdue", dueDate: "2026-02-27" },
    { title: "Locação", amount: 1, status: "pending", dueDate: "2026-03-01" },
    { title: "Energia", amount: 2, status: "pending", dueDate: "2026-03-02" },
    { title: "Já paga", amount: 4, status: "paid", dueDate: "2026-03-01" },
    { title: "Sem lembrete", amount: 1, status: "pending", dueDate: "2026-03-04" },
  ],
}
const agenda = {
  stockSyncIssue: { simulation: false },
  full: { items: [{ id: "42", date: "2026-03-01", name: "Coleta", stageLabel: "Separado" }] },
  receipts: { items: [{ id: "77", invoice: "52", units: 12, damaged: 1 }] },
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-03-01T12:00:00Z"))
  // JSDOM does not implement the native dialog methods.
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true
    },
    close(this: HTMLDialogElement) {
      this.open = false
      this.dispatchEvent(new Event("close"))
    },
  })
  mocks.query.mockReset()
  mocks.decide.mockReset()
  subscriptions.mockReset()
  subscriptions.mockReturnValue({
    queue,
    payments: bills,
    preferences: { alertDays: [1] },
    invoices: { active: 4, matched: 2 },
    agenda,
  })
})
afterEach(() => {
  cleanup()
  window.history.replaceState(null, "", "/")
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal")
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close")
  vi.useRealTimers()
})
function sources() {
  const args: Record<
    string,
    { query: FunctionReference<"query">; args: { organizationId: string } }
  > = subscriptions.mock.calls[0][0]
  return Object.values(args)
    .map((source) => {
      expect(source.args.organizationId).toBe(organizationId)
      return getFunctionName(source.query)
    })
    .sort()
}
function open() {
  fireEvent.click(screen.getByRole("button", { name: /Notificações/ }))
  return screen.getByRole("dialog", { name: "Notificações" })
}
it("agrupa a fila, contas, arquivo fiscal e agenda só para o gestor, com atalhos e fechamento", () => {
  subscriptions.mockReturnValue({
    queue: { ...queue, isManager: true },
    payments: bills,
    preferences: { alertDays: [1] },
    invoices: { active: 4, matched: 2 },
    agenda,
  })
  render(bell("owner"))
  expect(sources()).toEqual([
    "fiscal:summary",
    "homeAgenda:list",
    "ops:preferences",
    "ops:queue",
    "payables:upcoming",
  ])
  const trigger = screen.getByRole("button", { name: "Notificações · 9 avisos" })
  expect(trigger.getAttribute("aria-expanded")).toBe("false")
  const dialog = open()
  expect(trigger.getAttribute("aria-controls")).toBe(dialog.id)
  expect(trigger.getAttribute("aria-expanded")).toBe("true")
  expect(screen.getByRole("link", { name: /Aprovar conta/ }).getAttribute("href")).toBe(
    "/pendencias",
  )
  expect(screen.queryByText("Rever comprovante")).toBeNull()
  expect(screen.getByRole("link", { name: /Condomínio/ }).getAttribute("href")).toBe(
    "/financeiro?tab=payables&month=2026-02",
  )
  expect(screen.getByRole("link", { name: /2 notas sem pedido/ }).getAttribute("href")).toBe(
    "/notas-fiscais",
  )
  expect(screen.getByRole("link", { name: /Full · Coleta/ }).getAttribute("href")).toBe(
    "/envios-full#envio=42",
  )
  expect(screen.getByRole("link", { name: /Recebimento · NF 52/ }).getAttribute("href")).toBe(
    "/recebimentos#entrada=77",
  )
  expect(screen.queryByText("Já paga")).toBeNull()
  expect(screen.queryByText("Sem lembrete")).toBeNull()
  screen.getByText("Energia")
  fireEvent.click(screen.getByRole("button", { name: "Fechar notificações" }))
  expect(trigger.getAttribute("aria-expanded")).toBe("false")
})
it("preserva lembretes e NF-e sem acessar a operação para o financeiro", () => {
  render(bell("finance"))
  open()
  expect(sources()).toEqual(["fiscal:summary", "ops:preferences", "ops:queue", "payables:upcoming"])
  screen.getByText("Rever comprovante")
  screen.getByText("Locação")
  expect(screen.queryByText("Aprovar conta")).toBeNull()
  expect(screen.queryByText("Agenda da operação")).toBeNull()
})
it.each(["stock", "purchasing"] as const)("não assina dados financeiros para %s", (role) => {
  render(bell(role))
  open()
  expect(sources()).toEqual(["homeAgenda:list", "ops:queue"])
  expect(screen.queryByText("Condomínio")).toBeNull()
  expect(screen.queryByText("Pagamentos")).toBeNull()
  expect(screen.queryByText("NF-e")).toBeNull()
  expect(screen.queryByText("Sincronização de estoque")).toBeNull()
  expect(!!screen.queryByText("Full · Coleta")).toBe(role === "stock")
  screen.getByText("Recebimento · NF 52")
})
it.each(["operator", "viewer"] as const)("não exibe o sino nem consulta a fila para %s", (role) => {
  render(bell(role))
  expect(subscriptions).not.toHaveBeenCalled()
  expect(screen.queryByRole("button")).toBeNull()
})
it("diferencia falha, carregamento e lista parcial sem mascarar como zero", () => {
  subscriptions.mockReturnValue({
    queue: { ...queue, truncated: true },
    payments: new Error("interno"),
    preferences: { alertDays: [1] },
  })
  render(bell("finance"))
  open()
  screen.getByText("Lista parcial · Abrir módulo")
  screen.getByText("Consultando…")
  screen.getByText("Avisos indisponíveis. Consulte o módulo.")
  expect(screen.queryByText("interno")).toBeNull()
  expect(screen.queryByText("Nenhuma nota ativa sem vínculo.")).toBeNull()
})

const claim = {
  _id: "claim-active",
  _creationTime: Date.UTC(2026, 2, 1),
  area: "finance",
  kind: "reimbursement",
  title: "Reembolso de combustível",
  detail: "Comprovante da entrega",
  status: "open",
  canApprove: true,
  author: "author",
  version: 7,
  amountCents: 2350,
}
const requests = { isManager: true, members: [{ id: "author", label: "Lia" }], rows: [claim] }
it.each(["admin", "owner"] as const)(
  "mostra e abre o pedido certo para %s aprovar, somente após confirmação",
  async (role) => {
    subscriptions.mockReturnValue({
      queue: {
        ...requests,
        rows: [claim, { ...claim, _id: "other", title: "Outro pedido", canApprove: false }],
      },
      preferences: { alertDays: [1] },
      payments: { rows: [{ ...bills.rows[0], beneficiary: true, approval: "open" }] },
      invoices: { active: 0, matched: 0 },
      agenda: {},
    })
    const view = render(bell(role))
    open()
    screen.getByText("Reembolsos para aprovar")
    screen.getByText(/Lia · R\$\s23,50/)
    expect(screen.queryByText("Outro pedido")).toBeNull()
    expect(screen.queryByText("Condomínio")).toBeNull()
    const href = screen.getByRole("link", { name: /Reembolso de combustível/ }).getAttribute("href")
    expect(href).toBe("/pendencias?reembolso=claim-active")
    view.unmount()
    window.history.replaceState(null, "", href)
    mocks.query.mockImplementation((ref) => (getFunctionName(ref) === "ops:queue" ? requests : []))
    render(createElement(TaskQueue, { organizationId }))
    screen.getByText("Comprovante da entrega")
    expect(document.activeElement?.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "Aprovar" }))
    expect(mocks.decide).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Confirmar aprovação do reembolso" }))
    await screen.findByText(/Reembolso aprovado/)
    expect(mocks.decide).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId,
        id: "claim-active",
        version: 7,
        action: "approve",
      }),
    )
  },
)
it("não permite autoaprovação nem abre outra pendência pelo parâmetro de reembolso", () => {
  window.history.replaceState(null, "", "/pendencias?reembolso=claim-active")
  mocks.query.mockImplementation((ref) =>
    getFunctionName(ref) === "ops:queue"
      ? { ...requests, rows: [{ ...claim, canApprove: false }] }
      : [],
  )
  const view = render(createElement(TaskQueue, { organizationId }))
  expect((screen.getByRole("button", { name: "Aprovar" }) as HTMLButtonElement).disabled).toBe(true)
  window.history.replaceState(null, "", "/pendencias?reembolso=outro")
  view.rerender(createElement(TaskQueue, { organizationId }))
  screen.getByText(/não está na fila disponível/)
  expect(screen.queryByText("Comprovante da entrega")).toBeNull()
  expect(mocks.decide).not.toHaveBeenCalled()
})
it("retira o aviso quando há decisão e não convoca quem não pode aprovar", () => {
  subscriptions.mockReturnValue({ queue: requests })
  const view = render(bell("owner"))
  open()
  screen.getByText("Reembolsos para aprovar")
  for (const row of [
    { ...claim, status: "approved" },
    { ...claim, canApprove: false },
  ]) {
    subscriptions.mockReturnValue({ queue: { ...requests, rows: [row] } })
    view.rerender(bell("owner"))
    expect(screen.queryByText("Reembolsos para aprovar")).toBeNull()
    expect(screen.queryByText(claim.title)).toBeNull()
  }
})
it("exige a conta de pagamento do gestor ao aprovar a despesa avulsa do colaborador", async () => {
  window.history.replaceState(null, "", "/pendencias?reembolso=claim-active")
  mocks.query.mockImplementation((ref) =>
    getFunctionName(ref) === "ops:queue"
      ? { ...requests, rows: [{ ...claim, personalExpense: true }] }
      : [],
  )
  render(createElement(TaskQueue, { organizationId }))
  fireEvent.click(screen.getByRole("button", { name: "Aprovar" }))
  const confirm = screen.getByRole("button", { name: "Confirmar aprovação do reembolso" })
  fireEvent.click(confirm)
  expect(mocks.decide).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText("Conta de pagamento da empresa"), {
    target: { value: "Operação" },
  })
  fireEvent.click(confirm)
  await screen.findByText(/Reembolso aprovado/)
  expect(mocks.decide).toHaveBeenCalledWith(
    expect.objectContaining({
      organizationId,
      id: claim._id,
      version: claim.version,
      action: "approve",
      account: "Operação",
    }),
  )
})
