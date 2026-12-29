import { NextRequest, type NextFetchEvent } from "next/server"
import { afterEach, expect, it, vi } from "vitest"
import proxy from "@/proxy"
import CalculadoraPage from "@/app/calculadora/page"

const { protect, redirect } = vi.hoisted(() => ({ protect: vi.fn(), redirect: vi.fn() }))
vi.mock("next/navigation", () => ({ redirect }))
vi.mock("@clerk/nextjs/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/nextjs/server")>()),
  clerkMiddleware:
    (callback: (auth: { protect: typeof protect }, req: NextRequest) => unknown) =>
    (req: NextRequest) =>
      callback({ protect }, req),
}))

const store = "loja.branchcommercehub.com"
const app = "branchcommercehub.com"
async function visit(path: string, host = store) {
  const req = new NextRequest(`https://${host}${path}`, { headers: { host } })
  return (await proxy(req, {} as NextFetchEvent)) as Response | undefined
}
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})
it.each([
  "/",
  "/minha-conta",
  "/carrinho",
  "/checkout",
  "/produto/caneca",
  "/categoria/casa",
  "/pedido/BC-123?status=ok",
])("encaminha %s para o catálogo no subdomínio", async (path) => {
  const res = await visit(path)
  expect(res?.headers.get("x-middleware-rewrite")).toBe(
    `https://${store}/loja${path === "/" ? "" : path}`,
  )
  expect(protect).not.toHaveBeenCalled()
})
it.each([
  "/privacidade",
  "/excluir-conta",
  "/loja/carrinho",
  "/sign-in/sso-callback",
  "/sign-up",
  "/api/store/cart",
  "/api/mp/notifications",
])("preserva %s sem prefixos extras", async (path) => {
  expect(await visit(path)).toBeUndefined()
  expect(protect).not.toHaveBeenCalled()
})
it("resolve o retorno padrão do login na mesma loja sem afetar o app", async () => {
  vi.stubEnv("STORE_HOSTS", " loja.exemplo.test ")
  for (const host of [store, "loja.exemplo.test"]) {
    const res = await visit("/dashboard?origem=compra", host)
    expect(res?.headers.get("location")).toBe(`https://${host}/loja/minha-conta?origem=compra`)
  }
  expect(protect).not.toHaveBeenCalled()
  await visit("/dashboard", app)
  expect(protect).toHaveBeenCalledWith({
    unauthenticatedUrl: `https://${app}/sign-in?redirect_url=%2Fdashboard`,
  })
})
it("mantém o controle de sessão nas rotas internas e na API protegida", async () => {
  for (const path of [
    "/estoque",
    "/assinatura?plano=gestao",
    "/admin/organizacoes",
    "/administrativo",
    "/mercado-livre",
    "/financeiro",
    "/branch-hunter",
    "/calculadora",
  ]) {
    await visit(path, app)
    expect(protect).toHaveBeenLastCalledWith({
      unauthenticatedUrl: `https://${app}/sign-in?redirect_url=${encodeURIComponent(path)}`,
    })
  }
  await visit("/api/files")
  expect(protect).toHaveBeenCalledTimes(9)
  expect(protect).toHaveBeenLastCalledWith()
})
it("direciona a rota antiga para o Branch Hunter", () => {
  CalculadoraPage()
  expect(redirect).toHaveBeenCalledWith("/branch-hunter")
})
