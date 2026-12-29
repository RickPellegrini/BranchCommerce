// @vitest-environment jsdom
import { createElement } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Faturador } from "@/components/workspace/fiscal-faturador"
import type { FiscalFinding } from "./faturador"

const organizationId = "empresa-de-teste"
const issuer = "12345678000195"
const orderId = "2000000000000001"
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
  select(orderId)
  fireEvent.click(verify())
  await screen.findByText(result.message)
  expectPost(0, check)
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
    expect(onImport).toHaveBeenCalledExactlyOnceWith(orderId)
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
