import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { load } from "cheerio"
import { expect, it } from "vitest"

const source = readFileSync("extensions/branch-hunter/src/shipping-records.js", "utf8")
const { read } = runInNewContext(source + "\n;BranchShippingRecords", {})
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
function page(html: string) {
  const $ = load(html)
  return read(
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
  )
}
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
it("não confunde ME2 genérico, envio grátis ou elegibilidade com Flex ativo", () => {
  const shipping = { mode: "me2", free_shipping: true, tags: ["self_service_available"] }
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
    markup(offer).repeat(13),
    markup({ ...offer, title: "x".repeat(250000) }),
  ]) {
    expect(page(html)(offer.item_id, offer.price, 42)).toBeNull()
  }
})
