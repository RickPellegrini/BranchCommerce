// @vitest-environment jsdom
// Generated test fixtures only. All records belong to a disposable synthetic database.
import { createElement } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Id } from "./_generated/dataModel"
import { SupplyWorkspace } from "../components/workspace/supply-workspace"
import { OpsOverview } from "../components/workspace/ops-workspace"
import { clearBatch, stageBatch, readBatch } from "../components/workspace/stock-batch"
import { FullWorkspace } from "../components/workspace/full-workspace"

const mock = vi.hoisted(() => ({
  mutation: vi.fn(),
  queries: new Map<string, unknown>(),
  orders: [] as unknown[],
}))
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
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
  vi.unstubAllGlobals()
})
it("mostra a foto de cada variação, os anúncios por SKU e mantém um único saldo", () => {
  const request = vi.fn()
  vi.stubGlobal("fetch", request)
  const first = {
    itemId: "MLB10001",
    variationId: "71",
    thumbnail: "https://http2.mlstatic.com/verde.jpg",
    permalink: "https://produto.mercadolivre.com.br/MLB-10001",
  }
  const second = { ...first, variationId: "72", thumbnail: "https://http2.mlstatic.com/roxo.jpg" }
  mock.queries.set("supply:inventory", {
    stock: true,
    admin: false,
    products: [
      { ...product, listings: [{ itemId: "MLB20002", variationId: "" }, first] },
      { ...product, _id: "sku2", sku: "TEST-SKU-B", listings: [second] },
    ],
  })
  const { container } = show("stock")
  const pictures = () =>
    Array.from(container.querySelectorAll("article img"), (el) => el.getAttribute("src"))
  expect(pictures()).toEqual([first.thumbnail, second.thumbnail])
  fireEvent.click(screen.getAllByText("Detalhes")[0])
  expect(screen.getByRole("link", { name: /MLB10001 · Var. 71/ }).getAttribute("href")).toBe(
    first.permalink,
  )
  expect(screen.getAllByText("35")).toHaveLength(2)
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "mlb20002" } })
  expect(pictures()).toEqual([first.thumbnail])
  fireEvent.error(container.querySelector("article img")!)
  expect(pictures()).toEqual([])
  expect(screen.getByText("35")).toBeTruthy()
  expect(request).not.toHaveBeenCalled()
})
it("só busca a miniatura do MLB sem variação e rejeita vínculos com erro ou endereços externos", async () => {
  const official = "https://http2.mlstatic.com/sku.jpg"
  const request = vi.fn(async () =>
    Response.json({ ok: true, data: { organizationId, images: { MLB40004: official } } }),
  )
  vi.stubGlobal("fetch", request)
  mock.queries.set("supply:inventory", {
    stock: true,
    admin: true,
    products: [
      {
        ...product,
        listings: [
          {
            itemId: "MLB10001",
            variationId: "10",
            thumbnail: "https://mlstatic.com.example.com/erro",
            permalink: "https://mercadolivre.com.br.example.com/erro",
          },
        ],
      },
      {
        ...product,
        _id: "sku2",
        listings: [
          { itemId: "MLB20002", variationId: "", issue: "Divergente", thumbnail: official },
        ],
      },
      { ...product, _id: "sku3", thumbnail: "http://http2.mlstatic.com/local.jpg" },
      { ...product, _id: "sku4", listings: [{ itemId: "MLB40004", variationId: "" }] },
    ],
  })
  const { container } = show("stock")
  await waitFor(() => expect(container.querySelectorAll("article img")).toHaveLength(2))
  expect(request).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledWith(
    "/api/ml/workspace-item-images?organizationId=company&ids=MLB40004",
    expect.anything(),
  )
  expect(screen.getByText(/Revisar vínculo/)).toBeTruthy()
  expect(container.querySelector("article a")).toBeNull()
  const cards = container.querySelectorAll("article")
  expect(cards[0].querySelector("img")).toBeNull()
  expect(cards[1].querySelector("img")).toBeNull()
  expect(cards[2].querySelector("img")?.src).toBe("https://http2.mlstatic.com/local.jpg")
  expect(cards[3].querySelector("img")?.src).toBe(official)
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
  fireEvent.click(screen.getByText("Detalhes"))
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

it("mostra saldo livre por canal e compras sem confundir físico, reservas e trânsito", () => {
  const { container } = show("stock")
  const row = container.querySelector("article summary")!
  expect(Array.from(row.querySelectorAll(".sp-units strong"), (el) => el.textContent)).toEqual([
    "35",
    "10",
    "20",
  ])
  const totals = container.querySelector(".sp-stock-totals")!
  expect(Array.from(totals.querySelectorAll("dd:nth-child(2)"), (el) => el.textContent)).toEqual([
    "45 un.",
    "35 un.",
    "10 un.",
    "20 un.",
  ])
  expect(container.querySelector(".sp-valuation summary")?.textContent).toContain("52 un.")
  expect(row.textContent).toContain(product.name)
  expect(row.textContent).toContain(product.sku)
  expect(row.textContent).not.toMatch(/60 dias|Reservado|Histórico|55/)
  expect(row.textContent).toContain("Full livre")
  expect(row.textContent).toContain("A receber")
  expect(screen.getByText("1 produto · 40 un. no depósito")).toBeTruthy()
  expect(screen.queryByRole("link", { name: "Sincronização" })).toBeNull()
  const details = row.closest("details")!
  expect(details.open).toBe(false)
  fireEvent.click(row)
  expect(details.open).toBe(true)
  expect(details.textContent).toContain("Disponível no Full")
  expect(details.textContent).toContain("A receber")
  expect(details.textContent).toContain("Disponível para venda")
  fireEvent.click(row)
  expect(details.open).toBe(false)
})

it("prioriza a foto do anúncio sobre a referência e libera a imagem privada ao sair", async () => {
  const official = "https://http2.mlstatic.com/produto.jpg"
  const request = vi.fn(
    async () => new Response(new Uint8Array([255, 216, 255, 240]), { status: 200 }),
  )
  vi.stubGlobal("fetch", request)
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:produto")
  mock.queries.set("supply:inventory", {
    stock: true,
    admin: true,
    products: [
      {
        ...product,
        photoId: "ref",
        photoReference: true,
        listings: [{ itemId: "MLB40004", variationId: "", thumbnail: official }],
      },
      {
        ...product,
        _id: "sku2",
        sku: "TEST-SKU-B",
        photoId: "local",
        photoReference: true,
        quantity: 0,
        reserved: 0,
      },
    ],
  })
  const { container, unmount } = show("stock")
  expect(screen.getByRole("link", { name: "Sincronização" }).getAttribute("href")).toBe(
    "/estoque?aba=sincronizacao",
  )
  expect(container.querySelector("summary img")?.getAttribute("src")).toBe(official)
  await waitFor(() =>
    expect(screen.getByAltText("Foto de referência").getAttribute("src")).toBe("blob:produto"),
  )
  expect(request).toHaveBeenCalledOnce()
  expect(request).toHaveBeenCalledWith(
    "/api/files?source=operations&organizationId=company&id=local",
    expect.objectContaining({ cache: "no-store", redirect: "error" }),
  )
  expect(container.querySelector(".is-empty strong")?.textContent).toBe("0")
  unmount()
  expect(revoke).toHaveBeenCalledWith("blob:produto")
})

it("separa a meta por vendas da recomendação Full, filtra e abre o histórico sob demanda", () => {
  const a = { ...product, quantity: 14, full: 2, transit: 0, incoming: 0, unitCost: 10 }
  const b = { ...product, _id: "sku2", sku: "EXEMPLO-B", quantity: 0, full: 0, reserved: 0 }
  mock.queries.set("supply:inventory", {
    admin: true,
    finance: true,
    stock: true,
    products: [a, b],
  })
  mock.queries.set("outlook:stock", {
    available: true,
    products: [
      {
        productId: a._id,
        version: a.version,
        full: a.full,
        available: 9,
        transit: 0,
        days: 60,
        units: 15,
        transferQty: 1,
        suggest: 1,
        plan: { buy: 19, coverage: 22, incoming: 0 },
      },
      {
        productId: b._id,
        version: b.version - 1,
        transferQty: 2,
        suggest: 2,
        plan: { buy: 100, coverage: 1 },
      },
    ],
  })
  mock.queries.set("supply:movements", [
    { _id: "mv", at: 1, before: 13, after: 14, reason: "Balanço mensal" },
  ])
  const { container } = show("stock")
  expect(screen.queryByText(/Compra · 100/)).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: /Compras 1/ }))
  expect(container.querySelectorAll(".sp-stock-row")).toHaveLength(1)
  expect(screen.getByText("Compra · 19 un.")).toBeTruthy()
  fireEvent.click(screen.getByText("Por quê?"))
  expect(screen.getByText(/O Mercado Livre sugeriu 1 un/)).toBeTruthy()
  expect(screen.getByText("Meta de 60 dias · 15 ÷ 30 × 60")).toBeTruthy()
  expect(screen.getByText(/190,00 ao custo médio/)).toBeTruthy()
  expect(screen.queryByText(/Balanço mensal/)).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Histórico" }))
  expect(screen.getByText(/Balanço mensal/)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Fechar" }))
  expect(screen.queryByText(/Balanço mensal/)).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Limpar" }))
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "sintetico B EXEMPLO" } })
  expect(container.querySelectorAll(".sp-stock-row")).toHaveLength(1)
  expect(container.querySelector("article summary")?.textContent).toContain("EXEMPLO-B")
  expect(mock.mutation).not.toHaveBeenCalled()
})

it("agrupa a transferência de SKUs do operador sem expor custos nem sugerir envio avulso", () => {
  const b = { ...product, _id: "sku2", sku: "OUTRO", quantity: 2, reserved: 1, transit: 0 }
  mock.queries.set("supply:inventory", {
    stock: true,
    admin: false,
    finance: false,
    products: [{ ...product, transit: 0 }, b],
  })
  mock.queries.set("full:alerts", [
    { productId: product._id, kind: "transfer", suggest: 1, quantity: 1 },
    { productId: b._id, kind: "transfer", suggest: 8, quantity: 1 },
  ])
  const { container } = show("stock")
  expect(screen.getByText(/Faltam 18 un. para juntar 20/)).toBeTruthy()
  fireEvent.click(container.querySelector(".sp-batch summary")!)
  fireEvent.change(screen.getByLabelText(/Meta do lote/), { target: { value: "3" } })
  expect(screen.getByText(/Falta 1 un. para juntar 3/)).toBeTruthy()
  fireEvent.click(screen.getAllByRole("checkbox")[0])
  expect(screen.getByText(/Faltam 2 un. para juntar 3/)).toBeTruthy()
  expect(screen.getByRole("link", { name: /Revisar rascunho · 1 un/ }).getAttribute("href")).toBe(
    "/envios-full?lote=estoque",
  )
  fireEvent.click(screen.getAllByText("Detalhes")[1])
  expect(screen.getByText(/O Mercado Livre sugeriu 8 un/)).toBeTruthy()
  expect(screen.getByText(/limitado ao saldo livre de 1 un/)).toBeTruthy()
  expect(container.textContent).not.toMatch(/R\$|vendas pagas|custo médio|Enviar ao Full/i)
  expect(mock.mutation).not.toHaveBeenCalled()
})

it("só transfere o lote à própria empresa e exige saldos e sugestões atuais no rascunho", () => {
  const item = { productId: "sku1" as Id<"supplyInventory">, quantity: 1 }
  const p = { ...product, ...item, available: 4, transferQty: 1, transit: 0 }
  const dashboard = { products: [p], shipments: [], recent: [] }
  try {
    window.history.replaceState(null, "", "?lote=estoque")
    stageBatch(organizationId, [item])
    expect(readBatch("outra" as Id<"organizations">, [p])).toEqual([])
    expect(readBatch(organizationId, [{ ...p, available: 0 }])).toEqual([])
    expect(readBatch(organizationId, [{ ...p, transferQty: 2 }])).toEqual([])
    expect(readBatch(organizationId, [p])).toEqual([item])
    mock.queries.set("full:dashboard", dashboard)
    const view = render(createElement(FullWorkspace, { organizationId, section: "full" }))
    expect(screen.getByText(/Lote de Estoque · 1 SKU/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Salvar rascunho" }).hasAttribute("disabled")).toBe(
      false,
    )
    mock.queries.set("full:dashboard", { ...dashboard, products: [{ ...p, transferQty: null }] })
    view.rerender(createElement(FullWorkspace, { organizationId, section: "full" }))
    expect(screen.getByRole("button", { name: "Salvar rascunho" }).hasAttribute("disabled")).toBe(
      true,
    )
    expect(screen.getByText(/O saldo ou a sugestão mudou/)).toBeTruthy()
    expect(mock.mutation).not.toHaveBeenCalled()
  } finally {
    window.history.replaceState(null, "", window.location.pathname)
    clearBatch()
  }
})
