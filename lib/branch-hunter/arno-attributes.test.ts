import { readFileSync } from "node:fs"
import { createContext, runInContext } from "node:vm"
import { JSDOM } from "jsdom"
import { afterEach, expect, it, vi } from "vitest"

const origin = "https://www.mercadolivre.com.br"
const product = "MLB68773047"
const destination = '<span id="nav-global-location-popover-link">SP</span>'
const limits = [51, 95, 84, 4, 6, 11, 16, 3, 2, 1]
const offers = limits.map((limit, i) => ({
  id: "MLB" + (4000 + i),
  store: "/loja/loja-" + [0, 1, 1, 2, 3, 3, 4, 5, 6, 7][i],
  price: [269, 290, 290, 345, 354, 376, 447, 489, 499, 510][i],
  limit,
}))
type Offer = (typeof offers)[number]
const price = ({ price }: Offer) =>
  `<div class="ui-pdp-price__second-line"><span class="andes-money-amount"><span class="andes-money-amount__currency-symbol">R$</span><span class="andes-money-amount__fraction">${price}</span></span></div>`
const buy = (blocked: boolean) =>
  `<button class="andes-button ui-pdp-action--primary andes-button--loud" ${blocked ? "disabled" : ""}><span>Comprar agora</span></button>`
function list(q: number) {
  const link =
    origin + "/ferro/p/" + product + "?attributes=COLOR%3AAzul%20e%20Preto%2CVOLTAGE%3A127V"
  return (
    destination +
    `<a href="${link}"><h1 class="ui-pdp-title">Ferro</h1></a>
<button id="quantity-selector" class="andes-button ui-pdp-buybox__quantity__trigger" role="combobox" aria-label="Quantidade: ${q} unidades"><span>Quantidade:</span><span>${q} unidades</span></button>` +
    offers
      .map(
        (o) => `<div class="ui-pdp-s-table__row">
  <div class="ui-pdp-s-table__seller"><a class="ui-pdp-seller__link" href="${o.store}?item_id=${o.id}">${o.store.slice(6)}</a></div>
  ${price(o)}
  ${q > o.limit ? "<p>Estoque indisponível</p>" : ""}
  ${buy(q > o.limit)}</div>`,
      )
      .join("")
  )
}
function detail(o: Offer) {
  return (
    destination +
    `<div class="ui-pdp-price">${price(o)}</div>
  <div class="ui-pdp-buybox">${buy(false)}
  <a class="ui-pdp-seller-summary__link" href="${o.store}?item_id=${o.id}">${o.store.slice(6)}</a>
  <div class="ui-pdp-shipping"><span>${o === offers[1] ? "Envios Flex" : "Mercado Envios Coleta"}</span></div></div>`
  )
}

afterEach(() => vi.useRealTimers())

// ML encodes the selected voltage as the catalog ID on the product URL
// and as '127V' on the list. Two rows have the same store and price but distinct items and limits.
async function inspect(voltage: string) {
  vi.useFakeTimers()
  const { window } = new JSDOM("", {
    url:
      origin +
      "/ferro-a-vapor-arno-ultragliss-plus-com-base-durilium-airglide-fmy/p/" +
      product +
      "?product_trigger_id=MLB24127368&attributes=COLOR%3AAzul+e+Preto%2CVOLTAGE%3A" +
      voltage +
      "&pdp_filters=item_id%3AMLB3791107435%7Citem_id%3AMLB3791107435&applied_product_filters=MLB24127368&picker=true&quantity=1",
    pretendToBeVisual: true,
  })
  const { document, location } = window
  const quantities: number[] = []
  const ids: string[] = []
  const requests: URL[] = []
  const context = createContext({
    document,
    location,
    URL,
    URLSearchParams,
    Date,
    setTimeout,
    clearTimeout,
    AbortController,
    AbortSignal,
    TextDecoder,
    fetch: async (path: string) => {
      const url = new URL(path)
      requests.push(url)
      const id = url.searchParams.get("pdp_filters")?.slice("item_id:".length)
      let html
      if (id) {
        ids.push(id)
        html = detail(offers.find((o) => o.id === id)!)
      } else {
        const q = Number(url.searchParams.get("quantity"))
        quantities.push(q)
        html = list(q)
      }
      return Object.defineProperty(
        new Response(html, { headers: { "content-type": "text/html" } }),
        "url",
        { value: url.href },
      )
    },
  })
  const root = "extensions/branch-hunter/"
  const files: string[] = JSON.parse(readFileSync(root + "manifest.json", "utf8"))
    .content_scripts[0].js
  for (const file of files) {
    if (file === "src/content-script.js") break
    if (file !== "src/shipping-report.js") runInContext(readFileSync(root + file, "utf8"), context)
  }
  const catalog = context.BranchCatalog
  const picker =
    '<div class="ui-pdp-outside_variations__picker"><p class="ui-pdp-outside_variations__title"><span class="ui-pdp-outside_variations__title__label">Voltagem:</span> <span class="ui-pdp-outside_variations__title__value">127V</span></p></div>'
  document.body.innerHTML = picker + catalog.button + catalog.dialog
  const $ = (id: string) => document.getElementById(id)!
  const modal = $("offers") as HTMLDialogElement
  modal.showModal = () => {
    modal.open = true
  }
  catalog.bind({
    $,
    money: String,
    alive: () => true,
    company: () => "org",
    read: () => ({ product_id: product }),
    request: async () => ({
      ok: true,
      organizationId: "org",
      productId: product,
      productName: "Ferro",
      offers: [],
      restricted: true,
      itemAccess: "denied",
      validationIssues: [
        { source: "offers", status: 403 },
        { source: "bulk", status: 403 },
      ],
      canCheckPurchaseLimits: true,
      canCheckOfferShipping: true,
    }),
  })
  try {
    $("seeOffers").click()
    await vi.advanceTimersByTimeAsync(130000)
    const rows = Array.from(document.querySelectorAll("#offerRows tr"))
    return {
      quantities,
      ids,
      requests,
      stock: rows.map((r) => r.querySelector(".stockData .units")?.textContent),
      modes: rows.map((r) => r.textContent),
    }
  } finally {
    window.close()
  }
}
it("confere as dez ofertas quando a URL usa o código do catálogo e a lista informa 127 V", async () => {
  const result = await inspect(product)
  expect(result.quantities).toEqual(Array.from({ length: 100 }, (_, i) => i + 1))
  const quantityPages = result.requests.filter((url) => url.searchParams.has("quantity"))
  expect(new Set(quantityPages.map((url) => url.searchParams.get("attributes")))).toEqual(
    new Set(["COLOR:Azul e Preto,VOLTAGE:127V"]),
  )
  expect(result.stock).toEqual(limits.map(String))
  expect(result.ids.sort()).toEqual(offers.map((o) => o.id))
  expect(result.modes[1]).toContain("Flex")
  expect(result.modes[2]).toContain("Coleta")
  expect(
    result.requests.every(
      (url) =>
        url.origin === origin &&
        !url.searchParams.has("product_trigger_id") &&
        !url.searchParams.has("applied_product_filters") &&
        !url.searchParams.has("picker"),
    ),
  ).toBe(true)
}, 30000)
it("não associa nem conta as ofertas de 127 V no produto de 220 V", async () => {
  const result = await inspect("220V")
  expect(result.quantities).toEqual([1])
  expect(result.ids).toEqual([])
  expect(result.stock).toEqual(limits.map(() => "—"))
})

// Compare only options tied to this page. No conversion table from a catalog
// ID to a voltage is kept across listings.
function resolveVariant(selection: string, displayed: string[], variant: string | undefined) {
  const { window } = new JSDOM("", {
    url: origin + "/p/" + product + "?picker=true&attributes=" + encodeURIComponent(selection),
  })
  try {
    const { document, location } = window
    document.body.innerHTML = displayed
      .map(
        (v) => `<div class="ui-pdp-outside_variations__picker">
        <p class="ui-pdp-outside_variations__title">
        <span class="ui-pdp-outside_variations__title__label">Voltagem:</span>
        <span class="ui-pdp-outside_variations__title__value">${v}</span></p></div>`,
      )
      .join("")
    const ctx = createContext({ document, location, URL })
    runInContext(readFileSync("extensions/branch-hunter/src/purchase-limits.js", "utf8"), ctx)
    return ctx.BranchPurchaseLimits.selectionFor(product, variant)
  } finally {
    window.close()
  }
}
const alias = "COLOR:Azul e Preto,VOLTAGE:" + product
const resolved = "COLOR:Azul e Preto,VOLTAGE:127V"
it("usa o mesmo catálogo como confirmação quando o seletor ainda está carregando", () => {
  expect(resolveVariant(alias, [], undefined)).toBeNull()
  expect(resolveVariant(alias, [], resolved)).toBe(resolved)
  expect(resolveVariant(alias, ["127 V"], "VOLTAGE:127V,COLOR:Azul e Preto")).toBe(resolved)
})
it.each([
  [alias, ["220V"], resolved],
  [alias, ["127V", "220V"], resolved],
  [alias, ["127V"], "VOLTAGE:127V,COLOR:Branco"],
  [alias, ["127V"], "COLOR:Azul e Preto"],
  [alias, ["127V"], resolved + ",VOLTAGE:220V"],
  [alias + ",VOLTAGE:127V", ["127V"], resolved],
  ["VOLTAGE:MLB24127368", ["127V"], resolved],
  ["COLOR:" + product, ["127V"], resolved],
  [alias, [], alias],
] as [string, string[], string][])(
  "recusa atributos inconsistentes ou ambíguos (%#)",
  (selection, displayed, variant) => {
    expect(resolveVariant(selection, displayed, variant)).toBeNull()
  },
)
