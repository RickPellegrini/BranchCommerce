import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { load } from "cheerio"
import { expect, it } from "vitest"

const source = readFileSync("extensions/branch-hunter/src/offer-logistics.js", "utf8")
const { labels, resolve } = runInNewContext(source + "\n;BranchOfferLogistics", {})

function signals(attrs: string, contents = "", rendered = false) {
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
  return [...labels(element($("#row")), rendered, undefined, "MLB123")]
}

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
