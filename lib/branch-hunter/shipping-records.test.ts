import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { load } from "cheerio"
import { expect, it } from "vitest"

const source = readFileSync("extensions/branch-hunter/src/shipping-records.js", "utf8")
const { read } = runInNewContext(source + "\n;BranchShippingRecords", {})
const components = readFileSync("extensions/branch-hunter/src/shipping-components.js", "utf8")
const { read: readModels } = runInNewContext(
  components + "\n" + source + "\n;BranchShippingRecords",
  {},
)
const product = "MLB68773047"
const offer = {
  item_id: "MLB111",
  catalog_product_id: product,
  price: 290.5,
  currency_id: "BRL",
  seller_id: 42,
  shipping: { logistic_type: "xd_drop_off", tags: ["self_service_in"] },
}
const markup = (data: unknown, id = "catalog-offers") =>
  '<script type="application/json" id="' + id + '">' + JSON.stringify(data) + "</script>"
const paged = (results: unknown[]) => ({
  paging: { offset: 0, total: results.length, limit: 20 },
  results,
})
type Trace = (id: string | null, code: string, signal?: Record<string, unknown>) => void
function page(html: string, trace?: Trace, reader = read) {
  const $ = load(html)
  return reader(
    {
      querySelectorAll: (selector: string) =>
        $(selector)
          .toArray()
          .map((el) => ({
            getAttribute: (key: string) => $(el).attr(key),
            closest: (selector: string) => $(el).closest(selector).length > 0,
            textContent: $(el).text(),
          })),
    },
    product,
    trace,
  )
}
it("registra apenas decisões locais, incluindo a confirmação tardia do vendedor", () => {
  const events: unknown[] = []
  const lookup = page(
    markup(
      paged([
        { ...offer, seller_address: { street: "privado" }, permalink: "https://example.org" },
        { ...offer, item_id: "MLB222" },
      ]),
    ),
    (...event) => events.push(event),
  )
  expect(events).toEqual([[null, "json_paged"]])
  for (const seller of [null, null, "55", "55"]) {
    expect(lookup(offer.item_id, offer.price, seller)).toBeNull()
  }
  const signal = { logistics: "xd_drop_off", flexActive: true, unclearMode: false }
  expect(lookup(offer.item_id, offer.price, 42)).toEqual(signal)
  expect(lookup(offer.item_id, offer.price, "42")).toEqual(signal)
  expect(lookup(offer.item_id, 5, "42")).toBeNull()
  expect(lookup("not an item", 5, "42")).toBeNull()
  expect(lookup("MLB444", 5, "42")).toBeNull()
  expect(lookup("MLB444", 5, "42")).toBeNull()
  expect(events).toEqual([
    [null, "json_paged"],
    [offer.item_id, "json_wait_seller"],
    [offer.item_id, "json_seller"],
    [offer.item_id, "json_ok", signal],
    [offer.item_id, "json_price"],
    ["MLB444", "json_missing"],
  ])
})
it("isola erros e alterações do observador do resultado entregue à calculadora", () => {
  const lookup = page(markup(paged([offer])), (_id, _code, signal) => {
    if (signal) signal.logistics = "fulfillment"
    throw new Error("erro do relatório")
  })
  expect(lookup(offer.item_id, offer.price, 42)).toEqual({
    logistics: "xd_drop_off",
    flexActive: true,
    unclearMode: false,
  })
  expect(lookup(offer.item_id, offer.price, "1")).toBeNull()
  expect(lookup(offer.item_id, offer.price, "42")?.logistics).toBe("xd_drop_off")
})
it("diferencia os motivos de recusa sem expor dados dos registros descartados", () => {
  const failures = [
    [{ catalog_product_id: "MLB777" }, "json_catalog"],
    [{ id: "MLB777" }, "json_id"],
    [{ currency_id: "USD" }, "json_price"],
    [{ seller_id: "privado" }, "json_seller"],
    [{ variations: [{ id: 23 }] }, "json_variant"],
    [{ status: "deleted" }, "json_inactive"],
    [{ shipping: { tags: ["mandatory_free_shipping"] } }, "json_no_signal"],
    [{ shipping: { tags: ["self_service_in", "self_service_out"] } }, "json_conflict"],
  ] as const
  for (const [patch, code] of failures) {
    const events: unknown[] = []
    const lookup = page(markup({ ...offer, ...patch }), (...event) => events.push(event))
    expect(lookup(offer.item_id, offer.price, "42")).toBeNull()
    expect(events).toEqual([[offer.item_id, code]])
  }
})
it("separa documento sem JSON, formato rejeitado e excesso sem aprovação parcial", () => {
  for (const [html, code] of [
    [markup(offer, "session"), "json_absent"],
    [markup({ session: "privada" }), "json_format"],
    ['<script type="application/json">dados inválidos</script>', "json_format"],
    [markup(offer).repeat(13), "json_limit"],
    [markup(Array(101).fill(offer)), "json_limit"],
  ]) {
    const events: unknown[] = []
    const lookup = page(html, (...event) => events.push(event))
    expect(lookup(offer.item_id, offer.price, 42)).toBeNull()
    expect(events[0]).toEqual([null, code])
    expect(JSON.stringify(events)).not.toContain("json_ok")
  }
})
it("o diagnóstico fica limitado ao documento e a 100 anúncios consultados", () => {
  const events: unknown[] = []
  const lookup = page(markup(offer), (...event) => events.push(event))
  for (let id = 1; id <= 350; id++) lookup("MLB" + id, offer.price, 42)
  expect(events).toHaveLength(100)
  expect(lookup(offer.item_id, offer.price, 42)?.logistics).toBe("xd_drop_off")
  const fresh = page(markup(offer), (...event) => events.push(event))
  expect(fresh(offer.item_id, offer.price, 42)?.logistics).toBe("xd_drop_off")
  expect(events).toHaveLength(101)
})
it("mantém os registros da mesma loja com o mesmo preço separados por anúncio", () => {
  const lookup = page(
    markup({
      id: product,
      offers: [
        offer,
        {
          ...offer,
          item_id: "MLB222",
          price: "290.50",
          shipping: { mode: "me1", tags: ["self_service_out"] },
        },
      ],
    }),
  )
  expect(lookup("MLB111", 290.5, "42")).toEqual({
    logistics: "xd_drop_off",
    flexActive: true,
    unclearMode: false,
  })
  expect(lookup("MLB222", 290.5, 42)).toEqual({
    logistics: "me1",
    flexActive: false,
    unclearMode: false,
  })
  expect(lookup("MLB111", 290.5, "24")).toBeNull()
  expect(lookup("MLB111", 290.5, null)).toBeNull()
  expect(lookup("MLB222", 299, 42)).toBeNull()
  expect(lookup("MLB333", 290.5, 42)).toBeNull()
})
it("lê ofertas paginadas apenas com anúncio, catálogo, vendedor e preço confirmados", () => {
  const lookup = page(
    markup(paged([offer, { ...offer, item_id: "MLB222", shipping: { mode: "me1" } }])) +
      markup({
        paging: { total: 3, offset: 2 },
        results: [{ ...offer, item_id: "MLB333", seller_id: null, seller: { id: "42" } }],
      }),
  )
  expect(lookup("MLB111", 290.5, 42)).toEqual({
    logistics: "xd_drop_off",
    flexActive: true,
    unclearMode: false,
  })
  expect(lookup("MLB222", 290.5, "42")?.logistics).toBe("me1")
  expect(lookup("MLB333", 290.5, "42")?.flexActive).toBe(true)
  expect(lookup("MLB111", 290.5, null)).toBeNull()
  expect(lookup("MLB111", 290.5, "24")).toBeNull()
  expect(lookup("MLB111", 290.51, 42)).toBeNull()
  expect(lookup("MLB444", 290.5, 42)).toBeNull()
})
it("recusa paginação inconsistente ou misturada a outros blocos", () => {
  const valid = paged([offer])
  for (const data of [
    { results: [offer] },
    { paging: {}, results: [offer] },
    { ...valid, paging: { total: 0 } },
    { ...valid, paging: { total: 1, offset: -1 } },
    { ...valid, paging: { total: 1, offset: 1 } },
    { ...valid, paging: { total: 1, limit: 0 } },
    { ...valid, paging: { total: "1" } },
    { ...valid, paging: { total: 1, session: {} } },
    { ...valid, query: "ferro" },
    { ...valid, items: [offer] },
    { ...valid, offers: [offer] },
    { ...valid, recommendations: [] },
    { ...valid, user: {} },
    { state: valid },
  ])
    expect(page(markup(data))(offer.item_id, offer.price, 42)).toBeNull()
})
it("rejeita resultados sem vendedor, de outra variante ou com sinais contraditórios", () => {
  for (const patch of [
    { item_id: undefined, id: offer.item_id },
    { seller_id: null, official_store_id: 42 },
    { seller: { id: 24 } },
    { variation_id: 9 },
    { variations: [{ id: 9 }] },
    { catalog_product_id: "MLB999" },
    { catalog_product_id: null },
    { currency_id: "USD" },
    { status: "paused" },
  ]) {
    const lookup = page(markup(paged([{ ...offer, ...patch }])))
    expect(lookup(offer.item_id, offer.price, 42)).toBeNull()
  }
  const conflict = { ...offer, shipping: { logistic_type: "fulfillment" } }
  const lookup = page(markup(offer) + markup(paged([conflict])) + markup(offer))
  expect(lookup(offer.item_id, offer.price, 42)).toBeNull()
})
it("reconhece Flex explícito sem atribuir outro serviço e não mistura leituras", () => {
  const first = page(
    markup([{ ...offer, seller_id: null, shipping: { logistic_type: "self_service" } }], ""),
  )
  expect(first(offer.item_id, offer.price, null)).toEqual({
    logistics: null,
    flexActive: true,
    unclearMode: false,
  })
  expect(page("")(offer.item_id, offer.price, null)).toBeNull()
})
const winner = {
  item_id: offer.item_id,
  seller_id: 42,
  price: 290.5,
  original_price: 310,
  currency_id: "BRL",
  category_id: "MLB456",
  listing_type_id: "gold_pro",
  seller_address: { state: { id: "BR-SP" } },
  seller: { id: "42", reputation_level_id: "5_green" },
  official_store_id: 123,
  warranty: "12 meses",
  sale_terms: [],
  tags: ["catalog"],
  international_delivery_mode: "none",
  item_override_attributes: [],
  accepts_mercadopago: true,
  shipping: { mode: "me2", ...offer.shipping },
}
const productRecord = {
  id: product,
  domain_id: "MLB-IRONS",
  name: "Ferro",
  site_id: "MLB",
  status: "active",
  parent_id: null,
  children_ids: [],
  attributes: [],
  family_name: "Ferro",
  buy_box_winner: winner,
}
it.each([
  { settings: {} },
  { buy_box_winner_price_range: { min: { price: 269.99, currency_id: "BRL" } } },
  { buy_box_activation_date: "2022-04-22T15:20:15Z" },
  { buy_box_winner: { ...winner, tier: "candidate" } },
  { buy_box_winner: { ...winner, deal_ids: ["PROMO"] } },
  { parent_id: "MLB888", buy_box_winner: { ...winner, product_id: "MLB888" } },
])("preserva Agência e Flex com o metadado de catálogo %#", (patch) => {
  const lookup = page(markup({ ...productRecord, ...patch }, "product-data"))
  expect(lookup(offer.item_id, offer.price, 42)).toEqual({
    logistics: "xd_drop_off",
    flexActive: true,
    unclearMode: false,
  })
})
it("ignora frete dentro dos metadados e exige o vencedor direto do catálogo", () => {
  const metadata = {
    settings: { offers: [offer] },
    buy_box_winner_price_range: { min: offer },
    buy_box_activation_date: "2022-04-22T15:20:15Z",
  }
  const direct = { ...winner, tier: "candidate", product_id: product, deal_ids: [offer] }
  const record = { ...productRecord, ...metadata, buy_box_winner: direct }
  for (const data of [
    { ...record, buy_box_winner: { ...direct, shipping: undefined } },
    { ...record, buy_box_winner: { ...direct, catalog_product_id: "MLB999" } },
    { ...record, buy_box_winner: { ...direct, product_id: "MLB999" } },
    { ...record, parent_id: "MLA777", buy_box_winner: { ...direct, product_id: "MLA777" } },
    { ...record, buy_box_winner: { ...direct, recommendations: [offer] } },
    { ...record, recommendations: [offer] },
    { ...record, id: undefined },
    { ...record, id: "MLB999" },
    { ...record, site_id: "MLA" },
    { ...offer, product_id: "MLB999" },
    { ...offer, tier: "candidate" },
  ]) {
    expect(page(markup(data, "product-data"))(offer.item_id, offer.price, 42)).toBeNull()
  }
})
it.each([
  undefined,
  null,
  {},
  { free_shipping: true },
  { free_shipping: false, tags: [] },
  { tags: ["mandatory_free_shipping"] },
  { free_shipping: true, mode: null, logistic_type: null, tags: ["free_shipping"] },
])("uma cópia com envio %o não remove nem cria serviços", (shipping) => {
  const copy = { ...offer, seller_id: "42", price: "290.50", shipping }
  const empty = markup(paged([copy]))
  const confirmed = markup(productRecord, "product-data")
  for (const html of [empty + confirmed, confirmed + empty, empty + confirmed + empty]) {
    const lookup = page(html)
    expect(lookup(offer.item_id, offer.price, 42)).toEqual({
      logistics: "xd_drop_off",
      flexActive: true,
      unclearMode: false,
    })
    expect(lookup(offer.item_id, offer.price, "43")).toBeNull()
    expect(lookup(offer.item_id, offer.price, null)).toBeNull()
  }
  const events: unknown[] = []
  const lookup = page(empty + empty, (...event) => events.push(event))
  expect(lookup(offer.item_id, offer.price, 42)).toBeNull()
  expect(events).toContainEqual([offer.item_id, "json_no_signal"])
})
it.each([
  { seller_id: undefined },
  { seller_id: 43 },
  { price: 290.51 },
  { currency_id: "MXN" },
  { site_id: "MLM" },
  { catalog_product_id: "MLB999" },
  { variation_id: 7 },
  { variations: [{ id: 7 }] },
  { status: "paused" },
  { shipping: { tags: "self_service_in" } },
  { shipping: { tags: ["self_service_out"] } },
  { shipping: { tags: ["unknown_mode"] } },
  { shipping: { tags: ["mandatory_free_shipping", "unknown"] } },
  { shipping: { logistic_type: "unknown" } },
  { shipping: { mode: "unknown" } },
  { shipping: { free_shipping: "true" } },
  { shipping: { free_shipping: true, logisticType: "unknown" } },
  { shipping: { tags: null } },
  { shipping: { tags: Array(65).fill("mandatory_free_shipping") } },
  { shipping: { tags: [null] } },
  { shipping: [] },
])("uma cópia inválida continua impedindo a associação dos serviços %#", (patch) => {
  const copy = { ...offer, shipping: undefined, ...patch }
  const empty = { ...offer, shipping: null }
  for (const rows of [
    [copy, offer],
    [offer, copy],
    [empty, copy, offer],
    [offer, empty, copy, offer],
  ]) {
    expect(page(markup(rows))(offer.item_id, offer.price, 42)).toBeNull()
  }
})
it("lê envio do vencedor declarado no próprio produto e limita o resultado à oferta de mesmo preço e loja", () => {
  const lookup = page(markup(productRecord, "product-data"))
  expect(lookup(offer.item_id, offer.price, 42)).toEqual({
    logistics: "xd_drop_off",
    flexActive: true,
    unclearMode: false,
  })
  expect(lookup(offer.item_id, offer.price, 43)).toBeNull()
  expect(lookup(offer.item_id, offer.price, null)).toBeNull()
  expect(lookup(offer.item_id, 310, 42)).toBeNull()
  expect(lookup("MLB222", offer.price, 42)).toBeNull()
})
it.each(["fulfillment", "cross_docking", "xd_drop_off", "drop_off"])(
  "mantém %s e Flex quando o catálogo e o vencedor informam sinais complementares",
  (type) => {
    const base = markup(paged([{ ...offer, shipping: { mode: "me2", logistic_type: type } }]))
    const more = markup({
      ...productRecord,
      buy_box_winner: { ...winner, shipping: { mode: "me2", tags: ["self_service_in"] } },
    })
    const generic = markup({ ...offer, shipping: { mode: "me2" } })
    for (const html of [base + more + generic, more + generic + base, generic + base + more]) {
      const lookup = page(html)
      expect(lookup(offer.item_id, offer.price, "42")).toEqual({
        logistics: type,
        flexActive: true,
        unclearMode: false,
      })
      expect(lookup(offer.item_id, offer.price, null)).toBeNull()
      expect(lookup(offer.item_id, offer.price, "43")).toBeNull()
      expect(lookup(offer.item_id, 290.51, "42")).toBeNull()
    }
  },
)
it("lê o tipo JSON declarativo com charset sem aceitar código ou outros subtipos", () => {
  for (const type of ["APPLICATION/JSON", "application/json; charset=utf-8"]) {
    const lookup = page(markup(offer).replace("application/json", type))
    expect(lookup(offer.item_id, offer.price, 42)?.flexActive).toBe(true)
  }
  for (const type of ["application/jsonp", "application/json; source=user", "text/javascript"]) {
    const lookup = page(markup(offer).replace("application/json", type))
    expect(lookup(offer.item_id, offer.price, 42)).toBeNull()
  }
})
it("nunca soma sinais complementares sem o mesmo vendedor confirmado", () => {
  const base = { ...offer, seller_id: null, shipping: { logistic_type: "fulfillment" } }
  const flex = { ...base, shipping: { logistic_type: "self_service" } }
  expect(page(markup([base, flex]))(offer.item_id, offer.price, null)).toBeNull()
  const actual = { ...base, seller_id: 42 }
  for (const patch of [
    { seller_id: 41 },
    { seller_id: 42, price: 295 },
    { seller_id: 42, catalog_product_id: "MLB999" },
    { seller_id: 42, variation_id: "12" },
  ]) {
    const other = { ...flex, ...patch }
    for (const rows of [
      [actual, other],
      [other, actual],
    ]) {
      expect(page(markup(rows))(offer.item_id, offer.price, 42)).toBeNull()
    }
  }
})
it("rejeita Flex em conflito com ME1, personalizado ou com evidência de inatividade", () => {
  const flex = { ...offer, shipping: { logistic_type: "self_service" } }
  for (const shipping of [
    { mode: "me1" },
    { mode: "custom" },
    { mode: "me2", tags: ["self_service_out"] },
    { mode: "me2", tags: ["self_service_available"] },
  ]) {
    const other = { ...offer, shipping }
    for (const rows of [
      [flex, other, flex],
      [other, flex],
      [{ ...offer, shipping: { ...shipping, logistic_type: "self_service" } }],
    ]) {
      expect(page(markup(rows))(offer.item_id, offer.price, 42)).toBeNull()
    }
  }
})
it.each([
  { id: undefined },
  { id: "MLB777" },
  { site_id: "MLA" },
  { status: "inactive" },
  { catalog_product_id: "MLB999" },
  { session: {} },
  { recommendations: [offer] },
  { buy_box_winner: { ...winner, catalog_product_id: "MLB999" } },
  { buy_box_winner: { ...winner, catalog_product_id: null } },
  { buy_box_winner: { ...winner, variations: [{ id: 45 }] } },
  { buy_box_winner: { ...winner, seller: { id: 74 } } },
  { buy_box_winner: { ...winner, id: "MLB999" } },
  { buy_box_winner: { ...winner, item_id: undefined, id: offer.item_id } },
])("descarta vencedor com contexto ausente ou conflitante %o", (patch) => {
  const lookup = page(markup({ ...productRecord, ...patch }, "catalog-product"))
  expect(lookup(offer.item_id, offer.price, 42)).toBeNull()
})
it("não confunde ME2 genérico ou envio grátis com Flex ativo", () => {
  const shipping = { mode: "me2", free_shipping: true, tags: ["mandatory_free_shipping"] }
  expect(page(markup({ ...offer, shipping }))(offer.item_id, offer.price, 42)).toEqual({
    logistics: null,
    flexActive: null,
    unclearMode: false,
    me2: true,
  })
  expect(
    page(markup({ ...offer, shipping: { ...shipping, mode: undefined } }))(
      offer.item_id,
      offer.price,
      42,
    ),
  ).toBeNull()
})
it("trata elegibilidade sem ativação como Flex inativo e preserva a modalidade de despacho", () => {
  const shipping = { mode: "me2", tags: ["self_service_available"] }
  const eligible = { ...offer, shipping }
  expect(page(markup(eligible))(offer.item_id, offer.price, 42)).toEqual({
    logistics: null,
    flexActive: false,
    unclearMode: false,
    me2: true,
  })
  const base = { ...offer, shipping: { logistic_type: "cross_docking" } }
  for (const rows of [
    [base, eligible],
    [eligible, base],
    [{ ...eligible, shipping: { ...shipping, ...base.shipping } }],
  ]) {
    expect(page(markup(rows))(offer.item_id, offer.price, 42)).toEqual({
      logistics: "cross_docking",
      flexActive: false,
      unclearMode: false,
    })
  }
})
it.each([
  [{ mode: "custom" }, "custom", null],
  [{ mode: "custom", logistic_type: "custom" }, "custom", null],
  [{ mode: "me2", logistic_type: "cross_docking" }, "cross_docking", null],
  [{ mode: "me2", logistic_type: "self_service" }, null, true],
  [{ mode: "me2", tags: ["self_service_in"] }, null, true],
] as const)("mantém modalidade específica declarada em %o", (shipping, logistics, flexActive) => {
  const row = { ...winner, catalog_product_id: product, shipping }
  expect(page(markup([row]))(offer.item_id, offer.price, 42)).toEqual({
    logistics,
    flexActive,
    unclearMode: false,
  })
})
it("não usa logística do vendedor, nem tags gerais, como modalidade de um anúncio", () => {
  const row = {
    ...winner,
    catalog_product_id: product,
    shipping: { free_shipping: true },
    tags: ["self_service_in"],
    seller: { id: 42, shipping: offer.shipping },
  }
  expect(page(markup([row]))(offer.item_id, offer.price, 42)).toBeNull()
})
it("scripts de outros componentes não consomem o limite dos blocos de oferta", () => {
  const lookup = page(markup({}, "session").repeat(15) + markup(offer))
  expect(lookup(offer.item_id, offer.price, 42)?.logistics).toBe("xd_drop_off")
})
it.each([
  { catalog_product_id: "MLB888" },
  { catalog_product_id: null },
  { site_id: "MLA" },
  { id: "MLB999" },
  { price: 290.501 },
  { currency_id: "USD" },
  { seller_id: "zero" },
  { status: "paused" },
  { variation_id: 7 },
  { variations: [{ id: 1 }] },
  { catalog_listing: false },
  { shipping: { mode: "me2", logistic_type: "custom" } },
  { shipping: { mode: "custom", logistic_type: "fulfillment" } },
  { shipping: { logistic_type: "self_service", tags: ["self_service_out"] } },
  { shipping: { logistic_type: "fulfillment", mode: "me1" } },
  { shipping: { tags: "self_service_in" } },
  { shipping: { logistic_type: "not_known" } },
])("rejeita identidade, estado ou modalidade sem evidência %o", (patch) => {
  expect(page(markup({ ...offer, ...patch }))(offer.item_id, offer.price, "42")).toBeNull()
})
it("ignora anúncios ambíguos em blocos distintos e preserva os demais", () => {
  const other = { ...offer, item_id: "MLB222", shipping: { logistic_type: "cross_docking" } }
  const lookup = page(
    markup([offer, other]) +
      markup({ items: [{ ...offer, shipping: { logistic_type: "fulfillment" } }, other] }),
  )
  expect(lookup("MLB111", 290.5, 42)).toBeNull()
  expect(lookup("MLB222", 290.5, 42)).toEqual({
    logistics: "cross_docking",
    flexActive: null,
    unclearMode: false,
  })
})
it("ignora código, recomendações, estado de sessão e campos genéricos da loja", () => {
  const html = [
    "<script>" + JSON.stringify(offer) + "</script>",
    markup(offer, "session"),
    markup({ user: { offers: [offer] } }, ""),
    markup({ offers: [offer], session: {} }),
    markup({ recommendations: [offer] }),
    markup({ id: product, shipping: offer.shipping }),
    '<div class="recommendations">' + markup([offer]) + "</div>",
    '<script type="application/json" src="/external">' + JSON.stringify(offer) + "</script>",
    '<script type="application/json">invalid</script>',
  ].join("")
  expect(page(html)(offer.item_id, offer.price, 42)).toBeNull()
})
it("descarta lotes excessivos sem aproveitar uma prefixação parcial", () => {
  for (const html of [
    markup(Array(101).fill(offer)),
    markup(offer) + markup({ paging: { total: 100 }, results: Array(100).fill(offer) }),
    markup(offer).repeat(13),
    markup({ ...offer, title: "x".repeat(250000) }),
  ]) {
    expect(page(html)(offer.item_id, offer.price, 42)).toBeNull()
  }
})

const model = (state: unknown) => page(markup(state, "__PRELOADED_STATE__"), undefined, readModels)
const grouped = { ...offer, seller_id: undefined }
const withAgency = { ...offer, shipping: undefined, shipping_logistic_type: "xd_drop_off" }
it.each(["xd_drop_off", "cross_docking", "fulfillment"])(
  "lê %s e Flex nos dois campos de envio da mesma linha",
  (base) => {
    for (const [outer, inner] of [
      [base, "self_service"],
      ["self_service", base],
    ]) {
      const record = {
        ...offer,
        shipping_logistic_type: outer,
        shipping: { logistic_type: inner, mode: "me2", seller_id: 42, item_id: offer.item_id },
      }
      const lookup = model({ offers: [record] })
      expect(lookup("MLB111", 290.5, 42)).toMatchObject({ logistics: base, flexActive: true })
      expect(lookup("MLB111", 290.5, 43)).toBeNull()
      expect(lookup("MLB111", 290.51, 42)).toBeNull()
    }
  },
)
it.each([
  { seller_id: 99 },
  { item_id: "MLB999" },
  { catalog_product_id: "MLB1111" },
  { quantity: 3 },
  { status: "inactive" },
  { available: false },
  { variation_id: 1 },
  { logisticType: "xd_drop_off" },
  { tags: ["self_service_out"] },
  { mode: "me1" },
])("rejeita combinação de Flex com dados incompatíveis %#", (fields) => {
  const record = { ...withAgency, shipping: { logistic_type: "self_service", ...fields } }
  expect(model({ offers: [record] })("MLB111", 290.5, 42)).toBeNull()
})
it("não aceita campos internos em um registro de página sem projeção", () => {
  const row = {
    ...offer,
    shipping: { logistic_type: "xd_drop_off", additional_type: "self_service" },
  }
  expect(page(markup([row]))("MLB111", 290.5, 42)?.flexActive).not.toBe(true)
})
it.each([
  { shipping_tags: ["self_service_in"] },
  { shippingTags: ["self_service_in"] },
  { shipping: { tags: ["mandatory_free_shipping"] }, shipping_tags: ["self_service_in"] },
  { shipping: { tags: ["self_service_in"] }, shippingTags: ["self_service_in"] },
  {
    shipping_logistic_type: undefined,
    shippingLogisticType: "xd_drop_off",
    shippingMode: "me2",
    shippingTags: ["self_service_in"],
  },
])("lê Flex e Agência na mesma oferta sem herdar etiquetas do vendedor %#", (fields) => {
  const lookup = model({
    initialState: {
      sellers: [
        {
          seller_id: 42,
          shipping_tags: ["self_service_in"],
          offers: [
            { ...withAgency, ...fields },
            { ...withAgency, item_id: "MLB222", tags: ["self_service_in"] },
            { ...withAgency, item_id: "MLB333", shippingTags: ["self_service_available"] },
          ],
        },
      ],
    },
  })
  expect(lookup("MLB111", 290.5, "42")).toMatchObject({
    logistics: "xd_drop_off",
    flexActive: true,
  })
  expect(lookup("MLB222", 290.5, "42")).toMatchObject({
    logistics: "xd_drop_off",
    flexActive: null,
  })
  expect(lookup("MLB333", 290.5, "42")).toMatchObject({
    logistics: "xd_drop_off",
    flexActive: false,
  })
  expect(lookup("MLB111", 290.5, "43")).toBeNull()
  expect(lookup("MLB111", 290.51, "42")).toBeNull()
})
it.each([
  { shipping: { tags: ["self_service_out"] } },
  { shippingTags: ["self_service_available"] },
  { shipping_tags: ["self_service_in", "self_service_out"] },
  { shipping_tags: "self_service_in" },
  { shippingTags: [1] },
  { shippingTags: null },
  { shippingTags: Array(65).fill("self_service_in") },
  { shippingTags: Array.from({ length: 64 }, (_, i) => String(i)) },
  { shippingLogisticType: "fulfillment" },
  { shippingMode: "me1" },
  { shippingMode: "custom", shipping_mode: "me2" },
  { shipping: "self_service" },
  { catalog_product_id: "MLB777" },
  { variation_id: 12 },
])("rejeita etiquetas conflitantes, malformadas ou de outra oferta %#", (fields) => {
  const lookup = model({
    offers: [{ ...withAgency, shipping_tags: ["self_service_in"], ...fields }],
  })
  expect(lookup("MLB111", 290.5, "42")).toBeNull()
})
it("mantém a divergência de Flex mesmo se outra cópia do anúncio tiver apenas o sinal positivo", () => {
  const active = { ...withAgency, shipping_tags: ["self_service_in"] }
  const divergent = { ...active, shipping: { tags: ["self_service_out"] } }
  for (const offers of [
    [active, divergent],
    [divergent, active],
  ]) {
    expect(model({ offers })("MLB111", 290.5, "42")).toBeNull()
  }
})
it.each(["sellers", "seller_list", "sellerList", "otherSellers", "other_sellers"])(
  "confirma vendedor de %s somente no anúncio e preço correspondentes",
  (key) => {
    const lookup = model({
      initialState: {
        components: {
          [key]: [
            {
              seller_id: 42,
              offers: [
                grouped,
                { ...grouped, item_id: "MLB222", shipping: { logistic_type: "cross_docking" } },
              ],
            },
            {
              sellerId: "51",
              offers: [
                { ...grouped, item_id: "MLB333", shipping: { logistic_type: "fulfillment" } },
              ],
            },
          ],
        },
      },
    })
    expect(lookup("MLB111", 290.5, "42")).toMatchObject({
      logistics: "xd_drop_off",
      flexActive: true,
    })
    expect(lookup("MLB222", 290.5, 42)).toMatchObject({
      logistics: "cross_docking",
      flexActive: null,
    })
    expect(lookup("MLB333", 290.5, 51)).toMatchObject({ logistics: "fulfillment" })
    expect(lookup("MLB333", 290.5, 42)).toBeNull()
    expect(lookup("MLB111", 290.5, 51)).toBeNull()
    expect(lookup("MLB111", 290.5, null)).toBeNull()
    expect(lookup("MLB111", 290.51, 42)).toBeNull()
    expect(lookup("MLB444", 290.5, 42)).toBeNull()
  },
)
it("mantém serviços apenas na oferta e impede um mesmo item com dois titulares", () => {
  const group = { seller_id: 42, offers: [grouped] }
  const sameItem = { seller_id: 43, offers: [grouped] }
  const lookup = model({ sellers: [group, sameItem] })
  expect(lookup("MLB111", 290.5, 42)).toBeNull()
  expect(lookup("MLB111", 290.5, 43)).toBeNull()
  const outside = model({
    sellers: [
      { ...group, shipping: offer.shipping, offers: [{ ...grouped, shipping: undefined }] },
    ],
  })
  expect(outside("MLB111", 290.5, 42)).toBeNull()
})
it.each([
  { seller_id: 42, offers: [grouped] },
  { seller_id: 42, sellers: [{ offers: [grouped] }] },
  { seller_id: 42, sellers: [{ seller_id: 43, offers: [grouped] }] },
  { sellers: [{ seller_id: 42, id: 73, offers: [grouped] }] },
  { sellers: [{ seller_id: 42, sellerId: 71, offers: [grouped] }] },
  { sellers: [{ seller_id: 42, item_id: "MLB222", offers: [grouped] }] },
  { sellers: [{ seller_id: 42, items: [grouped] }] },
  { sellers: [{ seller_id: 42, components: { offers: [grouped] } }] },
  { sellers: [{ seller_id: 42, offers: [{ item: grouped }] }] },
  { sellers: [{ seller_id: 42, offers: [[grouped]] }] },
  { sellers: [{ seller_id: 42, offers: [{ ...grouped, item_id: undefined, id: "MLB111" }] }] },
  { sellers: [{ seller_id: 42, offers: [{ ...grouped, catalog_product_id: undefined }] }] },
  { sellers: [{ seller_id: 42, offers: [{ ...grouped, seller_id: null }] }] },
  { sellers: [{ seller_id: 42, offers: [{ ...grouped, seller_id: 43 }] }] },
  { sellers: [{ seller_id: 42, offers: [{ ...grouped, catalog_product_id: "MLB777" }] }] },
  { sellers: [{ seller_id: 42, catalog_product_id: "MLB777", offers: [grouped] }] },
  { sellers: [{ seller_id: 42, offers: [{ ...grouped, currency_id: "USD" }] }] },
  { sellers: [{ seller_id: 42, offers: [{ ...grouped, variation_id: "19" }] }] },
  { sellers: [{ seller_id: 42, offers: [{ ...grouped, shipping: { tags: ["unknown"] } }] }] },
  {
    sellers: [
      {
        seller_id: 42,
        offers: [{ ...grouped, shipping: { tags: ["self_service_in", "self_service_out"] } }],
      },
    ],
  },
  { sellers: [{ seller_id: 42, type: "recommendations", offers: [grouped] }] },
])(
  "não herda vendedor sem grupo explícito ou com identidade ou serviço incompatível %#",
  (state) => {
    const lookup = model(state)
    expect(lookup("MLB111", 290.5, 42)).toBeNull()
    expect(lookup("MLB111", 290.5, 43)).toBeNull()
  },
)

it.each([
  { itemId: "MLB222" },
  { siteId: "MLA" },
  { sellerId: 123 },
  { enabled: false },
  { active: false },
  { variationId: 1 },
  { itemQuantity: 2 },
  { status: "paused" },
  { has_flex: false },
  { shippingMode: "me1" },
])("recusa Flex isolado atribuído à ficha errada ou inativa %#", (invalid) => {
  for (const signal of [{ logisticType: "self_service" }, { tags: ["self_service_in"] }]) {
    const lookup = model({ offers: [{ ...offer, shipping: { ...signal, ...invalid } }] })
    expect(lookup("MLB111", 290.5, 42)?.flexActive).not.toBe(true)
  }
})
