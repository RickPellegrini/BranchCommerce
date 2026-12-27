import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GET, HEAD } from "@/app/api/files/route"
import { fileDisposition, privateFileUrl } from "./private-files"

const { auth, token, upstream } = vi.hoisted(() => ({
  auth: vi.fn(),
  token: vi.fn(),
  upstream: vi.fn(),
}))
vi.mock("@clerk/nextjs/server", () => ({ auth }))
vi.mock("@/lib/auth/convex-http", () => ({ getClerkConvexToken: token }))

const path = privateFileUrl("payment_proof", "tenant", "row")
function request(url = path) {
  return new Request("https://example.test" + url)
}

describe("Downloads autenticados de documentos", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://test-only.convex.cloud")
    vi.stubGlobal("fetch", upstream)
    auth.mockResolvedValue({ userId: "tester" })
    token.mockResolvedValue("test-token")
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.resetAllMocks()
  })

  it("confere a rota sem ler arquivos ou revelar o destino", async () => {
    const ready = HEAD()
    expect(ready.status).toBe(204)
    expect(ready.headers.get("X-Branch-Files")).toBe("1")
    expect(ready.headers.get("cache-control")).toContain("no-store")
    expect(ready.body).toBeNull()
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "")
    const failed = HEAD()
    expect(failed.status).toBe(503)
    expect(failed.headers.has("X-Branch-Files")).toBe(false)
    expect(auth).not.toHaveBeenCalled()
    expect(upstream).not.toHaveBeenCalled()
  })

  it("requer a sessão e o token atuais e recusa parâmetros extras", async () => {
    auth.mockResolvedValueOnce({})
    expect((await GET(request())).status).toBe(401)
    token.mockResolvedValueOnce(null)
    expect((await GET(request())).status).toBe(401)
    expect((await GET(request(path + "&organizationId=another"))).status).toBe(400)
    expect((await GET(request(path + "&storageId=untrusted"))).status).toBe(400)
    expect((await GET(request(path.replace("payment_proof", "other")))).status).toBe(400)
    expect(upstream).not.toHaveBeenCalled()
  })

  it("repassa os bytes por stream, sem expor cookies, redirecionamentos nem links do fornecedor", async () => {
    const disposition = fileDisposition('Pão/recibo\r\n"pago".pdf')
    expect(disposition).toContain("P%C3%A3o_recibo___pago_.pdf")
    const source = new Response(new Blob([new Uint8Array(10 * 1024 * 1024)]).stream(), {
      headers: {
        "content-disposition": disposition,
        "content-type": "application/octet-stream",
        location: "https://storage.invalid/sensitive",
        "set-cookie": "unused=1",
        "cache-control": "public",
      },
    })
    upstream.mockResolvedValueOnce(source)
    const response = await GET(request())
    expect(upstream).toHaveBeenCalledWith(
      "https://test-only.convex.site" + path,
      expect.objectContaining({
        headers: { Authorization: "Bearer test-token" },
        redirect: "error",
        cache: "no-store",
      }),
    )
    expect(response.status).toBe(200)
    expect(response.body).toBe(source.body)
    expect(response.headers.get("content-disposition")).toBe(disposition)
    expect(response.headers.get("cache-control")).toBe("private, no-store")
    expect(response.headers.get("x-content-type-options")).toBe("nosniff")
    expect(response.headers.has("location")).toBe(false)
    expect(response.headers.has("set-cookie")).toBe(false)
    expect((await response.arrayBuffer()).byteLength).toBe(10 * 1024 * 1024)
  })

  it("omite o corpo de falhas, respostas inesperadas e redirecionamentos", async () => {
    for (const status of [200, 302, 401, 404, 500]) {
      upstream.mockResolvedValueOnce(
        new Response("sensitive", {
          status,
          headers: { location: "https://storage.invalid/sensitive" },
        }),
      )
      const result = await GET(request())
      expect(result.status).toBe(status === 401 || status === 404 ? status : 502)
      expect(result.headers.has("location")).toBe(false)
      expect(result.headers.get("cache-control")).toContain("no-store")
      expect(await result.text()).toBe("")
    }
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://test-only.convex.cloud.example.test")
    expect((await GET(request())).status).toBe(502)
    expect(upstream).toHaveBeenCalledTimes(5)
  })
})
