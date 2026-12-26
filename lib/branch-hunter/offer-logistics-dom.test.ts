import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { load } from "cheerio"
import { expect, it } from "vitest"

const source = readFileSync("extensions/branch-hunter/src/offer-logistics.js", "utf8")
const { labels, resolve } = runInNewContext(source + "\n;BranchOfferLogistics", {})

function signals(attrs: string, contents = "", rendered = false, sellerId?: string | number) {
  const $ = load('<div id="row" ' + attrs + ">" + contents + "</div>")
  function element(node: ReturnType<typeof $>) {
    return {
      textContent: node.text(),
      closest: (selector: string) => node.closest(selector).length > 0,
      getAttribute: (key: string) => node.attr(key),
      getClientRects: () => (node.attr("data-no-size") ? [] : [1]),
      querySelector: (selector: string) => node.find(selector).length > 0,
      querySelectorAll: (selector: string): unknown[] =>
        node
          .find(selector)
          .toArray()
          .map((el) => element($(el))),
    }
  }
  return [...labels(element($("#row")), rendered, undefined, "MLB123", sellerId)]
}

it.each([
  "disabled",
  'aria-disabled="true"',
  'aria-disabled="TRUE"',
  'data-disabled="true"',
  'data-enabled="false"',
  'data-available="false"',
  'data-status="inactive"',
  'data-status="disabled"',
  'data-item-id="MLB999"',
  'data-seller-id="43"',
  'data-seller-id=""',
])("descarta Flex incompatível em %s mesmo no texto agregado de uma seção", (attr) => {
  const section = (details: string) => '<div class="ui-pdp-shipping">' + details + "</div>"
  const seal = '<span class="ui-pdp-icon--flex" data-shipping-tags="self_service_in">Flex</span>'
  for (const rendered of [false, true]) {
    for (const html of [
      section("<span " + attr + ">Flex</span>"),
      section("<strong><span " + attr + ">" + seal + "</span></strong>"),
      "<div " + attr + ">" + section(seal) + "</div>",
      "<div " + attr + ' data-logistic-type="self_service"></div>',
      "<div " + attr + ' data-shipping-service="Flex"></div>',
    ])
      expect(signals('data-logistic-type="xd_drop_off"', html, rendered, "42")).toEqual([
        "xd_drop_off",
      ])
    expect(
      signals(attr + ' data-shipping-tags="self_service_in"', section(seal), rendered, 42),
    ).toEqual([])
  }
})

it("ignora apenas o selo da loja alheia e mantém os sinais explícitos do próprio anúncio", () => {
  const html =
    '<div class="ui-pdp-shipping"><span data-seller-id="43" data-shipping-tags="self_service_out">FULL</span>' +
    '<span aria-disabled="false" data-seller-id="42" data-item-id="MLB123">Envios Flex</span>' +
    '<small disabled data-logistic-type="xd_drop_off"></small></div>'
  for (const owner of [42, "42", undefined]) {
    expect(
      signals('data-seller-id="42" data-logistic-type="cross_docking"', html, false, owner),
    ).toEqual(["cross_docking", "self_service"])
  }
})

it("não assume o vendedor de um sub-bloco quando a linha não o informa", () => {
  const html = '<div class="ui-pdp-shipping"><span data-seller-id="42">Flex</span></div>'
  expect(signals("", html)).toEqual([])
  expect(signals("", html, false, "42")).toEqual(["self_service"])
  expect(
    signals("", '<div class="ui-pdp-shipping"><span class="ui-pdp-icon--flex"></span></div>'),
  ).toEqual(["self_service"])
})

it.each([
  ["Envios Flex", "self_service"],
  ["self_service", "self_service"],
  ["Mercado Envios Coleta", "cross_docking"],
  ["Coleta", "cross_docking"],
  ["cross_docking", "cross_docking"],
  ["Modalidade de envio: Postagem em agência", "xd_drop_off"],
  ["xd_drop_off", "xd_drop_off"],
  ["drop_off", "drop_off"],
  ["Tipo de envio: ME1", "me1"],
  ["FULL", "fulfillment"],
  ["Envios Turbo", "turbo"],
])("lê somente o serviço explícito %s na linha ou no elemento da oferta", (value, expected) => {
  const attr = 'data-shipping-service="' + value + '"'
  expect(signals(attr, '<span class="ui-pdp-seller__link">Flex</span>')).toEqual([expected])
  expect(signals("", "<span " + attr + "></span>")).toEqual([expected])
  expect(signals("", '<div class="ui-pdp-shipping"><span ' + attr + "></span></div>")).toEqual([
    expected,
  ])
})

it.each([
  "Retire na agência",
  "Agência",
  "Chegará hoje",
  "Entrega rápida",
  "Grátis",
  "Não usamos Flex",
  "Envios Flex?",
  "Flex ou Coleta",
  "Ative o Flex",
  "self_service_available",
  "no_flex",
  "cross_docking_indisponivel",
  "ícone de moto",
])("ignora atributo ambíguo ou condicional %s", (value) => {
  expect(signals('data-shipping-service="' + value + '"')).toEqual([])
})

it.each([
  ['title="Flex" aria-label="Envios Coleta"', "FULL"],
  ['data-item-id="MLB124" data-shipping-service="self_service"', ""],
  ['hidden data-shipping-service="Flex"', ""],
  ['data-shipping-service="Flex" aria-label="Não disponível"', ""],
  ['data-shipping-service="Flex"', "Ative o Flex"],
  ["", '<span data-shipping-service="Grátis" title="Flex">Flex</span>'],
  ["", '<span class="ui-pdp-seller__link" data-shipping-service="Flex">Flex</span>'],
  ["", '<div class="ui-pdp-shipping"><a class="ui-pdp-seller__link">Full</a></div>'],
  [
    "",
    '<div class="ui-pdp-shipping">Se disponível, <span data-shipping-service="Flex">Flex</span></div>',
  ],
  ["", '<div class="ui-pdp-shipping"><svg><use href="#truck_icon"></use></svg></div>'],
  [
    "",
    '<div class="ui-pdp-shipping"><span data-item-id="MLB124" data-shipping-service="Flex"></span></div>',
  ],
  ["", '<div aria-hidden="true"><span data-shipping-service="self_service"></span></div>'],
])("ignora origem incompatível ou sem evidência %#", (attributes, content) => {
  expect(signals(attributes, content)).toEqual([])
})

it("ignora a declaração sem área visível na página aberta", () => {
  expect(signals('data-no-size="1" data-shipping-service="Flex"', "", true)).toEqual([])
})

it.each([
  ['  ["self_service_in"]  ', true],
  ['\n ["self_service_out"]\t', false],
  [' ["self_service_available"] ', false],
  [' ["self_service_in" ', null],
  [' ["self_service_in", 42] ', null],
  ["  self_service_in  ", true],
  ['  ["self_service_in"] ' + " ".repeat(2048), null],
] as const)("preserva os limites ao ler etiquetas com espaços externos %#", (value, active) => {
  const found = signals('data-logistic-type="xd_drop_off" data-shipping-tags=\'' + value + "'")
  expect(resolve(found, [], null)).toMatchObject({ logistics: "xd_drop_off", flexActive: active })
})

it("respeita sinais complementares e conflitos da mesma linha", () => {
  const declared = 'data-shipping-service="cross_docking"'
  const combined = signals(declared + ' data-shipping-tags="self_service_in"')
  expect(resolve(combined, [], null)).toMatchObject({
    logistics: "cross_docking",
    flexActive: true,
  })
  const conflict = signals(declared + ' data-logistic-type="xd_drop_off"')
  expect(resolve(conflict, [], null)).toMatchObject({ logistics: null, unclearMode: true })
})
