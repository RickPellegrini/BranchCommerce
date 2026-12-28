import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { beforeEach, expect, it, vi } from "vitest"
import { GET } from "@/app/api/ml/catalog-offers/route"
import { checkProductServices } from "./catalog-shippability"

const ml = vi.hoisted(() => vi.fn())
const pilot = vi.hoisted(() => vi.fn(async () => true))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "test" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({
    query: async () => ({
      access: { hunter: true, gestao: false, enforced: true },
      organization: { _id: "org" },
      membership: { role: "owner", authUserId: "test" },
    }),
  }),
}))
vi.mock("@/lib/branch-hunter/stock-access", () => ({ canCheckPurchaseLimits: pilot }))
vi.mock("@/lib/mercadolivre/storage", () => ({
  getValidMlConnection: async () => ({ accessToken: "mock-token", mlUserId: "123" }),
  fetchMlApi: ml,
}))
const path = "/customers/marketplace/sites/MLB/user-products/"
const url = (id: string) => path + id + "/contracts/shippability/services?legacy_attributes=true"
const flex = {
  direction: "forward",
  type: "technology",
  legacy_attributes: { mode: "me2", logistic_type: "self_service" },
}
const sender = { stock_origin: "sender", transport_by: "sender", network_provider: "meli" }
const service = { services: [flex] }
const candidate = (i: number) => ({ itemId: "MLB" + i, sellerId: "42", ids: ["MLBU" + i] })
const query = async (params = "product_id=MLB68773047", org = "org") =>
  GET(new Request("https://example.org/api/ml/catalog-offers?organizationId=" + org + "&" + params))
const check = (items: Parameters<typeof checkProductServices>[0]) =>
  checkProductServices(items, "mock-token", new AbortController().signal)
const { decide } = runInNewContext(
  readFileSync("extensions/branch-hunter/src/offer-logistics.js", "utf8") +
    "\n;BranchOfferLogistics",
  {},
)
beforeEach(() => vi.resetAllMocks())

it.each([
  [service, "available"],
  [
    { services: [{ type: "distribution" }, { ...flex, distribution_attributes: [sender] }] },
    "available",
  ],
  [
    { services: [{ type: "technology", direction: "forward", distribution_attributes: [sender] }] },
    "available",
  ],
  [
    {
      services: [
        { ...flex, distribution_attributes: [{ ...sender, network_provider: "external" }] },
      ],
    },
    "not_listed",
  ],
  [
    { services: [{ ...flex, legacy_attributes: { mode: "me1", logistic_type: "self_service" } }] },
    "not_listed",
  ],
  [{ services: [{ ...flex, direction: "return" }] }, "not_listed"],
  [{ services: [{ ...flex, enabled: false }] }, "not_listed"],
  [{ services: [{ ...flex, status: "inactive" }] }, "not_listed"],
  [{ services: [{ ...flex, type: "distribution" }] }, "not_listed"],
  [{ services: [{ type: "technology", direction: "forward", speed: "turbo" }] }, "not_listed"],
  [{ services: [] }, "not_listed"],
  [{ ...service, error: "private" }, "invalid"],
  [{ ...service, site_id: "MLA" }, "invalid"],
  [{ ...service, status_code: 404 }, "invalid"],
  [{ ...service, user_product_id: "MLBU2" }, "invalid"],
  [{ ...service, seller_id: "123" }, "invalid"],
  [{ services: "bad" }, "invalid"],
] as const)("valida a resposta de serviços sem depender da posição %#", async (raw, expected) => {
  ml.mockResolvedValue(raw)
  const statuses = await check([candidate(1)])
  expect(statuses.get("MLB1")).toBe(expected)
  expect(ml).toHaveBeenCalledExactlyOnceWith(url("MLBU1"), "mock-token", expect.any(AbortSignal))
})

it("reutiliza um UP apenas no mesmo vendedor sem repassar respostas privadas", async () => {
  ml.mockResolvedValue(service)
  const states = await check([
    candidate(1),
    { ...candidate(2), ids: [null, "MLBU1", "MLBU1"] },
    { ...candidate(3), ids: ["MLBU3", "MLBU4"] },
    { ...candidate(4), ids: ["MLBU33/../MLBU40"] },
    { ...candidate(5), ids: [undefined, null] },
    candidate(6),
    { ...candidate(7), sellerId: "24", ids: ["MLBU6"] },
  ])
  expect(ml).toHaveBeenCalledTimes(1)
  expect(Object.fromEntries(states)).toEqual({
    MLB1: "available",
    MLB2: "available",
    MLB3: "conflict_up",
    MLB4: "invalid_up",
    MLB5: "missing_up",
    MLB6: "conflict_up",
    MLB7: "conflict_up",
  })
})
it.each([
  [401, "auth"],
  [403, "denied"],
  [429, "rate_limited"],
] as const)("para na primeira recusa %i", async (status, code) => {
  ml.mockRejectedValue({ status, body: "private" })
  const states = await check([candidate(1), candidate(2)])
  expect(ml).toHaveBeenCalledTimes(1)
  expect(Object.fromEntries(states)).toEqual({ MLB1: code, MLB2: "skipped" })
})
it("respeita o teto e o cancelamento da consulta, sem reaproveitar respostas entre requisições", async () => {
  ml.mockResolvedValue(service)
  const list = Array.from({ length: 20 }, (_, i) => candidate(i + 1))
  const states = await check(list)
  expect(ml).toHaveBeenCalledTimes(12)
  expect(states.get("MLB13")).toBe("skipped")
  ml.mockRejectedValue({ status: 404 })
  expect((await check([candidate(1)])).get("MLB1")).toBe("unavailable")
  const cancel = new AbortController()
  ml.mockImplementationOnce(() => new Promise(() => {}))
  const job = checkProductServices(list, "another-token", cancel.signal)
  cancel.abort()
  expect((await job).get("MLB1")).toBe("timeout")
  expect(ml).toHaveBeenCalledTimes(14)
})

// Public offer IDs and prices from the Arno comparison. Seller IDs, UPs and
// upstream replies are synthetic. No field in the response proves activation.
const catalog = "MLB68773047"
const offers = [
  ["MLB5703471225", 345],
  ["MLB3356683035", 489],
  ["MLB4865638943", 499],
  ["MLB7227312266", 499],
  ["MLB3359408467", 599],
].map(([item_id, price], i) => ({
  item_id: String(item_id),
  price: Number(price),
  currency_id: "BRL",
  seller_id: 1000 + i,
  catalog_product_id: catalog,
  shipping: { mode: "me2", logistic_type: "xd_drop_off" },
}))
const detail = (r: (typeof offers)[number], patch: object = {}) => ({
  code: 200,
  body: {
    ...r,
    id: r.item_id,
    site_id: "MLB",
    status: "active",
    catalog_listing: true,
    ...patch,
  },
})
const setup = (page: unknown[], bulk: unknown[], winner?: object) => {
  ml.mockResolvedValueOnce({ id: catalog, buy_box_winner: winner })
    .mockResolvedValueOnce({ results: page })
    .mockResolvedValueOnce(bulk)
    .mockResolvedValueOnce([])
    .mockResolvedValue(service)
}
it("simula os cinco anúncios comparados sem converter serviço de produto em Flex ativo", async () => {
  const many = offers.map((r, i) => ({ ...r, user_product_id: "MLBU" + (800 + i) }))
  setup(
    [many[0], ...offers.slice(1)],
    offers.map((r, i) => detail(r, i >= 2 ? { user_product_id: many[i].user_product_id } : {})),
    many[1],
  )
  const result = await (await query()).json()
  expect(JSON.stringify(result)).not.toMatch(/MLBU|mock-token|user_product_id/)
  expect(result.data.offers).toHaveLength(5)
  expect(
    ml.mock.calls
      .filter(([p]) => p.startsWith(path))
      .map(([p]) => p)
      .sort(),
  ).toEqual(many.map((r) => url(r.user_product_id)))
  for (const r of result.data.offers) {
    expect(r).toMatchObject({
      productFlex: "available",
      flexActive: null,
      logistics: "xd_drop_off",
    })
    expect(decide(r)).toMatchObject({
      productFlexAvailable: true,
      flexActive: null,
      modes: ["xd_drop_off"],
    })
    for (const active of [true, false]) {
      expect(decide(r, null, null, null, null, active)).toMatchObject({
        productFlexAvailable: false,
        flexActive: active,
        modes: active ? ["xd_drop_off", "self_service"] : ["xd_drop_off"],
      })
    }
  }
})
it("não usa respostas 403, outra variação, preço divergente, conflito de UP ou Flex já inativo", async () => {
  const row = offers.map((r, i) => ({ ...r, user_product_id: "MLBU" + (800 + i) }))
  setup(
    [offers[0], ...row.slice(1)],
    [
      { ...detail(row[0]), code: 403 },
      detail(row[1], { variations: [{ id: 123, user_product_id: "MLBU812" }] }),
      detail(row[2], { price: 99 }),
      detail(row[3], { user_product_id: "MLBU99" }),
      detail(row[4], { shipping: { tags: ["self_service_out"] } }),
    ],
  )
  const result = await (await query()).json()
  expect(result.data.offers).toHaveLength(5)
  expect(result.data.offers[3].productFlex).toBe("conflict_up")
  expect(ml.mock.calls.some(([p]) => p.startsWith(path))).toBe(false)
})
it("preserva as ofertas de uma empresa sem acesso ao piloto e rejeita IDs fornecidos pelo cliente", async () => {
  expect((await query("product_id=" + catalog + "&user_product_id=MLBU1")).status).toBe(400)
  expect((await query("product_id=" + catalog, "wrong")).status).toBe(403)
  expect(ml).not.toHaveBeenCalled()
  pilot.mockResolvedValueOnce(false)
  setup([{ ...offers[0], user_product_id: "MLBU1234" }], [])
  const result = await (await query()).json()
  expect(result.data.offers[0]).not.toHaveProperty("productFlex")
  expect(ml.mock.calls.some(([p]) => p.startsWith(path))).toBe(false)
})

it("descarta o UP de um ganhador avulso com variações na resposta do produto", async () => {
  setup([], [], { ...offers[0], variations: [{ id: "1" }], user_product_id: "MLBU999" })
  const result = await (await query()).json()
  expect(result.data.offers).toHaveLength(1)
  expect(ml.mock.calls.some(([p]) => p.startsWith(path))).toBe(false)
  expect(JSON.stringify(result)).not.toContain("MLBU")
})

it.each([401, 403, 429])(
  "não derruba os resultados quando a consulta complementar retorna %i",
  async (status) => {
    setup([{ ...offers[0], user_product_id: "MLBU1234" }], [])
    ml.mockRejectedValue({ status })
    const result = await (await query()).json()
    expect(result.data.offers).toHaveLength(1)
    expect(result.data.offers[0].logistics).toBe("xd_drop_off")
    expect(result.data.canCheckPurchaseLimits).toBe(true)
    expect(result.data.canCheckCatalogFlex).toBe(status === 403)
  },
)

it.each([
  [{}, true],
  [{ price: 999 }, false],
  [{ seller_id: 222 }, false],
  [{ variations: [{ id: 22, catalog_product_id: catalog }] }, false],
  [{ catalog_listing: false }, false],
  [{ status: "paused" }, false],
] as const)(
  "só aproveita o UP da consulta individual após cruzar anúncio e oferta %#",
  async (patch, allowed) => {
    const r = offers[0]
    ml.mockResolvedValueOnce(detail(r, { user_product_id: "MLBU1234", ...patch }).body)
    setup([r], [])
    const result = await (await query("item_id=" + r.item_id)).json()
    expect(result.data.offers).toHaveLength(1)
    expect(ml.mock.calls.some(([p]) => p === url("MLBU1234"))).toBe(allowed)
    expect(JSON.stringify(result)).not.toContain("MLBU")
  },
)
