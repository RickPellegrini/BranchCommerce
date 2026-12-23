import { createContext, runInContext } from "node:vm"
import { load } from "cheerio"
import { unzipSync, strFromU8 } from "fflate"
import { it, expect, vi, beforeAll, afterEach, describe } from "vitest"
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "user" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: async () => ({ organization: { _id: "org" } }) }),
}))
import { GET } from "@/app/api/branch-hunter/download/route"

let files: Record<string, Uint8Array>
const file = (name: string) => strFromU8(files["branch-hunter/" + name])
beforeAll(async () => {
  vi.stubEnv("VERCEL_ENV", "production")
  try {
    const res = await GET(new Request("https://branchcommercehub.com/api/branch-hunter/download"))
    expect(res.status).toBe(200)
    files = unzipSync(new Uint8Array(await res.arrayBuffer()))
    const version = JSON.parse(file("manifest.json")).version
    expect(res.headers.get("X-Branch-Hunter-Version")).toBe(version)
    expect(res.headers.get("Content-Disposition")).toContain("branch-hunter-" + version + ".zip")
    expect(res.headers.get("Cache-Control")).toContain("no-store")
  } finally {
    vi.unstubAllEnvs()
  }
})
afterEach(() => vi.useRealTimers())
class ElementStub {
  children: ElementStub[] = []
  textContent = ""
  open = false
  append(node: ElementStub) {
    this.children.push(node)
  }
  replaceChildren() {
    this.children = []
  }
  showModal() {
    this.open = true
  }
  close() {
    this.open = false
  }
  insertAdjacentHTML() {}
}
type Field = ElementStub & {
  id: string
  value: string
  textContent: string
  checked: boolean
  hidden: boolean
  onclick?: () => void
  events: Record<string, () => void>
}
type Fields = Record<string, Field>
type Message = { type: string; params: Record<string, string> }
function calculator(
  title: string,
  price: number,
  quote?: (params: Message["params"]) => unknown,
  weight?: string,
) {
  vi.useFakeTimers()
  const manifest = JSON.parse(file("manifest.json"))
  const widgets: Fields = {}
  const inputs: Field[] = []
  // Minimal DOM for the content scripts actually shipped by the download route.
  const shadow = {
    set innerHTML(html: string) {
      const $ = load(html)
      $("[id]").each((_, node) => {
        const attr = $(node).attr()!
        const events: Field["events"] = {}
        const el = Object.assign(new ElementStub(), {
          id: attr.id,
          events,
          value: attr.value ?? "",
          inputMode: attr.inputmode,
          checked: "checked" in attr,
          textContent: $(node).text(),
          hidden: "hidden" in attr,
          classList: { toggle: vi.fn() },
          setAttribute: vi.fn(),
          addEventListener: (type: string, fn: () => void) => {
            events[type] = fn
          },
        })
        widgets[attr.id] = el
        if (node.tagName === "input") inputs.push(el)
      })
    },
    addEventListener: vi.fn(),
    getElementById: (id: string) => widgets[id],
    querySelector: () => ({}),
    querySelectorAll: () => inputs,
  }
  const anchor = { insertAdjacentElement: vi.fn() }
  const document = {
    body: {},
    getElementById: () => null,
    createElement: () =>
      Object.assign(new ElementStub(), { isConnected: true, attachShadow: () => shadow }),
    querySelector: (q: string) =>
      q === ".ui-pdp-price"
        ? anchor
        : q.includes("h1.ui-pdp-title")
          ? { textContent: title }
          : q === 'meta[itemprop="price"]'
            ? { getAttribute: () => String(price) }
            : null,
    querySelectorAll: (q: string) =>
      q.startsWith("tr,") && weight
        ? [{ children: [{ textContent: "Peso" }, { textContent: weight }] }]
        : [],
  }
  const sendMessage = vi.fn(
    async ({ type, params }: Message): Promise<{ ok: boolean; [field: string]: unknown }> => {
      if (!quote) throw new Error("offline")
      return type === "BRANCH_ITEM"
        ? {
            ok: true,
            organizationId: "org",
            category: "MLB42",
            categorySource: "suggestion",
            productId: params.product_id,
          }
        : {
            ok: true,
            organizationId: "org",
            fee: params.listing_type_id === "gold_special" ? 45.1 : 65.6,
            ...((await quote(params)) as object),
          }
    },
  )
  const sandbox = createContext({
    URL,
    URLSearchParams,
    document,
    location: new URL("https://www.mercadolivre.com.br/produto/p/MLB68773047/"),
    MutationObserver: class {
      observe() {}
    },
    chrome: {
      runtime: { sendMessage, getManifest: () => manifest, onMessage: { addListener: vi.fn() } },
    },
    setTimeout,
    clearTimeout,
  })
  for (const path of manifest.content_scripts[0].js)
    runInContext(file(path), sandbox, { filename: path })
  const input = (id: string, value: string) => {
    const el = widgets[id]
    el.value = value
    el.events.input()
  }
  const select = (custom: boolean) => {
    widgets.custom.checked = custom
    widgets.free.checked = !custom
    widgets[custom ? "custom" : "free"].events.input()
  }
  return {
    widgets,
    input,
    select,
    text: (id: string) => widgets[id].textContent.replace(/\s/g, " "),
    sendMessage,
  }
}
describe("ZIP baixado no site", () => {
  it.each([
    ["Ferro a Vapor Arno Ultragliss Plus", 410, "27,05"],
    ["Geladeira Brastemp Frost Free 385 Litros Duplex", 2469.05, "200,35"],
    ["Bola de Beach Tennis", 37.9, "6,95"],
    ["Produto sem dados", 259.99, "25,55"],
  ] as const)("simulação explícita sem amostra para %s", async (title, price, expected) => {
    const { text, widgets } = calculator(title, price, () => ({
      shippingEstimate: null,
      shippingDebug: { categoryFallback: "no_sample" },
    }))
    expect(text("freight")).toContain(expected)
    await vi.advanceTimersByTimeAsync(50)
    expect(text("freight")).toContain(expected)
    expect(text("freightSource")).toContain("suposto")
    expect(text("freightLabel")).toBe("Frete simulado")
    expect(widgets.manual.hidden).toBe(true)
  })
  it("preserva o peso lido na ficha mesmo sem conexão", async () => {
    const { text } = calculator("Produto", 410, undefined, "4,2 kg")
    await vi.advanceTimersByTimeAsync(50)
    expect(text("freight")).toContain("32,45")
    expect(text("freightSource")).toContain("4,2 kg")
    expect(text("profit")).toBe("—")
  })
  it("desconta o frete uma vez e nunca substitui o personalizado", async () => {
    const { widgets, input, text, select } = calculator("Ferro a Vapor Arno", 410, () => ({
      shippingEstimate: { source: "item", cost: 27.05, grams: 2500 },
    }))
    input("cost", "273,00")
    input("tax", "4")
    select(true)
    expect(text("profit")).toBe("—")
    input("shipping", "12,90")
    await vi.advanceTimersByTimeAsync(50)
    expect(text("freight")).toContain("12,90")
    expect(text("profit")).toContain("62,60")
    select(false)
    expect(text("freightSource")).toContain("Cotação")
    expect(text("profit")).toContain("48,45")
    expect(text("margin")).toBe("11,82%")
    expect(text("roi")).toBe("17,75%")
    widgets.gold_pro.onclick?.()
    expect(text("profit")).toContain("27,95")
  })
  it("descarta resposta atrasada quando o preço muda", async () => {
    const { text, input } = calculator("Produto", 410, async (params) => {
      const old = params.price === "410"
      if (old) await new Promise((resolve) => setTimeout(resolve, 600))
      return { shippingEstimate: { source: "item", cost: old ? 27.05 : 14.75 } }
    })
    await vi.advanceTimersByTimeAsync(10)
    input("price", "89,90")
    await vi.advanceTimersByTimeAsync(700)
    expect(text("freight")).toContain("14,75")
  })
})

it("remove o rodapé e mantém avisos de custo parcial junto ao resultado", async () => {
  const { widgets, text, input } = calculator("Produto sem dados", 259.99, () => ({
    shippingEstimate: null,
    partial: true,
  }))
  await vi.advanceTimersByTimeAsync(10)
  expect(file("src/content-script.js")).not.toMatch(
    /Para refinar|Tarifa de referência|Tentar novamente|Diagnóstico do frete|Copiar diagnóstico/i,
  )
  for (const id of ["diagnostic", "retry", "copyDiagnostic", "assumptions", "message"])
    expect(widgets[id]).toBeUndefined()
  expect(text("profitLabel")).toBe("Lucro parcial")
  expect(text("fee")).toContain("≈")
  input("cost", "110")
  expect(text("profitLabel")).toBe("Lucro estimado")
  expect(widgets.inlineError.textContent).toBe("")
})
it("distingue frete zero confirmado de campo personalizado vazio", async () => {
  const { text, widgets, select, input } = calculator("Acessório", 59, () => ({
    fee: 6.49,
    shippingEstimate: { cost: 0, source: "item" },
  }))
  await vi.advanceTimersByTimeAsync(20)
  input("cost", "25,10")
  expect(text("freight")).toBe("≈ R$ 0,00")
  expect(text("profit")).toBe("R$ 27,41")
  select(true)
  expect(text("profit")).toBe("—")
  expect(widgets.freeBadge.hidden).toBe(true)
  input("shipping", "0")
  expect(text("profit")).toBe("R$ 27,41")
})
it("consulta só ao abrir, separa ofertas da mesma loja e preserva a simulação", async () => {
  const { widgets, sendMessage, text, input } = calculator("Ferro a vapor", 410, () => ({
    shippingEstimate: { source: "item", cost: 27.05 },
  }))
  await vi.advanceTimersByTimeAsync(25)
  input("cost", "273,00")
  const before = [text("freight"), text("profit")]
  expect(sendMessage.mock.calls.some(([m]) => m.type === "BRANCH_CATALOG")).toBe(false)
  const common = { ok: true, organizationId: "org", productId: "MLB68773047", winnerId: "MLB1" }
  const first = {
    itemId: "MLB1",
    sellerId: "17",
    nickname: "Loja",
    price: 410,
    plan: "gold_pro",
    logistics: "fulfillment",
    winner: true,
  }
  const other = { ...first, itemId: "MLB2", price: 399, winner: false }
  sendMessage.mockResolvedValueOnce({ ...common, offers: [first, other], nextOffset: 2 })
  expect(widgets.seeOffers.hidden).toBe(false)
  await widgets.seeOffers.onclick?.()
  expect(widgets.offers.open).toBe(true)
  expect(text("offerStatus")).toBe("1 vendedor · 2 ofertas · Lista parcial")
  expect(widgets.offerRows.children[0].children[1].textContent).toContain("399,00")
  expect(widgets.offerRows.children[1].children[0].children[0].textContent).toBe("Oferta vencedora")
  expect(widgets.offerRows.children[0].children[3].children[0].textContent).toBe("FULL")
  sendMessage.mockResolvedValueOnce({
    ...common,
    offers: [{ ...other, itemId: "MLB3", sellerId: "18", nickname: null, price: 390 }],
    nextOffset: null,
  })
  await widgets.moreOffers.onclick?.()
  expect(text("offerStatus")).toBe("2 vendedores · 3 ofertas")
  expect(widgets.offerRows.children[0].children[0].textContent).toBe("ID 18")
  expect(widgets.moreOffers.hidden).toBe(true)
  widgets.closeOffers.onclick?.()
  expect(widgets.offers.open).toBe(false)
  expect([text("freight"), text("profit")]).toEqual(before)
})
it("descarta a consulta fechada e nenhuma linha aparece com falha", async () => {
  const { widgets, sendMessage, text } = calculator("Ferro", 410, () => ({
    shippingEstimate: null,
  }))
  await vi.advanceTimersByTimeAsync(25)
  sendMessage.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300))
    return { ok: true, organizationId: "org", productId: "MLB68773047", offers: [] }
  })
  const pending = widgets.seeOffers.onclick?.()
  widgets.closeOffers.onclick?.()
  sendMessage.mockResolvedValueOnce({ ok: false, error: "Sem catálogo confirmado." })
  await widgets.seeOffers.onclick?.()
  await vi.advanceTimersByTimeAsync(400)
  await pending
  expect(text("offerStatus")).toBe("Sem catálogo confirmado.")
  expect(widgets.offerTable.hidden).toBe(true)
})
