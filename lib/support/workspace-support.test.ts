// @vitest-environment jsdom
import { createElement, type AnchorHTMLAttributes } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { WorkspaceSupport } from "@/components/workspace/workspace-support"

vi.mock("next/link", () => ({
  default: ({ href, children, onClick }: AnchorHTMLAttributes<HTMLAnchorElement>) =>
    createElement("a", { href, onClick }, children),
}))
const fetcher = vi.fn(),
  copy = vi.fn()
beforeEach(() => {
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.open = true
    },
    close(this: HTMLDialogElement) {
      this.open = false
    },
  })
  vi.stubGlobal("fetch", fetcher)
  Object.defineProperty(navigator, "clipboard", { value: { writeText: copy }, configurable: true })
})
afterEach(() => {
  cleanup()
  for (const method of ["showModal", "close"])
    Reflect.deleteProperty(HTMLDialogElement.prototype, method)
  Reflect.deleteProperty(navigator, "clipboard")
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
const view = (page = "finance") =>
  createElement(WorkspaceSupport, { allowed: [page], page, tab: "summary" })
const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const open = () => press(/Perguntar ao suporte/)
function ask(question: string) {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: question } })
  press(/Enviar pergunta/)
}
it("responde no dispositivo com a origem, um link, sugestões e o tour da tela", () => {
  const tour = vi.fn()
  window.addEventListener("branch:start-tour", tour, { once: true })
  render(view())
  expect(screen.queryByRole("dialog")).toBeNull()
  open()
  screen.getByRole("dialog", { name: "Ajuda da Branch" })
  press(/pagas e entregues/)
  screen.getByText(/dia de criação do pedido/)
  ask("de onde vêm as taxas do ML?")
  screen.getByText(/tarifa unitária/)
  expect(screen.getAllByRole("link").at(-1)?.getAttribute("href")).toContain("/financeiro")
  expect(screen.getAllByText("De onde vem")).toHaveLength(2)
  expect(document.activeElement).toBe(screen.getByRole("textbox"))
  press(/Limpar conversa/)
  expect(screen.queryByText(/tarifa unitária/)).toBeNull()
  press(/Ver tour desta tela/)
  expect(tour.mock.calls[0][0].detail.page).toBe("finance")
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(fetcher).not.toHaveBeenCalled()
})
it("oferece cópia manual quando não sabe e descarta o histórico ao trocar o acesso", async () => {
  const renderView = render(view())
  open()
  const question = "torneiras externas <b>texto</b>"
  ask(question)
  screen.getByText(question)
  expect(copy).not.toHaveBeenCalled()
  press(/Copiar dúvida/)
  await screen.findByText("Copiada")
  expect(copy).toHaveBeenCalledWith(question)
  ask("DRE")
  screen.getByText(/DRE gerencial/)
  press(/Fechar suporte/)
  open()
  screen.getByText(question)
  renderView.rerender(view("stock"))
  expect(screen.queryByRole("dialog")).toBeNull()
  open()
  expect(screen.queryByText(question)).toBeNull()
  ask("DRE")
  screen.getByText(/Não encontrei/)
  expect(screen.queryByRole("link")).toBeNull()
  expect(fetcher).not.toHaveBeenCalled()
})
