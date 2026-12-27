// @vitest-environment jsdom
// Generated test fixtures only. All records belong to a disposable synthetic database.
import { createElement } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Id } from "./_generated/dataModel"
import { SupplyWorkspace } from "../components/workspace/supply-workspace"
import { OpsOverview } from "../components/workspace/ops-workspace"
import { FullWorkspace } from "../components/workspace/full-workspace"

const mock = vi.hoisted(() => ({
  mutation: vi.fn(),
  queries: new Map<string, unknown>(),
  orders: [] as unknown[],
}))
vi.mock("convex/react", () => ({
  useQueries: ({ result }: { result: { query: Parameters<typeof getFunctionName>[0] } }) => ({
    result: mock.queries.get(getFunctionName(result.query)),
  }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : mock.queries.get(getFunctionName(ref)),
  usePaginatedQuery: () => ({ results: mock.orders, status: "Exhausted" }),
  useMutation: () => mock.mutation,
}))
vi.mock("../components/workspace/ops-files", () => ({
  uploadOpsFile: async () => "file",
  OpsFileLink: () => "Documento protegido",
}))
const product = {
  _id: "sku1",
  name: "Produto sintético A",
  sku: "TEST-SKU-A",
  variation: "Variação de teste",
  barcode: "000000",
  boxSize: 5,
  quantity: 40,
  blocked: 1,
  reserved: 5,
  incoming: 20,
  full: 10,
  transit: 2,
  fullBlocked: 0,
  coverageDays: 60,
  version: 4,
}
const order = {
  _id: "order",
  number: "TEST-REF-A",
  date: "2025-02-01",
  channel: "Canal fictício A",
  status: "ordered",
  lines: [{ _id: "line1", productId: "sku1", pending: 2, quantity: 2, received: 0, damaged: 0 }],
  invoices: [],
  receipts: [],
  version: 1,
}
const organizationId = "company" as Id<"organizations">
function show(section: "stock" | "receipts" | "purchases" | "suppliers") {
  return render(createElement(SupplyWorkspace, { organizationId, section }))
}
beforeEach(() => {
  mock.queries.clear()
  mock.mutation.mockReset().mockResolvedValue("saved")
  mock.queries.set("supply:inventory", {
    admin: false,
    stock: true,
    finance: false,
    purchasing: false,
    products: [product],
  })
  mock.queries.set("full:alerts", [])
  mock.queries.set("cards:aliases", [{ _id: "cc", alias: "Cartão loja" }])
  mock.queries.set("supply:suppliers", { codes: [], rows: [] })
  mock.orders = [order]
  vi.spyOn(window, "scrollTo").mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
it("mantém as pendências no painel e recupera as sugestões quando a consulta volta", () => {
  mock.queries.set("ops:queue", {
    isManager: true,
    rows: [{ status: "open", title: "Conferir remessa" }],
  })
  mock.queries.set("full:alerts", new Error("Falha privada"))
  const view = render(createElement(OpsOverview, { organizationId }))
  expect(screen.getByText("Conferir remessa")).toBeTruthy()
  expect(screen.getByText(/Sugestões indisponíveis/)).toBeTruthy()
  expect(screen.queryByText(/Falha privada/)).toBeNull()
  mock.queries.set("full:alerts", [{ kind: "purchase", sku: "TESTE", quantity: 8 }])
  view.rerender(createElement(OpsOverview, { organizationId }))
  expect(screen.getByText(/TESTE · 8 un/)).toBeTruthy()
  expect(screen.queryByText(/Sugestões indisponíveis/)).toBeNull()
})
it("preserva saldos se a consulta de sugestões cair com filtro ativo", () => {
  mock.queries.set("full:alerts", [])
  const view = show("stock")
  fireEvent.change(screen.getByLabelText("Filtrar saldos"), { target: { value: "alert" } })
  expect(screen.queryByText("35")).toBeNull()
  mock.queries.set("full:alerts", new Error("Falha privada"))
  view.rerender(createElement(SupplyWorkspace, { organizationId, section: "stock" }))
  expect(screen.getByText("35")).toBeTruthy()
  expect(screen.getByText(/Sugestões de reposição indisponíveis/)).toBeTruthy()
  expect((screen.getByRole("option", { name: "Com sugestão" }) as HTMLOptionElement).disabled).toBe(
    true,
  )
})
it.each(["full", "automation"] as const)(
  "isola erro de saldos na tela %s sem exibir saldo zero",
  (section) => {
    mock.queries.set("full:dashboard", new Error("Falha privada"))
    render(createElement(FullWorkspace, { organizationId, section }))
    expect(screen.getByRole("alert").textContent).toContain("Não foi possível carregar")
    expect(screen.queryByText(/Falha privada/)).toBeNull()
    expect(screen.getByRole("button", { name: "Tentar novamente" })).toBeTruthy()
  },
)
it("mostra depósito sem custos e permite simular a conversão de caixas antes de salvar", () => {
  show("stock")
  expect(screen.queryByText("Custo médio")).toBeNull()
  expect(screen.getByText("35")).toBeTruthy()
  expect(screen.getByText("55")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Contar estoque" }))
  fireEvent.change(screen.getByLabelText(/Unidade de contagem/), { target: { value: "box" } })
  fireEvent.change(screen.getByLabelText(/Total encontrado/), { target: { value: "7" } })
  expect(screen.getByText(/40 un. → 35 un./)).toBeTruthy()
  expect(mock.mutation).not.toHaveBeenCalled()
})
it("operador confere pedido ou entrada avulsa sem campos de preço ou pagamento", () => {
  show("receipts")
  expect(screen.queryByText(/Conferir custo/)).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Receber entrega" }))
  expect(screen.getByLabelText(/Número da NF/)).toBeTruthy()
  expect(screen.getByLabelText("Boas")).toBeTruthy()
  expect(screen.queryByText(/Preço unitário/)).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
  fireEvent.click(screen.getByRole("button", { name: "Receber sem pedido" }))
  fireEvent.change(screen.getByLabelText(/Produto/), { target: { value: "sku1" } })
  expect(screen.getByText(/Há compras pendentes/)).toBeTruthy()
})
it("comprador registra previsão e preço sem efetuar cobrança", async () => {
  mock.queries.set("supply:inventory", {
    admin: false,
    stock: false,
    finance: false,
    purchasing: true,
    products: [product],
  })
  show("suppliers")
  fireEvent.click(screen.getByRole("button", { name: "Nova compra" }))
  fireEvent.change(screen.getByLabelText(/Canal ou fornecedor/), {
    target: { value: "Canal fictício B" },
  })
  fireEvent.change(screen.getByLabelText(/Produto/), { target: { value: "sku1" } })
  fireEvent.change(screen.getByLabelText(/Preço unitário/), { target: { value: "1,23" } })
  fireEvent.click(screen.getByRole("button", { name: "Salvar compra" }))
  await waitFor(() => expect(mock.mutation).toHaveBeenCalledOnce())
  expect(mock.mutation.mock.calls[0][0]).toMatchObject({
    organizationId,
    data: {
      channel: "Canal fictício B",
      method: "unknown",
      items: [{ productId: "sku1", unitCents: 123, quantity: 1 }],
    },
  })
})
it("financeiro confirma a situação e escolhe a fatura antes do lançamento", async () => {
  mock.queries.set("supply:inventory", {
    admin: false,
    stock: false,
    finance: true,
    purchasing: false,
    products: [product],
  })
  mock.orders = [
    {
      ...order,
      method: "unknown",
      confirmed: false,
      lines: [{ ...order.lines[0], unitCents: 1000 }],
    },
  ]
  show("purchases")
  expect(screen.queryByRole("button", { name: "Receber entrega" })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Conferir custo e pagamento" }))
  const method = screen.getByLabelText(/Situação com o fornecedor/)
  expect((method as HTMLSelectElement).value).toBe("paid")
  fireEvent.change(method, { target: { value: "card" } })
  fireEvent.change(screen.getByLabelText(/^Cartão/), { target: { value: "cc" } })
  fireEvent.change(screen.getByLabelText(/Parcelas/), { target: { value: "10" } })
  fireEvent.click(screen.getByRole("button", { name: "Validar custo e encaminhar" }))
  await waitFor(() => expect(mock.mutation).toHaveBeenCalledOnce())
  expect(mock.mutation.mock.calls[0][0]).toMatchObject({
    organizationId,
    method: "card",
    installments: 10,
    cardId: "cc",
    prices: [{ unitCents: 1000 }],
  })
})
