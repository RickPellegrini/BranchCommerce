// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  AccountOrdersClient,
  CartPageClient,
  CheckoutPageClient,
  OrderStatusClient,
} from "@/components/store/storefront"
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ isLoaded: true, user: null }) }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: false }),
  useQuery: vi.fn(),
}))
const request = vi.fn()
const cart = {
  items: [
    {
      _id: "item",
      storeProductId: "p1",
      quantity: 1,
      unitPriceSnapshot: 25,
      lineTotal: 25,
      product: { title: "Caneca", availableQuantity: 4 },
    },
  ],
  itemCount: 1,
  subtotal: 25,
}
const empty = { items: [], itemCount: 0, subtotal: 0 }
beforeEach(() => vi.stubGlobal("fetch", request))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})
it.each([CartPageClient, CheckoutPageClient])(
  "distingue falha de leitura de carrinho vazio e permite recarregar",
  async (Page) => {
    request
      .mockResolvedValueOnce(Response.json({ error: "falhou" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json(empty))
    render(createElement(Page))
    expect((await screen.findByRole("alert")).textContent).toContain("carregar")
    expect(screen.queryByText(/está vazio/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Atualizar carrinho" }))
    expect((await screen.findByRole("link", { name: "Ver produtos" })).getAttribute("href")).toBe(
      "/loja",
    )
    expect(screen.queryByText("Pagar com Mercado Pago")).toBeNull()
    expect(request).toHaveBeenCalledTimes(2)
  },
)
it.each([
  ["Aumentar", "PATCH"],
  ["Remover", "DELETE"],
])(
  "mantém o último carrinho após erro ao %s e reconcilia antes do checkout",
  async (action, method) => {
    request
      .mockResolvedValueOnce(Response.json(cart))
      .mockResolvedValueOnce(new Response("erro", { status: 500 }))
      .mockResolvedValueOnce(Response.json(cart))
    render(createElement(CartPageClient))
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(action) }))
    expect((await screen.findByRole("alert")).textContent).toContain("confirmar")
    expect(request.mock.calls[1][1].method).toBe(method)
    expect(screen.getByText("Caneca")).toBeTruthy()
    expect(screen.queryByRole("link", { name: "Finalizar compra" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Atualizar carrinho" }))
    expect(
      (await screen.findByRole("link", { name: "Finalizar compra" })).getAttribute("href"),
    ).toBe("/loja/checkout")
  },
)
it("pede revisão quando o estoque não atende ao pedido", async () => {
  request.mockResolvedValueOnce(
    Response.json({ ...cart, items: [{ ...cart.items[0], product: null }] }),
  )
  render(createElement(CheckoutPageClient))
  expect(
    (await screen.findByRole("link", { name: "Revise o carrinho" })).getAttribute("href"),
  ).toBe("/loja/carrinho")
  expect(screen.queryByText("Pagar com Mercado Pago")).toBeNull()
})
it("devolve o cliente à conta ou ao pedido após login", async () => {
  render(createElement(AccountOrdersClient))
  expect(screen.getByRole("link", { name: "Entrar" }).getAttribute("href")).toBe(
    "/sign-in?redirect_url=%2Floja%2Fminha-conta",
  )
  cleanup()
  request.mockResolvedValueOnce(new Response(null, { status: 404 }))
  render(createElement(OrderStatusClient, { orderNumber: "ABC-123" }))
  const link = await screen.findByRole("link", { name: "Entrar" })
  expect(link.getAttribute("href")).toBe("/sign-in?redirect_url=%2Floja%2Fpedido%2FABC-123")
})
