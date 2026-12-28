import { readFileSync } from "node:fs"
import { createContext, runInContext } from "node:vm"
import { JSDOM } from "jsdom"
import { expect, it } from "vitest"

const context = createContext({ document: {}, URL })
runInContext(readFileSync("extensions/branch-hunter/src/offer-stock.js", "utf8"), context)
const stock = context.BranchOfferStock
const list = "https://www.mercadolivre.com.br/p/MLB123/s"
const trigger =
  '<button class="ui-pdp-buybox__quantity__trigger" aria-label="Quantidade">2 unidades</button>'
function select(html: string, query = "?quantity=2") {
  return stock.selection(JSDOM.fragment(html), new URL(list + query))
}

it("confere a quantidade selecionada nas versões compacta e larga sem usar o número do endereço como estoque", () => {
  expect(select("<section hidden>" + trigger + "</section>" + trigger)).toBe(2)
  expect(
    select(
      '<button data-testid="quantity-selector"><span>Quantidade:</span><span>2 unidades</span></button>',
    ),
  ).toBe(2)
  expect(select('<span role="combobox" aria-label="Quantidade 2 unidades">2 unidades</span>')).toBe(
    2,
  )
  expect(
    select(
      '<span role="combobox" class="ui-pdp-buybox__quantity__trigger">Quantidade: 1 unidade</span>',
      "",
    ),
  ).toBe(1)
  expect(
    select(
      '<span role="combobox" class="ui-pdp-buybox__quantity__trigger" aria-label="Quantidade: 100 unidades"></span>',
      "?quantity=100",
    ),
  ).toBe(100)
})

it("recusa controles ambíguos, inativos, contraditórios ou sem quantidade confirmada", () => {
  for (const html of [
    trigger + trigger,
    trigger.replace("<button", "<button disabled"),
    trigger.replace("<button", '<button aria-disabled="true"'),
    trigger.replace('aria-label="Quantidade"', 'aria-label="Quantidade: 3 unidades"'),
    trigger.replace("2 unidades", "2 unidades disponíveis"),
    trigger.replace("2 unidades", ""),
    "<span>Quantidade: 2 unidades</span>",
    '<div aria-hidden="true">' + trigger + "</div>",
  ])
    expect(select(html)).toBeNull()
  expect(select(trigger, "?quantity=3")).toBeNull()
  expect(select(trigger, "?quantity=2&quantity=2")).toBeNull()
  expect(select(trigger, "")).toBeNull()
})

const primary = '<button class="ui-pdp-action--primary">Comprar agora</button>'
const anchor = '<a class="ui-pdp-action--primary" href="/checkout">Comprar agora</a>'
const alternate = '<button class="andes-button--loud"><span>Comprar agora</span></button>'
const card = (html: string) =>
  JSDOM.fragment('<div class="ui-pdp-s-table__row">' + html + "</div>").firstElementChild!
const buy = (html: string, quantity: number | null = 2) =>
  stock.buyable(card(html), false, quantity)
it("reconhece uma única ação de compra da oferta sem replicar a quantidade testada", () => {
  for (const control of [
    primary,
    primary.replace("<button", '<button aria-label="Comprar agora este produto da loja"'),
    "<button><span>Comprar agora</span></button>",
    anchor,
    alternate,
    '<div role="button" data-testid="buy-now" aria-label="Comprar agora"></div>',
    '<div style="display: none">' + primary + "</div>" + alternate,
    '<button class="andes-button--loud">Adicionar ao carrinho</button>' + primary,
  ])
    expect(buy(control, 99)).toEqual({ low: 1, high: null })
})
it("rejeita ações ambíguas, recados de catálogo, links externos e falsos positivos", () => {
  for (const control of [
    primary + alternate,
    '<button aria-label="Comprar agora"></button>',
    '<div class="ui-pdp-s-table__row"><button>Comprar agora</button></div>',
    "Estoque indisponível<button>Comprar agora</button>",
    "<button disabled>Comprar agora</button>",
    '<span class="ui-pdp-action--primary">Comprar agora</span>',
    primary.replace("Comprar agora", "Avisar"),
    primary.replace("<button", '<button aria-label="Adicionar ao carrinho"'),
    primary.replace("Comprar agora", "<span hidden>Comprar agora</span>"),
    anchor.replace("/checkout", "#"),
    anchor.replace("/checkout", "https://outside.example/checkout"),
    anchor.replace("/checkout", "javascript:void(0)"),
  ])
    expect(buy(control)).toBeNull()
  expect(buy(primary, null)).toBeNull()
  expect(stock.buyable(JSDOM.fragment("<button>Comprar agora</button>"), false, 1)).toBeNull()
})
it("preserva a distinção entre estoque, bloqueio da entrega e ação desativada", () => {
  for (const mark of [
    "disabled",
    'aria-disabled="true"',
    'data-disabled="true"',
    'class="andes-button--disabled"',
  ]) {
    const html = "<div " + mark + ">" + alternate + "</div>"
    expect(buy(html)).toBeNull()
    expect(stock.refusal(card(html), false)).toBe("button")
  }
  expect(stock.refusal(card("Estoque indisponível" + alternate), false)).toBe("stock")
  expect(
    stock.refusal(
      card("Não podemos enviar este produto para sua localização atual" + alternate),
      false,
    ),
  ).toBe("delivery")
})
