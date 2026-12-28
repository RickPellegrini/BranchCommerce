import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { GET } from "@/app/api/ml/catalog-flex/route"

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  query: vi.fn(),
  client: vi.fn(),
  pilot: vi.fn(),
  connection: vi.fn(),
  get: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: mocks.user }))
vi.mock("@/lib/auth/convex-http", () => ({ getConvexHttpClient: mocks.client }))
vi.mock("@/lib/branch-hunter/stock-access", () => ({ canCheckPurchaseLimits: mocks.pilot }))
vi.mock("@/lib/mercadolivre/storage", () => ({
  getValidMlConnection: mocks.connection,
  fetchMlApi: mocks.get,
}))

const base =
  "https://example.test/api/ml/catalog-flex?organizationId=org&product_id=MLB7&candidate_ids="
const six = "MLB1,MLB2,MLB3,MLB4,MLB5,MLB6"
const membership = { role: "owner", authUserId: "member" }
const pending = () => new Promise<never>(() => {})
const request = (ids = "MLB1", signal?: AbortSignal) => GET(new Request(base + ids, { signal }))

beforeEach(() => {
  vi.resetAllMocks()
  mocks.user.mockResolvedValue("user")
  mocks.client.mockResolvedValue({ query: mocks.query })
  mocks.query.mockResolvedValue({
    access: { hunter: true, gestao: false, enforced: true },
    organization: { _id: "org" },
    membership,
  })
  mocks.pilot.mockResolvedValue(true)
  mocks.connection.mockResolvedValue({ accessToken: "private" })
})
afterEach(() => {
  vi.useRealTimers()
})

it("confere a sessão, a empresa e o piloto antes de consultar cada anúncio no Flex v2", async () => {
  mocks.get
    .mockResolvedValueOnce({ has_flex: true })
    .mockResolvedValueOnce({ has_flex: false, site_id: "MLB", item_id: "MLB2" })
  const res = await request("MLB3%2CMLB2")
  expect(mocks.client).toHaveBeenCalledWith({ requireAuth: true })
  expect(mocks.pilot).toHaveBeenCalledWith("user", membership)
  expect(mocks.connection).toHaveBeenCalledWith("user", "org", "hunter")
  expect(mocks.get.mock.calls).toEqual([
    ["/flex/sites/MLB/items/MLB3/v2", "private", expect.any(AbortSignal)],
    ["/flex/sites/MLB/items/MLB2/v2", "private", expect.any(AbortSignal)],
  ])
  expect(res.headers.get("cache-control")).toContain("no-store")
  expect(await res.json()).toEqual({
    ok: true,
    data: {
      organizationId: "org",
      productId: "MLB7",
      flexChecks: [
        { itemId: "MLB3", state: "active" },
        { itemId: "MLB2", state: "inactive" },
      ],
      stopped: false,
    },
  })
})

it("rejeita parâmetros ambíguos, lotes acima de seis, duplicatas e IDs inválidos", async () => {
  for (const ids of [
    "",
    "MLB1,",
    "MLB1,MLB1",
    six + ",MLB8",
    "MLB7",
    "MLB01",
    "MLB0",
    "MLA1",
    "MLB1234567890123456789",
    "MLB1%2Fv2",
    "MLB1&extra=1",
    "MLB1&candidate_ids=MLB2",
  ])
    expect((await request(ids)).status).toBe(400)
  expect((await GET(new Request(base.replace("MLB7", "MLA7") + "MLB1"))).status).toBe(400)
  expect((await GET(new Request(base.replace("org&", "&") + "MLB1"))).status).toBe(400)
  expect(mocks.user).not.toHaveBeenCalled()
  expect(mocks.get).not.toHaveBeenCalled()
})

it("bloqueia acessos fora da sessão, da empresa atual ou do piloto sem obter token", async () => {
  mocks.user.mockRejectedValueOnce(new Error("private"))
  expect((await request()).status).toBe(401)
  mocks.query.mockResolvedValueOnce(null).mockResolvedValueOnce({
    access: { hunter: true, gestao: false, enforced: true },
    organization: { _id: "other" },
    membership,
  })
  expect((await request()).status).toBe(403)
  expect((await request()).status).toBe(403)
  mocks.pilot.mockResolvedValueOnce(false)
  expect((await request()).status).toBe(403)
  expect(mocks.connection).not.toHaveBeenCalled()
  expect(mocks.get).not.toHaveBeenCalled()
})

it("não expõe falhas internas de conexão", async () => {
  mocks.connection.mockRejectedValueOnce(new Error("private"))
  const res = await request()
  expect(res.status).toBe(502)
  expect(await res.text()).not.toContain("private")
  expect(mocks.get).not.toHaveBeenCalled()
})

it("exige um booleano explícito e descarta erros e respostas de outro anúncio, site ou catálogo", async () => {
  for (const raw of [
    null,
    [],
    {},
    { has_flex: "false" },
    { has_flex: 1 },
    { has_flex: null },
    { has_flex: true, error: "private" },
    { has_flex: false, status: 500 },
    { has_flex: true, site_id: "MLA" },
    { has_flex: true, item_id: null },
    { has_flex: false, item_id: "MLB1", id: "MLB2" },
    { has_flex: true, catalog_product_id: "MLB8" },
  ]) {
    mocks.get.mockResolvedValueOnce(raw)
    const { data } = await (await request()).json()
    expect(data.flexChecks).toEqual([{ itemId: "MLB1", state: "invalid" }])
  }
})

it("não converte indisponibilidade, 404 ou JSON inválido em ausência de Flex", async () => {
  mocks.get
    .mockRejectedValueOnce({ status: 404, body: "private" })
    .mockRejectedValueOnce(new SyntaxError("private"))
    .mockRejectedValueOnce({ status: 503, body: "private" })
    .mockResolvedValueOnce({ has_flex: true })
  const { data } = await (await request("MLB1,MLB2,MLB3,MLB4")).json()
  expect(data.stopped).toBe(false)
  expect(data.flexChecks).toEqual([
    { itemId: "MLB1", state: "not_found" },
    { itemId: "MLB2", state: "invalid" },
    { itemId: "MLB3", state: "unavailable" },
    { itemId: "MLB4", state: "active" },
  ])
})

it.each([
  [401, "auth"],
  [403, "denied"],
  [429, "rate_limited"],
])(
  "interrompe o lote na primeira resposta HTTP %s e preserva os IDs pendentes",
  async (status, state) => {
    mocks.get.mockRejectedValueOnce({ status, body: "private" })
    const { data } = await (await request("MLB1,MLB2,MLB3")).json()
    expect(mocks.get).toHaveBeenCalledTimes(1)
    expect(data.stopped).toBe(true)
    expect(data.flexChecks).toEqual([
      { itemId: "MLB1", state },
      { itemId: "MLB2", state: "skipped" },
      { itemId: "MLB3", state: "skipped" },
    ])
  },
)

it("preserva resultados em andamento e suspende a fila em caso de bloqueio posterior", async () => {
  mocks.get
    .mockResolvedValueOnce({ has_flex: true })
    .mockRejectedValueOnce({ status: 429 })
    .mockResolvedValueOnce({ has_flex: false })
  const { data } = await (await request(six)).json()
  expect(mocks.get).toHaveBeenCalledTimes(3)
  expect(data.stopped).toBe(true)
  expect(data.flexChecks).toEqual([
    { itemId: "MLB1", state: "active" },
    { itemId: "MLB2", state: "rate_limited" },
    { itemId: "MLB3", state: "inactive" },
    { itemId: "MLB4", state: "skipped" },
    { itemId: "MLB5", state: "skipped" },
    { itemId: "MLB6", state: "skipped" },
  ])
})

it("limita a duas consultas simultâneas, 3 s por anúncio e 11 s no total", async () => {
  vi.useFakeTimers()
  mocks.get.mockImplementation(pending)
  const result = request(six)
  await vi.advanceTimersByTimeAsync(2999)
  expect(mocks.get).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(mocks.get.mock.calls[0][2].aborted).toBe(true)
  expect(mocks.get).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(3000)
  expect(mocks.get).toHaveBeenCalledTimes(5)
  await vi.advanceTimersByTimeAsync(5000)
  const { data } = await (await result).json()
  expect(mocks.get).toHaveBeenCalledTimes(6)
  expect(mocks.get.mock.calls.every(([, , signal]) => signal.aborted)).toBe(true)
  expect(data.stopped).toBe(true)
  expect(data.flexChecks).toEqual(six.split(",").map((itemId) => ({ itemId, state: "timeout" })))
  expect(vi.getTimerCount()).toBe(0)
})

it("cancela a fila ao fechar a consulta", async () => {
  vi.useFakeTimers()
  const controller = new AbortController()
  mocks.get.mockImplementation(pending)
  const result = request("MLB1,MLB2", controller.signal)
  await vi.advanceTimersByTimeAsync(1)
  controller.abort()
  const { data } = await (await result).json()
  expect(mocks.get).toHaveBeenCalledTimes(1)
  expect(data.stopped).toBe(true)
  expect(data.flexChecks).toEqual([
    { itemId: "MLB1", state: "timeout" },
    { itemId: "MLB2", state: "skipped" },
  ])
  expect(vi.getTimerCount()).toBe(0)
})

it("inclui autenticação no teto global sem iniciar chamadas tardias", async () => {
  vi.useFakeTimers()
  mocks.user.mockImplementation(pending)
  const result = request()
  await vi.advanceTimersByTimeAsync(11000)
  expect((await result).status).toBe(504)
  expect(mocks.get).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})
