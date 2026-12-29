// @vitest-environment jsdom
import { createElement } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Faturador } from "@/components/workspace/fiscal-faturador"
import type { FiscalFinding } from "./faturador"

const organizationId = "empresa-de-teste"
const issuer = "12345678000195"
const orderId = "2000000000000001"
const packId = "2000000000000002222"
const sample = {
  orderId,
  title: "Mesa de testes",
  amountCents: 12101,
  date: "2026-01-25T12:34:00.000Z",
}
const check = { organizationId, orderId, action: "check" }
const send = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
const onImport = vi.fn()
const order = () => screen.getByLabelText("Pedido para conferir") as HTMLInputElement
const verify = () => screen.getByRole("button", { name: "Conferir pedido" })
const emit = () => screen.queryByRole("button", { name: "Emitir NF-e" })
const getXml = () => screen.queryByRole("button", { name: "Buscar XML" })
const select = (value: string) => fireEvent.change(order(), { target: { value } })

function open(registered = true) {
  return render(
    createElement(Faturador, { organizationId, issuer: registered ? issuer : undefined, onImport }),
  )
}
function expectPost(index: number, body: object) {
  const [url, init] = send.mock.calls[index]
  expect(url).toBe("/api/fiscal/faturador")
  expect(init?.method).toBe("POST")
  expect(JSON.parse(String(init?.body))).toEqual(body)
}
function ready() {
  return {
    state: "ready",
    message: "Venda pronta para análise.",
    orderId,
    amountCents: sample.amountCents,
    logistics: "Flex",
    ticket: Date.now() + "." + "a".repeat(64),
  } satisfies FiscalFinding
}
async function consult(result: FiscalFinding, registered = true) {
  send.mockResolvedValueOnce(Response.json(result))
  open(registered)
  select(result.orderId)
  fireEvent.click(verify())
  await screen.findByText(result.message)
  expectPost(0, { ...check, orderId: result.orderId })
}
beforeEach(() => {
  send.mockReset()
  onImport.mockReset()
  vi.stubGlobal("fetch", send)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("carrega apenas as vendas da empresa selecionada e deixa o usuário escolher qual conferir", async () => {
  send.mockResolvedValueOnce(Response.json({ sales: [sample] }))
  open()
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Vendas recentes" }))
  fireEvent.click(await screen.findByRole("button", { name: /Mesa de testes/ }))
  expect(order().value).toBe(orderId)
  expect(send).toHaveBeenCalledTimes(1)
  const [url, init] = send.mock.calls[0]
  expect(url).toBe("/api/fiscal/vendas?organizationId=" + organizationId)
  expect(init?.method ?? "GET").toBe("GET")
  expect(emit()).toBeNull()
  expect(onImport).not.toHaveBeenCalled()
})

it("identifica o pedido e o pacote, com data em São Paulo e o valor da venda", async () => {
  await consult({ ...ready(), packId, saleDate: "2026-01-25T01:34:00.000Z" })
  expect(order().placeholder).toBe("Número do pedido ou pacote")
  expect(screen.getByText("Pedido " + orderId + " · Pacote " + packId)).toBeTruthy()
  expect(
    screen.getByText("Data do pedido 24/01/2026 · Flex · Valor da venda R$ 121,01"),
  ).toBeTruthy()
  expect(screen.getByRole("checkbox")).toBeTruthy()
  expect(emit()?.hasAttribute("disabled")).toBe(true)
})

it("mantém o número de pacote informado ao buscar o XML de seu único pedido", async () => {
  await consult({
    ...ready(),
    state: "invoice",
    orderId: packId,
    resolvedOrderId: orderId,
    packId,
    saleDate: "2026-01-25",
  })
  expect(screen.getByText("Pedido " + orderId + " · Pacote " + packId)).toBeTruthy()
  expect(screen.getByText(/Data do pedido 25\/01\/2026/)).toBeTruthy()
  expect(emit()).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Buscar XML" }))
  expect(onImport).toHaveBeenCalledExactlyOnceWith(packId, sample.amountCents)
  expect(send).toHaveBeenCalledTimes(1)
})

it("bloqueia a emissão por pacote mesmo com um pedido identificado e uma autorização válida", async () => {
  send.mockResolvedValueOnce(
    Response.json({ ...ready(), orderId: packId, resolvedOrderId: orderId }),
  )
  open()
  select(packId)
  fireEvent.click(verify())
  await screen.findByText("Consulta por pacote")
  expectPost(0, { ...check, orderId: packId })
  expect(screen.getByText("Pedido " + orderId + " · Pacote " + packId)).toBeTruthy()
  expect(screen.getByText(/Para solicitar a emissão, consulte pelo número do pedido/)).toBeTruthy()
  expect(screen.queryByText("Confirmar emissão")).toBeNull()
  expect(screen.queryByRole("checkbox")).toBeNull()
  expect(emit()).toBeNull()
  expect(send).toHaveBeenCalledTimes(1)
})

it("usa uma referência neutra quando o servidor não confirma uma venda única", async () => {
  await consult({ state: "review", orderId: packId, message: "Confira os pedidos do pacote." })
  expect(screen.getByText("Referência " + packId)).toBeTruthy()
  expect(getXml()).toBeNull()
  expect(emit()).toBeNull()
})

it("não confunde o número de um pacote sem pedido único com o número de pedido", async () => {
  await consult({ ...ready(), state: "review", orderId: packId, packId, saleDate: "inválida" })
  expect(screen.getByText("Pacote " + packId)).toBeTruthy()
  expect(screen.queryByText(new RegExp("Pedido " + packId))).toBeNull()
  expect(screen.queryByText(/Data do pedido/)).toBeNull()
  expect(emit()).toBeNull()
})

it.each(["full", "external", "review", "uncertain"] as const)(
  "não permite emitir ou buscar XML sem confirmação do Faturador (%s)",
  async (state) => {
    await consult({ ...ready(), state })
    expect(emit()).toBeNull()
    expect(getXml()).toBeNull()
    expect(screen.queryByRole("checkbox")).toBeNull()
    expect(send).toHaveBeenCalledTimes(1)
  },
)

it.each(["invoice", "confirmed"] as const)(
  "oferece buscar o XML da venda já faturada sem emitir outra (%s)",
  async (state) => {
    await consult({ ...ready(), state })
    expect(emit()).toBeNull()
    expect(onImport).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Buscar XML" }))
    expect(onImport).toHaveBeenCalledExactlyOnceWith(orderId, sample.amountCents)
    expect(send).toHaveBeenCalledTimes(1)
  },
)

it("impede confirmar a emissão sem comprovante de conferência", async () => {
  await consult({ ...ready(), ticket: undefined })
  expect(emit()).toBeNull()
  expect(screen.queryByRole("checkbox")).toBeNull()
})

it("não oferece emissão enquanto não houver emitente vinculado", async () => {
  await consult(ready(), false)
  expect(emit()).toBeNull()
  expect(screen.queryByRole("checkbox")).toBeNull()
})

it("invalida a confirmação ao alterar o número do pedido, inclusive se voltar ao primeiro", async () => {
  await consult(ready())
  fireEvent.click(screen.getByRole("checkbox"))
  select("2000000000000002")
  expect(emit()).toBeNull()
  select(orderId)
  expect(emit()).toBeNull()
  expect(send).toHaveBeenCalledTimes(1)
})

it("só envia uma emissão depois da confirmação, mesmo com clique duplo", async () => {
  const result = ready()
  await consult(result)
  let complete!: (response: Response) => void
  send.mockReturnValueOnce(
    new Promise((resolve) => {
      complete = resolve
    }),
  )
  const submit = screen.getByRole("button", { name: "Emitir NF-e" })
  const confirm = screen.getByRole("checkbox") as HTMLInputElement
  expect(confirm.checked).toBe(false)
  expect(submit.hasAttribute("disabled")).toBe(true)
  fireEvent.click(submit)
  expect(send).toHaveBeenCalledTimes(1)
  fireEvent.click(confirm)
  expect(submit.hasAttribute("disabled")).toBe(false)
  fireEvent.click(submit)
  fireEvent.click(submit)
  expect(send).toHaveBeenCalledTimes(2)
  expectPost(1, { organizationId, orderId, action: "issue", ticket: result.ticket, confirm: true })
  await act(async () =>
    complete(Response.json({ state: "confirmed", orderId, message: "Emissão confirmada." })),
  )
  expect(await screen.findByRole("button", { name: "Buscar XML" })).toBeTruthy()
  expect(emit()).toBeNull()
  expect(onImport).not.toHaveBeenCalled()
  expect(send).toHaveBeenCalledTimes(2)
})

it("quando a conexão falha depois do envio, só permite nova consulta e não repete a emissão", async () => {
  await consult(ready())
  send.mockRejectedValueOnce(new Error("detalhe interno"))
  fireEvent.click(screen.getByRole("checkbox"))
  fireEvent.click(screen.getByRole("button", { name: "Emitir NF-e" }))
  await waitFor(() => expect(emit()).toBeNull())
  expect(screen.queryByText(/detalhe interno/)).toBeNull()
  expect(send).toHaveBeenCalledTimes(2)
  send.mockResolvedValueOnce(
    Response.json({ state: "invoice", orderId, message: "Nota localizada." }),
  )
  await waitFor(() => expect(verify().hasAttribute("disabled")).toBe(false))
  fireEvent.click(verify())
  expect(await screen.findByRole("button", { name: "Buscar XML" })).toBeTruthy()
  expectPost(2, check)
  expect(send).toHaveBeenCalledTimes(3)
})

it("descarta a resposta de um pedido diferente do selecionado", async () => {
  send.mockResolvedValueOnce(Response.json({ ...ready(), orderId: "2000000000000002" }))
  open()
  select(orderId)
  await act(async () => {
    fireEvent.click(verify())
  })
  expectPost(0, check)
  expect(emit()).toBeNull()
  expect(screen.queryByRole("checkbox")).toBeNull()
  expect(onImport).not.toHaveBeenCalled()
})

it.each(["Full", "Outra modalidade", undefined])(
  "oculta a emissão quando a modalidade não é elegível (%s)",
  async (logistics) => {
    await consult({ ...ready(), logistics })
    expect(emit()).toBeNull()
    expect(screen.queryByRole("checkbox")).toBeNull()
  },
)

it("mostra quantidades e variações da venda junto com a confirmação do pedido", async () => {
  await consult({
    ...ready(),
    logistics: "Coleta",
    items: [
      { itemId: "MLB1111", variationId: "233", title: "Mesa", quantity: 2 },
      { itemId: "MLB2211", variationId: "", title: "Cadeira", quantity: 4 },
    ],
  })
  expect(screen.getByText("2 × Mesa")).toBeTruthy()
  expect(screen.getByText(/MLB1111 · Variação 233/)).toBeTruthy()
  expect(screen.getByText("4 × Cadeira")).toBeTruthy()
  expect(screen.getByRole("checkbox", { name: new RegExp("pedido " + orderId) })).toBeTruthy()
  expect(send).toHaveBeenCalledTimes(1)
})

it("oculta a emissão após expirar a conferência sem enviar outro pedido", async () => {
  send.mockResolvedValueOnce(
    Response.json({ ...ready(), ticket: Date.now() - 300001 + "." + "b".repeat(64) }),
  )
  open()
  select(orderId)
  fireEvent.click(verify())
  await screen.findByText("Conferência expirada")
  expect(emit()).toBeNull()
  expect(screen.queryByRole("checkbox")).toBeNull()
  expect(send).toHaveBeenCalledTimes(1)
})
