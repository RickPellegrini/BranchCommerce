// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { WorkspaceFinance } from "@/components/workspace/workspace-finance"
import { WorkspaceRevenue } from "@/components/workspace/workspace-revenue"
import type { SaleCost } from "@/components/workspace/sale-cost-panel"
import type { Id } from "@/convex/_generated/dataModel"
import { summarizeSales } from "../mercadolivre/workspace-sales-summary"
import { summarizeCompleted } from "../mercadolivre/completed-sales"
import { summarizeProductCosts } from "../mercadolivre/product-costs"

const session = vi.hoisted(() => ({ costs: [] as SaleCost[], save: vi.fn() }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(location.search) }))
vi.mock("convex/react", () => ({
  useMutation: () => session.save,
  usePaginatedQuery: () => ({ results: [] }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => {
    if (getFunctionName(ref) === "finance:getSaleCosts") return session.costs
    if (getFunctionName(ref) === "finance:getWorkspaceSummary")
      return { reconciliation: null, income: 0, expense: 0, result: 0 }
    return undefined
  },
}))

const month = "2024-03"
const organizationId = "org" as Id<"organizations">
const request = vi.fn()
function setup({ missing = 65, unknown = false, pendingFlex = false, shipped = false } = {}) {
  const count = missing ? 129 : 2
  const orders = Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    pack_id: "200003456789012" + index,
    paid_amount: 90,
    shipping: { id: index + 1 },
    status: "paid",
    currency_id: "BRL",
    total_amount: 100,
    date_created: month + "-05T14:00:00Z",
    order_items: [
      {
        quantity: 1,
        unit_price: 100,
        sale_fee: 5,
        item: {
          id: index < missing ? "MLB" + (100 + (index % 15)) : "MLB999",
          // Multiple variations of a single listing must not inflate the listing count.
          variation_id: index === 0 && missing ? "10" : undefined,
          seller_sku: index < missing ? "SKU-" + (index % 15) : "CUSTEADO",
          title: "Produto " + index,
        },
      },
    ],
  }))
  const sales = summarizeSales(month, orders, true)
  const financial = summarizeCompleted(
    sales,
    new Map(
      orders.map(({ id }) => [
        String(id),
        {
          status: unknown && id === 1 ? null : shipped && id === 2 ? "shipped" : "delivered",
          cost: 8,
          logisticType: (pendingFlex || missing) && id === 1 ? "self_service" : "fulfillment",
        },
      ]),
    ),
  )
  const productCosts = summarizeProductCosts(
    sales,
    financial,
    [
      { itemId: "MLB999", validFrom: month + "-01", unitCost: 30 },
      ...Array.from({ length: 15 }, (_, i) => ({
        itemId: "MLB" + (100 + i),
        validFrom: month + "-26",
        unitCost: 30,
      })),
    ],
    [
      {
        validFrom: month + (missing || pendingFlex ? "-26" : "-01"),
        packaging: 1,
        taxRate: 4,
        flexCost: 12,
      },
      ...(pendingFlex
        ? [{ validFrom: month + "-01", packaging: 1, taxRate: null, flexCost: 12 }]
        : []),
    ],
  )
  const data = {
    ...sales,
    financial,
    productCosts,
    flexCreditsAvailable: true,
    organizationId,
    month,
    fetchedAt: month + "-20T13:00:00Z",
  }
  request.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/ml/workspace-item-images?"))
      return Response.json({ ok: true, data: { organizationId, images: {} } })
    if (!url.startsWith("/api/ml/workspace-sales-summary?")) throw Error("Consulta inesperada")
    return Response.json({ ok: true, data })
  })
}
const revenue = (home: boolean, canConfigure = true) =>
  render(createElement(WorkspaceRevenue, { home, month, organizationId, canConfigure }))
const notice = () => screen.findByRole("region", { name: "Conferência do resultado" })
function dre(url: string) {
  history.replaceState(null, "", url)
  render(
    createElement(WorkspaceFinance, {
      tab: "dre",
      home: false,
      organizationId,
      canConfigure: true,
    }),
  )
  return screen.getByLabelText("Período") as HTMLInputElement
}

beforeEach(() => {
  session.costs = []
  session.save.mockReset()
  vi.stubGlobal("fetch", request.mockReset())
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  history.replaceState(null, "", "/")
  expect(session.save).not.toHaveBeenCalled()
})

it.each([true, false])(
  "mostra lacunas históricas, anúncios distintos e complementos no painel (início=%s)",
  async (home) => {
    setup()
    revenue(home)
    const box = await notice()
    expect(box.textContent).toContain("65 de 129 pedidos entregues sem custo de compra confirmado")
    expect(box.textContent).toContain("15 anúncios")
    expect(box.textContent).toContain("ativos e pausados")
    expect(box.textContent).toContain("data do pedido")
    for (const label of [
      "Embalagens",
      "Logística própria Flex / Turbo",
      "Impostos",
      "Outras despesas / Ads",
    ])
      expect(box.textContent).toContain(label)
    expect(
      within(box).getByRole("link", { name: "Ver anúncios na DRE" }).getAttribute("href"),
    ).toBe("/financeiro?tab=dre&month=2024-03&custos=1")
    expect(within(box).getByRole("link", { name: "Ver custos padrão" }).getAttribute("href")).toBe(
      "/organizacoes?aba=custos",
    )
    expect(screen.queryByText("Resultado apurado")).toBeNull()
  },
)

it("mantém o mês e abre a lista da DRE ao seguir o atalho sem enviar formulário", async () => {
  setup()
  const first = revenue(true)
  const link = within(await notice()).getByRole("link", { name: "Ver anúncios na DRE" })
  const href = link.getAttribute("href")!
  first.unmount()
  expect(dre(href).value).toBe(month)
  const summary = await screen.findByText(/Custos de compra a conferir/)
  expect(summary.closest("details")?.open).toBe(true)
  expect(document.activeElement).toBe(summary)
  const fill = screen.getByRole("button", { name: "Completar custos ausentes" })
  expect(fill.getAttribute("type")).toBe("button")
  expect(fill.closest("form")).toBeNull()
  expect(request.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true)
})

it("abrir a DRE por conta própria mantém a lista recolhida", async () => {
  setup()
  dre("/financeiro?tab=dre&month=" + month)
  const summary = await screen.findByText(/Custos de compra a conferir/)
  expect(summary.closest("details")?.open).toBe(false)
})

it.each(["2024-13", "2099-12", "invalido"])(
  "ignora um mês inválido ou futuro na URL (%s)",
  async (invalid) => {
    setup()
    const input = dre("/financeiro?tab=dre&month=" + invalid + "&custos=1")
    expect(input.value).toBe(input.max)
    expect(request.mock.calls[0][0]).toContain("&month=" + input.max + "&")
    await screen.findByText("Resposta inválida.")
  },
)

it("com os produtos cobertos identifica apenas as despesas adicionais sem inventar resultado", async () => {
  setup({ missing: 0 })
  revenue(true, false)
  const box = await notice()
  expect(box.textContent).toContain("2 de 2 pedidos entregues com custo de compra confirmado")
  expect(box.textContent).toContain("Outras despesas / Ads")
  expect(box.textContent).not.toContain("Embalagens")
  expect(within(box).queryByRole("link", { name: "Ver anúncios na DRE" })).toBeNull()
  expect(screen.queryByText("Resultado apurado")).toBeNull()
})

it("não confunde envio sem confirmação com custo faltante e respeita permissões", async () => {
  setup({ missing: 0, unknown: true })
  revenue(true, false)
  const box = await notice()
  expect(box.textContent).toContain("Falta confirmar o envio de 1 pedido")
  expect(box.textContent).not.toContain("sem custo de compra")
  expect(within(box).queryByRole("link", { name: "Ver custos padrão" })).toBeNull()
})

it("remove o aviso no início quando os dados estão completos", async () => {
  setup({ missing: 0 })
  session.costs = [{ period: month, merchandise: 60, taxes: 8, other: 0 }]
  revenue(true)
  await screen.findByText("Resultado apurado")
  expect(screen.queryByRole("region", { name: "Conferência do resultado" })).toBeNull()
})

it("discrimina o contrato antes do crédito, a simulação tributária e o imposto manual", async () => {
  setup({ missing: 0, pendingFlex: true })
  session.costs = [{ period: month, merchandise: 60, taxes: 6, other: 0 }]
  revenue(false)
  const box = await notice()
  expect(box.closest("details")?.open).toBe(false)
  expect(document.body.textContent).not.toMatch(/crédito flex/i)
  expect(screen.getByText("Resultado parcial").parentElement?.textContent).toContain("94,00")
  expect(screen.getByText("Margem").parentElement?.textContent).toContain("47,0%")
  fireEvent.click(screen.getByText("Frete a confirmar", { selector: "summary" }))
  expect(box.textContent).toContain("frete de 1 envio")
  expect(box.textContent).toContain("transportadora já foi descontado")
  fireEvent.click(screen.getByRole("button", { name: "Custos e fretes" }))
  expect(screen.getByText(/Simulação de imposto/).textContent?.replace(/\s/g, " ")).toContain(
    "R$ 8,00",
  )
  const costs = screen.getByText("Composição dos custos").closest("section")!
  fireEvent.click(within(costs).getByRole("button", { name: "Ver origens" }))
  expect(costs.textContent?.replace(/\s/g, " ")).toContain(
    "Transportadora · repasse a confirmarR$ 12,00",
  )
  expect(costs.textContent?.replace(/\s/g, " ")).toContain("Total mensal informadoR$ 6,00")
  fireEvent.click(within(box).getByRole("button", { name: "Conferir frete" }))
  expect(screen.getByLabelText<HTMLSelectElement>("Situação do envio").value).toBe("flex-credit")
  expect(screen.getByText("1 pedido encontrado")).toBeTruthy()
  expect(screen.getAllByLabelText("Detalhes da venda")).toHaveLength(1)
})

it("separa pagos de entregues no gráfico sem alterar a receita do resultado", async () => {
  setup({ missing: 0, shipped: true })
  revenue(true)
  const chart = within(await screen.findByRole("region", { name: "Vendas do mês" }))
  const result = screen.getByRole("region", { name: "Resultados do mês" })
  expect(chart.getByText(/200,00/)).toBeTruthy()
  expect(chart.getByText("2 pedidos")).toBeTruthy()
  expect(result.textContent).toContain("100,00")
  fireEvent.click(chart.getByRole("button", { name: "Entregues" }))
  expect(chart.getByText(/100,00/)).toBeTruthy()
  expect(chart.getByText("1 pedido")).toBeTruthy()
  fireEvent.click(chart.getByRole("button", { name: "Pagos" }))
  expect(chart.getByText(/200,00/)).toBeTruthy()
  expect(result.textContent).toContain("100,00")
  expect(chart.getByRole("link", { name: "Ver pedidos" }).getAttribute("href")).toBe(
    "/financeiro?month=2024-03",
  )
  expect(request).toHaveBeenCalledTimes(1)
})

it("identifica a prévia Flex e deixa a explicação recolhida no início", async () => {
  setup({ missing: 0, pendingFlex: true })
  session.costs = [{ period: month, merchandise: 60, taxes: 6, other: 0 }]
  revenue(true)
  const box = await notice()
  expect(screen.getByText("Resultado parcial").parentElement?.textContent).toContain("94,00")
  expect(box.closest("details")?.open).toBe(false)
  fireEvent.click(screen.getByText("Frete a confirmar"))
  expect(box.closest("details")?.open).toBe(true)
  expect(screen.getByRole("link", { name: "Ver DRE" }).getAttribute("href")).toBe(
    "/financeiro?tab=dre&month=2024-03",
  )
})

it("localiza o pedido pelo número com # e pelo SKU", async () => {
  setup({ missing: 0 })
  revenue(false)
  const input = await screen.findByLabelText("Buscar vendas")
  fireEvent.change(input, { target: { value: "#1" } })
  expect(screen.getByText("1 pedido encontrado")).toBeTruthy()
  fireEvent.change(input, { target: { value: "custeado" } })
  expect(screen.getAllByLabelText("Detalhes da venda")).toHaveLength(2)
})

it("localiza um pacote e mantém o valor bruto separado do pago pelo comprador", async () => {
  setup({ missing: 0 })
  revenue(false)
  fireEvent.change(await screen.findByLabelText("Buscar vendas"), {
    target: { value: "#2000034567890120" },
  })
  expect(screen.getByText("1 pedido encontrado")).toBeTruthy()
  fireEvent.click(screen.getByLabelText("Detalhes da venda"))
  expect(screen.getByText(/Pedido #1 · Pacote #2000034567890120/)).toBeTruthy()
  expect(screen.getByText(/Valor pago informado pelo ML/).textContent).toContain("90,00")
  expect(screen.getByText("Valor do pedido").parentElement?.textContent).toContain("100,00")
  fireEvent.change(screen.getByLabelText("Situação do envio"), { target: { value: "no-cost" } })
  expect(screen.getByText("0 pedidos encontrados")).toBeTruthy()
})
