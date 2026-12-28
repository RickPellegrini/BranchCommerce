// @vitest-environment jsdom
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { expect, it, vi } from "vitest"

const source = ["offer-stock", "purchase-limits", "offer-page"]
  .map((name) => readFileSync("extensions/branch-hunter/src/" + name + ".js", "utf8"))
  .join("\n")
const link = "https://www.mercadolivre.com.br/p/MLB100"
const row = {
  itemId: "MLB200",
  sellerId: "53",
  store: "https://www.mercadolivre.com.br/loja/exemplo",
  price: 290.5,
  canBuy: false,
}
const html = `
<div id="nav-global-location-popover-link">Destino</div>
<div class="ui-pdp-price">
  <span class="andes-money-amount ui-pdp-price__part">
    <span class="andes-money-amount__currency-symbol">R$</span>
    <span class="andes-money-amount__fraction">290</span>
    <span class="andes-money-amount__cents">50</span>
  </span>
</div>
<div class="ui-pdp-buybox">
  <a class="ui-pdp-seller-summary__link" href="${row.store}?item_id=MLB200&amp;seller_id=53">Exemplo</a>
  <button class="ui-pdp-action--primary">Comprar agora</button>
</div>`

async function inspect(
  body = html,
  options: { card?: object; destination?: string; quantity?: number; listing?: object } = {},
) {
  const card = { ...row, ...options.card }
  const fetch = vi.fn(async (url: string) =>
    Object.defineProperty(new Response(body, { headers: { "content-type": "text/html" } }), "url", {
      value: url,
    }),
  )
  const read = vi.fn(() => ({ logistics: "me1" }))
  const apply = vi.fn()
  const trace = vi.fn()
  const { scan } = runInNewContext(source + "\n;BranchOfferPage", {
    URL,
    URLSearchParams,
    AbortController,
    AbortSignal,
    TextDecoder,
    location: new URL(link),
    document: { hidden: false, createElement: (name: string) => document.createElement(name) },
    setTimeout: (callback: () => void) => queueMicrotask(callback),
    clearTimeout: () => {},
    fetch,
  })
  await scan({
    base: {
      link,
      quantity: options.quantity ?? 1,
      destination: options.destination ?? "Destino",
      cards: new Map([[row.itemId, card]]),
    },
    rows: [{ ...card, ...options.listing }],
    signal: new AbortController().signal,
    valid: () => true,
    needed: () => true,
    busy: vi.fn(),
    checked: vi.fn(),
    read,
    apply,
    trace,
  })
  expect(card.canBuy).toBe(false)
  return { fetch, read, apply, trace }
}

it("confere a logística na ficha mesmo sem ação de compra na tabela, sem atribuir estoque", async () => {
  const { fetch, read, apply } = await inspect()
  expect(fetch).toHaveBeenCalledOnce()
  expect(read).toHaveBeenCalledOnce()
  expect(apply).toHaveBeenCalledWith([{ ...row, individual: true, logistics: "me1" }])
})

it.each([
  { card: { refusal: "stock" } },
  { card: { refusal: "button" } },
  { card: { deliveryBlocked: true } },
  { card: { ignoreShipping: true } },
  { card: { ignoreMain: true } },
  { card: { store: "" } },
  { card: { price: 0 } },
  { listing: { sellerId: "54" } },
  { listing: { price: 201 } },
  { listing: { store: row.store + "2" } },
  { quantity: 2 },
  { destination: "" },
])("não consulta quando há recusa, divergência ou contexto insuficiente %j", async (options) => {
  const { fetch, apply } = await inspect(html, options)
  expect(fetch).not.toHaveBeenCalled()
  expect(apply).not.toHaveBeenCalled()
})

it.each([
  ["Destino", "Outro destino", "page_destination"],
  ["MLB200", "MLB201", "page_item"],
  ["seller_id=53", "seller_id=54", "page_seller"],
  ["/loja/exemplo", "/loja/outro", "page_store"],
  [">290<", ">291<", "page_price"],
  ["<button ", "<button disabled ", "page_buy"],
])("a ficha não pode alterar %s", async (from, to, code) => {
  const { read, apply, trace } = await inspect(html.replace(from, to))
  expect(trace).toHaveBeenCalledWith(row.itemId, code)
  expect(read).not.toHaveBeenCalled()
  expect(apply).not.toHaveBeenCalled()
})
