import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { load } from "cheerio"
import { it, expect } from "vitest"

const source = readFileSync("extensions/branch-hunter/src/shipping-selected.js", "utf8")
const { read } = runInNewContext(source + "\n;BranchSelectedShipping", {})
const product = "MLB19001"
const row = { itemId: "MLB120000001", price: 129.9, sellerId: "42" }
const base = {
  item_id: row.itemId,
  catalog_product_id: product,
  seller_id: 42,
  price: 129.9,
  currency_id: "BRL",
  logistic_type: "cross_docking",
  shipping_mode: "me2",
}
const track = (data: unknown) => ({ melidata_event: { event_data: data } })
const state = (data: unknown) => ({ components: { track: track(data) } })
const nordic = (initialState: unknown) => {
  const payload = { appProps: { pageProps: { initialState } } }
  return (
    '<script id="__NORDIC_RENDERING_CTX__">_n.ctx.r=' +
    JSON.stringify(payload) +
    ";_n.ctx.r.assets=[];</script>"
  )
}
function parse(html: string, trace?: (...args: unknown[]) => unknown) {
  const $ = load(html)
  return read(
    {
      querySelectorAll: (selector: string) =>
        $(selector)
          .toArray()
          .map((el) => ({
            getAttribute: (k: string) => $(el).attr(k),
            closest: (s: string) => $(el).closest(s).length > 0,
            textContent: $(el).text(),
          })),
    },
    product,
    row,
    row.sellerId,
    trace,
  )
}
it.each(["self_service", "cross_docking", "fulfillment", "xd_drop_off", "drop_off", "turbo"])(
  "reconhece declaração %s sem o selo visual",
  (type) => {
    const data = { ...base, logistic_type: type }
    expect(parse(nordic(state(data)))).toEqual([type])
    expect(parse(nordic({ track: track(data) }))).toEqual([type])
    const json = JSON.stringify({ initialState: state(data) })
    expect(
      parse('<script id="__PRELOADED_STATE__" type="application/json">' + json + "</script>"),
    ).toEqual([type])
    expect(parse("<script>window.__PRELOADED_STATE__ = " + json + ";</script>")).toEqual([type])
  },
)
it("só marca Flex por sinal próprio do item", () => {
  expect(parse(nordic(state({ ...base, shipping_tags: ["self_service_in"] })))).toEqual([
    "cross_docking",
    "self_service",
  ])
  expect(parse(nordic(state({ ...base, shipping: { tags: ["self_service_available"] } })))).toEqual(
    ["cross_docking", "no_flex"],
  )
  expect(parse(nordic(state({ ...base, shipping_mode: "me1", logistic_type: "default" })))).toEqual(
    ["me1"],
  )
  expect(
    parse(
      nordic(
        state({
          ...base,
          logistic_type: undefined,
          shipping_mode: undefined,
          shipping: { logistic_type: "xd_drop_off" },
        }),
      ),
    ),
  ).toEqual(["xd_drop_off"])
})
it.each([
  { item_id: "MLB120000002" },
  { item_id: product },
  { item_id: null },
  { catalog_product_id: "MLB1111" },
  { seller_id: 43 },
  { seller_id: "0042" },
  { catalog_listing: false },
  { price: 19.99 },
  { price: 0 },
  { price: "R$129,90" },
  { price: 129.901 },
  { currency_id: "USD" },
  { variation_id: "2" },
  { variationId: 234 },
  { has_stock: false },
  { site_id: "MLA" },
  { status: "paused" },
  { shipping_tags: ["self_service_out", "self_service_in"] },
  { shipping_mode: "me1" },
  { shipping_mode: "custom" },
  { shipping_mode: "unknown" },
  { shipping: { mode: "me1" } },
  { shipping: { logistic_type: "fulfillment" } },
  { shipping_tags: "self_service_in" },
  { shipping_tags: [42] },
  { shipping_tags: Array(65).fill("self_service_in") },
  { logistic_type: "custom" },
  { logistic_type: "self_service", shipping_tags: ["self_service_available"] },
  {
    logistic_type: undefined,
    free_shipping: true,
    delivery: "Chega hoje",
    tags: ["self_service_in"],
  },
  { logistic_type: "same_day_shipping", boosts: [{ id: "same_day_shipping", status: "boosted" }] },
  { logistic_type: "unknown" },
])("descarta indício incompatível ou insuficiente %#", (fields) => {
  expect(parse(nordic(state({ ...base, ...fields })))).toEqual([])
})
it.each([
  { components: { track: track(base), seller_summary: { seller: { id: "41" } } } },
  { components: { track: track(base), no_stock_status: { state: "VISIBLE" } } },
  { components: { track: track(base) }, track: track({ ...base, logistic_type: "fulfillment" }) },
  { components: { track: track(base) }, track: track({ ...base, item_id: "MLB9" }) },
  { components: { other_sellers: { track: track(base) } } },
  { recommendations: [state(base)] },
  { session: state(base) },
  { seller: state(base) },
  { ...state(base), item_id: "MLB111" },
  { ...state(base), catalog_product_id: "MLB1" },
])("nunca associa vendedores, variações ou contextos distintos %#", (value) => {
  expect(parse(nordic(value))).toEqual([])
})
it("isola strings, valida o formato e só registra código e modalidade", () => {
  const events: unknown[] = []
  const data = {
    ...base,
    title: 'Série "Nova" \\ fim };_n.ctx.r.assets',
    some_private_field: "private",
  }
  const html = nordic({ ...state(data), session: { email: "private" } })
  expect(parse(html, (...args) => events.push(args))).toEqual(["cross_docking"])
  expect(events).toEqual([
    [row.itemId, "tags_absent", []],
    [row.itemId, "promise_absent", []],
    [row.itemId, "selected_ok", ["cross_docking"]],
  ])
  expect(
    parse(html, () => {
      throw new Error("Observer failure")
    }),
  ).toEqual(["cross_docking"])
  expect(parse(html, (_id, _status, value) => (value as string[]).push("self_service"))).toEqual([
    "cross_docking",
  ])
  for (const wrong of [
    html + html,
    html.replace("_n.ctx.r=", "x="),
    html.replace("_n.ctx.r=", "_n.ctx.r=f()||"),
    html.replace("_n.ctx.r.assets=[];", "evil();"),
    html.replace("_n.ctx.r.assets=[];", "_n.ctx.r.assets=[];_n.ctx.r={};"),
    html.replace("<script", "<script src='/asset.js'"),
    html.replace("129.9", "Infinity"),
    html.replace("129.9", "(0)"),
    "<div hidden>" + html + "</div>",
    '<div class="ui-recommendations">' + html + "</div>",
    nordic({ ...state(base), big: "x".repeat(4_000_001) }),
  ])
    expect(parse(wrong)).toEqual([])
})

const flexDelivery = {
  logistic_type: "self_service",
  price: { amount: 0, currency_id: "BRL" },
  origins: [{ item_quantity: 1 }],
}
const readDelivery = (
  promise: unknown,
  fields: Record<string, unknown> = {},
  trace?: (...args: unknown[]) => void,
) =>
  parse(
    nordic(state({ ...base, logistic_type: "xd_drop_off", ...fields, shipping_promise: promise })),
    trace,
  )
it("confere Flex explícito no endereço sem copiar dados da entrega para o relatório", () => {
  const calls: unknown[] = []
  expect(
    readDelivery(
      {
        destination: "privado",
        destination_data: { country: { id: "BR" } },
        address_options: [{ logistic_type: "cross_docking" }, flexDelivery],
        agency_options: [{ logistic_type: "drop_off" }],
      },
      {},
      (...args) => calls.push(args),
    ),
  ).toEqual(["xd_drop_off", "self_service"])
  expect(calls).toContainEqual([row.itemId, "promise_flex", []])
  expect(JSON.stringify(calls)).not.toMatch(/privado|destination|origins/)
})
it.each([
  { address_options: [], agency_options: [flexDelivery] },
  { address_options: [{ method_type: "same_day", free_shipping: true }] },
  { address_options: flexDelivery },
  { address_options: Array(65).fill(flexDelivery) },
  { address_options: [null, "self_service"] },
  { address_options: [flexDelivery], showing_cart_promise: true },
  { address_options: [flexDelivery], showing_upselling: true },
  { address_options: [flexDelivery], destination_data: { country: { id: "AR" } } },
  { address_options: [flexDelivery], seller_id: 43 },
  { address_options: [flexDelivery], item_id: "MLB123" },
  ...[
    { item_id: "MLB123" },
    { seller_id: 999 },
    { available: false },
    { enabled: false },
    { status: "inactive" },
    { variation_id: 123 },
    { price: { currency_id: "ARS" } },
    { catalog_product_id: "MLB123" },
    { shipping_mode: "me1" },
    { site_id: "MLM" },
    { quantity: 2 },
    { origins: [{ item_quantity: 4 }] },
    { origins: [{ item_quantity: 1 }, { item_quantity: 1 }] },
  ].map((fields) => ({ address_options: [{ ...flexDelivery, ...fields }] })),
])(
  "preserva a Agência sem inventar Flex a partir de opções insuficientes ou incompatíveis %#",
  (promise) => {
    expect(readDelivery(promise)).toEqual(["xd_drop_off"])
  },
)
it("uma opção de endereço não anula a negativa da ficha nem habilita ME1", () => {
  const calls: unknown[] = []
  const promise = { address_options: [flexDelivery] }
  expect(
    readDelivery(promise, { shipping_tags: ["self_service_out"] }, (...args) => calls.push(args)),
  ).toEqual(["xd_drop_off", "no_flex"])
  expect(calls).toContainEqual([row.itemId, "promise_conflict", []])
  expect(readDelivery(promise, { shipping_mode: "me1", logistic_type: "default" })).toEqual(["me1"])
})

it.each([
  [{}, "tags_absent"],
  [{ shipping_tags: [] }, "tags_empty"],
  [{ shipping: { tags: ["unused-private"] } }, "tags_other"],
  [{ shippingTags: ["self_service_in"] }, "tags_flex"],
  [{ shipping_tags: ["self_service_out"] }, "tags_inactive"],
] as const)("registra apenas a situação das tags de envio %#", (data, code) => {
  const events: unknown[] = []
  parse(nordic(state({ ...base, ...data })), (...args) => events.push(args))
  expect(events).toContainEqual([row.itemId, code, []])
  expect(JSON.stringify(events)).not.toContain("unused-private")
})
it("ignora o Flex sugerido na promessa com várias unidades", () => {
  expect(readDelivery({ address_options: [flexDelivery] }, { quantity: 2 })).toEqual([
    "xd_drop_off",
  ])
})

it.each(["xd_drop_off", "cross_docking", "fulfillment"])(
  "conserva %s e Flex declarados em campos separados da mesma oferta",
  (carrier) => {
    for (const [primary, secondary] of [
      [carrier, "self_service"],
      ["self_service", carrier],
    ]) {
      const data = { ...base, logistic_type: primary, shipping: { logistic_type: secondary } }
      expect(parse(nordic(state(data)))).toEqual([carrier, "self_service"])
      expect(parse(nordic(state({ ...data, shipping_tags: ["self_service_out"] })))).toEqual([])
      expect(parse(nordic(state({ ...data, shipping_mode: "me1" })))).toEqual([])
      expect(parse(nordic(state({ ...data, seller_id: 998 })))).toEqual([])
      expect(parse(nordic(state({ ...data, item_id: "MLB123" })))).toEqual([])
      expect(
        parse(
          nordic(
            state({
              ...data,
              shipping_logistic_type: carrier === "fulfillment" ? "cross_docking" : "fulfillment",
            }),
          ),
        ),
      ).toEqual([])
    }
  },
)

it("lê a unidade como texto decimal canônico sem aceitar coerção de quantidade", () => {
  const promise = {
    address_options: [{ ...flexDelivery, quantity: "1", origins: [{ item_quantity: "1" }] }],
  }
  expect(readDelivery(promise, { item_quantity: "1" })).toEqual(["xd_drop_off", "self_service"])
  for (const value of ["01", "1.0", true, "2", ["1"], "1 unidade", 2])
    expect(readDelivery(promise, { item_quantity: value })).toEqual(["xd_drop_off"])
})

it("registra os bloqueios simultâneos de Flex sem copiar dados privados", () => {
  const events: unknown[] = []
  const promise = {
    showing_cart_promise: true,
    showing_upselling: true,
    destination_data: { country: { id: "privado" } },
    address_options: [
      {
        ...flexDelivery,
        seller_id: 123,
        enabled: false,
        origins: [{ item_quantity: 2, city: "privado" }],
      },
    ],
  }
  expect(readDelivery(promise, { quantity: 3 }, (...args) => events.push(args))).toEqual([
    "xd_drop_off",
  ])
  for (const code of [
    "promise_flex_seen",
    "promise_flex_blocked",
    "promise_cart",
    "promise_upsell",
    "promise_country",
    "promise_seller",
    "promise_unavailable",
    "promise_quantity",
    "promise_origin",
  ])
    expect(events).toContainEqual([row.itemId, code, []])
  expect(events).not.toContainEqual([row.itemId, "promise_flex", []])
  expect(JSON.stringify(events)).not.toMatch(/privado|123|city|destination_data/)
})

it.each([
  [{}, "promise_options_absent"],
  [{ address_options: "privado" }, "promise_options_format"],
  [{ address_options: Array(65).fill(flexDelivery) }, "promise_options_large"],
  [{ address_options: [] }, "promise_empty"],
  [{ address_options: [{ method_type: "same_day" }] }, "promise_no_type"],
  [{ address_options: [{ logistic_type: "cross_docking" }] }, "promise_other"],
  [{ address_options: [{ ...flexDelivery, origins: [{}, {}] }] }, "promise_origin_multiple"],
  [{ address_options: [{ ...flexDelivery, variation_id: "123" }] }, "promise_variant"],
  [{ address_options: [{ ...flexDelivery, site_id: "MLM" }] }, "promise_site"],
  [{ address_options: [{ ...flexDelivery, item_id: "MLB999" }] }, "promise_item"],
  [{ address_options: [{ ...flexDelivery, catalog_product_id: "MLB999" }] }, "promise_catalog"],
  [{ address_options: [{ ...flexDelivery, shipping_mode: "me1" }] }, "promise_mode"],
  [{ address_options: [{ ...flexDelivery, price: { currency_id: "ARS" } }] }, "promise_currency"],
] as const)("indica a causa específica da opção sem aceitar Flex %#", (promise, reason) => {
  const events: unknown[] = []
  expect(readDelivery(promise, {}, (...args) => events.push(args))).toEqual(["xd_drop_off"])
  expect(events).toContainEqual([row.itemId, reason, []])
  expect(events).not.toContainEqual([row.itemId, "promise_flex", []])
})
it("uma entrega inválida não contamina outra opção Flex habilitada", () => {
  const calls: unknown[] = []
  expect(
    readDelivery(
      { address_options: [{ ...flexDelivery, available: false }, flexDelivery] },
      {},
      (...args) => calls.push(args),
    ),
  ).toEqual(["xd_drop_off", "self_service"])
  expect(calls).toContainEqual([row.itemId, "promise_flex", []])
  expect(calls).not.toContainEqual([row.itemId, "promise_flex_blocked", []])
})

it.each([
  { item_id: "MLB88" },
  { seller_id: "77" },
  { catalog_product_id: "MLB9" },
  { enabled: false },
  { variation_id: 22 },
  { quantity: 2 },
])("rejeita declaração de Flex em outro contexto de envio %#", (attrs) => {
  const shipping = { logistic_type: "self_service", ...attrs }
  expect(parse(nordic(state({ ...base, shipping })))).toEqual([])
})

const explicitFlex = {
  logisticType: "self_service",
  itemId: row.itemId,
  sellerId: row.sellerId,
  catalogProductId: product,
  siteId: "MLB",
  shippingMode: "me2",
  itemQuantity: "1",
  status: "active",
}
it("lê o tipo explícito de envio na ficha conferida sem perder o canal principal", () => {
  expect(parse(nordic(state({ ...base, shipping: explicitFlex })))).toEqual([
    "cross_docking",
    "self_service",
  ])
  const camel = {
    itemId: row.itemId,
    sellerId: 42,
    catalogProductId: product,
    logisticType: "xd_drop_off",
    shippingPromise: { addressOptions: [{ ...explicitFlex, origins: [{ itemQuantity: 1 }] }] },
  }
  const events: unknown[] = []
  expect(parse(nordic(state(camel)), (...args) => events.push(args))).toEqual([
    "xd_drop_off",
    "self_service",
  ])
  expect(events).toContainEqual([row.itemId, "promise_flex", []])
  expect(readDelivery({ address_options: [explicitFlex] })).toEqual(["xd_drop_off", "self_service"])
  expect(readDelivery({ addressOptions: [flexDelivery] })).toEqual(["xd_drop_off", "self_service"])
})

it.each([
  { status: "inactive" },
  { isActive: false },
  { isEnabled: false },
  { active: false },
  { hasFlex: false },
  { flexActive: false },
  { itemId: "MLB2" },
  { sellerId: "44" },
  { catalogProductId: "MLB2" },
  { itemQuantity: 2 },
  { variationId: 19 },
  { logistic_type: "cross_docking" },
])("não ativa Flex com envio desativado ou contraditório na própria ficha %#", (attrs) => {
  const shipping = { ...explicitFlex, ...attrs }
  expect(parse(nordic(state({ ...base, shipping })))).not.toContain("self_service")
})

it.each([
  { sellerId: 99 },
  { itemId: "MLB2" },
  { catalogProductId: "MLB2" },
  { shippingMode: "me1" },
  { logisticType: "self_service" },
  { catalogListing: false },
  { hasStock: false },
  { itemQuantity: 4 },
  { siteId: "MLM" },
  { currencyId: "USD" },
])("não mistura aliases conflitantes no evento principal %#", (fields) => {
  const data = { ...base, ...fields, shipping: explicitFlex }
  expect(parse(nordic(state(data)))).not.toContain("self_service")
})

it.each([
  [{ itemId: "MLB999" }, "promise_item"],
  [{ sellerId: 19 }, "promise_seller"],
  [{ seller: { id: 43 } }, "promise_seller"],
  [{ catalogProductId: "MLB999" }, "promise_catalog"],
  [{ itemQuantity: "2" }, "promise_quantity"],
  [{ variationId: 1 }, "promise_variant"],
  [{ siteId: "MLA" }, "promise_site"],
  [{ price: { currencyId: "USD" } }, "promise_currency"],
  [{ shippingMode: "me1" }, "promise_mode"],
  [{ isAvailable: false }, "promise_unavailable"],
  [{ flexActive: false }, "promise_unavailable"],
  [{ showingCartPromise: true }, "promise_cart"],
  [{ showingUpselling: true }, "promise_upsell"],
  [{ destinationData: { country: { id: "AR" } } }, "promise_country"],
] as const)("isola identidade e ativação na promessa, opção e origem %#", (bad, code) => {
  const option = { ...flexDelivery, item_id: row.itemId, seller_id: 42 }
  for (const promise of [
    { ...bad, addressOptions: [option] },
    { addressOptions: [{ ...option, ...bad }] },
    { addressOptions: [{ ...option, origins: [bad] }] },
  ]) {
    const events: unknown[] = []
    expect(readDelivery(promise, {}, (...args) => events.push(args))).toEqual(["xd_drop_off"])
    expect(events).toContainEqual([row.itemId, code, []])
    expect(events).toContainEqual([row.itemId, "promise_flex_blocked", []])
  }
})

it("mantém Agência quando há opções ambíguas, ativação falsa ou só indícios de prazo", () => {
  const offer = { addressOptions: [explicitFlex] }
  expect(readDelivery(offer, { shippingPromise: { addressOptions: [] } })).toEqual(["xd_drop_off"])
  expect(readDelivery(offer, { hasFlex: false })).toEqual(["xd_drop_off"])
  expect(readDelivery(offer, { shipping: { itemQuantity: 2 } })).toEqual(["xd_drop_off"])
  for (const promise of [
    { ...offer, address_options: [] },
    { addressOptions: [{ ...explicitFlex, logistic_type: "cross_docking" }] },
    { addressOptions: [{ hasFlex: true, methodType: "same_day" }] },
    { agencyOptions: [explicitFlex] },
  ])
    expect(readDelivery(promise)).toEqual(["xd_drop_off"])
})

const additional = (changes: Record<string, unknown> = {}) =>
  '<script>melidata("add","event_data",' +
  JSON.stringify({ ...base, logistic_type: "self_service", ...changes }) +
  ");</script>"

it.each(["xd_drop_off", "cross_docking", "fulfillment"])(
  "preserva %s e identifica o Flex adicional mesmo sem o selo visual",
  (logistic_type) => {
    const original = nordic(state({ ...base, logistic_type }))
    const events: unknown[] = []
    const html =
      original +
      additional({
        user_product_id: "MLBU1234567",
        title: 'Aspas " e \\ });',
        private_field: "privado",
      }).replace(
        'melidata("add","event_data",',
        "melidata('add', 'site', 'MLB'); window.melidata( 'add', 'event_data', ",
      )
    expect(parse(html, (...args) => events.push(args))).toEqual([logistic_type, "self_service"])
    for (const code of ["inline_match", "inline_flex", "selected_user_product"])
      expect(events).toContainEqual([row.itemId, code, []])
    expect(JSON.stringify(events)).not.toMatch(/privado|MLBU|Aspas/)
  },
)

it("exige catálogo, preço e vendedor da oferta se houver apenas o evento adicional", () => {
  expect(parse(additional())).toEqual(["self_service"])
  for (const changes of [{ catalog_product_id: null }, { price: null }, { seller_id: null }])
    expect(parse(additional(changes))).toEqual([])
  expect(
    parse(additional({ logistic_type: "xd_drop_off", shipping_tags: ["self_service_in"] })),
  ).toEqual(["xd_drop_off", "self_service"])
})

it("lê pageState.initialState e rejeita blocos ambíguos", () => {
  const initialState = state(base)
  const wrap = (obj: unknown) =>
    '<script id="__PRELOADED_STATE__">' + JSON.stringify(obj) + "</script>" + additional()
  expect(parse(wrap({ pageState: { initialState } }))).toEqual(["cross_docking", "self_service"])
  expect(parse(wrap({ initialState, pageState: { initialState } }))).toEqual([])
})

it.each([
  { item_id: "MLB12345" },
  { seller_id: 43 },
  { seller_id: null },
  { sellerId: 43 },
  { item_status: "paused" },
  { status: "inactive" },
  { variation_id: 3 },
  { catalog_product_id: "MLB123" },
  { price: 1 },
  { currency_id: "ARS" },
  { quantity: 2 },
  { shipping_mode: "me1" },
  { has_flex: false },
  { shipping_tags: ["self_service_out"] },
  { logistic_type: "fulfillment" },
  { user_product_id: "MLBU55" },
  { shipping: { seller_id: 333 } },
  { shipping: { user_product_id: "MLBU33" } },
  { has_stock: false },
  { logistic_type: undefined, delivery: "Chega hoje" },
  { logistic_type: undefined, tags: ["self_service_in"] },
])("ignora dado adicional incompatível e preserva a modalidade base %#", (changes) => {
  const original = nordic({ ...state(base), user_product_id: "MLBU44" })
  expect(parse(original + additional(changes))).toEqual(["cross_docking"])
})

it("nenhum sinal de Flex prevalece sobre uma negativa explícita do mesmo anúncio", () => {
  const on = nordic(state({ ...base, shipping_tags: ["self_service_in"] }))
  const off = nordic(state({ ...base, shipping_tags: ["self_service_out"] }))
  expect(
    parse(
      on + additional({ logistic_type: base.logistic_type, shipping_tags: ["self_service_out"] }),
    ),
  ).toEqual(["cross_docking"])
  expect(parse(on + additional({ has_flex: false }))).toEqual(["cross_docking"])
  expect(parse(off + additional())).toEqual(["cross_docking"])
  expect(parse(on + additional({ seller_id: 101, has_flex: false }))).toEqual([
    "cross_docking",
    "self_service",
  ])
})

it("ignora scripts de terceiros, exemplos, valores dinâmicos e dados de recomendações", () => {
  const primary = nordic(state(base))
  const literal = additional()
  const call = literal.slice(8, -9)
  for (const other of [
    literal + literal,
    literal.replace("<script>", '<script src="x">'),
    literal.replace("<script>", '<script type="application/json">'),
    '<div class="ui-recommendations">' + literal + "</div>",
    "<div hidden>" + literal + "</div>",
    "<script>/* " + call + " */</script>",
    "<script>// " + call + "</script>",
    "<script>const s=';" + call + "';</script>",
    "<script>function demo(){;" + call + "}</script>",
    "<script>if (false) " + call + "</script>",
    literal.replace("129.9", "getPrice()"),
    literal.replace("129.9", '"not a price"'),
    literal.replace(");", ".other);"),
    additional({ large: "x".repeat(1500001) }),
    literal.replace("129.9", "[".repeat(191) + "0" + "]".repeat(191)),
  ])
    expect(parse(primary + other)).toEqual(["cross_docking"])
})

it.each(["xd_drop_off", "self_service"])(
  "distingue o sinal bruto %s antes da recusa por quantidade sem trocar o selo",
  (type) => {
    const primary = {
      ...base,
      logistic_type: "xd_drop_off",
      quantity: 4,
      shipping_promise: { address_options: [{ logistic_type: "xd_drop_off" }] },
    }
    const logged: unknown[] = []
    const html = nordic(state(primary)) + additional({ quantity: 4, logistic_type: type })
    const actual = parse(html, (_, code) => logged.push(code))
    expect(actual).toEqual(["xd_drop_off"])
    expect(parse(html)).toEqual(actual)
    expect(logged).toEqual(
      expect.arrayContaining([
        "inline_seen",
        "inline_quantity",
        "primary_quantity",
        "inline_rejected",
        "tags_absent",
        "promise_quantity",
        "promise_other",
        "selected_ok",
      ]),
    )
    expect(logged).not.toContain("inline_flex")
    if (type === "self_service") {
      expect(logged).toEqual(
        expect.arrayContaining(["inline_type_hint", "inline_rejected_hint", "inline_root_only"]),
      )
    } else {
      expect(logged).toEqual(expect.arrayContaining(["inline_no_hint", "inline_same_type"]))
      expect(logged).not.toContain("inline_rejected_hint")
      expect(logged).not.toContain("inline_root_only")
    }
  },
)
it.each([
  [{ seller_id: null }, "inline_owner_missing"],
  [{ seller_id: 43 }, "inline_owner_mismatch"],
  [{ quantity: 4, seller_id: 43 }, "inline_owner_mismatch"],
  [{ price: 1 }, "inline_price"],
  [{ item_quantity: 4 }, "inline_item_quantity"],
  [{ shipping: { quantity: 4 } }, "inline_shipping_quantity"],
  [{ item_status: "paused" }, "inline_item_inactive"],
  [{ user_product_id: "invalid" }, "inline_up_invalid"],
  [{ variation_id: 2 }, "inline_context"],
  [{ shipping_tags: "self_service_in" }, "inline_format"],
  [{ shipping_mode: "me1" }, "inline_service_conflict"],
  [{ has_flex: false }, "inline_flex_conflict"],
] as const)("explica a recusa em separado %#", (fields, reason) => {
  const logs: unknown[] = []
  const combined =
    nordic(state(base)) +
    additional({ ...fields, token: "NAO_EXPORTAR", buyer: { name: "NAO_EXPORTAR" } })
  expect(parse(combined, (...trace) => logs.push(trace))).toEqual(["cross_docking"])
  expect(logs).toContainEqual([row.itemId, reason, []])
  expect(logs).toContainEqual([row.itemId, "inline_rejected_hint", []])
  expect(JSON.stringify(logs)).not.toMatch(/NAO_EXPORTAR|inline_root_only|inline_match/)
})
it("identifica tags e opções antes de verificar o vendedor, sem usá-las como confirmação", () => {
  const logged: unknown[] = []
  const html =
    nordic(state(base)) +
    additional({
      seller_id: 43,
      logistic_type: "cross_docking",
      shipping: { tags: ["self_service_in"] },
      shippingPromise: { addressOptions: [{ logisticType: "self_service" }] },
    })
  expect(parse(html, (_, code) => logged.push(code))).toEqual(["cross_docking"])
  expect(logged).toEqual(
    expect.arrayContaining(["inline_tag_hint", "inline_option_hint", "inline_rejected_hint"]),
  )
  expect(logged).not.toContain("inline_flex")
})
it("não conta indícios de outro anúncio, recomendações ou promessas só de prazo", () => {
  for (const secondary of [
    additional({ item_id: "MLB4444" }),
    "<div hidden>" + additional() + "</div>",
    additional({
      logistic_type: "xd_drop_off",
      shipping_promise: { address_options: [{ method: "same_day" }] },
      title: "self_service",
      has_flex: true,
    }),
  ]) {
    const logs: unknown[] = []
    expect(
      parse(nordic(state({ ...base, logistic_type: "xd_drop_off" })) + secondary, (_, code) =>
        logs.push(code),
      ),
    ).toEqual(["xd_drop_off"])
    expect(logs).not.toContain("inline_type_hint")
    expect(logs).not.toContain("inline_option_hint")
    expect(logs).not.toContain("inline_tag_hint")
  }
})
it("permite testar a quantidade da raiz da ficha sem liberar quantidade de entrega ou de compra", () => {
  const primary = nordic(state({ ...base, quantity: 4 }))
  const traces: unknown[] = []
  expect(parse(primary + additional(), (_, code) => traces.push(code))).toEqual(["cross_docking"])
  expect(traces).toContain("inline_root_only")
  expect(traces).toContain("inline_probe_run")
  for (const changes of [
    { item_quantity: 3 },
    { shipping: { quantity: 2 } },
    { price: 42 },
    { seller_id: 44 },
  ]) {
    const logs: unknown[] = []
    expect(
      parse(primary + additional({ quantity: 4, ...changes }), (_, code) => logs.push(code)),
    ).toEqual(["cross_docking"])
    expect(logs).not.toContain("inline_root_only")
  }
})

it.each([
  [undefined, "", "inline_up_blank"],
  [undefined, 55, "inline_up_format"],
  ["MLBU55", "MLBU56", "inline_up_conflict"],
  ["", "MLBU56", "inline_up_mixed"],
] as const)(
  "separa a causa de UP recusado sem aceitar o Flex nem registrar IDs %#",
  (first, second, reason) => {
    const logs: unknown[] = []
    const html =
      nordic({ ...state(base), user_product_id: first }) +
      additional({ user_product_id: second, quantity: 3 })
    expect(parse(html, (_, code) => logs.push(code))).toEqual(["cross_docking"])
    expect(logs).toEqual(expect.arrayContaining(["inline_up_invalid", reason]))
    expect(JSON.stringify(logs)).not.toMatch(/MLBU|inline_probe_run|inline_root_only/)
  },
)
