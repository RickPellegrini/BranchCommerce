import { createHash } from "node:crypto"
import { unzipSync } from "fflate"
import { beforeEach, expect, it, vi } from "vitest"
import { GET as monthly } from "@/app/api/fiscal/exportar/route"
import { GET as original } from "@/app/api/fiscal/xml/route"

const mock = vi.hoisted(() => ({ mutate: vi.fn(), client: vi.fn() }))
vi.mock("@/lib/auth/convex-http", () => ({ getConvexHttpClient: mock.client }))
vi.mock("@/lib/store/server-key", () => ({ getStoreServerKey: () => "server-test" }))

function makeFile(name: string) {
  const data = new TextEncoder().encode("<exemplo>" + name + "</exemplo>")
  return { name, bytes: data.buffer, hash: createHash("sha256").update(data).digest("hex") }
}
const base = makeFile("NFe-1-2.xml")
const event = makeFile("NFe-1-1-cancelamento.xml")
const xml = () =>
  original(
    new Request(
      "https://app.example/api/fiscal/xml?organizationId=org&invoiceId=nota&kind=invoice",
    ),
  )
const zip = () =>
  monthly(new Request("https://app.example/api/fiscal/exportar?organizationId=org&month=2026-01"))
beforeEach(() => {
  vi.resetAllMocks()
  mock.client.mockResolvedValue({ mutation: mock.mutate })
})
it("só entrega o original pela sessão ativa com integridade e cache privado", async () => {
  mock.mutate.mockResolvedValueOnce(base)
  const response = await xml()
  expect(mock.client).toHaveBeenCalledWith({ requireAuth: true })
  expect(response.headers.get("cache-control")).toContain("no-store")
  expect(response.headers.get("content-disposition")).toContain(base.name)
  expect(await response.arrayBuffer()).toEqual(base.bytes)
  mock.mutate.mockResolvedValueOnce({ ...base, hash: "diferente" })
  expect((await xml()).status).toBe(409)
  mock.client.mockRejectedValueOnce(new Error("sessão ausente"))
  expect((await xml()).status).toBe(403)
})
it("exporta notas e eventos posteriores com a mesma revisão do arquivo", async () => {
  mock.mutate
    .mockResolvedValueOnce({ revision: 7, next: "prox", files: [base] })
    .mockResolvedValueOnce({ revision: 7, next: null, files: [] })
    .mockResolvedValueOnce({ revision: 7, next: null, files: [event] })
  const response = await zip()
  expect(response.status).toBe(200)
  expect(response.headers.get("cache-control")).toContain("no-store")
  expect(mock.mutate.mock.calls[1][1]).toMatchObject({ revision: 7, events: false, cursor: "prox" })
  expect(mock.mutate.mock.calls[2][1]).toMatchObject({ revision: 7, events: true, cursor: null })
  expect(unzipSync(new Uint8Array(await response.arrayBuffer()))).toEqual({
    [base.name]: new Uint8Array(base.bytes),
    [event.name]: new Uint8Array(event.bytes),
  })
})
it("nunca entrega exportação parcial com erro, nome repetido ou conteúdo alterado", async () => {
  for (const other of [
    base,
    { ...event, hash: "inválido" },
    { ...event, name: "../externo.xml" },
    null,
  ]) {
    mock.mutate.mockResolvedValueOnce({ revision: 7, next: null, files: [base] })
    if (other) mock.mutate.mockResolvedValueOnce({ revision: 7, next: null, files: [other] })
    else mock.mutate.mockRejectedValueOnce(new Error("sigiloso"))
    const response = await zip()
    expect(response.status).toBe(409)
    expect(await response.text()).not.toContain("sigiloso")
  }
})
