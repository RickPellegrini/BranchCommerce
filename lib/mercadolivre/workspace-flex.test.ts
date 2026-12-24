import { beforeEach, expect, it, vi } from "vitest"
import { GET } from "@/app/api/ml/workspace-listings/route"

const mocks = vi.hoisted(() => ({
  canCheckPurchaseLimits: vi.fn(),
  getValidMlConnection: vi.fn(),
  fetchMlApi: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "user" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({
    query: async () => ({ organization: { _id: "org" }, membership: { authUserId: "member" } }),
  }),
}))
vi.mock("@/lib/branch-hunter/stock-access", () => mocks)
vi.mock("@/lib/mercadolivre/storage", () => mocks)

const flags = "organizationId=org&verifyCatalog=true&verifyFlex=true"
const connection = { mlUserId: "72", organizationId: "org", accessToken: "never-echo" }
const read = (params = flags, signal?: AbortSignal) =>
  GET(new Request("https://example.org/api/ml/workspace-listings?" + params, { signal }))
const active = { tags: ["self_service_in"], logistic_type: "cross_docking" }
const inactive = { tags: ["self_service_out"] }
function listing(id: string, shipping: unknown = active, extra = {}) {
  return {
    id,
    status_code: 200,
    body: {
      id,
      title: "Private",
      site_id: "MLB",
      status: "active",
      seller_id: 72,
      shipping,
      ...extra,
    },
  }
}
function prepare(
  records: { id: string; code?: number }[],
  ids = records.map((entry) => entry.id),
  offset = 0,
) {
  mocks.fetchMlApi
    .mockResolvedValueOnce({ results: ids, paging: { total: 100, limit: 20, offset } })
    .mockResolvedValueOnce(records)
}
const paths = () => mocks.fetchMlApi.mock.calls.map(([path]) => path)
const result = async () => (await (await read()).json()).data
beforeEach(() => {
  vi.resetAllMocks()
  mocks.canCheckPurchaseLimits.mockResolvedValue(true)
  mocks.getValidMlConnection.mockResolvedValue(connection)
})

it("consulta só um ativo e um inativo do titular, sem preço-alvo ou dados privados", async () => {
  prepare([
    listing("MLB11", inactive),
    listing("MLB12"),
    listing("MLB13"),
    listing("MLB14", inactive),
  ])
  mocks.fetchMlApi
    .mockResolvedValueOnce({ has_flex: true, extra: "private" })
    .mockResolvedValueOnce({ has_flex: false })
  expect(await result()).toEqual({
    organizationId: "org",
    flexValidation: {
      checks: [
        { announced: true, hasFlex: true, status: 200 },
        { announced: false, hasFlex: false, status: 200 },
      ],
      stopped: null,
    },
  })
  expect(mocks.canCheckPurchaseLimits).toHaveBeenCalledWith("user", { authUserId: "member" })
  expect(mocks.getValidMlConnection).toHaveBeenCalledWith("user", "org")
  expect(paths()).toEqual([
    "/users/72/items/search?status=active&limit=20&offset=0",
    "/items/bulk?ids=MLB11%2CMLB12%2CMLB13%2CMLB14",
    "/flex/sites/MLB/items/MLB12/v2",
    "/flex/sites/MLB/items/MLB11/v2",
  ])
})
it("mantém divergência com o sinal direto e ignora ausência ou mera elegibilidade", async () => {
  prepare([
    listing("MLB11", { tags: ["self_service_available"] }),
    listing("MLB12", { logistic_type: "cross_docking" }),
    listing("MLB13", { tags: ["self_service_out", "self_service_in"] }),
    listing("MLB14", { logistic_type: "self_service" }),
  ])
  mocks.fetchMlApi.mockResolvedValueOnce({ has_flex: false })
  expect((await result()).flexValidation.checks).toEqual([
    { announced: true, hasFlex: false, status: 200 },
  ])
  expect(paths().slice(2)).toEqual(["/flex/sites/MLB/items/MLB14/v2"])
})
it.each([
  "organizationId=org&verifyFlex=true",
  ...[
    "q=MLB111",
    "offset=20",
    "status=paused",
    "catalog=true",
    "item_id=MLB111",
    "verifyFlex=true",
  ].map((extra) => flags + "&" + extra),
])("rejeita filtros e IDs externos %s", async (params) => {
  expect((await read(params)).status).toBe(400)
  expect(mocks.getValidMlConnection).not.toHaveBeenCalled()
  expect(paths()).toEqual([])
})
it("exige a empresa ativa e o titular antes de acessar a conexão", async () => {
  expect((await read(flags.replace("=org", "=other"))).status).toBe(403)
  mocks.canCheckPurchaseLimits.mockResolvedValueOnce(false)
  expect((await read()).status).toBe(403)
  expect(mocks.getValidMlConnection).not.toHaveBeenCalled()
  mocks.getValidMlConnection.mockResolvedValueOnce({ ...connection, organizationId: "other" })
  expect((await read()).status).toBe(403)
  expect(paths()).toEqual([])
})
it.each([["MLA11"], ["MLB11/other"], ["MLB11", "MLB11"]])(
  "rejeita seleção inválida %s",
  async (...ids) => {
    prepare([], ids)
    expect((await read()).status).toBe(502)
    expect(paths()).toHaveLength(1)
  },
)
it("confere a página retornada pelo provedor", async () => {
  prepare([listing("MLB11")], ["MLB11"], 20)
  expect((await read()).status).toBe(502)
  expect(paths()).toHaveLength(1)
})
it("mantém terceiros, anúncios inativos e itens fora da seleção longe de Flex", async () => {
  prepare(
    [
      listing("MLB11", active, { seller_id: 73 }),
      listing("MLB12", active, { site_id: "MLA" }),
      listing("MLB13", active, { status: "paused" }),
      listing("MLB14", active, { item_id: "MLB15" }),
      listing("MLB15", active, { id: "MLB17" }),
      listing("MLB16"),
    ],
    ["MLB11", "MLB12", "MLB13", "MLB14", "MLB15", "MLB17"],
  )
  expect((await result()).flexValidation).toEqual({ checks: [], stopped: null })
  expect(paths()).toHaveLength(2)
})
it("descarta um item com dois vendedores e interrompe antes do Flex", async () => {
  prepare([listing("MLB11"), listing("MLB11", active, { seller_id: 73 })], ["MLB11"])
  expect((await result()).flexValidation).toEqual({ checks: [], stopped: 502 })
  expect(paths()).toHaveLength(2)
})
it("cancela a consulta antes de iniciar a primeira leitura externa", async () => {
  const signal = AbortSignal.abort()
  const response = await read(flags, signal)
  expect(response.ok).toBe(false)
  expect(paths()).toEqual([])
})
it.each([401, 403, 429])("para imediatamente se a listagem bloquear com %i", async (code) => {
  prepare([listing("MLB11"), { ...listing("MLB12"), code }])
  expect((await result()).flexValidation).toEqual({ checks: [], stopped: code })
  expect(paths()).toHaveLength(2)
})
it.each([401, 403, 429, 500])("interrompe as leituras após HTTP %i", async (status) => {
  prepare([listing("MLB11"), listing("MLB12", inactive)])
  mocks.fetchMlApi.mockRejectedValueOnce({ status, body: "private" })
  expect((await result()).flexValidation).toEqual({
    checks: [{ announced: true, hasFlex: null, status }],
    stopped: status,
  })
  expect(paths()).toHaveLength(3)
})
it("mantém 404 inconclusivo sem repetir o item e aceita o outro controle", async () => {
  prepare([listing("MLB11"), listing("MLB12", inactive)])
  mocks.fetchMlApi.mockRejectedValueOnce({ status: 404 }).mockResolvedValueOnce({ has_flex: true })
  expect((await result()).flexValidation).toEqual({
    checks: [
      { announced: true, hasFlex: null, status: 404 },
      { announced: false, hasFlex: true, status: 200 },
    ],
    stopped: null,
  })
  expect(paths()).toHaveLength(4)
})
it.each([
  {},
  { has_flex: "true" },
  { has_flex: true, item_id: "MLB12" },
  { has_flex: false, seller_id: 99 },
  { has_flex: true, site_id: "MLM" },
  { has_flex: true, code: 403 },
  { has_flex: true, status_code: 403 },
  { has_flex: true, id: "MLB12" },
])("rejeita uma resposta inválida %o", async (value) => {
  prepare([listing("MLB11"), listing("MLB12", inactive)])
  mocks.fetchMlApi.mockResolvedValueOnce(value)
  expect((await result()).flexValidation).toEqual({
    checks: [{ announced: true, hasFlex: null, status: 200 }],
    stopped: 502,
  })
  expect(paths()).toHaveLength(3)
})
it("não consulta Flex por padrão nem na conferência comum dos dados próprios", async () => {
  for (const suffix of ["", "&verifyCatalog=true"]) {
    prepare([listing("MLB11")])
    const { data } = await (await read("organizationId=org" + suffix)).json()
    expect(data.listings).toHaveLength(1)
    expect(data).not.toHaveProperty("flexValidation")
  }
  expect(paths()).toHaveLength(4)
  expect(mocks.canCheckPurchaseLimits).not.toHaveBeenCalled()
})

it.each([401, 403, 429])(
  "distingue bloqueio do provedor no início do controle e encerra com %i",
  async (status) => {
    mocks.fetchMlApi.mockRejectedValueOnce({ status, body: "private" })
    expect(await result()).toEqual({
      organizationId: "org",
      flexValidation: { checks: [], stopped: status },
    })
    expect(paths()).toHaveLength(1)
  },
)
