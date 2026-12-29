// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { StoreAdminPage } from "@/components/store/storefront"

const session = vi.hoisted(() => ({
  authenticated: true,
  query: vi.fn(),
  save: vi.fn(async () => "loja-b"),
}))
vi.mock("@clerk/nextjs", () => ({
  useUser: () => ({ isLoaded: true, user: { id: "admin" } }),
}))
vi.mock("@/convex/_generated/api", () => ({
  api: {
    storeCatalog: {
      listAdminProducts: "products",
      upsertStoreProduct: "save",
      replaceProductImages: "images",
    },
    storeOrders: { listAdminOrders: "orders" },
  },
}))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({
    isAuthenticated: session.authenticated,
    isLoading: !session.authenticated,
  }),
  useQuery: (key: string, args: unknown) => {
    session.query(key, args)
    if (args === "skip") return undefined
    return key === "products" ? products : []
  },
  useMutation: (key: string) => (key === "save" ? session.save : vi.fn()),
}))

const products = [
  {
    stockProduct: { _id: "a", name: "Caneca", quantity: 2 },
    storeProduct: {
      _id: "loja-a",
      title: "Caneca azul",
      price: 39.95,
      featured: true,
      status: "published",
    },
    images: [],
  },
  {
    stockProduct: { _id: "b", name: "Garrafa", quantity: 5 },
    storeProduct: {
      _id: "loja-b",
      title: "Garrafa verde",
      price: 57.32,
      featured: false,
      status: "draft",
    },
    images: [],
  },
]

afterEach(() => {
  cleanup()
  session.authenticated = true
  vi.clearAllMocks()
})

it("aguarda a autenticação do Convex para consultar os produtos e pedidos da loja", () => {
  session.authenticated = false
  const view = render(createElement(StoreAdminPage))
  expect(session.query.mock.calls.filter(([, args]) => args !== "skip")).toEqual([])
  expect(screen.queryByRole("button", { name: /Caneca/ })).toBeNull()
  session.authenticated = true
  view.rerender(createElement(StoreAdminPage))
  for (const key of ["products", "orders"]) {
    expect(session.query).toHaveBeenCalledWith(key, expect.objectContaining({ userId: "admin" }))
  }
  expect(screen.getByRole("button", { name: /Caneca/ })).toBeTruthy()
})

it("troca título, preço, destaque e status e salva somente o produto selecionado", async () => {
  render(createElement(StoreAdminPage))
  function checkSelection(index: number) {
    const { title, price, featured, status } = products[index].storeProduct
    expect(screen.getByDisplayValue(title)).toBeTruthy()
    expect(screen.getByDisplayValue(String(price).replace(".", ","))).toBeTruthy()
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(featured)
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe(status)
  }
  checkSelection(0)
  fireEvent.change(screen.getByDisplayValue("Caneca azul"), {
    target: { value: "Título não salvo" },
  })
  fireEvent.change(screen.getByDisplayValue("39,95"), { target: { value: "15,25" } })
  expect(screen.getByDisplayValue("15,25")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: /Garrafa/ }))
  checkSelection(1)
  fireEvent.click(screen.getByRole("button", { name: /Caneca/ }))
  checkSelection(0)
  fireEvent.click(screen.getByRole("button", { name: /Garrafa/ }))
  checkSelection(1)
  fireEvent.click(screen.getByRole("button", { name: "Salvar produto" }))
  expect(await screen.findByText("Produto salvo na loja.")).toBeTruthy()
  expect(session.save).toHaveBeenCalledTimes(1)
  expect(session.save).toHaveBeenCalledWith(
    expect.objectContaining({
      stockProductId: "b",
      storeProductId: "loja-b",
      title: "Garrafa verde",
      price: 57.32,
      featured: false,
      status: "draft",
    }),
  )
})
