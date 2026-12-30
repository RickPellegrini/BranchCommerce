// @vitest-environment jsdom
import { getFunctionName, type FunctionReference } from "convex/server"
import { createElement } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { FiscalWorkspace } from "@/components/workspace/fiscal-workspace"
import type { FiscalPreview, FiscalRow, FiscalSummary } from "./types"
import { xmlPreviewTotals } from "./xml-preview"

const state = vi.hoisted(() => ({
  rows: [] as FiscalRow[],
  summary: {} as FiscalSummary,
  sync: null as unknown,
  refresh: vi.fn(),
  upload: vi.fn(),
}))
vi.mock("convex/react", () => ({
  useQuery: (query: FunctionReference<"query">) =>
    getFunctionName(query) === "fiscalSync:status"
      ? state.sync
      : getFunctionName(query) === "fiscal:orderHistory"
        ? { rows: state.rows, more: false }
        : state.summary,
  useMutation: () => state.refresh,
  usePaginatedQuery: () => ({ results: state.rows, status: "Exhausted" }),
  useAction: () => state.upload,
}))
const organizationId = "empresa-teste" as Id<"organizations">
const issuer = "01234567000189"
const row: FiscalRow = {
  _id: "nota-teste" as Id<"fiscalInvoices">,
  number: "47",
  series: "2",
  date: "2026-02-18",
  software: "Emissor teste",
  amountCents: 10123,
  items: [{ sku: "AB-1", name: "Lâmpada", qty: "2.0000" }],
  reference: "1234567891234567",
}
const preview: FiscalPreview = {
  issuer,
  digest: "digest-teste",
  confirmed: false,
  newInvoices: 1,
  newCancellations: 0,
  duplicates: 0,
  activeDeltaCents: 10123,
  rows: [
    {
      number: "47",
      series: "2",
      date: "2026-02-18",
      amountCents: 10123,
      kind: "invoice",
      duplicate: false,
    },
  ],
}
function open(canImport = true) {
  return render(createElement(FiscalWorkspace, { organizationId, canImport }))
}
function selectFile() {
  fireEvent.click(screen.getByRole("button", { name: "Importar XML" }))
  const bytes = new Uint8Array([1, 2, 3]).buffer
  const file = new File([bytes], "exemplo.zip")
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes })
  fireEvent.change(screen.getByLabelText("Arquivo de NF-e"), { target: { files: [file] } })
  return bytes
}
beforeEach(() => {
  state.sync = null
  state.refresh.mockReset()
  state.rows = [
    row,
    {
      ...row,
      _id: "outra-nota" as Id<"fiscalInvoices">,
      number: "48",
      reference: "1234567891234568",
      canceledAt: "2026-02-19",
    },
  ]
  state.summary = { activeCents: 10123, active: 1, canceled: 1, total: 2, matched: 0 }
  state.upload
    .mockReset()
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({ ...preview, confirmed: true })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it("exige prévia e o CNPJ correto antes de confirmar o mesmo arquivo", async () => {
  open()
  const bytes = selectFile()
  const save = await screen.findByRole("button", { name: "Confirmar importação" })
  expect(state.upload.mock.calls).toEqual([[{ organizationId, bytes }]])
  const input = screen.getByLabelText(/Digite o CNPJ/)
  fireEvent.change(input, { target: { value: "01.234.567/0001-80" } })
  expect(save.hasAttribute("disabled")).toBe(true)
  fireEvent.change(input, { target: { value: "01.234.567/0001-89" } })
  fireEvent.click(save)
  expect(await screen.findByText(/Importação concluída/)).toBeTruthy()
  expect(state.upload.mock.calls[1]).toEqual([
    { organizationId, bytes, confirmDigest: preview.digest, confirmIssuer: issuer },
  ])
})

it("descarta a prévia ao trocar de empresa e protege o acesso somente leitura", async () => {
  const view = open()
  selectFile()
  await screen.findByText("Prévia da importação")
  view.rerender(
    createElement(FiscalWorkspace, {
      organizationId: "nova-empresa" as Id<"organizations">,
      canImport: false,
    }),
  )
  expect(screen.queryByText("Prévia da importação")).toBeNull()
  expect(screen.queryByText("Importar XML")).toBeNull()
  fireEvent.click(screen.getByText("Nº 47"))
  expect(screen.queryByText("Conferir no Mercado Livre")).toBeNull()
  expect(state.upload).toHaveBeenCalledTimes(1)
})

it("filtra sem acentos e oferece o arquivo de cancelamento só na nota cancelada", () => {
  open()
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "lampada" } })
  fireEvent.change(screen.getByLabelText("Situação das notas"), { target: { value: "canceled" } })
  expect(screen.queryByText("Nº 47")).toBeNull()
  fireEvent.click(screen.getByText("Nº 48"))
  expect(screen.getByText("XML do cancelamento").getAttribute("href")).toBe(
    "/api/fiscal/xml?organizationId=empresa-teste&invoiceId=outra-nota&kind=cancel",
  )
  expect(screen.queryByText("Conferir no Mercado Livre")).toBeNull()
})

it("pede o número da venda quando a nota não tem referência", async () => {
  state.rows = [{ ...row, reference: "" }]
  const send = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(async () =>
    Response.json({ matched: false, message: "Confira a chave da nota." }),
  )
  vi.stubGlobal("fetch", send)
  open()
  fireEvent.click(screen.getByText("Nº 47"))
  const button = screen.getByText("Conferir no Mercado Livre")
  expect(button.hasAttribute("disabled")).toBe(true)
  fireEvent.change(screen.getByLabelText("Pedido do Mercado Livre"), {
    target: { value: row.reference },
  })
  fireEvent.click(button)
  expect(await screen.findByText("Confira a chave da nota.")).toBeTruthy()
  expect(JSON.parse(String(send.mock.calls[0][1].body))).toEqual({
    organizationId,
    invoiceId: row._id,
    lookupId: row.reference,
  })
})

it("só consulta a venda ao pedir e preserva a referência completa", async () => {
  const fetch = vi.fn(async () =>
    Response.json({ matched: false, message: "Pedido não localizado." }),
  )
  vi.stubGlobal("fetch", fetch)
  open()
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: row.reference } })
  fireEvent.click(screen.getByText("Nº 47"))
  expect(screen.getByText(row.reference)).toBeTruthy()
  expect(screen.getAllByText("2 un.")).toHaveLength(2)
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText("Conferir no Mercado Livre"))
  expect(await screen.findByText("Pedido não localizado.")).toBeTruthy()
  expect(fetch).toHaveBeenCalledWith(
    "/api/fiscal/consulta",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ organizationId, invoiceId: row._id }),
    }),
  )
})

it("evita confirmar outra vez um lote que já consta no histórico", async () => {
  state.summary.issuer = issuer
  state.upload.mockReset().mockResolvedValueOnce({
    ...preview,
    newInvoices: 0,
    duplicates: 1,
    activeDeltaCents: 0,
    rows: [{ ...preview.rows[0], duplicate: true }],
  })
  open()
  selectFile()
  expect(await screen.findByText(/já contém todos os documentos/)).toBeTruthy()
  expect(screen.queryByText("Confirmar importação")).toBeNull()
  expect(state.upload).toHaveBeenCalledTimes(1)
})

it("exporta o mês escolhido, inclusive para o financeiro, e libera o arquivo temporário", async () => {
  vi.useFakeTimers()
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
  const create = vi.fn(() => "blob:teste")
  const revoke = vi.fn()
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = create
      static revokeObjectURL = revoke
    },
  )
  const fetch = vi.fn(
    async () =>
      new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "application/zip" } }),
  )
  vi.stubGlobal("fetch", fetch)
  open(false)
  fireEvent.click(screen.getByText("Exportar mês"))
  fireEvent.change(screen.getByLabelText("Mês para exportar"), { target: { value: "2026-02" } })
  await act(async () => {
    fireEvent.click(screen.getByText("Baixar ZIP"))
  })
  expect(fetch).toHaveBeenCalledWith(
    "/api/fiscal/exportar?organizationId=empresa-teste&month=2026-02",
    expect.objectContaining({ cache: "no-store", redirect: "error" }),
  )
  expect(download).toHaveBeenCalledOnce()
  expect(download.mock.instances[0]).toMatchObject({ download: "notas-fiscais-2026-02.zip" })
  vi.advanceTimersByTime(1000)
  expect(revoke).toHaveBeenCalledWith("blob:teste")
})

it("exibe a mensagem de falha sem baixar um JSON como ZIP", async () => {
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ message: "Nenhum XML nesse mês." }, { status: 404 })),
  )
  open()
  fireEvent.click(screen.getByText("Exportar mês"))
  fireEvent.click(screen.getByText("Baixar ZIP"))
  expect(await screen.findByText("Nenhum XML nesse mês.")).toBeTruthy()
  expect(download).not.toHaveBeenCalled()
})

it("busca o XML do ML pelo pedido completo e só importa após aprovação da prévia", async () => {
  state.summary.issuer = issuer
  const raw = new Uint8Array([7, 8, 9])
  const fetch = vi.fn(
    async () => new Response(raw, { headers: { "Content-Type": "application/octet-stream" } }),
  )
  vi.stubGlobal("fetch", fetch)
  open()
  fireEvent.click(screen.getByText("Importar XML"))
  fireEvent.click(screen.getByText("Buscar no Mercado Livre"))
  fireEvent.change(screen.getByLabelText("Número do pedido do Mercado Livre"), {
    target: { value: "987654321123456789" },
  })
  fireEvent.click(screen.getByText("Ver prévia"))
  expect(await screen.findByText("Prévia da importação")).toBeTruthy()
  expect(fetch).toHaveBeenCalledWith(
    "/api/fiscal/buscar",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ organizationId, orderId: "987654321123456789" }),
    }),
  )
  expect(screen.getByText("987654321123456789")).toBeTruthy()
  expect(state.upload.mock.calls).toEqual([[{ organizationId, bytes: raw.buffer }]])
  fireEvent.click(screen.getByText("Confirmar importação"))
  expect(await screen.findByText(/Importação concluída/)).toBeTruthy()
  expect(state.upload.mock.calls[1]).toEqual([
    { organizationId, bytes: raw.buffer, confirmDigest: preview.digest, confirmIssuer: issuer },
  ])
})

it("não encaminha erro da consulta do ML para a importação", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ message: "Sem documento nesta venda." }, { status: 404 })),
  )
  open()
  fireEvent.click(screen.getByText("Importar XML"))
  fireEvent.click(screen.getByText("Buscar no Mercado Livre"))
  fireEvent.change(screen.getByLabelText("Número do pedido do Mercado Livre"), {
    target: { value: "987654321123456789" },
  })
  fireEvent.click(screen.getByText("Ver prévia"))
  expect(await screen.findByText("Sem documento nesta venda.")).toBeTruthy()
  expect(state.upload).not.toHaveBeenCalled()
  expect(screen.queryByText("Confirmar importação")).toBeNull()
})

function sampleXML(desc = "<vDesc>10.00</vDesc>") {
  return `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe>
    <ide><serie>002</serie><nNF>47</nNF></ide><emit><CNPJ>${issuer}</CNPJ></emit>
    <dest><xNome>Nome reservado</xNome></dest>
    <det><prod><vDesc>4.00</vDesc></prod></det>
    <total><ICMSTot><vProd>110.23</vProd>${desc}<vFrete>1.00</vFrete><vNF>101.23</vNF></ICMSTot></total>
    </infNFe></NFe></nfeProc>`
}

it("compara o pedido com os totais do XML antes de salvar, sem expor o comprador", async () => {
  state.summary.issuer = issuer
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        state: "invoice",
        orderId: row.reference,
        amountCents: 11123,
        message: "Autorizada",
      }),
    )
    .mockResolvedValueOnce(
      new Response(sampleXML(), { headers: { "Content-Type": "application/octet-stream" } }),
    )
  vi.stubGlobal("fetch", fetch)
  open()
  fireEvent.change(screen.getByLabelText("Pedido para conferir"), {
    target: { value: row.reference },
  })
  fireEvent.click(screen.getByText("Conferir pedido"))
  fireEvent.click(await screen.findByText("Buscar XML"))
  const summary = await screen.findByRole("region", { name: "Valores do XML" })
  const text = summary.textContent.replaceAll("\u00a0", " ")
  expect(text).toContain("Pedido no Mercado LivreR$ 111,23")
  expect(text).toContain("ProdutosR$ 110,23")
  expect(text).toContain("DescontoR$ 10,00")
  expect(text).toContain("Frete na notaR$ 1,00")
  expect(text).toContain("Total da NF-eR$ 101,23")
  expect(text).toContain("R$ 10,00 a menos")
  expect(text).not.toMatch(/Nome reservado|Outros ajustes|cupom/i)
  expect(state.upload).toHaveBeenCalledTimes(1)
  expect(fetch).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByText("Descartar prévia"))
  expect(screen.queryByRole("region", { name: "Valores do XML" })).toBeNull()
  expect(state.upload).toHaveBeenCalledTimes(1)
})

it.each([
  sampleXML(""),
  sampleXML("<vDesc>1.001</vDesc>"),
  sampleXML("<vDesc>1.00</vDesc><vDesc>2.00</vDesc>"),
  sampleXML().replace("101.23", "100.00"),
  sampleXML().replace(issuer, "12345678000195"),
  sampleXML().replace(">47<", ">48<"),
  "<!DOCTYPE nfeProc>" + sampleXML(),
])("omite a composição incompleta ou incompatível com a prévia validada", (xml) => {
  expect(xmlPreviewTotals(new TextEncoder().encode(xml).buffer, preview)).toBeUndefined()
})

it("separa o total de outros ajustes sem presumir que a diferença seja desconto", () => {
  const xml = sampleXML("<vDesc>15.00</vDesc>")
  expect(xmlPreviewTotals(new TextEncoder().encode(xml).buffer, preview)).toEqual({
    products: 11023,
    discount: 1500,
    freight: 100,
    total: 10123,
    remaining: 500,
  })
})

it("distingue vendas vinculadas, fila e casos em revisão, sem disparar emissão", async () => {
  state.sync = {
    enabled: true,
    report: {
      running: false,
      history: true,
      counts: { queued: 4, linked: 2, pending: 1, retry: 1, review: 1, canceled: 0 },
    },
    issues: [{ orderId: "2000000000000000", state: "review", reason: "pack_order_count" }],
  }
  state.refresh.mockResolvedValue(false)
  open()
  expect(screen.getByText("Buscando histórico")).toBeTruthy()
  expect(screen.getByText(/vendas vinculadas/).textContent).toMatch(/2 vendas vinculadas/)
  fireEvent.click(screen.getByText("Ver pedidos pendentes"))
  expect(screen.getByText("#2000000000000000")).toBeTruthy()
  expect(screen.getByText(/O pacote não identifica uma venda única/)).toBeTruthy()
  expect(screen.getByRole("button", { name: "Rever pendências" })).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Atualizar agora" }))
  expect(await screen.findByText(/Já existe uma consulta/)).toBeTruthy()
  expect(state.refresh).toHaveBeenCalledWith({ organizationId })
  expect(state.upload).not.toHaveBeenCalled()
})
it("não exibe a fila ou a sincronização para o leitor", () => {
  state.sync = { enabled: true, report: null, issues: [] }
  open(false)
  expect(screen.queryByText("Notas do Full")).toBeNull()
})

it("abre a divergência do pedido, compara os totais e lista possíveis duplicidades sem escrever", () => {
  state.sync = {
    enabled: true,
    report: { counts: { queued: 0, linked: 0, pending: 0, retry: 0, review: 1, canceled: 0 } },
    issues: [
      {
        orderId: row.reference,
        state: "review",
        reason: "invoice_difference",
        difference: {
          number: "47",
          series: "2",
          orderCents: 10223,
          invoiceCents: 10123,
          orderUnits: 1,
          invoiceUnits: 2,
          codes: true,
        },
      },
    ],
  }
  state.rows = [
    row,
    { ...row, number: "48", _id: "outra" as Id<"fiscalInvoices">, orderId: row.reference },
  ]
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  open()
  fireEvent.click(screen.getByText("Ver pedidos pendentes"))
  expect(screen.getByText(/1,00 a menos na nota/)).toBeTruthy()
  expect(screen.getByText(/Pedido com 1 un./)).toBeTruthy()
  fireEvent.click(screen.getByText("Ver histórico"))
  expect(screen.getByRole("region", { name: "Histórico do pedido" }).textContent).toContain(
    "Possível duplicidade",
  )
  fireEvent.click(screen.getByText("Fechar consulta"))
  expect(screen.queryByRole("region", { name: "Histórico do pedido" })).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
  expect(state.upload).not.toHaveBeenCalled()
  expect(state.refresh).not.toHaveBeenCalled()
})
