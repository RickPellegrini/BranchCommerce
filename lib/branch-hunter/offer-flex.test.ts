import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { afterEach, expect, it, vi } from "vitest"

const source = readFileSync("extensions/branch-hunter/src/offer-flex.js", "utf8")
const product = "MLB19693785"
const organizationId = "org-a"
const row = (index: number) => ({
  itemId: "MLB" + (7000 + index),
  sellerId: "42",
  price: 398,
  logistics: "xd_drop_off",
  canBuy: true,
})
const rows = (size: number) => Array.from({ length: size }, (_, index) => row(index))
const response = (flexChecks: { itemId: string; state: string }[]) => ({
  ok: true,
  organizationId,
  productId: product,
  flexChecks,
  stopped: false,
})
type Payload = { organizationId: string; product_id: string; candidate_ids: string }
type Confirmed = { itemId: string; active: boolean }
function setup(stateFor: (id: string) => string = () => "active") {
  vi.useFakeTimers()
  const flex = runInNewContext(source + "\n;BranchOfferFlex.create()", {
    Date,
    setTimeout,
    clearTimeout,
  })
  const controller = new AbortController()
  const apply = vi.fn<(checks: Confirmed[]) => void>()
  const request = vi.fn(async (_action: string, payload: Payload) => ({
    ...response(
      payload.candidate_ids.split(",").map((itemId) => ({ itemId, state: stateFor(itemId) })),
    ),
    organizationId: payload.organizationId,
    productId: payload.product_id,
  }))
  const options = {
    organizationId,
    product,
    request,
    signal: controller.signal,
    valid: vi.fn(() => true),
    apply,
    trace: vi.fn(),
  }
  const scan = (items: object[], overrides = {}) =>
    flex.scan({ ...options, rows: items, ...overrides })
  const confirmed = () =>
    apply.mock.calls.flatMap(([checks]) => checks.map(({ itemId, active }) => ({ itemId, active })))
  return { ...options, controller, scan, clear: flex.clear, confirmed }
}
afterEach(() => vi.useRealTimers())

// Apenas a identidade dos anúncios e a modalidade base vêm da amostra.
// Os resultados do Flex são simulados e não afirmam ativação real.
const camera = [
  { itemId: "MLB7862228724", price: 298.98, logistics: "xd_drop_off" },
  { itemId: "MLB5173523151", price: 375, logistics: "cross_docking" },
  { itemId: "MLB5611398415", price: 389.69, logistics: "xd_drop_off" },
  { itemId: "MLB4771053321", price: 398, logistics: "xd_drop_off" },
  { itemId: "MLB4771053963", price: 398, logistics: "xd_drop_off" },
  { itemId: "MLB6942960870", price: 398, logistics: "cross_docking" },
]
it("vincula as seis ativações simuladas da câmera por anúncio mesmo com preços e modalidades repetidos", async () => {
  const controls = [row(0), { ...row(1), logistics: "cross_docking" }]
  const test = setup((id) => (camera.some(({ itemId }) => itemId === id) ? "active" : "inactive"))
  const input = [controls[0], ...camera, controls[1]]
  const before = structuredClone(input)
  await test.scan(input)
  expect(test.confirmed()).toEqual(
    input.map(({ itemId }) => ({
      itemId,
      active: !controls.some((control) => control.itemId === itemId),
    })),
  )
  expect(input).toEqual(before)
})

it("interrompe após dois lotes de 404 e não confunde ausência de confirmação com Flex inativo", async () => {
  const test = setup(() => "not_found")
  const offers = [...camera, ...rows(44)]
  await test.scan(offers)
  expect(test.request).toHaveBeenCalledTimes(2)
  expect(test.apply).not.toHaveBeenCalled()
  vi.advanceTimersByTime(29_999)
  await test.scan(offers)
  expect(test.request).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(1)
  await test.scan(offers)
  expect(test.request).toHaveBeenCalledTimes(4)
  expect(test.apply).not.toHaveBeenCalled()
})

it("limita a leitura às 50 primeiras linhas, consulta de seis em seis e deixa Full para o final", async () => {
  const test = setup()
  const offers = rows(53)
  offers[0].logistics = "fulfillment"
  await test.scan(offers)
  const expected = [...offers.slice(1, 50), offers[0]].map(({ itemId }) => itemId)
  expect(test.request).toHaveBeenCalledTimes(9)
  for (let i = 0; i < 9; i++) {
    expect(test.request).toHaveBeenNthCalledWith(i + 1, "BRANCH_CATALOG_FLEX", {
      organizationId,
      product_id: product,
      candidate_ids: expected.slice(i * 6, i * 6 + 6).join(","),
    })
  }
  expect(test.confirmed().map(({ itemId }) => itemId)).toEqual(expected)
})

it("deduplica anúncios elegíveis e ignora linhas incompatíveis, bloqueadas ou já resolvidas", async () => {
  const test = setup()
  const invalid = [
    { logistics: "me1" },
    { logistics: "custom" },
    { logistics: "turbo" },
    { canBuy: false },
    { ignoreMain: true },
    { ignoreShipping: true },
    { deliveryBlocked: true },
    { variationId: "123" },
    { variation_id: "123" },
    { flexConflict: true },
    { logisticsConflict: true },
    { unclearMode: true },
    { price: 0 },
    { price: -1 },
    { price: NaN },
    { price: Infinity },
    { price: "398" },
    { itemId: product },
    { itemId: "MLA701" },
    { itemId: "MLB0" },
    { itemId: "MLB1,MLB2" },
    { flexActive: true },
    { flexActive: false },
  ]
  await test.scan([row(0), ...invalid.map((change, i) => ({ ...row(i + 1), ...change })), row(0)])
  expect(test.confirmed()).toEqual([{ itemId: row(0).itemId, active: true }])
})

it.each(["denied", "auth", "rate_limited", "skipped"])(
  "suspende os lotes no estado %s e conserva confirmações válidas",
  async (state) => {
    const test = setup((id) => (id === row(0).itemId ? "inactive" : state))
    await test.scan(rows(14))
    expect(test.request).toHaveBeenCalledTimes(1)
    expect(test.confirmed()).toEqual([{ itemId: row(0).itemId, active: false }])
  },
)

it("aceita respostas fora de ordem, ignora pendências e respeita a sinalização de parada", async () => {
  const test = setup()
  const states = ["active", "inactive", "timeout", "invalid", "unavailable", "not_found"]
  test.request.mockResolvedValueOnce({
    ...response(
      rows(6)
        .map(({ itemId }, i) => ({ itemId, state: states[i] }))
        .reverse(),
    ),
    stopped: true,
  })
  await test.scan(rows(8))
  expect(test.request).toHaveBeenCalledTimes(1)
  expect(test.confirmed()).toHaveLength(2)
  expect(test.confirmed()).toEqual(
    expect.arrayContaining([
      { itemId: row(0).itemId, active: true },
      { itemId: row(1).itemId, active: false },
    ]),
  )
})

const active = { itemId: row(0).itemId, state: "active" }
it.each([
  { organizationId: "org-b" },
  { productId: "MLB200" },
  { ok: false },
  { stopped: "false" },
  { flexChecks: null },
  { flexChecks: [active] },
  { flexChecks: [active, active] },
  { flexChecks: [active, { ...active, itemId: row(2).itemId }] },
  { flexChecks: [active, { itemId: row(1).itemId, state: "unknown" }] },
])("rejeita o lote todo quando a resposta não corresponde à consulta %#", async (bad) => {
  const test = setup()
  const good = response([active, { ...active, itemId: row(1).itemId }])
  await test.scan(rows(2), { request: async () => ({ ...good, ...bad }) })
  expect(test.apply).not.toHaveBeenCalled()
  await test.scan(rows(2))
  expect(test.request).not.toHaveBeenCalled()
  vi.advanceTimersByTime(30_000)
  await test.scan(rows(2))
  expect(test.confirmed()).toHaveLength(2)
})

it.each([
  { product: "MLA200" },
  { product: "" },
  { organizationId: "" },
  { valid: () => false },
  { signal: AbortSignal.abort() },
])("ignora contexto inválido antes de iniciar %#", async (bad) => {
  const test = setup()
  await test.scan(rows(2), bad)
  expect(test.request).not.toHaveBeenCalled()
  expect(test.apply).not.toHaveBeenCalled()
})

it.each(["abort", "invalid", "clear"])("descarta resposta em trânsito após %s", async (mode) => {
  const test = setup()
  const pending = test.scan(rows(8))
  if (mode === "abort") test.controller.abort()
  if (mode === "invalid") test.valid.mockReturnValue(false)
  if (mode === "clear") test.clear()
  await pending
  expect(test.request).toHaveBeenCalledTimes(1)
  expect(test.apply).not.toHaveBeenCalled()
})

it("consulta as mesmas ofertas a cada abertura e reflete mudanças de ativação nos dois sentidos", async () => {
  let firstActive = false
  const test = setup((id) => (firstActive === (id === row(0).itemId) ? "active" : "inactive"))
  for (const active of [false, true]) {
    firstActive = active
    test.apply.mockClear()
    await test.scan([row(0), row(1), row(0)])
    expect(test.confirmed()).toEqual([
      { itemId: row(0).itemId, active },
      { itemId: row(1).itemId, active: !active },
    ])
  }
  expect(test.request).toHaveBeenCalledTimes(2)
  expect(test.request.mock.calls[0]).toEqual(test.request.mock.calls[1])
  expect(vi.getTimerCount()).toBe(0)
})

it("descarta a leitura anterior em voo ao reabrir o mesmo produto", async () => {
  const test = setup()
  test.request.mockResolvedValueOnce(response([{ itemId: row(0).itemId, state: "inactive" }]))
  const previous = test.scan(rows(1))
  await test.scan(rows(1))
  await previous
  expect(test.request).toHaveBeenCalledTimes(2)
  expect(test.confirmed()).toEqual([{ itemId: row(0).itemId, active: true }])
})

it("mantém a pausa após restrição e não repete os resultados do lote parcial ao reabrir", async () => {
  const test = setup()
  test.request.mockResolvedValueOnce(
    response([
      { itemId: row(0).itemId, state: "inactive" },
      { itemId: row(1).itemId, state: "rate_limited" },
    ]),
  )
  await test.scan(rows(2))
  expect(test.confirmed()).toEqual([{ itemId: row(0).itemId, active: false }])
  test.apply.mockClear()
  vi.advanceTimersByTime(29_999)
  await test.scan(rows(2))
  expect(test.request).toHaveBeenCalledTimes(1)
  expect(test.apply).not.toHaveBeenCalled()
  expect(test.trace).toHaveBeenLastCalledWith(null, "flex_pause")
  vi.advanceTimersByTime(1)
  await test.scan(rows(2))
  expect(test.request).toHaveBeenCalledTimes(2)
  expect(test.confirmed()).toEqual(rows(2).map(({ itemId }) => ({ itemId, active: true })))
})

it("não guarda estados indeterminados como inativos", async () => {
  const test = setup((id) => (id === row(0).itemId ? "active" : "not_found"))
  await test.scan(rows(2))
  test.apply.mockClear()
  await test.scan(rows(2))
  expect(test.request.mock.lastCall?.[1].candidate_ids).toBe(
    rows(2)
      .map((r) => r.itemId)
      .join(","),
  )
  expect(test.confirmed()).toEqual([{ itemId: row(0).itemId, active: true }])
})

it("isola os resultados entre aberturas e não inclui destino, estoque ou variante", async () => {
  const test = setup()
  const local = { variant: "variante-local", destination: "destino-local" }
  const offer = { ...row(0), stock: "estoque-local" }
  await test.scan([offer], local)
  test.apply.mock.calls[0][0][0].active = false
  await test.scan([offer], local)
  expect(test.request).toHaveBeenCalledTimes(2)
  expect(test.apply.mock.lastCall?.[0][0].active).toBe(true)
  for (const spy of [test.apply, test.trace, test.request])
    expect(JSON.stringify(spy.mock.calls)).not.toContain("-local")
})

it("uma identidade ambígua impede a consulta mesmo após confirmação anterior", async () => {
  const test = setup()
  await test.scan(rows(1))
  test.apply.mockClear()
  await test.scan([row(0), { ...row(0), sellerId: "111" }])
  expect(test.apply).not.toHaveBeenCalled()
  expect(test.request).toHaveBeenCalledTimes(1)
  await test.scan(rows(1))
  expect(test.request).toHaveBeenCalledTimes(2)
})

it.each([{ sellerId: "123" }, { officialStoreId: "77" }, { store: "outra" }, { price: 399 }])(
  "não reaproveita confirmações com oferta divergente %#",
  async (change) => {
    const test = setup()
    await test.scan(rows(1))
    await test.scan([{ ...row(0), ...change }])
    expect(test.request).toHaveBeenCalledTimes(2)
  },
)

it.each([
  { organizationId: "org-b" },
  { product: "MLB999" },
  { destination: "outro" },
  { variant: "nova" },
])("trocar de contexto invalida a consulta em voo %#", async (scope) => {
  const test = setup()
  await test.scan(rows(1))
  test.apply.mockClear()
  const previous = test.scan([row(1)])
  await test.scan(rows(1), scope)
  await previous
  expect(test.request).toHaveBeenCalledTimes(3)
  expect(test.confirmed()).toEqual([{ itemId: row(0).itemId, active: true }])
})

const bridgeSource = readFileSync("extensions/branch-hunter/src/app-bridge.js", "utf8")
const origin = "https://app.example"
function setupBridge() {
  const fetch = vi.fn(async () =>
    Response.json({
      ok: true,
      data: { ...response([{ itemId: "MLB7000", state: "active" }]), unused: "private" },
    }),
  )
  const ask = runInNewContext(
    bridgeSource.replace("export async function", "async function") + "\n;queryBranch",
    {
      location: { origin },
      fetch,
      URLSearchParams,
      AbortSignal,
    },
  )
  const params = { organizationId, product_id: product, candidate_ids: "MLB7000" }
  return { fetch, ask, params }
}

it("ponte do Flex envia somente a empresa, o catálogo e os anúncios ao servidor autenticado", async () => {
  const { fetch, ask, params } = setupBridge()
  const result = await ask(origin, "BRANCH_CATALOG_FLEX", {
    ...params,
    price: 301,
    zip_code: "teste",
    access_token: "segredo",
  })
  expect(result).toEqual(response([{ itemId: "MLB7000", state: "active" }]))
  expect(fetch).toHaveBeenCalledWith(
    "/api/ml/catalog-flex?" + new URLSearchParams(params),
    expect.objectContaining({ credentials: "same-origin", cache: "no-store", mode: "same-origin" }),
  )
})
it("a ponte recusa outra origem, empresa ausente, produto divergente ou troca de empresa", async () => {
  const { ask, fetch, params } = setupBridge()
  expect((await ask(origin + ".other", "BRANCH_CATALOG_FLEX", params)).ok).toBe(false)
  expect((await ask(origin, "BRANCH_CATALOG_FLEX", {})).ok).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
  expect(
    (await ask(origin, "BRANCH_CATALOG_FLEX", { ...params, organizationId: "org-b" })).ok,
  ).toBe(false)
  expect((await ask(origin, "BRANCH_CATALOG_FLEX", { ...params, product_id: "MLB9999" })).ok).toBe(
    false,
  )
})
