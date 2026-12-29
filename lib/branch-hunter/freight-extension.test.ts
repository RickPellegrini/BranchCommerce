import { cpSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { createContext, runInContext } from "node:vm"
import { unzipSync, strFromU8 } from "fflate"
import { JSDOM } from "jsdom"
import { it, expect, vi, beforeAll, afterEach, describe } from "vitest"
const access = vi.hoisted(() => ({ role: "owner" }))
const pilot = vi.hoisted(() =>
  vi.fn<(userId: string, membership: unknown, unavailable?: () => void) => Promise<boolean>>(
    async () => true,
  ),
)
vi.mock("@/lib/branch-hunter/stock-access", () => ({ canCheckPurchaseLimits: pilot }))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "user" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({
    query: async () => ({
      access: { hunter: true, gestao: false, enforced: true },
      organization: { _id: "org" },
      membership: { authUserId: "session", role: access.role },
    }),
  }),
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

// Keep layout mocks in this DOM only. jsdom parses the templates and resolves
// their selectors, but does not render boxes or compute visible text.
const dom = new JSDOM().window
Object.defineProperty(dom.Element.prototype, "getClientRects", {
  value: () => [new dom.DOMRect(0, 0, 1, 1)],
})
Object.defineProperty(dom.HTMLElement.prototype, "innerText", {
  get(this: HTMLElement) {
    return this.textContent
  },
})

class ElementStub {
  value?: string
  title?: string
  ariaLabel?: string
  className?: string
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
  innerHTML?: string
  value: string
  textContent: string
  checked: boolean
  hidden: boolean
  href?: string
  disabled?: boolean
  onchange?: () => void
  onclick?: () => void
  setAttribute: (key: string, value: string) => void
  events: Record<string, () => void>
}
type Fields = Record<string, Field>
type Message = { type: string; params: Record<string, string> }
function calculator(
  title: string,
  price: number,
  quote?: (params: Message["params"]) => unknown,
  weight?: string,
  search: string | URL = "",
  listing?: { itemId: string; catalogListing: boolean; listingType?: string },
  checkAccess?: () => { ok: boolean; [field: string]: unknown },
) {
  vi.useFakeTimers()
  const manifest = JSON.parse(file("manifest.json"))
  const widgets: Fields = {}
  const inputs: Field[] = []
  // Minimal DOM for the content scripts actually shipped by the download route.
  const shadow = {
    set innerHTML(html: string) {
      for (const node of JSDOM.fragment(html).querySelectorAll("[id]")) {
        const events: Field["events"] = {}
        const el = Object.assign(new ElementStub(), {
          id: node.id,
          events,
          value: node.getAttribute("value") ?? "",
          inputMode: node.getAttribute("inputmode") ?? undefined,
          checked: node.hasAttribute("checked"),
          textContent: node.textContent ?? "",
          hidden: node.hasAttribute("hidden"),
          classList: { toggle: vi.fn() },
          setAttribute: vi.fn(),
          addEventListener: (type: string, fn: () => void) => {
            events[type] = fn
          },
        })
        widgets[node.id] = el
        if (node.localName === "input") inputs.push(el)
      }
    },
    addEventListener: vi.fn(),
    getElementById: (id: string) => widgets[id],
    querySelector: () => ({}),
    querySelectorAll: () => inputs,
  }
  const readPage = vi.fn<typeof fetch>()
  const navigation = new EventTarget()
  const listeners = new Set<
    (message: object, sender: object, respond: (result: unknown) => void) => void
  >()
  const extension = "branch-hunter"
  const getURL = (file: string) => `chrome-extension://${extension}/${file}`
  const windowEvents = new EventTarget()
  let host: HTMLElement | undefined
  const anchor = {
    insertAdjacentElement: (_: string, node: HTMLElement) => {
      host = node
    },
  }
  const document = {
    body: {},
    hidden: false,
    visibilityState: "visible",
    getElementById: (id: string) => (host?.id === id ? host : null),
    createElement: (tag: string) =>
      tag === "template"
        ? dom.document.createElement("template")
        : Object.assign(new ElementStub(), {
            isConnected: true,
            attachShadow: () => shadow,
            remove() {
              host = undefined
            },
            scrollIntoView: vi.fn(),
          }),
    querySelector: (q: string) =>
      q === ".ui-pdp-price"
        ? anchor
        : q.includes("h1.ui-pdp-title")
          ? { textContent: title }
          : q === 'meta[itemprop="price"]'
            ? { getAttribute: () => String(price) }
            : null,
    querySelectorAll: (q: string): ArrayLike<unknown> =>
      q.startsWith("tr,") && weight
        ? [{ children: [{ textContent: "Peso" }, { textContent: weight }] }]
        : [],
  }
  const sendMessage = vi.fn(
    async ({ type, params }: Message): Promise<{ ok: boolean; [field: string]: unknown }> => {
      if (type === "BRANCH_ACCESS" && checkAccess) return checkAccess()
      if (!quote) throw new Error("offline")
      return type === "BRANCH_ITEM"
        ? {
            ok: true,
            organizationId: "org",
            category: "MLB42",
            categorySource: "suggestion",
            productId: params.product_id,
            ...listing,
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
    fetch: readPage,
    Date,
    AbortSignal,
    AbortController,
    TextDecoder,
    TextEncoder,
    URL,
    URLSearchParams,
    document,
    location:
      search instanceof URL
        ? search
        : new URL("https://www.mercadolivre.com.br/produto/p/MLB68773047/" + search),
    navigation,
    addEventListener: windowEvents.addEventListener.bind(windowEvents),
    removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
    MutationObserver: class {
      observe() {}
    },
    chrome: {
      runtime: {
        id: extension,
        getURL,
        sendMessage,
        getManifest: () => manifest,
        onMessage: {
          addListener: listeners.add.bind(listeners),
          removeListener: listeners.delete.bind(listeners),
        },
      },
    },
    setTimeout,
    clearTimeout,
  })
  for (const path of manifest.content_scripts[0].js) {
    runInContext(file(path), sandbox, { filename: path })
    if (path === "src/access.js" && !checkAccess)
      sandbox.watchBranchAccess = (notify: (id: string) => void) => {
        notify("org")
        return () => {}
      }
  }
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
    document,
    navigation,
    focus: () => windowEvents.dispatchEvent(new Event("focus")),
    preferencesChanged: (id = extension, url = getURL("popup/popup.html")) => {
      for (const listener of [...listeners])
        listener(
          {
            type: "BRANCH_PREFERENCES_CHANGED",
            preferences: { taxRate: 80 },
            organizationId: "other",
          },
          { id, url },
          vi.fn(),
        )
    },
    popup: () => {
      const respond = vi.fn()
      for (const listener of [...listeners])
        listener({ type: "BRANCH_OPEN_CALCULATOR" }, { id: extension }, respond)
      return respond.mock.calls[0]?.[0]
    },
    readPage,
    widgets,
    input,
    select,
    text: (id: string) => widgets[id].textContent.replace(/\s/g, " "),
    sendMessage,
  }
}
describe("ZIP baixado no site", () => {
  it("atualiza os padrões do popup pelo worker sem consultar o anúncio novamente ou perder edições", async () => {
    let preferences: { taxRate: number; packaging: number; listing: string } | null = {
      taxRate: 4.25,
      packaging: 2.35,
      listing: "gold_pro",
    }
    const checkAccess = vi.fn(() => ({
      ok: true,
      organizationId: "org",
      hunterProfile: "a",
      preferences,
    }))
    const app = calculator(
      "Ferro",
      200,
      () => ({ shippingCost: 0 }),
      undefined,
      "",
      {
        itemId: "MLB1234",
        catalogListing: false,
        listingType: "gold_special",
      },
      checkAccess,
    )
    await vi.advanceTimersByTimeAsync(10)
    const { widgets, input, text } = app
    input("cost", "80")
    expect(widgets.tax.value).toBe("4,25")
    expect(text("taxValue")).toBe("R$ 8,50")
    expect(widgets.packagingLine.hidden).toBe(false)
    expect(text("packaging")).toBe("R$ 2,35")
    expect(text("profit")).toBe("R$ 43,55")

    preferences = { taxRate: 5, packaging: 0, listing: "auto" }
    app.preferencesChanged("different-extension")
    app.preferencesChanged(undefined, "https://www.mercadolivre.com.br/")
    expect(checkAccess).toHaveBeenCalledTimes(1)
    app.preferencesChanged()
    await vi.advanceTimersByTimeAsync(10)
    expect(checkAccess).toHaveBeenCalledTimes(2)
    expect(widgets.tax.value).toBe("5")
    expect(widgets.packagingLine.hidden).toBe(true)
    expect(text("packaging")).toBe("")
    expect(text("profit")).toBe("R$ 64,90")

    input("tax", "7")
    widgets.gold_pro.onclick?.()
    preferences = { taxRate: 1, packaging: 3, listing: "gold_special" }
    app.focus()
    await vi.advanceTimersByTimeAsync(10)
    expect(widgets.tax.value).toBe("7")
    expect(widgets.cost.value).toBe("80")
    expect(text("packaging")).toBe("R$ 3,00")
    expect(text("profit")).toBe("R$ 37,40")
    // A reset saved while the focus request is still pending should win.
    app.focus()
    preferences = null
    app.preferencesChanged()
    await vi.advanceTimersByTimeAsync(10)
    expect(widgets.packagingLine.hidden).toBe(true)
    expect(widgets.tax.value).toBe("7")
    expect(text("profit")).toBe("R$ 40,40")
    expect(
      app.sendMessage.mock.calls.filter(([m]) => m.type !== "BRANCH_ACCESS").map(([m]) => m.type),
    ).toEqual(["BRANCH_ITEM", "BRANCH_V2_QUOTE", "BRANCH_V2_QUOTE"])
  })

  it("limpa a simulação ao trocar de perfil na mesma empresa ou trocar de empresa", async () => {
    const session = { organizationId: "org", hunterProfile: "a" }
    const app = calculator(
      "Ferro",
      200,
      () => ({ shippingCost: 0 }),
      undefined,
      "",
      undefined,
      () => ({ ok: true, ...session }),
    )
    await vi.advanceTimersByTimeAsync(10)
    for (const next of [{ hunterProfile: "b" }, { organizationId: "second" }]) {
      app.input("cost", "70")
      app.input("tax", "8")
      app.widgets.gold_pro.onclick?.()
      Object.assign(session, next)
      app.focus()
      await vi.advanceTimersByTimeAsync(10)
      expect(app.widgets.cost.value).toBe("")
      expect(app.widgets.tax.value).toBe("0")
      expect(app.widgets.gold_special.setAttribute).toHaveBeenLastCalledWith("aria-pressed", "true")
    }
  })

  it.each(["s", "s?quantity=100", "s/?page=2", "reviews"])(
    "não insere nem abre a calculadora na subpágina %s mesmo com título e preço",
    (path) => {
      const app = calculator("Ferro", 269.99, undefined, undefined, path)
      expect(app.widgets.price).toBeUndefined()
      expect(app.popup()).toEqual({ ok: false })
      expect(app.sendMessage).not.toHaveBeenCalled()
    },
  )
  it("desmonta ao ir para os vendedores e remonta uma única vez ao voltar", async () => {
    const url = new URL("https://www.mercadolivre.com.br/ferro/p/MLB68773047")
    const app = calculator("Ferro", 269.99, undefined, undefined, url)
    expect(app.text("pageKind")).toBe("Catálogo")
    expect(app.popup()).toEqual({ ok: true })
    url.pathname += "/s"
    app.navigation.dispatchEvent(new Event("currententrychange"))
    expect(app.document.getElementById("branch-hunter-v2")).toBeNull()
    expect(app.popup()).toEqual({ ok: false })
    await vi.advanceTimersByTimeAsync(700)
    expect(app.sendMessage).toHaveBeenCalledTimes(1)
    url.href = "https://www.mercadolivre.com.br/ferro/up/MLBU888"
    app.navigation.dispatchEvent(new Event("currententrychange"))
    await vi.advanceTimersByTimeAsync(700)
    expect(app.text("pageKind")).toBe("Tradicional")
    expect(app.popup()).toEqual({ ok: true })
    expect(app.sendMessage).toHaveBeenCalledTimes(2)
  })
  it.each([
    ["MLB1234", true, "Catálogo"],
    ["MLB4567", true, "Tradicional"],
  ] as const)(
    "só usa a resposta de catálogo se corresponder ao anúncio, retorno %s",
    async (itemId, catalogListing, expected) => {
      const url = new URL("https://produto.mercadolivre.com.br/MLB-1234-ferro-_JM")
      const app = calculator("Ferro", 269.99, () => ({}), undefined, url, {
        itemId,
        catalogListing,
      })
      expect(app.text("pageKind")).toBe("Tradicional")
      await vi.advanceTimersByTimeAsync(10)
      expect(JSDOM.fragment(app.widgets.pageKind.innerHTML!).textContent).toBe(expected)
    },
  )
  it("aceita catalogListing falso para o item selecionado e mantém o plano independente", async () => {
    const app = calculator("Ferro", 269.99, () => ({}), undefined, "?wid=MLB1234", {
      itemId: "MLB1234",
      catalogListing: false,
    })
    expect(app.text("pageKind")).toBe("Catálogo")
    await vi.advanceTimersByTimeAsync(10)
    app.widgets.gold_pro.onclick?.()
    expect(JSDOM.fragment(app.widgets.pageKind.innerHTML!).textContent).toBe("Tradicional")
  })
  it("descarta o preço dentro da tabela enquanto o navegador ainda exibe a URL do produto", () => {
    const app = calculator("Ferro", 269.99)
    const price = app.document.querySelector(".ui-pdp-price")
    Object.assign(price!, {
      closest: (selector: string) => (selector.includes(".ui-pdp-s-table__row") ? {} : null),
    })
    expect(app.popup()).toEqual({ ok: false })
    expect(app.document.getElementById("branch-hunter-v2")).toBeNull()
    expect(app.sendMessage).toHaveBeenCalledTimes(1)
  })
  it("indica a versão instalada nas instruções do ZIP", () => {
    const { version } = JSON.parse(file("manifest.json"))
    expect(file("README.md")).toContain("# Branch Hunter " + version + "\n")
    expect(file("README.md")).toContain("confira a versão " + version)
  })
  it("exclui arquivos de desenvolvimento do ZIP", () => {
    expect(Object.keys(files).filter((name) => name.endsWith(".d.ts"))).toEqual([])
  })
  it("recusa o download quando falta um script, sem mostrar caminhos internos", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "branch-incompleto-"))
    const extension = "extensions/branch-hunter"
    vi.stubEnv("VERCEL_ENV", "production")
    const cwd = vi.spyOn(process, "cwd")
    try {
      cpSync(extension, path.join(root, extension), {
        recursive: true,
        filter: (file) => path.basename(file) !== "offer-stock.js",
      })
      cwd.mockReturnValue(root)
      const response = await GET(
        new Request("https://branchcommercehub.com/api/branch-hunter/download"),
      )
      expect(response.status).toBe(503)
      expect(response.headers.get("Cache-Control")).toContain("no-store")
      expect(await response.text()).not.toContain(root)
    } finally {
      cwd.mockRestore()
      vi.unstubAllEnvs()
      rmSync(root, { recursive: true, force: true })
    }
  })
  it("evita substituir o pacote por uma edição reduzida durante uma falha de validação", async () => {
    pilot.mockImplementationOnce(async (_user, _membership, unavailable) => {
      unavailable?.()
      return false
    })
    const response = await GET(
      new Request("https://branchcommercehub.com/api/branch-hunter/download"),
    )
    expect(response.status).toBe(503)
    expect(response.headers.get("content-type")).toContain("json")
  })
  it("mantém o módulo privativo fora dos outros downloads sem alterar os próximos pacotes", async () => {
    vi.stubEnv("VERCEL_ENV", "production")
    try {
      const url =
        "https://branchcommercehub.com/api/branch-hunter/download?canCheckPurchaseLimits=true"
      for (const allowed of [false, true]) {
        pilot.mockResolvedValueOnce(allowed)
        const response = await GET(new Request(url))
        const entries = unzipSync(new Uint8Array(await response.arrayBuffer()))
        expect(response.status).toBe(200)
        expect(response.headers.get("Cache-Control")).toMatch(/private, no-store/)
        const manifest = JSON.parse(strFromU8(entries["branch-hunter/manifest.json"]))
        const scripts: string[] = manifest.content_scripts[0].js
        expect(scripts.includes("src/purchase-limits.js")).toBe(allowed)
        expect(!!entries["branch-hunter/src/purchase-limits.js"]).toBe(allowed)
        for (const file of scripts) expect(entries["branch-hunter/" + file]).toBeDefined()
        expect(scripts.indexOf("src/catalog-offers.js")).toBeGreaterThan(
          scripts.indexOf("src/offer-stock.js"),
        )
        if (allowed)
          expect(scripts[scripts.indexOf("src/catalog-offers.js") - 1]).toBe(
            "src/purchase-limits.js",
          )
        for (const data of Object.values(entries))
          expect(strFromU8(data)).not.toMatch(/[\w+.-]+@branchcommercehub\.com/i)
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })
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
  expect(text("offerStatus")).toBe("1 loja · 2 anúncios exibidos · Lista parcial")
  expect(widgets.offerRows.children[0].children[1].textContent).toContain("410,00")
  expect(widgets.offerRows.children[0].children[0].children[0].textContent).toBe("Oferta vencedora")
  expect(widgets.offerRows.children[0].children[4].children[0].textContent).toBe("FULL")
  sendMessage.mockResolvedValueOnce({
    ...common,
    offers: [{ ...other, itemId: "MLB3", sellerId: "18", nickname: null, price: 390 }],
    nextOffset: null,
  })
  await widgets.moreOffers.onclick?.()
  expect(text("offerStatus")).toBe("2 lojas · 3 anúncios exibidos")
  expect(widgets.offerRows.children[1].children[0].textContent).toBe("Vendedor 18")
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
  await vi.advanceTimersByTimeAsync(1)
  widgets.closeOffers.onclick?.()
  sendMessage.mockResolvedValueOnce({ ok: false, error: "Sem catálogo confirmado." })
  const second = widgets.seeOffers.onclick?.()
  await vi.advanceTimersByTimeAsync(1500)
  await second
  await pending
  expect(text("offerStatus")).toBe("Sem catálogo confirmado.")
  expect(widgets.offerTable.hidden).toBe(true)
})

const publicCard = (id: string, store: string, price: string, cents = "", full = false) => `
<div class="ui-pdp-s-table__row">
 <div class="ui-pdp-s-shipping-summary"><span class="ui-pdp-media__title">Chegará grátis amanhã</span></div>
 <div class="ui-pdp-s-payment"><span class="ui-pdp-media__title">8x R$33,75 sem juros</span></div>
 ${full ? '<p class="ui-pdp-seller__header__subtitle">+250 mil vendas</p>' : ""}
 <span class="andes-money-amount andes-money-amount--previous">999</span>
 <div class="ui-pdp-price__second-line"><span class="andes-money-amount">
 <span class="andes-money-amount__currency-symbol">R$</span><span class="andes-money-amount__fraction">${price}</span>
 ${cents ? '<span class="andes-money-amount__cents">' + cents + "</span>" : ""}</span></div>
 <span class="andes-money-amount">33,75</span>
 <div class="ui-pdp-shipping">${full ? '<svg class="ui-pdp-icon--full"></svg>' : ""}</div>
 <div class="ui-pdp-s-table__seller"><a class="ui-pdp-seller__link" href="${store}?item_id=${id}&amp;official_store_id=21">Loja</a></div></div>`
const publicResponse = (html: string, id = "MLB68773047") =>
  Object.defineProperty(new Response(html, { headers: { "content-type": "text/html" } }), "url", {
    value: "https://www.mercadolivre.com.br/p/" + id + "/s",
  })
const catalog = {
  ok: true,
  organizationId: "org",
  productId: "MLB68773047",
  productName: "Ferro",
  partial: true,
  restricted: true,
  offers: [],
}
it("lê preços à vista, lojas e Full só nas linhas públicas do produto confirmado", async () => {
  const { widgets, readPage, sendMessage, text } = calculator("Ferro", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  expect(readPage).not.toHaveBeenCalled()
  const first = publicCard("MLB1", "/loja/a", "269", "99", true)
  const html =
    first +
    first +
    publicCard("MLB2", "/loja/b", "290", "50") +
    publicCard("MLB3", "/loja/b", "290", "50") +
    publicCard("MLB4", "https://lista.mercadolivre.com.br/_CustId_233", "447", "80") +
    publicCard("MLB5", "/pagina/web", "499") +
    publicCard("MLB6", "/pagina/store", "499") +
    publicCard("MLB7", "/pagina/other", "1.299") +
    publicCard("MLB8", "/pagina/shop", "345") +
    publicCard("MLB9", "https://evil.example/loja/a", "20") +
    publicCard("MLB10", "/loja/a", "x")
  readPage.mockResolvedValueOnce(publicResponse(html))
  sendMessage.mockResolvedValueOnce({ ...catalog, winnerId: "MLB1" })
  await widgets.seeOffers.onclick?.()
  expect(text("offerStatus")).toContain("7 lojas · 8 anúncios exibidos")
  expect(text("offersTitle")).toBe("Ferro")
  const rows = widgets.offerRows.children
  expect(rows[0].children[0].children[1].textContent).toBe("Loja oficial")
  expect(rows[0].children[0].children.map((c) => c.textContent)).not.toContain("Oferta vencedora")
  expect(text("offerStatus")).not.toContain("MLB")
  expect(rows[0].children[0].children[2].textContent).toBe("+250 mil vendas na loja")
  expect(rows[0].children[1].children[0].textContent).toBe("8x R$33,75 sem juros")
  expect(rows[0].children[3].textContent).toBe("Chegará grátis amanhã")
  expect(rows[0].children[1].textContent).toContain("269,99")
  expect(rows[0].children[4].children[0].textContent).toBe("FULL")
  expect(rows[7].children[1].textContent).toContain("1.299,00")
  expect(rows[7].children[4].textContent).toBe("N/D")
  expect(rows[7].children[4].ariaLabel).toContain("Logística não confirmada")
  widgets.closeOffers.onclick?.()
  await vi.advanceTimersByTimeAsync(1250)
  readPage.mockResolvedValueOnce(publicResponse(html, "MLB8"))
  sendMessage.mockResolvedValueOnce({ ...catalog, winnerId: "MLB1" })
  await widgets.seeOffers.onclick?.()
  expect(widgets.offerTable.hidden).toBe(true)
})
it("combina pelo código, preservando a reputação e a oferta vencedora confirmadas", async () => {
  const { widgets, readPage, sendMessage } = calculator("Ferro", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  readPage.mockResolvedValueOnce(publicResponse(publicCard("MLB1", "/loja/a", "269", "99")))
  sendMessage.mockResolvedValueOnce({
    ...catalog,
    restricted: false,
    offers: [
      { itemId: "MLB1", sellerId: "123", winner: true, reputation: "5_green", price: 259.99 },
    ],
  })
  await widgets.seeOffers.onclick?.()
  expect(widgets.offerRows.children).toHaveLength(1)
  const row = widgets.offerRows.children[0].children
  expect(row[0].children.map((e) => e.textContent)).toEqual([
    "Loja ↗",
    "Loja oficial",
    "Reputação verde",
    "Oferta vencedora",
  ])
  expect(row[1].textContent).toContain("259,99")
  expect(row[1].children).toHaveLength(0)
})

describe("Destaque da oferta e logística por anúncio", () => {
  const box = (id: string, store: string, disabled = false) =>
    `<div class="ui-pdp-buybox"><button class="ui-pdp-action--primary" ${disabled ? "disabled" : ""}>Comprar agora</button><svg class="ui-pdp-icon ui-pdp-icon--full"></svg><a href="/loja/${store}?item_id=${id}">Loja</a></div>`
  async function view(html: string, offers: Record<string, unknown>[] = []) {
    const { document, readPage, widgets, sendMessage } = calculator("Ferro", 259.99, () => ({}))
    await vi.advanceTimersByTimeAsync(25)
    const template = dom.document.createElement("template")
    template.innerHTML = html
    const elements = template.content
    const original = document.querySelectorAll
    document.querySelectorAll = (q) =>
      q.startsWith(".ui-pdp-buybox,") ? elements.querySelectorAll(q) : original(q)
    readPage.mockResolvedValueOnce(
      publicResponse(
        publicCard("MLB1", "/loja/arno", "250") + publicCard("MLB2", "/loja/arno", "269", "99"),
      ),
    )
    sendMessage.mockResolvedValueOnce({ ...catalog, offers })
    await widgets.seeOffers.onclick?.()
    return widgets.offerRows.children
  }
  it("identifica o anúncio principal pelo vendedor e ID mesmo sem quantidade e com outra oferta mais barata na mesma loja", async () => {
    const rows = await view(box("MLB2", "arno"))
    expect(rows[0].className).toBe("featured")
    expect(rows[0].children[0].children.map((c) => c.textContent)).toContain("Oferta principal")
    expect(rows[0].children[1].textContent).toContain("269,99")
    expect(rows[0].children[2].children[0].textContent).toBe("—")
    expect(rows[0].children[4].children[0].textContent).toBe("FULL")
    expect(rows[1].children[4].textContent).toBe("N/D")
    expect(rows.some((r) => r.className === "winner")).toBe(false)
  })
  it.each([
    box("MLB2", "outra"),
    box("MLB2", "arno", true),
    box("MLB2", "arno") + box("MLB1", "arno"),
  ])("não transfere destaque para lojas, ações ou IDs ambíguos (%#)", async (html) => {
    expect((await view(html)).every((r) => !r.className)).toBe(true)
  })
  it("preserva a prioridade da liderança confirmada pela API", async () => {
    const rows = await view(box("MLB2", "arno"), [
      { itemId: "MLB1", sellerId: "42", price: 250, winner: true },
    ])
    expect(rows[0].className).toBe("winner")
    expect(rows[0].children[0].children.map((c) => c.textContent)).toContain("Oferta vencedora")
    expect(rows[1].className).toBe("")
  })
  it("aceita o ID explícito do vendedor, sem usar o ID da loja oficial no lugar dele", async () => {
    const { readPage, sendMessage, widgets } = calculator("Ferro", 410, () => ({}))
    await vi.advanceTimersByTimeAsync(25)
    readPage.mockResolvedValueOnce(
      publicResponse(
        publicCard("MLB1", "/loja/a", "280").replace(
          "item_id=MLB1",
          "item_id=MLB1&amp;seller_id=42",
        ),
      ),
    )
    sendMessage.mockResolvedValueOnce({
      ...catalog,
      winnerId: "MLB1",
      winnerDetails: { itemId: "MLB1", price: 280, currency: "BRL", sellerId: "42" },
    })
    await widgets.seeOffers.onclick?.()
    expect(widgets.offerRows.children[0].className).toBe("winner")
  })
  it("lê modalidades declaradas no novo bloco e não confunde retirada nem prazo", async () => {
    const { readPage, sendMessage, widgets } = calculator("Ferro", 410, () => ({}))
    await vi.advanceTimersByTimeAsync(25)
    const labels = [
      "Mercado Envios Coleta",
      "Envios Flex",
      "Mercado Envios Turbo",
      "Envios ME1",
      "Despacho na agência",
      "Retire na agência",
      "Chegará hoje",
    ]
    const cards = labels.map((label, i) =>
      publicCard("MLB" + (i + 1), "/loja/s" + i, String(210 + i)).replace(
        '<div class="ui-pdp-shipping">',
        '<div class="xprod-lib-shipping-section"><span>' + label + "</span>",
      ),
    )
    readPage.mockResolvedValueOnce(publicResponse(cards.join("")))
    sendMessage.mockResolvedValueOnce(catalog)
    await widgets.seeOffers.onclick?.()
    expect(
      widgets.offerRows.children.map(
        (r) => r.children[4].children[0]?.textContent ?? r.children[4].textContent,
      ),
    ).toEqual(["Coleta", "Flex", "Turbo", "ME1", "Agência", "N/D", "N/D"])
  })
})
describe("Logística complementar no pacote do site", () => {
  const cellModes = (w: Fields) =>
    w.offerRows.children.map((tr) => tr.children[4].children.map((pill) => pill.textContent))
  async function show(html: string, data: Record<string, unknown> = {}, clock?: string) {
    const app = calculator("Ferro a vapor", 259.99, () => ({}))
    if (clock) vi.setSystemTime(new Date(clock))
    await vi.advanceTimersByTimeAsync(40)
    app.readPage.mockResolvedValueOnce(publicResponse(html))
    app.sendMessage.mockResolvedValueOnce({ ...catalog, ...data })
    await app.widgets.seeOffers.onclick?.()
    return app
  }
  const identified = (i: number) =>
    publicCard("MLB" + i, "https://lista.mercadolivre.com.br/_CustId_42", "290")
  it("Moto G06 com 403 e vitrine compartilhada separa 7 vendedores sem copiar o único Full", async () => {
    // Reconstructed from the two public pages. Only the fifth offer has a service badge.
    const rows = [
      ["/pagina/melimeli12", "MELIMELI12", "749", "90"],
      ["/loja/park-ecom", "Park Ecom", "753", "99"],
      ["/loja/motorola", "MOTOROLA OFICIAL", "776", ""],
      ["/loja/motorola", "MOTOROLA OFICIAL", "776", ""],
      ["/loja/motorola", "Mercado Livre Eletronicos", "776", ""],
      ["/loja/park-ecom", "Park Ecom", "805", "99"],
      ["/pagina/centercelulareslondrina", "CENTERCELULARESLONDRINA", "889", ""],
      ["https://lista.mercadolivre.com.br/_CustId_123", "KN", "904", "78"],
      ["https://lista.mercadolivre.com.br/_CustId_123", "KN", "958", "63"],
      ["/pagina/updefruta", "UPDEFRUTA", "999", ""],
      ["/pagina/updefruta", "UPDEFRUTA", "1.099", ""],
    ]
    const html = rows
      .map(([path, name, price, cents], i) =>
        publicCard("MLB" + (i + 1), path, price, cents, i === 4).replace(
          ">Loja</a>",
          ">" + name + "</a>",
        ),
      )
      .join("")
    const { widgets, text } = await show(html, { itemAccess: "denied" })
    expect(text("offerStatus")).toContain("7 lojas · 11 anúncios exibidos")
    expect(text("offerStatus")).toContain("Detalhes restritos")
    expect(widgets.modeCoverage.textContent).toBe("1 de 11")
    expect(cellModes(widgets)).toEqual(rows.map((_, i) => (i === 4 ? ["FULL"] : [])))
    for (const name of ["MOTOROLA OFICIAL", "Mercado Livre Eletronicos"]) {
      const select = widgets.bySeller
      const option = select.children.find((o) => o.textContent === name)
      expect(option?.value).toBeTruthy()
      select.value = option?.value ?? ""
      select.onchange?.()
      expect(cellModes(widgets)).toEqual(name === "MOTOROLA OFICIAL" ? [[], []] : [["FULL"]])
    }
  })
  it("incorpora Flex ao anúncio já recuperado, sem duplicar estoque ou encerrar a paginação", async () => {
    const item = { itemId: "MLB1", sellerId: "42", price: 290, stock: "8" }
    const { widgets, sendMessage } = await show("", {
      offers: [{ ...item, logistics: "cross_docking" }],
      nextOffset: 20,
    })
    const stock = () => widgets.offerRows.children[0].children[2].children[0].textContent
    const initial = stock()
    sendMessage.mockResolvedValueOnce({
      ...catalog,
      offers: [{ ...item, flexActive: true, stock: "12" }],
      nextOffset: 40,
    })
    await widgets.moreOffers.onclick?.()
    expect(cellModes(widgets)).toEqual([["Coleta", "Flex"]])
    expect(stock()).toBe(initial)
    expect(widgets.moreOffers.hidden).toBe(false)
    expect(widgets.byMode.children.map((x) => x.value)).toContain("self_service")
    sendMessage.mockResolvedValueOnce({
      ...catalog,
      offers: [{ ...item, itemId: "MLB2", logistics: "fulfillment" }],
      nextOffset: 40,
    })
    await widgets.moreOffers.onclick?.()
    expect(cellModes(widgets)).toEqual([["Coleta", "Flex"], ["FULL"]])
    expect(widgets.moreOffers.hidden).toBe(true)
    await widgets.moreOffers.onclick?.()
    expect(
      sendMessage.mock.calls
        .filter(([m]) => m.type === "BRANCH_CATALOG")
        .map(([m]) => m.params.offset),
    ).toEqual([0, 20, 40])
  })
  it("mantém as divergências de cada canal entre páginas e não mistura preço, variação ou vendedor", async () => {
    const item = (id: number) => ({ itemId: "MLB" + id, sellerId: "42", price: 290 })
    const initial = [1, 2, 3, 4, 5].map((id) => ({ ...item(id), logistics: "cross_docking" }))
    const { widgets, sendMessage } = await show("", {
      offers: [{ ...initial[0], flexActive: false }, ...initial.slice(1)],
      nextOffset: 20,
    })
    sendMessage.mockResolvedValueOnce({
      ...catalog,
      offers: [
        { ...item(1), flexActive: true },
        { ...item(2), flexActive: true, logistics: "xd_drop_off" },
        { ...item(3), flexActive: true, price: 295 },
        { ...item(4), flexActive: true, sellerId: "13" },
        { ...item(5), flexActive: true, variationId: "7" },
      ],
      nextOffset: 40,
    })
    await widgets.moreOffers.onclick?.()
    const expected = [["Coleta"], ["Flex"], ["Coleta"], ["Coleta"], ["Coleta"]]
    expect(cellModes(widgets)).toEqual(expected)
    const cells = widgets.offerRows.children.map((tr) => tr.children[4].children[0])
    expect(cells[0].ariaLabel).toContain("divergência sobre o Flex")
    expect(cells[1].ariaLabel).toContain("divergência sobre a modalidade principal")
    sendMessage.mockResolvedValueOnce({
      ...catalog,
      offers: [{ ...item(1), flexActive: true }, initial[1]],
    })
    await widgets.moreOffers.onclick?.()
    expect(cellModes(widgets)).toEqual(expected)
  })
  it("lê dois selos complementares da mesma linha pública duplicada e confirmada", async () => {
    const seal = (text: string) =>
      identified(1).replace(
        '<div class="ui-pdp-shipping">',
        '<div class="ui-pdp-shipping"><span>' + text + "</span>",
      )
    const { widgets } = await show(seal("Envios Coleta") + seal("Envios Flex"))
    expect(cellModes(widgets)).toEqual([["Coleta", "Flex"]])
  })
  const publicItem = {
    item_id: "MLB1",
    seller_id: 42,
    catalog_product_id: catalog.productId,
    price: 290,
    currency_id: "BRL",
    shipping: { mode: "me2", logistic_type: "cross_docking", tags: ["self_service_in"] },
  }
  const stateBlock = (value: unknown) =>
    '<script type="application/json" id="__PRELOADED_STATE__">' +
    JSON.stringify(value) +
    "</script>"
  it("usa o modelo de oferta do catálogo com 403 sem consultar CEP ou misturar produtos de preço igual", async () => {
    const { widgets, readPage } = await show(
      identified(1) +
        identified(2) +
        identified(3) +
        stateBlock({
          initialState: {
            product_id: catalog.productId,
            components: {
              sellers_table: {
                rows: [
                  publicItem,
                  { ...publicItem, item_id: "MLB2", shipping: { logistic_type: "xd_drop_off" } },
                  { ...publicItem, item_id: "MLB3", price: 289 },
                ],
              },
            },
          },
        }),
      { itemAccess: "denied" },
    )
    expect(cellModes(widgets)).toEqual([["Coleta", "Flex"], ["Agência"], []])
    expect(widgets.modeCoverage.textContent).toBe("2 de 3")
    expect(widgets.offerRows.children[2].children[4].title).toContain("recusou")
    expect(widgets.offerRows.children[2].children[4].textContent).toBe("N/D")
    expect(widgets.offerRows.children[2].children[4].ariaLabel).toContain("recusou")
    expect(readPage).toHaveBeenCalledTimes(1)
    widgets.byMode.value = "self_service"
    widgets.byMode.onchange?.()
    expect(cellModes(widgets)).toEqual([["Coleta", "Flex"]])
    expect(widgets.modeCoverage.textContent).toBe("1 de 1")
  })
  it.each([
    stateBlock({ offers: [publicItem] }),
    stateBlock({ initialState: { components: [{ type: "offers", items: [publicItem] }] } }),
    "<script>window.__PRELOADED_STATE__ = " +
      JSON.stringify({ product: { id: catalog.productId, offers: [publicItem] } }) +
      ";</script>",
    '<script type="application/json" id="__NEXT_DATA__">' +
      JSON.stringify({ props: { pageProps: { offers: [publicItem] } } }) +
      "</script>",
    '<script type="application/json" id="offers">' +
      JSON.stringify([{ ...publicItem, user_product_id: "MLBU555", shipping_cost: 25.55 }]) +
      "</script>",
    stateBlock({
      offers: [
        {
          itemId: "MLB1",
          catalogProductId: catalog.productId,
          sellerId: 42,
          price: { amount: 290, currencyId: "BRL" },
          shipping: { logisticType: "cross_docking", tags: ["self_service_in"] },
        },
      ],
    }),
  ])("reconhece uma oferta vinculada ao catálogo no modelo público %#", async (markup) => {
    const { widgets } = await show(identified(1) + identified(2) + markup)
    expect(cellModes(widgets)).toEqual([["Coleta", "Flex"], []])
  })
  it.each([
    { recommendations: [publicItem] },
    { user: { offers: [publicItem] } },
    { session: { offers: [publicItem] } },
    { components: [{ type: "recommendations", id: "offers", rows: [publicItem] }] },
    { product_id: "MLB999", initialState: { offers: [publicItem] } },
    { siteId: "MLA", offers: [publicItem] },
    { catalogListing: false, offers: [publicItem] },
    { sellers: [{ seller_id: "77", offers: [publicItem] }] },
    { offers: [{ ...publicItem, catalog_product_id: "MLB22" }] },
    { offers: [{ ...publicItem, price: 290.01 }] },
    { offers: [{ ...publicItem, variationId: "44" }] },
    { offers: [{ ...publicItem, currencyId: "USD" }] },
    { offers: [{ ...publicItem, seller_id: 88 }] },
    { offers: [{ ...publicItem, status: "paused" }] },
    { offers: [{ ...publicItem, itemId: "MLB2" }] },
    { offers: [{ ...publicItem, shipping_logistic_type: "fulfillment" }] },
    { offers: [{ ...publicItem, shipping: { tags: ["self_service_available"] } }] },
    { offers: [{ ...publicItem, shipping: { tags: ["self_service_in", "self_service_out"] } }] },
    { offers: Array(121).fill(publicItem) },
  ])("ignora dados sem identidade válida e estados alheios à oferta %#", async (data) => {
    const { widgets } = await show(identified(1) + stateBlock(data))
    expect(cellModes(widgets)).toEqual([[]])
  })
  it("rejeita código extra em atribuições, JSON malformado e fontes externas", async () => {
    const text = JSON.stringify({ offers: [publicItem] })
    const { widgets } = await show(
      identified(1) +
        "<script>window.__PRELOADED_STATE__ = " +
        text +
        "; doSomething()</script>" +
        '<script id="__PRELOADED_STATE__" type="application/json">invalid</script>' +
        '<script id="__PRELOADED_STATE__" type="application/json" src="/external">' +
        text +
        "</script>",
    )
    expect(cellModes(widgets)).toEqual([[]])
  })
  it("aplica conflito oficial de Flex também ao filtro de Turbo", async () => {
    const { widgets } = await show(
      identified(1).replace(
        'class="ui-pdp-shipping">',
        'class="ui-pdp-shipping"><span>Envios Turbo</span>',
      ) + identified(2).replace('class="ui-pdp-shipping">', 'class="ui-pdp-shipping"><b>Flex</b>'),
      {
        offers: [
          { itemId: "MLB1", sellerId: "42", price: 290, flexConflict: true },
          {
            itemId: "MLB2",
            sellerId: "42",
            price: 290,
            flexConflict: true,
            logistics: "fulfillment",
          },
        ],
      },
    )
    expect(cellModes(widgets)).toEqual([[], ["FULL"]])
    expect(widgets.byMode.children.map((o) => o.value)).not.toContain("self_service")
  })
  it.each([
    ["Sem <span>Full</span>", []],
    ["Sem <span>Envios Coleta</span>", []],
    ["Não fazemos <span>Postagem em agência</span>", []],
    ["Não disponível: <span>Flex</span>", []],
    ['Sem <span data-logistic-type="self_service">Flex</span>', []],
    ['Sem <div data-testid="shipping-method"><span>Flex</span></div>', []],
    ["Ative o <strong>Full</strong>", []],
    ['<span style="visibility: hidden">FULL</span>', []],
    ['<div data-item-id="MLB2"><span>Flex</span></div>', []],
    ["<span>Envios Flex do Mercado Livre</span><a>Saiba mais</a>", ["Flex"]],
    ["<span>Envio Turbo do Mercado Livre</span>", ["Turbo"]],
    ["<span>Coleta do Mercado Livre</span>", ["Coleta"]],
    [
      '<span data-shipping-tags="self_service_in" data-logistics-type="xd_drop_off"></span>',
      ["Agência", "Flex"],
    ],
    ['<span data-shipping-tags="self_service_out" data-logistic-type="self_service"></span>', []],
    ["<span>Envios Flex</span> ou retire na loja", ["Flex"]],
    ['<span aria-label="Envios Full"></span> sem frete', ["FULL"]],
    ["<span>Retire na agência</span>", []],
  ] as const)("confere o escopo da modalidade em %s", async (snippet, labels) => {
    const { widgets } = await show(
      identified(1).replace('class="ui-pdp-shipping">', 'class="ui-pdp-shipping">' + snippet),
    )
    expect(cellModes(widgets)).toEqual([labels])
  })
  const withDeadline = (delivery: string, i: number) =>
    publicCard("MLB" + (i + 1), "/loja/a", String(290 + i)).replace(
      "Chegará grátis amanhã",
      delivery,
    )
  it("não estima modalidades de entrega por datas ou duração da viagem", async () => {
    const { widgets, readPage } = await show(
      [
        "Chegará grátis sábado",
        "Chegará grátis segunda-feira",
        "Chega entre sábado e terça-feira",
        "Chegará grátis entre 26 e 29/dez",
        "Entrega em 2 a 5 dias",
        "Receba em 3 dias",
        "Entrega entre 2 e 5 dias corridos",
        "Chegará grátis sexta-feira",
        "Chegará quarta-feira",
        "Chegará entre segunda e quarta-feira",
        "Chega entre 25/dez e 28/dez",
      ]
        .map(withDeadline)
        .join(""),
      {},
      "2026-12-25T02:45:00Z",
    )
    expect(cellModes(widgets)).toEqual(Array(11).fill([]))
    expect(widgets.estimateKey).toBeUndefined()
    expect(widgets.byMode.children.map((el) => el.value)).not.toContain("agency_estimate")
    expect(widgets.byMode.disabled).toBe(true)
    expect(widgets.colMode.hidden).toBe(false)
    expect(widgets.modeCoverage.textContent).toBe("0 de 11")
    expect(readPage).toHaveBeenCalledTimes(1)
  })
  it("mantém o texto da entrega na virada de ano sem inferir a logística", async () => {
    const { widgets } = await show(
      [
        "Chegará grátis entre 30/dez e 2/jan",
        "Chegará entre 31/12 e 02/01",
        "Chegará entre 1 e 2/jan",
        "Chegará entre 31/dez e 3/jan",
        "Chegará entre 2/jan e 31/dez",
        "Chegará entre 30 e 2/jan",
        "Chegará 31/fev",
      ]
        .map(withDeadline)
        .join(""),
      {},
      "2026-12-28T13:00:00-03:00",
    )
    expect(cellModes(widgets)).toEqual(Array(7).fill([]))
    expect(widgets.byMode.disabled).toBe(true)
    expect(widgets.offerRows.children.slice(0, 3).map((tr) => tr.children[3].textContent)).toEqual([
      "Chegará grátis entre 30/dez e 2/jan",
      "Chegará entre 31/12 e 02/01",
      "Chegará entre 1 e 2/jan",
    ])
  })
  it("não sugere para retirada, prazos imprecisos, dias úteis, entrega bloqueada ou preparo", async () => {
    const html =
      [
        "Retire em 2 dias",
        "Chegará amanhã",
        "Chegará hoje",
        "Entrega em 5 dias úteis",
        "Entrega em até 5 dias",
        "Entrega em 6 dias",
        "Chega entre 4 e 2 dias",
        "Frete grátis",
      ]
        .map(withDeadline)
        .join("") +
      withDeadline("Entrega em 3 dias", 8).replace(
        '<div class="ui-pdp-shipping">',
        '<div class="ui-pdp-s-stock-information"><p class="ui-pdp-stock-information__title">As datas de entrega incluem os 2 dias necessários para deixar o produto pronto.</p></div><div class="ui-pdp-shipping">',
      ) +
      withDeadline("Entrega em 3 dias", 9).replace(
        '<div class="ui-pdp-shipping">',
        '<button class="ui-pdp-action--primary" disabled>Comprar agora</button>Não podemos enviar este produto para sua localização atual<div class="ui-pdp-shipping">',
      )
    const { widgets } = await show(html)
    expect(cellModes(widgets)).toHaveLength(10)
    expect(widgets.byMode.children.map((el) => el.value)).not.toContain("agency_estimate")
    expect(cellModes(widgets).flat()).toEqual([])
  })
  it("filtra somente a Coleta, Agência e Flex confirmados para cada oferta", async () => {
    const { widgets } = await show(Array(5).fill("Chega em 4 dias").map(withDeadline).join(""), {
      offers: [
        { itemId: "MLB1", sellerId: "111", price: 290, logistics: "cross_docking" },
        { itemId: "MLB2", sellerId: "112", price: 291, logistics: "xd_drop_off" },
        { itemId: "MLB3", sellerId: "113", price: 292, flexActive: true },
        { itemId: "MLB4", sellerId: "114", price: 293, me2: true },
      ],
    })
    expect(cellModes(widgets)).toEqual([["Coleta"], ["Agência"], ["Flex"], ["ME2"], []])
    expect(widgets.byMode.children.map((x) => x.textContent)).not.toContain("Agência (estimada)")
    widgets.byMode.value = "xd_drop_off"
    widgets.byMode.onchange?.()
    expect(cellModes(widgets)).toEqual([["Agência"]])
    expect(widgets.offerRows.children[0].children[4].children[0].className).toContain("xd_drop_off")
  })
  it("exige resposta negativa da oferta para marcar Sem Flex, sem confundir ausência de resposta ou dados da página", async () => {
    const html = Array(5)
      .fill("Chegará amanhã")
      .map(withDeadline)
      .join("")
      .replace('class="ui-pdp-shipping"', 'class="ui-pdp-shipping" data-logistic-type="no_flex"')
    const { widgets } = await show(html, {
      offers: [
        { itemId: "MLB2", sellerId: "22", price: 291, flexActive: false },
        { itemId: "MLB3", sellerId: "33", price: 292, flexActive: null },
        {
          itemId: "MLB4",
          sellerId: "44",
          price: 293,
          flexActive: false,
          logistics: "cross_docking",
        },
        { itemId: "MLB5", sellerId: "55", price: 294, flexActive: false, me2: true },
      ],
    })
    expect(cellModes(widgets)).toEqual([[], ["Sem Flex"], [], ["Coleta"], ["ME2"]])
    widgets.byMode.value = "no_flex"
    widgets.byMode.onchange?.()
    expect(cellModes(widgets)).toEqual([["Sem Flex"]])
    expect(widgets.offerRows.children[0].children[4].children[0].title).toContain("API de anúncios")
  })
  it("só oferece Flex quando Turbo aparece como serviço explícito, sem conflito ou negação", async () => {
    const rows = [
      "<span>Envios Turbo</span>",
      "Sem <span>Envios Turbo</span>",
      "<span>Envios Turbo</span> desativado",
      "<span>Turbo</span>",
      "<span>Chegará em 3 horas</span>",
      "<span>Envios Turbo</span>",
      "Disponível para ativar <span>Envios Flex</span>",
      "Sem <span>Flex</span>",
      "<span>Flex</span> indisponível",
      "<span>Envios Flex</span> desativado",
      "<span>Envios Flex</span>",
    ]
      .map((label, i) =>
        withDeadline("Chegará hoje", i).replace(
          '<div class="ui-pdp-shipping">',
          '<div class="ui-pdp-shipping">' + label,
        ),
      )
      .join("")
    const { widgets } = await show(rows, {
      offers: [{ itemId: "MLB6", price: 295, sellerId: "42", flexActive: false }],
    })
    expect(cellModes(widgets)).toEqual([
      ["Turbo"],
      ...Array(4).fill([]),
      ["Sem Flex"],
      ...Array(4).fill([]),
      ["Flex"],
    ])
    expect(widgets.offerRows.children[0].children[4].children[0].title).toContain(
      "Turbo exige Flex ativo",
    )
    widgets.byMode.value = "self_service"
    widgets.byMode.onchange?.()
    expect(cellModes(widgets)).toEqual([["Turbo"], ["Flex"]])
  })
  it.each([
    ["me1", "ME1"],
    ["custom", "Próprio"],
  ])("não combina %s com Flex contraditório", async (mode, label) => {
    const cards = [0, 1, 2]
      .map((i) =>
        withDeadline("Chegará hoje", i).replace(
          '<div class="ui-pdp-shipping">',
          '<div class="ui-pdp-shipping"' +
            (i === 0 ? ' data-shipping-mode="' + mode + '"' : "") +
            ">" +
            (i === 2 ? "" : "<span>Envios Flex</span>"),
        ),
      )
      .join("")
    const { widgets } = await show(cards, {
      offers: [
        { itemId: "MLB2", price: 291, sellerId: "42", logistics: mode },
        { itemId: "MLB3", price: 292, sellerId: "42", logistics: mode, flexActive: true },
      ],
    })
    expect(cellModes(widgets)).toEqual([[label], [label], [label]])
    expect(widgets.byMode.children.map((x) => x.value)).not.toContain("self_service")
  })
  it("omite bases em conflito, sem apagar a confirmação independente de Flex", async () => {
    const html = [0, 1, 2]
      .map((i) =>
        withDeadline("Entrega em 4 dias", i).replace(
          'class="ui-pdp-shipping"',
          'class="ui-pdp-shipping" data-logistic-type="xd_drop_off"',
        ),
      )
      .join("")
    const { widgets } = await show(html, {
      offers: [
        { itemId: "MLB1", sellerId: "1", price: 290, logisticsConflict: true },
        { itemId: "MLB2", sellerId: "2", price: 291, logisticsConflict: true, flexActive: true },
      ],
    })
    expect(cellModes(widgets)).toEqual([[], ["Flex"], ["Agência"]])
    expect(widgets.byMode.children.map((el) => el.value)).not.toContain("agency_estimate")
  })
  it("ignora um lote antigo de Flex e conserva os sinais de cada anúncio", async () => {
    const { widgets, sendMessage } = await show(
      publicCard("MLB1", "/loja/arno", "269", "99", true) +
        publicCard("MLB2", "/loja/casas-bahia", "290", "50") +
        publicCard("MLB3", "/loja/casas-bahia", "290", "50").replace(
          '<div class="ui-pdp-shipping">',
          '<div class="ui-pdp-shipping"><span>Envios Flex</span>',
        ) +
        publicCard("MLB4", "/loja/casas-bahia", "290", "50"),
      {
        flexByItem: [
          { itemId: "MLB3", active: false },
          { itemId: "MLB1", active: true },
          { itemId: "MLB2", active: false },
          { itemId: "MLB9999", active: true },
        ],
      },
    )
    const params = sendMessage.mock.calls.find(([m]) => m.type === "BRANCH_CATALOG")?.[0].params
    expect(params).not.toHaveProperty("check_flex")
    expect(params).toMatchObject({ candidate_ids: "MLB2,MLB4,MLB1,MLB3" })
    expect(cellModes(widgets)).toEqual([["FULL"], [], ["Flex"], []])
    widgets.byMode.value = "self_service"
    widgets.byMode.onchange?.()
    expect(cellModes(widgets)).toEqual([["Flex"]])
    expect(widgets.offerRows.children[0].children[4].children[0].title).toContain(
      "Página da oferta",
    )
  })
  it("mantém os candidatos da oferta selecionada sem chamar a verificação de Flex", async () => {
    const a = calculator("Ferro", 290, () => ({}), undefined, "?pdp_filters=item_id%3AMLB2")
    await vi.advanceTimersByTimeAsync(40)
    a.readPage.mockResolvedValueOnce(publicResponse(publicCard("MLB2", "/loja/a", "290")))
    a.sendMessage.mockResolvedValueOnce({
      ...catalog,
      flexByItem: [{ itemId: "MLB2", active: true }],
    })
    await a.widgets.seeOffers.onclick?.()
    const params = a.sendMessage.mock.calls.find(([m]) => m.type === "BRANCH_CATALOG")?.[0].params
    expect(params).toMatchObject({ item_id: "MLB2", candidate_ids: "MLB2" })
    expect(params).not.toHaveProperty("check_flex")
    expect(cellModes(a.widgets)).toEqual([[]])
  })
  it("dá prioridade à modalidade específica e mantém ME2 genérico só quando declarado", async () => {
    const html = [
      "data-shipping-mode='me2'",
      "data-shipping-mode='me2' data-shipping-logistic-type='cross_docking'",
      "data-shipping-mode='custom'",
      "data-shipping-mode='me2' data-logistic-type='self_service'",
      "",
      "",
    ]
      .map((data, i) =>
        publicCard("MLB" + (1 + i), "/loja/a", String(290 + i)).replace(
          'class="ui-pdp-s-table__row"',
          'class="ui-pdp-s-table__row" ' + data,
        ),
      )
      .join("")
    const a = await show(html, {
      offers: [{ itemId: "MLB5", price: 294, sellerId: "55", me2: true }],
    })
    expect(cellModes(a.widgets)).toEqual([["ME2"], ["Coleta"], ["Próprio"], ["Flex"], ["ME2"], []])
    a.widgets.byMode.value = "me2"
    a.widgets.byMode.onchange?.()
    expect(cellModes(a.widgets)).toEqual([["ME2"], ["ME2"]])
  })
  it("exclui IDs ambíguos, status inválidos, ofertas divergentes e respostas contraditórias", async () => {
    const { widgets, sendMessage } = await show(
      [1, 2, 3, 4, 5, 6, 7, 8]
        .map((n) =>
          publicCard("MLB" + n, "/loja/a", String(260 + n)).replace(
            "&amp;official",
            ({
              1: "&amp;variation_id=5",
              2: "&amp;seller_id=errado",
              3: "&amp;pdp_filters=x",
              4: "&amp;seller_id=25",
            }[n] ?? "") + "&amp;official",
          ),
        )
        .join(""),
      {
        offers: [
          { itemId: "MLB4", sellerId: "26", price: 264 },
          { itemId: "MLB5", sellerId: "25", price: 265.5 },
        ],
        flexByItem: [
          ...[1, 2, 3, 4, 5, 6].map((n) => ({ itemId: "MLB" + n, active: true })),
          { itemId: "MLB6", active: false },
          { itemId: "MLB7", active: "true" },
          { itemId: "MLB8", active: 1 },
        ],
      },
    )
    expect(
      sendMessage.mock.calls.find(([m]) => m.type === "BRANCH_CATALOG")?.[0].params.candidate_ids,
    ).toBe("MLB4,MLB5,MLB6,MLB7,MLB8")
    expect(cellModes(widgets).flat()).toEqual([])
  })
  it("aplica sinais públicos explícitos e mantém o tempo de preparo distinto da modalidade", async () => {
    const snippets = [
      "<span>ME1</span>",
      '<svg><use href="#flex_icon"></use></svg>',
      '<svg class="ui-pdp-icon--flex"></svg>',
      '<span data-logistic-type="xd_drop_off"></span>',
      '<span hidden data-logistic-type="self_service"></span>',
      '<span aria-hidden="true">ME1</span>',
      "<span>Chegará hoje</span>",
      '<div class="ui-pdp-s-stock-information"><p class="ui-pdp-stock-information__title"><span>As datas de entrega incluem os 10 dias necessários para deixar o produto pronto.</span></p></div>',
    ]
    const { widgets } = await show(
      snippets
        .map((m, i) =>
          publicCard("MLB" + (i + 1), "/loja/a", String(100 + i)).replace(
            '<div class="ui-pdp-shipping">',
            i === 2 ? m + '<div class="ui-pdp-shipping">' : '<div class="ui-pdp-shipping">' + m,
          ),
        )
        .join(""),
    )
    expect(cellModes(widgets)).toEqual([["ME1"], ["Flex"], ["Flex"], ["Agência"], [], [], [], []])
    expect(
      widgets.offerRows.children[7].children[3].children.map((el) => el.textContent),
    ).toContain("10 dias de preparo")
  })
  it("só usa o serviço nomeado na oferta em estoque do produto e preço conferidos", async () => {
    const offers = [1, 2, 3, 4].map((i) => ({
      "@type": "Offer",
      url: "https://www.mercadolivre.com.br/p/MLB68773047?item_id=MLB" + i,
      price: i === 2 ? 2 : 299,
      priceCurrency: "BRL",
      availability: "https://schema.org/InStock",
      shippingDetails: {
        "@type": "OfferShippingDetails",
        name: i === 4 ? "Retirada na agência" : "Mercado Envios Flex",
        doesNotShip: i === 3,
      },
    }))
    const { widgets } = await show(
      offers.map((_, i) => publicCard("MLB" + (i + 1), "/loja/a", "299")).join("") +
        '<script type="application/ld+json">' +
        JSON.stringify({ "@type": "Product", offers }) +
        "</script>",
    )
    expect(cellModes(widgets)).toEqual([["Flex"], [], [], []])
  })
  const schemaOffer = (suffix: string, overrides: Record<string, unknown> = {}) => ({
    "@type": "Offer",
    url: "https://www.mercadolivre.com.br/ferro/p/MLB68773047/" + suffix,
    price: "290.50",
    priceCurrency: "BRL",
    availability: "https://schema.org/InStock",
    inventoryLevel: { "@type": "QuantitativeValue", value: 87, unitCode: "C62" },
    shippingDetails: {
      "@type": "OfferShippingDetails",
      hasShippingService: { "@type": "ShippingService", name: "Mercado Envios Flex" },
    },
    ...overrides,
  })
  const shippingRecord = (item: string, seller: string) => ({
    item_id: item,
    seller_id: seller,
    catalog_product_id: catalog.productId,
    price: 290.5,
    currency_id: "BRL",
    shipping: { mode: "me2", logistic_type: "cross_docking", tags: ["self_service_in"] },
  })
  const sameStore = (item: string) => publicCard(item, "/loja/iguais", "290", "50")
  it("com 403 confirma o vendedor da vitrine só quando JSON e JSON-LD concordam na mesma oferta", async () => {
    const ids = Array.from({ length: 8 }, (_, i) => "MLB" + (i + 1))
    const table = ids.map(sameStore).join("")
    const data =
      '<script type="application/json" id="offers">' +
      JSON.stringify(ids.slice(0, 7).map((id) => shippingRecord(id, "42"))) +
      '</script><script type="application/ld+json">' +
      JSON.stringify([
        schemaOffer("?wid=MLB1&seller_id=42", { shippingDetails: null }),
        schemaOffer("?wid=MLB2&seller_id=43"),
        schemaOffer("?wid=MLB3&seller_id=42", { price: 300 }),
        schemaOffer("?wid=MLB4&seller_id=42", { variation_id: 57 }),
        schemaOffer("?wid=MLB5&seller_id=42", { availability: "https://schema.org/OutOfStock" }),
        schemaOffer("?wid=MLB6&seller_id=42"),
        schemaOffer("?wid=MLB8&seller_id=42"),
      ]) +
      "</script>"
    const { widgets, readPage } = await show(table + data, { itemAccess: "denied" })
    expect(cellModes(widgets)).toEqual([
      ["Coleta", "Flex"],
      [],
      [],
      [],
      [],
      ["Coleta", "Flex"],
      [],
      [],
    ])
    expect(widgets.modeCoverage.textContent).toBe("2 de 8")
    expect(readPage).toHaveBeenCalledTimes(1)
    const changed = await show(table + data, {
      offers: [{ itemId: "MLB1", sellerId: "57", price: 290.5 }],
    })
    expect(cellModes(changed.widgets)[0]).toEqual([])
  })
  const listed = (itemId: string, sellerId = "42", price = 290.5) => ({ itemId, sellerId, price })
  it("reavalia JSON e JSON-LD da mesma oferta após a API identificar o vendedor", async () => {
    const cards = ["MLB1", "MLB2", "MLB3"].map(sameStore).join("")
    const records =
      '<script type="application/json" id="catalog-offers">' +
      JSON.stringify({
        paging: { total: 1, offset: 0, limit: 20 },
        results: [shippingRecord("MLB1", "42")],
      }) +
      '</script><script type="application/ld+json">' +
      JSON.stringify(schemaOffer("?wid=MLB2&seller_id=42")) +
      "</script>"
    const { widgets, readPage } = await show(cards + records, {
      offers: [listed("MLB3"), listed("MLB2"), listed("MLB1")],
    })
    expect(cellModes(widgets)).toEqual([["Coleta", "Flex"], ["Flex"], []])
    expect(widgets.offerRows.children[0].children[4].children[0].title).toContain("Página")
    expect(readPage).toHaveBeenCalledTimes(1)
    widgets.byMode.value = "self_service"
    widgets.byMode.onchange?.()
    expect(cellModes(widgets)).toEqual([["Coleta", "Flex"], ["Flex"]])
  })
  it("recusa vendedor ausente ou diferente, preço alterado, variação e ID de loja oficial usado como vendedor", async () => {
    const ids = ["MLB1", "MLB2", "MLB3", "MLB4", "MLB5", "MLB6"]
    const cards = ids
      .map(sameStore)
      .join("")
      .replace("item_id=MLB4", "item_id=MLB4&amp;variation_id=12")
    const records =
      '<script type="application/json" id="offers">' +
      JSON.stringify(ids.map((id) => shippingRecord(id, id === "MLB5" ? "21" : "42"))) +
      "</script>"
    const { widgets } = await show(cards + records, {
      offers: [
        listed("MLB2", "87"),
        listed("MLB3", "42", 300),
        listed("MLB4"),
        { ...listed("MLB6"), logistics: "xd_drop_off", flexActive: false },
      ],
    })
    expect(cellModes(widgets).flat()).toEqual(["Agência"])
  })
  it("lê ME2 textual como genérico e mantém a modalidade mais específica", async () => {
    const labels = [
      "ME2",
      "Mercado Envios 2",
      "ME2",
      "ME2",
      "Receba em 2 dias",
      "Retire na agência",
    ]
    const cards = labels
      .map((label, i) =>
        sameStore("MLB" + (i + 1)).replace(
          '<div class="ui-pdp-shipping">',
          '<div class="ui-pdp-shipping"><span>' +
            label +
            "</span>" +
            (i === 2 ? "<span>Mercado Envios Coleta</span>" : i === 3 ? "<span>ME1</span>" : ""),
        ),
      )
      .join("")
    const { widgets } = await show(
      cards +
        sameStore("MLB7") +
        '<script type="application/ld+json">' +
        JSON.stringify(
          schemaOffer("?wid=MLB7", {
            shippingDetails: { "@type": "OfferShippingDetails", name: "Mercado Envios 2" },
          }),
        ) +
        "</script>",
    )
    expect(cellModes(widgets)).toEqual([["ME2"], ["ME2"], ["Coleta"], [], [], [], ["ME2"]])
  })
  async function schemaRows(count: number, offers: unknown[]) {
    const html =
      Array.from({ length: count }, (_, i) =>
        publicCard("MLB" + (i + 1), "https://lista.mercadolivre.com.br/_CustId_42", "290", "50"),
      ).join("") +
      '<script type="application/ld+json">' +
      JSON.stringify({ "@graph": [{ "@type": "Product", offers }] }) +
      "</script>"
    return (await show(html)).widgets
  }
  it("preserva o serviço explícito quando diverge apenas a quantidade no JSON-LD", async () => {
    const widgets = await schemaRows(2, [
      schemaOffer("?item_id=MLB1"),
      schemaOffer("?item_id=MLB1", { inventoryLevel: { "@type": "QuantitativeValue", value: 20 } }),
      schemaOffer("?item_id=MLB1"),
      schemaOffer("?item_id=MLB2"),
      schemaOffer("?item_id=MLB2", { price: 300 }),
    ])
    expect(cellModes(widgets)).toEqual([["Flex"], []])
    expect(widgets.offerRows.children.map((r) => r.children[2].children[0].textContent)).toEqual([
      "—",
      "—",
    ])
  })
  it("reconhece serviços por wid, pdp_filters e ShippingService sem mudar o estoque", async () => {
    const widgets = await schemaRows(5, [
      schemaOffer("?wid=MLB1&seller_id=42"),
      schemaOffer("?pdp_filters=item_id%3AMLB2#origin=share&wid=MLB2", {
        shippingDetails: [
          {
            "@type": "OfferShippingDetails",
            hasShippingService: [
              { "@type": "ShippingService", name: "Mercado Envios Coleta" },
              { "@type": "ShippingService", name: "Flex" },
            ],
          },
        ],
      }),
      schemaOffer("#wid=MLB3"),
      schemaOffer("?item_id=MLB4"),
      schemaOffer("?wid=MLB5", { price: 295 }),
    ])
    expect(cellModes(widgets)).toEqual([["Flex"], ["Coleta", "Flex"], ["Flex"], ["Flex"], []])
    expect(widgets.offerRows.children.map((r) => r.children[2].children[0].textContent)).toEqual([
      "—",
      "—",
      "—",
      "87",
      "—",
    ])
  })
  it("não combina dados estruturados de anúncios, variações, lojas ou produtos divergentes", async () => {
    const widgets = await schemaRows(9, [
      schemaOffer("?wid=MLB1&wid=MLB1"),
      schemaOffer("?wid=MLB2#item_id=MLB1"),
      schemaOffer("?pdp_filters=item_id%3AMLB3%7Cvariation_id%3A21"),
      schemaOffer("?wid=MLB4#variation_id=12"),
      schemaOffer("?pdp_filters=item_id:MLB5&seller_id=888"),
      schemaOffer("?wid=MLB6", { sku: "MLB9" }),
      schemaOffer("?wid=MLB7", { url: "https://www.mercadolivre.com.br/p/MLB71?wid=MLB7" }),
      schemaOffer("?wid=MLB8", { url: "https://other.example/p/MLB68773047?wid=MLB8" }),
      schemaOffer("?wid=MLB9"),
      schemaOffer("?pdp_filters=item_id:MLB9", { availability: "https://schema.org/OutOfStock" }),
    ])
    expect(cellModes(widgets).flat()).toEqual([])
    expect(widgets.offerRows.children.map((r) => r.children[2].children[0].textContent)).toEqual(
      Array(9).fill("—"),
    )
  })
  it("não infere logística de preço, prazo, retirada ou serviço inelegível no JSON-LD", async () => {
    const widgets = await schemaRows(7, [
      schemaOffer("?wid=MLB1", { priceCurrency: "USD" }),
      schemaOffer("?wid=MLB2", { "@type": "AggregateOffer" }),
      schemaOffer("?wid=MLB3", {
        shippingDetails: {
          "@type": "OfferShippingDetails",
          shippingLabel: "Flex",
          transitTimeLabel: "Full",
        },
      }),
      ...[
        { "@type": "Organization", name: "Flex" },
        { "@type": "ShippingService", name: "Flex", shippingConditions: [{ doesNotShip: true }] },
        { "@type": "ShippingService", name: "Retirada na agência" },
        { "@type": "ShippingService", name: "Full", validForMemberTier: { "@id": "member" } },
      ].map((service, i) =>
        schemaOffer("?wid=MLB" + (i + 4), {
          shippingDetails: { "@type": "OfferShippingDetails", hasShippingService: service },
        }),
      ),
    ])
    expect(cellModes(widgets).flat()).toEqual([])
  })
  it("lê apenas serviços individuais com vendedor e anúncio validados dentro de um grupo", async () => {
    const group = {
      "@type": "AggregateOffer",
      shippingDetails: { "@type": "OfferShippingDetails", name: "Full" },
      lowPrice: "290.50",
      offers: [
        schemaOffer("?item_id=MLB1&seller_id=42"),
        schemaOffer("?wid=MLB2&seller_id=42", { shippingDetails: null }),
        schemaOffer("?wid=MLB3&seller_id=99"),
        schemaOffer("?item_id=MLB4"),
        schemaOffer("?wid=MLB5&seller_id=42", { price: "290.51" }),
        schemaOffer("?wid=MLB6&seller_id=42", { variation_id: 25 }),
        schemaOffer("?wid=MLB7&seller_id=42", { availability: "https://schema.org/OutOfStock" }),
        schemaOffer("?seller_id=42", { sku: "MLB8" }),
      ],
    }
    const widgets = await schemaRows(8, [group])
    expect(cellModes(widgets)).toEqual([["Flex"], [], [], [], [], [], [], []])
    expect(widgets.offerRows.children.map((r) => r.children[2].children[0].textContent)).toEqual(
      Array(8).fill("—"),
    )
  })
})
it("só identifica Flex ou Agência com sinal explícito do envio do vendedor", async () => {
  const { widgets, readPage, sendMessage } = calculator("Ferro", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  const html = ["Envios Flex", "Postagem em agência", "Retire na agência", "Chegará hoje"]
    .map((label, i) =>
      publicCard("MLB" + (i + 1), "/loja/a", String(100 + i)).replace(
        '<div class="ui-pdp-shipping">',
        '<div class="ui-pdp-shipping"><span>' + label + "</span>",
      ),
    )
    .join("")
  readPage.mockResolvedValueOnce(publicResponse(html))
  sendMessage.mockResolvedValueOnce(catalog)
  await widgets.seeOffers.onclick?.()
  expect(
    widgets.offerRows.children.map(
      (r) => r.children[4].children[0]?.textContent ?? r.children[4].textContent,
    ),
  ).toEqual(["Flex", "Agência", "N/D", "N/D"])
})

it("mostra o Flex secundário no filtro e respeita a negativa da API e os selos ocultos", async () => {
  const { widgets, readPage, sendMessage } = calculator("Ferro", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  const cards = [
    '<svg class="ui-pdp-icon--flex"></svg>',
    '<span aria-label="Envios Flex"></span>',
    "<span hidden>Flex</span>",
    "<span>Chegará hoje</span>",
  ].map((icon, i) =>
    publicCard("MLB" + (i + 1), "/loja/l" + i, String(100 + i), "", i === 0).replace(
      '<div class="ui-pdp-s-shipping-summary">',
      '<div class="ui-pdp-s-shipping-summary">' + icon,
    ),
  )
  readPage.mockResolvedValueOnce(publicResponse(cards.join("")))
  sendMessage.mockResolvedValueOnce({
    ...catalog,
    offers: [
      {
        itemId: "MLB2",
        sellerId: "800",
        price: 101,
        flexActive: false,
        logistics: "cross_docking",
      },
    ],
  })
  await widgets.seeOffers.onclick?.()
  const labels = () =>
    widgets.offerRows.children.map((r) => r.children[4].children.map((e) => e.textContent))
  expect(labels()).toEqual([["FULL", "Flex"], ["Coleta"], [], []])
  expect(widgets.byMode.children.map((e) => e.textContent)).toContain("Flex")
  widgets.byMode.value = "self_service"
  widgets.byMode.onchange?.()
  expect(labels()).toEqual([["FULL", "Flex"]])
})

it("filtra logística, estado e loja, destaca a liderança e mostra o estoque e oculta campos opcionais vazios", async () => {
  const { widgets, sendMessage, readPage, text } = calculator("Ferro", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  readPage.mockResolvedValueOnce(
    publicResponse(publicCard("MLB3", "/loja/azul", "299", "99", true)),
  )
  sendMessage.mockResolvedValueOnce({
    ...catalog,
    restricted: false,
    partial: false,
    winnerId: "MLB3",
    historyTicket: "abc",
    offers: [
      {
        itemId: "MLB2",
        sellerId: "55",
        nickname: "Loja",
        city: "Curitiba",
        state: "PR",
        price: 280,
        stock: "1–50",
        logistics: "xd_drop_off",
        flexActive: true,
        plan: "gold_special",
        medal: "platinum",
        reputation: "5_green",
      },
      {
        itemId: "MLB3",
        sellerId: "56",
        nickname: "Azul",
        city: "Santos",
        state: "SP",
        price: 304,
        plan: "gold_pro",
        winner: true,
        sharedWinner: true,
        stock: "0",
        sold: 0,
        logistics: "cross_docking",
      },
      {
        itemId: "MLB4",
        sellerId: "55",
        nickname: "Loja",
        state: "PR",
        price: 299,
        flexActive: true,
      },
    ],
  })
  sendMessage.mockResolvedValueOnce({
    ok: true,
    history: [
      { itemId: "MLB3", at: Date.now(), price: 304, winner: true },
      { itemId: "MLB3", at: Date.now() - 60000, price: 310 },
    ],
  })
  await widgets.seeOffers.onclick?.()
  const calls = sendMessage.mock.calls.map(([x]) => x)
  expect(calls.find((x) => x.type === "BRANCH_CATALOG")?.params.candidate_ids).toBe("MLB3")
  expect(calls.at(-1)?.type).toBe("BRANCH_CATALOG_HISTORY")
  expect(widgets.offerHistoryToggle.hidden).toBe(false)
  widgets.offerHistoryToggle.onclick?.()
  expect(widgets.offerHistory.hidden).toBe(false)
  expect(widgets.offerHistoryList.children).toHaveLength(2)
  const [winner, second, third] = widgets.offerRows.children.map((r) => r.children)
  expect(winner[0].children.map((e) => e.textContent)).toContain("Liderança compartilhada")
  expect(winner[1].textContent).toContain("304,00")
  expect(winner[1].children).toHaveLength(0)
  expect(winner[4].children[0].textContent).toBe("Coleta")
  expect(winner[2].children[0].textContent).toBe("0")
  expect(winner[5].textContent).toBe("0")
  expect(winner[6].children[0].textContent).toBe("Premium")
  expect(second[0].children.map((e) => e.textContent)).toEqual([
    "Reputação verde",
    "MercadoLíder Platinum",
    "Curitiba, PR",
  ])
  expect(second[4].children.map((e) => e.textContent)).toEqual(["Agência", "Flex"])
  expect(second[2].children[0].textContent).toBe("—")
  expect(second[5].textContent).toBe("—")
  expect(second[6].children[0].textContent).toBe("Clássico")
  expect(third[4].children[0].textContent).toBe("Flex")
  expect(widgets.colSold.hidden).toBe(false)
  widgets.bySeller.value = "55"
  widgets.bySeller.onchange?.()
  expect(widgets.offerRows.children).toHaveLength(2)
  widgets.byMode.value = "self_service"
  widgets.byMode.onchange?.()
  expect(text("offerStatus")).toContain("2 de 3")
  widgets.byState.value = "SP"
  widgets.byState.onchange?.()
  expect(widgets.offerEmpty.hidden).toBe(false)
  widgets.clearFilters.onclick?.()
  expect(widgets.offerRows.children).toHaveLength(3)
  sendMessage.mockResolvedValueOnce({ ok: true, history: [] })
  await widgets.clearHistory.onclick?.()
  expect(text("offerHistoryList")).toBe("Histórico apagado.")
})
it("mostra ofertas públicas enquanto aguarda a confirmação e descarta linhas se a empresa muda", async () => {
  const { widgets, sendMessage, readPage, text } = calculator("Produto", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  readPage.mockResolvedValueOnce(publicResponse(publicCard("MLB8", "/loja/a", "219")))
  sendMessage.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300))
    return { ...catalog, organizationId: "other" }
  })
  const ready = widgets.seeOffers.onclick?.()
  await vi.advanceTimersByTimeAsync(5)
  expect(text("offerStatus")).toContain("Atualizando")
  expect(widgets.colSold.hidden).toBe(true)
  expect(widgets.colPlan.hidden).toBe(true)
  expect(widgets.colStock.hidden).toBe(false)
  expect(widgets.offerRows.children).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(320)
  await ready
  expect(widgets.offerTable.hidden).toBe(true)
  expect(widgets.offerRows.children).toHaveLength(0)
})
it("usa disponibilidade estruturada apenas na oferta correspondente e rejeita a coroa com vendedor errado", async () => {
  const { widgets, readPage, sendMessage } = calculator("Produto", 410, () => ({}))
  await vi.advanceTimersByTimeAsync(25)
  const linked = {
    "@type": "Offer",
    price: 220,
    priceCurrency: "BRL",
    url: "https://www.mercadolivre.com.br/p/MLB68773047?item_id=MLB8",
    availability: "https://schema.org/InStock",
  }
  const html =
    publicCard("MLB8", "https://lista.mercadolivre.com.br/_CustId_133", "220") +
    publicCard("MLB9", "/loja/b", "300") +
    '<script type="application/ld+json">' +
    JSON.stringify({
      "@type": "Product",
      offers: [linked, { ...linked, url: linked.url.replace("MLB8", "MLB9"), price: 299 }],
    }) +
    "</script>"
  readPage.mockResolvedValueOnce(publicResponse(html))
  sendMessage.mockResolvedValueOnce({
    ...catalog,
    winnerDetails: { itemId: "MLB8", sellerId: "999", price: 220, currency: "BRL" },
  })
  await widgets.seeOffers.onclick?.()
  const rows = widgets.offerRows.children
  expect(rows[0].children[0].children.map((e) => e.textContent)).not.toContain("Oferta vencedora")
  expect(rows[0].children[2].children[0].textContent).toBe("—")
  expect(rows[1].children[2].children[0].textContent).toBe("—")
})

describe("Estoque automático no ZIP", () => {
  const numbers = (w: Fields) =>
    w.offerRows.children.map((r) => r.children[2].children[0].textContent)
  const card = (id: number, label = "", price = "290", store = "loja") =>
    publicCard("MLB" + id, "/loja/" + store, price).replace(
      '<div class="ui-pdp-s-table__row">',
      '<div class="ui-pdp-s-table__row">' + label,
    )
  const qty = (value: string) =>
    '<span class="ui-pdp-s-available-quantity__title">' + value + "</span>"
  const listing = (id: number, values: Record<string, unknown>) => ({
    itemId: "MLB" + id,
    sellerId: "42",
    price: 290,
    ...values,
  })
  const open = async (html: string, offers: Record<string, unknown>[] = []) => {
    const api = calculator("Ferro", 259.99, () => ({}))
    await vi.advanceTimersByTimeAsync(25)
    const before = [api.text("profit"), api.text("freight")]
    api.readPage.mockResolvedValueOnce(publicResponse(html))
    api.sendMessage.mockResolvedValueOnce({ ...catalog, offers })
    await api.widgets.seeOffers.onclick?.()
    expect(api.widgets.colStock.hidden).toBe(false)
    expect(api.widgets.stockToggle).toBeUndefined()
    expect(api.widgets.stockQty).toBeUndefined()
    expect(api.widgets.colCheck).toBeUndefined()
    expect([api.text("profit"), api.text("freight")]).toEqual(before)
    expect(api.readPage).toHaveBeenCalledTimes(1)
    return api
  }
  it("distingue quantidades baixas, médias e altas sem confundir um mínimo com pouco estoque", async () => {
    const { widgets } = await open(
      [1, 3, 4, 9, 10, 80].map((n, i) => card(i + 10, qty(n + " unidades disponíveis"))).join("") +
        card(90, qty("+1 disponível")) +
        card(91, qty("+8 disponíveis")) +
        card(92, qty("+10 disponíveis")) +
        card(93) +
        card(94) +
        card(95),
      [listing(93, { stock: "0" }), listing(94, { stock: "1–50" })],
    )
    const chips = widgets.offerRows.children.map((r) => r.children[2].children[0])
    expect(chips.map((c) => c.className)).toEqual(
      [
        "low",
        "low",
        "medium",
        "medium",
        "high",
        "high",
        "unknown",
        "unknown",
        "unknown",
        "low",
        "unknown",
        "unknown",
      ].map((x) => "units " + x),
    )
    expect(chips.map((c) => c.textContent)).toEqual([
      "1",
      "3",
      "4",
      "9",
      "10",
      "80",
      "—",
      "—",
      "—",
      "0",
      "—",
      "—",
    ])
    expect(chips[7].title).toContain("Quantidade não confirmada")
  })
  it("separa anúncios, usa dados atuais e atualiza ao reabrir sem intervenção", async () => {
    const {
      widgets: w,
      readPage,
      sendMessage,
    } = await open(
      card(1) +
        card(2, qty("(+100 disponíveis)")) +
        card(3, qty("4 unidades disponíveis")) +
        card(4) +
        card(5) +
        card(6, qty("Restam 2 unidades")) +
        card(7),
      [
        listing(1, { winner: true, reportedQuantity: 18, stock: "1–50" }),
        listing(4, { catalogQuantity: 14 }),
        listing(5, { stock: "51–100" }),
        listing(6, { stock: "0" }),
      ],
    )
    expect(numbers(w)).toEqual(["18", "—", "4", "14", "—", "0", "—"])
    expect(w.offerRows.children[0].children[2].children[1].textContent).toBe("Estoque")
    w.bySeller.value = "42"
    w.bySeller.onchange?.()
    expect(numbers(w)).toEqual(["18", "—", "4", "14", "—", "0", "—"])
    w.closeOffers.onclick?.()
    readPage.mockResolvedValueOnce(publicResponse(card(1, qty("2 disponíveis")) + card(3)))
    sendMessage.mockResolvedValueOnce(catalog)
    const pending = w.seeOffers.onclick?.()
    expect(w.offerRows.children).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1249)
    expect(readPage).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await pending
    expect(readPage).toHaveBeenCalledTimes(2)
    expect(numbers(w)).toEqual(["2", "—"])
  })
  it("não confunde números de vendas, campos de compra, textos ocultos ou divergência de preço com estoque", async () => {
    const { widgets } = await open(
      card(1, qty("Última unidade")) +
        card(2, "<span hidden>" + qty("19 disponíveis") + "</span>") +
        card(3, qty("10 vendidos")) +
        card(4, qty("4 disponíveis") + qty("15 disponíveis")) +
        card(5, "<input type=number max=14 value=1>") +
        card(6, qty("18 disponíveis")) +
        card(7, '<span aria-hidden="true">' + qty("9 disponíveis") + "</span>") +
        card(8, qty("40 disponíveis")) +
        card(9, qty("4 disponíveis")),
      [
        listing(1, { reportedQuantity: 20, winner: false }),
        listing(6, { price: 300 }),
        listing(8, { catalogQuantity: 3 }),
        listing(9, { stock: "51–100" }),
      ],
    )
    expect(numbers(widgets)).toEqual(["—", "—", "—", "—", "—", "—", "—", "—", "—"])
  })
  it("usa inventoryLevel só com oferta, preço, moeda, disponibilidade e unidade compatíveis", async () => {
    const metadata = (id: number, details: Record<string, unknown> = {}) => ({
      "@type": "Offer",
      url: "https://www.mercadolivre.com.br/p/MLB68773047?item_id=MLB" + id,
      price: 290,
      priceCurrency: "BRL",
      availability: "https://schema.org/InStock",
      inventoryLevel: { "@type": "QuantitativeValue", value: 4, unitCode: "C62" },
      ...details,
    })
    const offers = [
      metadata(1),
      metadata(2, { price: 300 }),
      metadata(3, { priceCurrency: "USD" }),
      metadata(4, { inventoryLevel: { "@type": "QuantitativeValue", value: 25, unitCode: "KGM" } }),
      metadata(5, { availability: "https://schema.org/OutOfStock" }),
      metadata(6),
      metadata(6, { inventoryLevel: { "@type": "QuantitativeValue", value: 8 } }),
      metadata(7, { inventoryLevel: { "@type": "QuantitativeValue", minValue: 2, maxValue: 8 } }),
      metadata(8, { "@type": "AggregateOffer" }),
      metadata(9, { url: "https://www.mercadolivre.com.br/p/MLB22?item_id=MLB9" }),
    ]
    const { widgets } = await open(
      Array.from({ length: 9 }, (_, i) => card(i + 1)).join("") +
        '<script type="application/ld+json">' +
        JSON.stringify({ "@type": "Product", offers }) +
        "</script>",
    )
    expect(numbers(widgets)).toEqual(["4", "—", "—", "—", "—", "—", "—", "—", "—"])
  })
  it("captura os IDs das ofertas mesmo em uma página lenta, no mesmo lote", async () => {
    const { widgets, readPage, sendMessage } = calculator("Ferro", 259.99, () => ({}))
    await vi.advanceTimersByTimeAsync(25)
    readPage.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 650))
      return publicResponse(card(1) + card(2))
    })
    sendMessage.mockResolvedValueOnce({ ...catalog, offers: [listing(2, { catalogQuantity: 4 })] })
    const pending = widgets.seeOffers.onclick?.()
    await vi.advanceTimersByTimeAsync(700)
    await pending
    const requests = sendMessage.mock.calls.filter(([x]) => x.type === "BRANCH_CATALOG")
    expect(requests).toHaveLength(1)
    expect(requests[0][0].params.candidate_ids).toEqual("MLB1,MLB2")
    expect(numbers(widgets)).toEqual(["—", "4"])
  })
  it("descarta até uma quantidade explícita do anúncio aberto quando a lista nova não a confirma", async () => {
    const { document, readPage, widgets, sendMessage } = calculator("Ferro", 259.99, () => ({}))
    await vi.advanceTimersByTimeAsync(25)
    const buybox = dom.document.createElement("template")
    buybox.innerHTML =
      '<div class="ui-pdp-buybox"><a href="/loja/arno?item_id=MLB1">Loja oficial</a><span class="ui-pdp-buybox__quantity__available">(10 disponíveis)</span></div>'
    const elements = buybox.content
    const original = document.querySelectorAll
    document.querySelectorAll = (q) =>
      q.startsWith(".ui-pdp-buybox,") ? elements.querySelectorAll(q) : original(q)
    readPage.mockResolvedValueOnce(
      publicResponse(card(1, "", "290", "arno") + card(2, "", "290", "arno")),
    )
    sendMessage.mockResolvedValueOnce(catalog)
    await widgets.seeOffers.onclick?.()
    expect(numbers(widgets)).toEqual(["—", "—"])
    widgets.closeOffers.onclick?.()
    await vi.advanceTimersByTimeAsync(1250)
    readPage.mockResolvedValueOnce(publicResponse(card(1)))
    sendMessage.mockResolvedValueOnce(catalog)
    await widgets.seeOffers.onclick?.()
    expect(numbers(widgets)).toEqual(["—"])
  })
  it("não exibe o seletor nem um botão habilitado como estoque", async () => {
    const trigger =
      '<button role="combobox" class="ui-pdp-buybox__quantity__trigger" aria-label="Quantidade: 1 unidade">Quantidade: 1 unidade</button>'
    const buy = '<button class="ui-pdp-action--primary">Comprar agora</button>'
    const html =
      card(1, buy) +
      card(2, buy.replace("<button", "<button disabled")) +
      card(3, buy.replace("Comprar agora", "Avisar")) +
      card(4, qty("4 disponíveis") + buy) +
      card(5, buy.replace("<button", '<button aria-disabled="true"'))
    const { widgets } = await open(trigger + html)
    expect(numbers(widgets)).toEqual(["—", "—", "—", "4", "—"])
    const invalid = await open(trigger.replaceAll("1 unidade", "4 unidades") + html)
    expect(numbers(invalid.widgets)).toEqual(["—", "—", "—", "4", "—"])
  })
  it("preenche uma lista com 100 quantidades distintas sem abrir outras telas", async () => {
    const { widgets } = await open(
      Array.from({ length: 100 }, (_, i) =>
        card(i + 1, qty(i + 1 + " disponíveis"), String(290 + i)),
      ).join(""),
    )
    expect(numbers(widgets)).toEqual(Array.from({ length: 100 }, (_, i) => String(i + 1)))
  })
})

describe("Conferência sucessiva de disponibilidade no ZIP de produção", () => {
  const origin = "https://www.mercadolivre.com.br"
  const values = (w: Fields) =>
    w.offerRows.children.map((tr) => tr.children[2].children[0].textContent)
  const modes = (w: Fields) =>
    w.offerRows.children.map((row) => row.children[4].children.map((pill) => pill.textContent))
  const withSeal = (card: string, seal: string) =>
    card.replace(
      '<div class="ui-pdp-shipping">',
      '<div class="ui-pdp-shipping"><span>' + seal + "</span>",
    )
  type AdaptCard = (card: string, itemId: string, quantity: number) => string
  // Each response is the entire filtered list. Change its order for every
  // other quantity, with two identical storefronts and two equal prices.
  function list(q: number, limits: number[], adaptCard?: AdaptCard) {
    const label = "Quantidade: " + q + (q === 1 ? " unidade" : " unidades")
    const trigger =
      '<button role="combobox" class="ui-pdp-buybox__quantity__trigger" aria-label="' +
      label +
      '">' +
      label +
      "</button>"
    const items = limits.flatMap((limit, i) => {
      if (limit < q) return []
      const store = i === 1 || i === 2 ? "iguais" : "loja-" + i
      const price = i === 1 || i === 2 ? "290" : String(270 + 15 * i)
      const itemId = "MLB" + (i + 1)
      const card = publicCard(itemId, "/loja/" + store, price).replace(
        '<div class="ui-pdp-s-table__row">',
        '<div class="ui-pdp-s-table__row"><button class="ui-pdp-action--primary">Comprar agora</button>',
      )
      return adaptCard ? adaptCard(card, itemId, q) : card
    })
    return trigger + (q % 2 ? items : items.reverse()).join("")
  }
  describe("Páginas públicas de um mesmo catálogo", () => {
    const root = "/p/MLB68773047/s"
    const nav = (n: number, extra = "") =>
      '<nav class="andes-pagination"><span class="andes-pagination__button--current">' +
      n +
      '</span><span class="andes-pagination__button--next ' +
      extra +
      '"><a href="' +
      root +
      "?quantity=1&amp;page=" +
      (n + 1) +
      '">Próximo</a></span></nav>'
    const page = (n: number) => {
      const city = '<span class="nav-menu-link-cp">Destino A</span>'
      const header =
        '<header><a class="nav-header-cp-anchor">' +
        city +
        '</a><a class="nav-menu-cp nav-menu-cp-logged">' +
        city +
        '</a></header><a href="/produto/p/MLB68773047/?attributes=VOLTAGE:127V"><h1 class="ui-pdp-title">127V</h1></a>'
      const cards = list(1, Array(n === 5 ? 3 : 10).fill(2), (card, id) => {
        const index = 10 * (n - 1) + Number(id.substring(3))
        const row = card
          .replace("item_id=" + id + "&", "item_id=MLB" + index + "&")
          .replace("/loja/iguais", "/loja/filial-" + index)
          .replace(
            "Chegará grátis amanhã",
            [19, 23, 24, 25].includes(index)
              ? "Chegará grátis segunda-feira"
              : "Chegará entre 13 e 15/jan",
          )
        if (index === 9) return withSeal(row, "Envios Full")
        if (index === 25) return withSeal(row, "Envios Flex")
        return row
      })
      return header + cards + nav(n, n === 5 ? "andes-pagination__button--disabled" : "")
    }
    async function walk(change: (s: string, n: number) => string = (s) => s) {
      const api = calculator("Teste de páginas", 310, () => ({}))
      await vi.advanceTimersByTimeAsync(50)
      const visited: string[] = []
      api.readPage.mockImplementation(async (input) => {
        const u = new URL(input instanceof Request ? input.url : String(input), origin)
        visited.push(u.search)
        const n = Number(u.searchParams.get("page") ?? 1)
        const body = change(page(n), n)
        return Object.defineProperty(
          new Response(body, { headers: { "content-type": "text/html" } }),
          "url",
          { value: u.href },
        )
      })
      api.sendMessage.mockResolvedValueOnce({
        ...catalog,
        canCheckPurchaseLimits: false,
        flexByItem: [{ itemId: "MLB19", active: true }],
      })
      const request = api.widgets.seeOffers.onclick?.()
      await vi.advanceTimersByTimeAsync(12000)
      await request
      const calls = api.sendMessage.mock.calls.filter(([msg]) => msg.type === "BRANCH_CATALOG")
      expect(calls).toHaveLength(1)
      expect(calls[0][0].params).not.toHaveProperty("check_flex")
      return {
        visited,
        widgets: api.widgets,
        candidates: calls[0][0].params.candidate_ids?.split(","),
      }
    }
    it("lê as cinco páginas do modelo de 43 anúncios e leva candidatos distantes ao mesmo lote, sem chutar Flex", async () => {
      const { visited, widgets, candidates } = await walk()
      expect(visited).toEqual([
        "?quantity=1",
        "?quantity=1&page=2",
        "?quantity=1&page=3",
        "?quantity=1&page=4",
        "?quantity=1&page=5",
      ])
      expect(modes(widgets)).toHaveLength(43)
      expect(modes(widgets).flat().sort()).toEqual(["FULL", "Flex"])
      expect(candidates?.length).toBe(20)
      expect(candidates?.slice(0, 3)).toEqual(["MLB19", "MLB23", "MLB24"])
      widgets.byMode.value = "self_service"
      widgets.byMode.onchange?.()
      expect(modes(widgets)).toEqual([["Flex"]])
    })
    it.each([
      "https://example.org/p/MLB68773047/s?quantity=1&page=2",
      root + "?quantity=2&page=2",
      root + "?page=3",
      root + "?page=2&variation_id=123",
      root + "?page=2&page=2",
      "/p/MLB999/s?page=2",
    ])("recusa continuação inválida %s", async (link) => {
      const { visited, widgets } = await walk((s) =>
        s.replace(root + "?quantity=1&amp;page=2", link),
      )
      expect(visited).toEqual(["?quantity=1"])
      expect(modes(widgets)).toHaveLength(10)
    })
    it("continua em página pública sobreposta e incorpora apenas o selo da mesma oferta", async () => {
      const { visited, widgets } = await walk((s, n) => {
        if (n > 2) return s
        const first = page(1)
          .replace(nav(1), nav(n))
          .replace("item_id=MLB1&", "item_id=MLB1&amp;seller_id=42&")
        return withSeal(first, n === 1 ? "Envios Coleta" : "Envios Flex")
      })
      expect(visited).toHaveLength(5)
      expect(modes(widgets)).toHaveLength(33)
      expect(modes(widgets)).toContainEqual(["Coleta", "Flex"])
    })
    it("ignora repetição de preço divergente sem perder as outras ofertas nem a próxima página", async () => {
      const { visited, widgets } = await walk((s, n) => {
        if (n === 1) return s.replace("item_id=MLB1&", "item_id=MLB1&amp;seller_id=42&")
        if (n !== 2) return s
        return withSeal(
          s
            .replace("item_id=MLB11&", "item_id=MLB1&amp;seller_id=42&")
            .replace("/loja/filial-11?", "/loja/filial-1?")
            .replace(">270<", ">271<"),
          "Envios Flex",
        )
      })
      expect(visited).toHaveLength(5)
      expect(modes(widgets)).toHaveLength(42)
      expect(modes(widgets).flat().sort()).toEqual(["FULL", "Flex"])
    })
    it.each(["destination", "variant", "repeat", "page"] as const)(
      "interrompe sem misturar o lote quando muda %s",
      async (reason) => {
        const { visited, widgets } = await walk((s, n) => {
          if (n !== 2) return s
          if (reason === "destination") return s.replaceAll("Destino A", "Destino B")
          if (reason === "variant") return s.replace("127V", "220V")
          if (reason === "repeat")
            return page(1).replace(
              nav(1),
              nav(2).replace('<span class="andes-pagination__button--current">2</span>', ""),
            )
          return s.replace(nav(2), nav(3))
        })
        expect(visited).toEqual(["?quantity=1", "?quantity=1&page=2"])
        expect(modes(widgets)).toHaveLength(10)
      },
    )
  })
  describe("Páginas individuais de logística no ZIP", () => {
    const destination = '<span id="nav-global-location-popover-link">SP</span>'
    const link = '<a href="/produto/p/MLB68773047/?source=other">Ver produto</a>'
    const amount = (price: number) =>
      '<span class="andes-money-amount ui-pdp-price__part"><span class="andes-money-amount__currency-symbol">R$</span><span class="andes-money-amount__fraction">' +
      price +
      "</span></span>"
    const payment = (id: string) =>
      '<a href="https://produto.mercadolivre.com.br/noindex/services/' +
      id +
      '/payments?new_version=true">Meios de pagamento</a>'
    function detail(id: string, price = amount(259) + amount(290)) {
      return (
        destination +
        '<div class="ui-pdp-price">' +
        price +
        "</div>" +
        '<div class="ui-pdp-buybox"><button class="ui-pdp-action--primary">Comprar agora</button>' +
        '<a class="ui-pdp-seller-summary__link" href="/loja/iguais">Loja</a>' +
        '<div class="ui-pdp-shipping"><span>' +
        (id === "MLB2" ? "Envios Flex" : "Mercado Envios Coleta") +
        "</span></div></div>" +
        payment(id) +
        '<div class="ui-recommendations"><div class="ui-pdp-buybox"><span class="ui-pdp-icon--full"></span></div>' +
        payment("MLB999") +
        "</div>"
      )
    }
    async function openPages(
      response: (id: string) => string | number = detail,
      productLink = link,
      canCheckPurchaseLimits = true,
      openHTML = "",
      offers: { itemId: string; sellerId: string; price: number }[] = [],
      listData = "",
      adaptCard?: AdaptCard,
      changeDestinationAt?: number,
      overrides: Record<string, unknown> = {},
    ) {
      const api = calculator("Ferro", 259.99, () => ({
        shippingEstimate: { source: "item", cost: 27.05 },
      }))
      api.input("cost", "190,00")
      api.input("tax", "4")
      await vi.advanceTimersByTimeAsync(50)
      const simulation = () => ["profit", "margin", "roi", "freight"].map(api.text)
      const before = simulation()
      if (openHTML) {
        const template = dom.document.createElement("template")
        template.innerHTML = openHTML
        const doc = template.content
        const original = api.document.querySelector
        Object.assign(api.document, {
          querySelectorAll: (q: string) => doc.querySelectorAll(q),
          querySelector: (q: string) => doc.querySelector(q) ?? original(q),
        })
      }
      const pages: URL[] = []
      const quantities: number[] = []
      api.readPage.mockImplementation(async (input) => {
        const url = new URL(input instanceof Request ? input.url : String(input), origin)
        const filter = url.searchParams.get("pdp_filters")
        let result: string | number
        if (filter) {
          pages.push(url)
          result = response(filter.replace(/^item_id:/, ""))
        } else {
          const q = Number(url.searchParams.get("quantity") ?? "1")
          quantities.push(q)
          result =
            (changeDestinationAt && q >= changeDestinationAt
              ? destination.replace(">SP<", ">RJ<")
              : destination) +
            productLink +
            list(q, [0, 2, 3], adaptCard) +
            (q === 1 ? listData : "") +
            (q > 3 ? '<div role="alert">Não há ofertas para essa quantidade</div>' : "")
        }
        return Object.defineProperty(
          new Response(typeof result === "string" ? result : "", {
            status: typeof result === "number" ? result : 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
          "url",
          { value: url.href },
        )
      })
      api.sendMessage.mockResolvedValueOnce({
        ...catalog,
        canCheckPurchaseLimits,
        offers,
        ...overrides,
      })
      const pending = api.widgets.seeOffers.onclick?.()
      const finish = async () => {
        await vi.advanceTimersByTimeAsync(130_000)
        await pending
        expect(simulation()).toEqual(before)
        for (const url of pages) {
          expect(url.origin + url.pathname).toBe(origin + "/produto/p/MLB68773047/")
          expect([...url.searchParams.keys()]).toEqual(["pdp_filters"])
        }
        return pages.map((url) => url.searchParams.get("pdp_filters"))
      }
      return { ...api, finish, quantities }
    }
    it("continua a conferir logística mesmo se a lista restrita não trouxer a ação de compra", async () => {
      const view = await openPages(
        detail,
        link,
        true,
        "",
        [],
        "",
        (card) => card.replace('<button class="ui-pdp-action--primary">Comprar agora</button>', ""),
        undefined,
        {
          itemAccess: "denied",
          restricted: true,
          canCheckOfferShipping: true,
          validationIssues: [{ source: "bulk", status: 403 }],
        },
      )
      expect(await view.finish()).toHaveLength(2)
      expect(view.quantities).toEqual([1])
      expect(view.text("offerTime")).toContain("compra de 1 unidade")
      expect(modes(view.widgets).flat().length).toBeGreaterThan(0)
      expect(values(view.widgets)).toEqual(["—", "—"])
    })
    const recordFor = (id: string) =>
      '<script type="application/json" id="offers">' +
      JSON.stringify([
        {
          item_id: id,
          catalog_product_id: catalog.productId,
          seller_id: "42",
          price: 290,
          currency_id: "BRL",
          shipping: { logistic_type: "xd_drop_off" },
        },
      ]) +
      "</script>"
    const neutral = (id: string) =>
      detail(id).replace(/Envios Flex|Mercado Envios Coleta/, "Chegará amanhã")
    it.each([true, false])(
      "reabre sem selos antigos e consulta de novo na mesma aba (sinais em todas: %s)",
      async (allPositive) => {
        const permissions = { canCheckPurchaseLimits: false, canCheckOfferShipping: true }
        const { widgets, readPage, sendMessage } = await openPages(
          (id) => (allPositive || id === "MLB3" ? detail(id) : neutral(id)),
          link,
          false,
          "",
          [],
          "",
          undefined,
          undefined,
          permissions,
        )
        const requests = () =>
          readPage.mock.calls.filter(([input]) => String(input).includes("pdp_filters")).length
        const reopen = async () => {
          widgets.closeOffers.onclick?.()
          sendMessage.mockResolvedValueOnce({ ...catalog, ...permissions })
          const pending = widgets.seeOffers.onclick?.()
          await vi.advanceTimersByTimeAsync(100)
          await pending
        }
        await vi.advanceTimersByTimeAsync(4500)
        const expected = [allPositive ? ["Flex"] : [], ["Coleta"]]
        expect(modes(widgets)).toEqual(expected)
        expect(requests()).toBe(2)
        await reopen()
        expect(modes(widgets)).toEqual([[], []])
        expect(widgets.modeProgress.textContent).toContain("Aguardando nova consulta")
        expect(requests()).toBe(2)
        await vi.advanceTimersByTimeAsync(34000)
        expect(requests()).toBe(4)
        expect(modes(widgets)).toEqual(expected)
        expect(widgets.modeProgress.textContent).toBe("")
      },
    )
    const selectedData = (id: string, fields: Record<string, unknown> = {}) => ({
      item_id: id,
      catalog_product_id: catalog.productId,
      price: 290,
      currency_id: "BRL",
      seller_id: 42,
      shipping_mode: "me2",
      logistic_type: "cross_docking",
      ...fields,
    })
    const tracked = (data: unknown) => ({ melidata_event: { event_data: data } })
    const nordic = (initialState: unknown) =>
      '<script id="__NORDIC_RENDERING_CTX__">_n.ctx.r=' +
      JSON.stringify({ appProps: { pageProps: { initialState } } }) +
      ";_n.ctx.r.assets={};</script>"
    const selectedBlock = (id: string, fields: Record<string, unknown> = {}) =>
      nordic({ components: { track: tracked(selectedData(id, fields)) } })
    const openFlex = (response: (id: string) => string, allowed = true) =>
      openPages(response, link, true, "", [], "", undefined, undefined, {
        canCheckCatalogFlex: allowed,
      })
    const direct = (first: string, second: string) => ({
      ...catalog,
      stopped: false,
      flexChecks: [
        { itemId: "MLB3", state: second },
        { itemId: "MLB2", state: first },
      ],
    })
    const baseOnly = (id: string) =>
      neutral(id) +
      selectedBlock(id, {
        logistic_type: id === "MLB2" ? "xd_drop_off" : "cross_docking",
      })
    it.each([
      ["active", "inactive"],
      ["inactive", "active"],
      ["active", "active"],
    ])(
      "mantém as duas modalidades base após consulta de Flex por ID em ordem inversa %s / %s",
      async (a, b) => {
        const { widgets, sendMessage, finish } = await openFlex(baseOnly)
        sendMessage.mockResolvedValueOnce(direct(a, b))
        const pages = await finish()
        expect(sendMessage.mock.calls.filter(([m]) => m.type === "BRANCH_CATALOG_FLEX")).toEqual([
          [
            {
              type: "BRANCH_CATALOG_FLEX",
              params: {
                organizationId: "org",
                product_id: catalog.productId,
                candidate_ids: "MLB2,MLB3",
              },
            },
          ],
        ])
        expect(pages).toHaveLength(2)
        const expected = [
          ["Agência", ...(a === "active" ? ["Flex"] : [])],
          ["Coleta", ...(b === "active" ? ["Flex"] : [])],
        ]
        expect(modes(widgets)).toEqual(expected)
        expect(values(widgets)).toEqual(["2", "3"])
        widgets.byMode.value = "self_service"
        widgets.byMode.onchange?.()
        expect(modes(widgets)).toEqual(expected.filter((row) => row.includes("Flex")))
        expect(widgets.offerRows.children[0].children[4].children[1].title).toContain(
          "Flex por anúncio",
        )
      },
    )
    it("completa Agência com Flex do evento do mesmo anúncio e preserva estoque e filtro após 404", async () => {
      const { widgets, sendMessage, finish } = await openFlex((id) => {
        const data = selectedData(id, {
          logistic_type: "self_service",
          seller_id: id === "MLB2" ? 42 : 41,
        })
        return (
          baseOnly(id) +
          '<script>melidata("add","event_data",' +
          JSON.stringify(data) +
          ");</script>"
        )
      })
      sendMessage.mockResolvedValueOnce(direct("not_found", "not_found"))
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([["Agência", "Flex"], ["Coleta"]])
      expect(values(widgets)).toEqual(["2", "3"])
      widgets.byMode.value = "self_service"
      widgets.byMode.onchange?.()
      expect(modes(widgets)).toEqual([["Agência", "Flex"]])
    })
    it("mantém as fichas públicas e o estoque em caso de 404, sem inferir inatividade", async () => {
      const { widgets, sendMessage, finish } = await openFlex((id) =>
        baseOnly(id).replace("Chegará amanhã", id === "MLB2" ? "Envios Flex" : "Chegará amanhã"),
      )
      sendMessage.mockResolvedValueOnce(direct("not_found", "not_found"))
      await finish()
      expect(modes(widgets)).toEqual([["Agência", "Flex"], ["Coleta"]])
      expect(widgets.offerRows.children[1].children[4].children[0].title).toContain(
        "Flex não confirmado",
      )
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("não substitui a oferta por respostas de Flex com outra empresa", async () => {
      const { widgets, sendMessage, finish } = await openFlex(baseOnly)
      sendMessage.mockResolvedValueOnce({ ...direct("active", "active"), organizationId: "other" })
      await finish()
      expect(modes(widgets)).toEqual([["Agência"], ["Coleta"]])
    })
    it("consulta de Flex só começa com autorização expressa do servidor", async () => {
      const { sendMessage, finish } = await openFlex(baseOnly, false)
      await finish()
      expect(sendMessage.mock.calls.some(([m]) => m.type === "BRANCH_CATALOG_FLEX")).toBe(false)
    })
    it.each([
      ["xd_drop_off", "Agência"],
      ["cross_docking", "Coleta"],
    ])(
      "mostra %s e Flex sem misturar lojas e preserva o filtro durante a leitura",
      async (base, label) => {
        const { widgets, finish } = await openPages(
          (id) =>
            neutral(id) +
            selectedBlock(id, {
              logistic_type: base,
              shipping: { logistic_type: "self_service", item_id: id, seller_id: 42 },
            }),
        )
        await vi.advanceTimersByTimeAsync(1800)
        expect(modes(widgets)).toEqual([[label, "Flex"], []])
        widgets.byMode.value = "self_service"
        widgets.byMode.onchange?.()
        expect(modes(widgets)).toEqual([[label, "Flex"]])
        await finish()
        expect(modes(widgets)).toEqual([
          [label, "Flex"],
          [label, "Flex"],
        ])
        expect(values(widgets)).toEqual(["2", "3"])
      },
    )
    it("confere cinco páginas e incorpora Flex da última ficha após 30 s sem deduzir dados ausentes", async () => {
      const api = calculator("Câmera", 310, () => ({}))
      await vi.advanceTimersByTimeAsync(50)
      const checks: string[] = []
      const listings: number[] = []
      const { widgets } = api
      const initial = ["profit", "margin", "roi", "freight"].map(api.text)
      api.readPage.mockImplementation(async (input) => {
        const url = new URL(input instanceof Request ? input.url : String(input), origin)
        const item = url.searchParams.get("pdp_filters")?.replace(/^item_id:/, "")
        let html: string
        if (item) {
          checks.push(item)
          const index = Number(item.slice(3)) - 1
          const price = index === 1 || index === 2 ? 290 : 270 + index * 15
          const store = index === 1 || index === 2 ? "iguais" : "loja-" + index
          const data =
            index === 48
              ? ""
              : selectedBlock(item, {
                  price,
                  logistic_type: "xd_drop_off",
                  shipping_tags: index === 49 ? ["self_service_in"] : [],
                })
          html =
            detail(item, amount(price))
              .replace("/loja/iguais", "/loja/" + store)
              .replace(/Envios Flex|Mercado Envios Coleta/, "Chegará amanhã") + data
        } else {
          const page = Number(url.searchParams.get("page") ?? "1")
          listings.push(page)
          const limits = Array.from({ length: 50 }, (_, i) =>
            Math.floor(i / 10) + 1 === page ? 1 : 0,
          )
          const next =
            page === 5
              ? ""
              : '<nav class="andes-pagination"><span class="andes-pagination__button--current">' +
                page +
                "</span>" +
                '<span class="andes-pagination__button--next"><a href="/p/MLB68773047/s?quantity=1&amp;page=' +
                (page + 1) +
                '">Próximo</a></span></nav>'
          html = destination + link + list(1, limits) + next
        }
        return Object.defineProperty(
          new Response(html, { headers: { "content-type": "text/html" } }),
          "url",
          { value: url.href },
        )
      })
      api.sendMessage.mockResolvedValueOnce({
        ...catalog,
        canCheckOfferShipping: true,
        canCheckPurchaseLimits: false,
        itemAccess: "denied",
      })
      const pending = widgets.seeOffers.onclick?.()
      await vi.advanceTimersByTimeAsync(35000)
      expect(listings).toEqual([1, 2, 3, 4, 5])
      expect(checks.length).toBeGreaterThan(10)
      expect(checks.length).toBeLessThan(50)
      expect(widgets.modeCoverage.textContent).toBe(checks.length + " de 50")
      expect(widgets.modeProgress.textContent).toBe("Fichas consultadas " + checks.length + "/50")
      const firstRow = widgets.offerRows.children[0]
      await vi.advanceTimersByTimeAsync(60000)
      await pending
      expect(checks).toEqual(Array.from({ length: 50 }, (_, i) => "MLB" + (i + 1)))
      expect(widgets.modeCoverage.textContent).toBe("49 de 50")
      expect(widgets.modeProgress.textContent).toBe("")
      expect(widgets.offerRows.children[0] === firstRow).toBe(true)
      expect(modes(widgets).filter((row) => row.length === 0)).toHaveLength(1)
      widgets.byMode.value = "self_service"
      widgets.byMode.onchange?.()
      expect(modes(widgets)).toEqual([["Agência", "Flex"]])
      expect(["profit", "margin", "roi", "freight"].map(api.text)).toEqual(initial)
    }, 15000)
    it.each([
      ["self_service_out", "self_service_in", ["Agência", "Flex"]],
      ["self_service_available", "self_service_in", ["Agência", "Flex"]],
      ["self_service_in", "self_service_out", ["Agência"]],
      ["self_service_out", "", ["Agência"]],
    ] as const)(
      "confere a unidade mesmo com %s no lote e %s na ficha",
      async (batch, unit, expected) => {
        const { widgets, finish } = await openPages(
          (id) =>
            neutral(id) +
            selectedBlock(id, {
              logistic_type: "xd_drop_off",
              shipping_tags: unit ? [unit] : [],
            }),
          link,
          true,
          "",
          [],
          "",
          (card, _id, q) =>
            card.replace(
              '<div class="ui-pdp-shipping">',
              '<div class="ui-pdp-shipping" data-logistic-type="xd_drop_off"' +
                (q > 1 ? ' data-shipping-tags="' + batch + '"' : "") +
                ">",
            ),
          undefined,
          { itemAccess: "denied" },
        )
        expect(await finish()).toHaveLength(2)
        expect(modes(widgets)).toEqual([expected, expected])
        expect(values(widgets)).toEqual(["2", "3"])
      },
    )
    it("separa Flex oferecido no endereço de Flex em retirada e mantém as quantidades", async () => {
      const { widgets, finish } = await openPages(
        (id) =>
          neutral(id) +
          selectedBlock(id, {
            logistic_type: "xd_drop_off",
            shipping_promise: {
              [id === "MLB2" ? "address_options" : "agency_options"]: [
                { logistic_type: "self_service" },
              ],
            },
          }),
        link,
        true,
        "",
        [],
        "",
        undefined,
        undefined,
        { itemAccess: "denied" },
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([["Agência", "Flex"], ["Agência"]])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("confere Coleta, Flex e Agência por MLB no mesmo preço sem selos e com API restrita", async () => {
      const { widgets, finish, quantities } = await openPages(
        (id) =>
          neutral(id) +
          selectedBlock(
            id,
            id === "MLB2"
              ? { shipping_tags: ["self_service_in"], price: 259 }
              : { logistic_type: "xd_drop_off" },
          ),
        link,
        true,
        "",
        [],
        "",
        undefined,
        undefined,
        { itemAccess: "denied" },
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([["Coleta", "Flex"], ["Agência"]])
      expect(widgets.modeCoverage.textContent).toBe("2 de 2")
      expect(values(widgets)).toEqual(["2", "3"])
      expect(quantities).toContain(3)
      widgets.byMode.value = "self_service"
      widgets.byMode.onchange?.()
      expect(modes(widgets)).toEqual([["Coleta", "Flex"]])
    })
    it("não entrega o selo da oferta aberta para o vendedor selecionado pelo filtro", async () => {
      const { widgets, finish } = await openPages((id) => neutral(id) + selectedBlock("MLB2"))
      await finish()
      expect(modes(widgets)).toEqual([["Coleta"], []])
    })
    it("confere o vendedor da página de produto antes de aproveitar o serviço", async () => {
      const { widgets, finish } = await openPages(
        (id) => neutral(id) + selectedBlock(id),
        link,
        true,
        "",
        [],
        "",
        (card, id) =>
          card.replace("official_store_id=21", "seller_id=" + (id === "MLB2" ? "42" : "43")),
      )
      await finish()
      expect(modes(widgets)).toEqual([["Coleta"], []])
    })
    it("confere duas formas da ficha e não transforma frete grátis em Flex", async () => {
      const { widgets, finish } = await openPages(
        (id) =>
          neutral(id) +
          (id === "MLB2"
            ? nordic({
                track: tracked(
                  selectedData(id, { shipping_mode: "me1", logistic_type: "default" }),
                ),
              })
            : "<script>window.__PRELOADED_STATE__ = " +
              JSON.stringify({
                initialState: {
                  components: {
                    track: tracked(
                      selectedData(id, {
                        shipping_tags: ["self_service_available"],
                        logistic_type: "fulfillment",
                        free_shipping: true,
                      }),
                    ),
                  },
                },
              }) +
              ";</script>"),
      )
      await finish()
      expect(modes(widgets)).toEqual([["ME1"], ["FULL"]])
    })
    it("mantém o selo se a ficha for inválida e expõe divergência se a modalidade divergir", async () => {
      const { widgets, finish } = await openPages(
        (id) =>
          detail(id) +
          (id === "MLB2"
            ? selectedBlock(id, { item_id: "MLB999" })
            : selectedBlock(id, { logistic_type: "xd_drop_off" })),
      )
      await finish()
      expect(modes(widgets)).toEqual([["Flex"], []])
      expect(widgets.offerRows.children[1].children[4].textContent).toBe("Divergente")
    })
    it("a ficha não dispensa a verificação da página ou do preço", async () => {
      const { widgets, finish } = await openPages(
        (id) =>
          (id === "MLB2" ? neutral("MLB3") : neutral(id).replace(">290<", ">111<")) +
          selectedBlock(id),
      )
      await finish()
      expect(modes(widgets)).toEqual([[], []])
    })
    it("aguarda a página confirmar Coleta sem sugerir Agência nem interromper o estoque", async () => {
      const { widgets, finish } = await openPages(
        (id) => (id === "MLB2" ? neutral(id) : detail(id)),
        link,
        true,
        "",
        [],
        "",
        (card) => card.replace("Chegará grátis amanhã", "Chegará grátis em 4 dias"),
      )
      await vi.advanceTimersByTimeAsync(800)
      expect(modes(widgets)).toEqual([[], []])
      expect(widgets.byMode.children.map((el) => el.value)).not.toContain("agency_estimate")
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], ["Coleta"]])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("confere o vendedor no link individual quando a lista só informa a loja oficial", async () => {
      const { widgets, finish } = await openPages(
        (id) =>
          neutral(id).replace(
            "/loja/iguais",
            "/loja/iguais?seller_id=" + (id === "MLB2" ? "42" : "43"),
          ) + recordFor(id),
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([["Agência"], []])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("usa o vendedor confirmado na página aberta com o JSON da lista sem repetir a visita", async () => {
      const { widgets, finish } = await openPages(
        neutral,
        link,
        true,
        neutral("MLB2").replace("/loja/iguais", "/loja/iguais?seller_id=42"),
        [],
        recordFor("MLB2") + recordFor("MLB3"),
      )
      expect(await finish()).toEqual(["item_id:MLB3"])
      expect(modes(widgets)).toEqual([["Agência"], []])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("usa o vendedor da API na página aberta e rejeita o link divergente na segunda oferta", async () => {
      const { widgets, finish } = await openPages(
        (id) => detail(id).replace("/loja/iguais", "/loja/iguais?seller_id=99"),
        link,
        true,
        neutral("MLB2") + recordFor("MLB2"),
        ["MLB2", "MLB3"].map((itemId) => ({ itemId, sellerId: "42", price: 290 })),
      )
      expect(await finish()).toEqual(["item_id:MLB3"])
      expect(modes(widgets)).toEqual([["Agência"], []])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("aproveita a página aberta com identidade conferida e poupa a segunda visita", async () => {
      const { widgets, finish } = await openPages(detail, link, true, detail("MLB2"))
      expect(await finish()).toEqual(["item_id:MLB3"])
      expect(modes(widgets)).toEqual([["Flex"], ["Coleta"]])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("separa anúncios da mesma loja e preço pelo link de pagamento e ignora recomendações", async () => {
      const { widgets, finish, quantities } = await openPages()
      expect(await finish()).toEqual(["item_id:MLB2", "item_id:MLB3"])
      expect(modes(widgets)).toEqual([["Flex"], ["Coleta"]])
      expect(values(widgets)).toEqual(["2", "3"])
      expect(quantities).toEqual(consecutive(100))
      widgets.byMode.value = "self_service"
      widgets.byMode.onchange?.()
      expect(values(widgets)).toEqual(["2"])
    })
    it("não usa o filtro solicitado ou outro anúncio como confirmação da oferta", async () => {
      const { widgets, finish } = await openPages((id) =>
        id === "MLB2"
          ? detail(id).replace(payment(id), "")
          : detail(id).replace(payment(id), payment("MLB2")),
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], []])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("distingue o preço integral em outros meios de pagamento do valor de uma parcela", async () => {
      const { widgets, finish } = await openPages((id) =>
        detail(
          id,
          amount(259) +
            '<div class="ui-pdp-price__subtitles">ou ' +
            (id === "MLB3" ? "2x " : "") +
            amount(290) +
            " em outros meios de pagamento</div>",
        ),
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([["Flex"], []])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    const regular = (price: number) =>
      '<div class="ui-pdp-price__second-line">' + amount(price) + " com Saldo no Mercado Pago</div>"
    const subtitle = (price: string) =>
      '<div class="ui-pdp-price__subtitles"><p>ou ' + price + "</p></div>"
    const account = "https://lista.mercadolivre.com.br/_CustId_42"
    const profile = (id: string, content: string, target = id) =>
      detail(id, content).replace(
        '/loja/iguais">Loja',
        'https://perfil.mercadolivre.com.br/TESTE_1">TESTE_1',
      ) +
      '<div class="ui-seller-data"><div class="ui-seller-data-header__main-info">' +
      '<a href="' +
      account +
      "?item_id=" +
      target +
      '&amp;seller_id=42">Vendido por TESTE_1</a></div></div>'
    const accountCard = (card: string) => card.replace("/loja/iguais", account)
    const motoCard = (card: string) =>
      card
        .replace("/loja/iguais", "/loja/motorola")
        .replace("official_store_id=21", "official_store_id=1656")
        .replace(">290</span>", ">776</span>")
        .replace(">Loja</a>", ">MOTOROLA OFICIAL</a>")
    const motoPage = (id: string) =>
      detail(
        id,
        regular(713).replace(
          ">713</span>",
          '>713</span><span class="andes-money-amount__cents">92</span>',
        ) +
          subtitle(
            amount(776) +
              " em 15x " +
              amount(51).replace(
                ">51</span>",
                '>51</span><span class="andes-money-amount__cents">73</span>',
              ) +
              " sem juros com cartão Mercado Pago",
          ),
      ).replace(
        '/loja/iguais">Loja',
        'https://perfil.mercadolivre.com.br/MOTOROLA+OFICIAL">MOTOROLA OFICIAL',
      ) +
      '<div class="ui-seller-data"><div class="ui-seller-data-header__main-info"><a href="/loja/motorola?item_id=' +
      id +
      '&amp;official_store_id=1656#origin=vpp">Motorola</a></div></div>'
    it("confere perfil de página de vendedor apenas com o mesmo seller_id e anúncio", async () => {
      const page = (html: string, id: string) =>
        html
          .replace("/loja/motorola", "/pagina/motorola")
          .replace("official_store_id=1656", "seller_id=" + id)
      const { widgets, finish } = await openPages(
        (id) => page(motoPage(id), id === "MLB2" ? "43" : "42"),
        link,
        true,
        "",
        [],
        "",
        (card) => page(motoCard(card), "42"),
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], ["Coleta"]])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("Moto G06 confere perfil e preço alternativo sem inventar modalidade a partir de prazo", async () => {
      const { widgets, finish } = await openPages(
        (id) => motoPage(id).replace(/Envios Flex|Mercado Envios Coleta/, "Chegará grátis domingo"),
        link,
        true,
        "",
        [],
        "",
        motoCard,
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], []])
      for (const r of widgets.offerRows.children)
        expect(r.children[4].title).toContain("Anúncio conferido")
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("Moto G06 separa selos simulados de dois anúncios pelo mesmo preço na mesma vitrine", async () => {
      const { widgets, finish } = await openPages(motoPage, link, true, "", [], "", motoCard)
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([["Flex"], ["Coleta"]])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it.each([
      ["MOTOROLA+OFICIAL", "OUTRA+CONTA"],
      [">MOTOROLA OFICIAL<", ">Outra conta<"],
      ["official_store_id=1656", "official_store_id=44"],
      ["official_store_id=1656", "official_store_id=1656&amp;official_store_id=44"],
      ["?item_id=MLB", "?item_id=MLB9"],
      ["/services/MLB", "/services/MLB9"],
      [">776<", ">777<"],
      ["com cartão Mercado Pago", "com cartão Mercado Pago ou cupom"],
    ])("Moto G06 rejeita conflito em %s", async (before, after) => {
      const { widgets, finish } = await openPages(
        (id) => motoPage(id).replace(before, after),
        link,
        true,
        "",
        [],
        "",
        motoCard,
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], []])
      for (const r of widgets.offerRows.children)
        expect(r.children[4].title).not.toContain("Anúncio conferido")
    })
    it.each([true, false])(
      "autoriza a leitura individual independentemente da contagem (%s)",
      async (shipping) => {
        const { widgets, finish, quantities } = await openPages(
          detail,
          link,
          !shipping,
          "",
          [],
          "",
          undefined,
          undefined,
          { canCheckOfferShipping: shipping },
        )
        expect(await finish()).toHaveLength(shipping ? 2 : 0)
        expect(modes(widgets)).toEqual(shipping ? [["Flex"], ["Coleta"]] : [[], []])
        expect(quantities).toEqual(shipping ? [1] : consecutive(100))
      },
    )
    it.each([
      ["42", "MLB2", "BRL", null, true],
      ["42", "MLB3", null, null, true],
      ["77", "MLB2", "BRL", null, false],
      ["42", "MLB2", "MXN", null, false],
      ["42", "MLB2", "BRL", 300, false],
      ["42", "MLB999", "BRL", null, false],
    ] as const)(
      "concilia envio sem preço sem atribuir vitória a %s, %s, %s, %s",
      async (sellerId, itemId, currency, price, ok) => {
        const { widgets, finish } = await openPages(
          detail,
          link,
          false,
          "",
          [],
          "",
          accountCard,
          undefined,
          {
            winnerId: itemId,
            winnerDetails: {
              itemId,
              sellerId,
              price,
              currency,
              shipping: { logistics: "xd_drop_off", flexActive: true },
            },
          },
        )
        expect(await finish()).toHaveLength(0)
        expect(modes(widgets)).toEqual(
          ["MLB2", "MLB3"].map((id) => (ok && id === itemId ? ["Agência", "Flex"] : [])),
        )
        expect(widgets.offerRows.children.some((row) => row.className === "winner")).toBe(false)
      },
    )
    it("confere o total em outros meios, com centavos acessíveis e perfil confirmado pelo cartão do vendedor", async () => {
      const money = (n: number) =>
        amount(n)
          .replace(
            'class="andes-money-amount__fraction"',
            'aria-hidden="true" class="andes-money-amount__fraction"',
          )
          .replace(
            "</span></span>",
            '</span><span aria-hidden="true" class="andes-visually-hidden">,</span><span aria-hidden="true" class="andes-money-amount__cents">99</span></span>',
          )
      const { widgets, finish } = await openPages(
        (id) =>
          profile(
            id,
            regular(344) + subtitle(money(354) + " em outros meios"),
            id === "MLB2" ? id : "MLB2",
          ),
        link,
        true,
        "",
        [],
        "",
        (card) =>
          accountCard(card).replace(
            ">290</span>",
            '>354</span><span class="andes-money-amount__cents">99</span>',
          ),
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([["Flex"], []])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    const spacedProfile = (id: string, slug: string) =>
      profile(id, amount(290))
        .replace("/TESTE_1", "/" + slug)
        .replaceAll("TESTE_1", "TESTE SHOP")
    it("confere espaços no perfil de conta por nome, cartão, vendedor e anúncio", async () => {
      const { widgets, finish } = await openPages(
        (id) => spacedProfile(id, id === "MLB2" ? "TESTE+SHOP" : "teste%20shop/"),
        link,
        true,
        "",
        [],
        "",
        accountCard,
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([["Flex"], ["Coleta"]])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it.each([
      ["OUTRA_LOJA", "TESTE_SHOP"],
      ["TESTE%2FSHOP", "TESTE%2520SHOP"],
      ["TESTE%ZZSHOP", "TESTE%2BSHOP"],
      ["outro/../TESTE+SHOP", "outro/%2e%2e/TESTE+SHOP"],
      ["TESTE+SHOP?ref=1", "TESTE+SHOP#outro"],
    ])("recusa endereços de perfil divergentes ou inválidos (%s, %s)", async (first, second) => {
      const { widgets, finish } = await openPages(
        (id) => spacedProfile(id, id === "MLB2" ? first : second),
        link,
        true,
        "",
        [],
        "",
        accountCard,
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], []])
    })
    it("recusa perfil com espaço se o nome do cartão ou do link divergir", async () => {
      const { widgets, finish } = await openPages(
        (id) => {
          const html = spacedProfile(id, "TESTE+SHOP")
          return id === "MLB2"
            ? html.replace("Vendido por TESTE SHOP", "Vendido por OUTRA LOJA")
            : html.replace(">TESTE SHOP</a>", ">OUTRA LOJA</a>")
        },
        link,
        true,
        "",
        [],
        "",
        accountCard,
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], []])
    })
    it("recusa perfil sem vínculo com o anúncio ou com divergência de vendedor", async () => {
      const { widgets, finish } = await openPages(
        (id) =>
          id === "MLB2"
            ? profile(id, amount(290)).replace("seller_id=42", "seller_id=43")
            : profile(id, amount(290)).replace("ui-seller-data", "ui-recommendations"),
        link,
        true,
        "",
        [],
        "",
        accountCard,
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], []])
    })
    it("usa os dados da aba aberta sem o piloto e sem chamada individual", async () => {
      const { widgets, finish } = await openPages(detail, link, false, recordFor("MLB2"), [
        { itemId: "MLB2", sellerId: "42", price: 290 },
      ])
      expect(await finish()).toHaveLength(0)
      expect(modes(widgets)).toEqual([["Agência"], []])
      expect(widgets.offerRows.children[0].children[4].children[0].title).toContain(
        "Dados da página aberta",
      )
    })
    it("preserva o total antes das parcelas quando a página especifica pagamento com cartão", async () => {
      const { widgets, finish } = await openPages((id) =>
        detail(
          id,
          regular(259) +
            subtitle(
              id === "MLB2"
                ? amount(290) + " em 8x " + amount(36) + " sem juros com cartão"
                : amount(580) + " em 2x " + amount(290) + " com cartão",
            ),
        ),
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([["Flex"], []])
    })
    it("retoma as leituras de logística ao voltar à aba sem repetir nenhuma página", async () => {
      const { widgets, finish, document: doc, readPage } = await openPages()
      const events = new EventTarget()
      Object.assign(doc, {
        addEventListener: events.addEventListener.bind(events),
        removeEventListener: events.removeEventListener.bind(events),
      })
      await vi.advanceTimersByTimeAsync(1500)
      doc.hidden = true
      events.dispatchEvent(new Event("visibilitychange"))
      const before = readPage.mock.calls.length
      await vi.advanceTimersByTimeAsync(3600)
      expect(readPage.mock.calls).toHaveLength(before)
      doc.hidden = false
      events.dispatchEvent(new Event("visibilitychange"))
      expect(new Set(await finish()).size).toBe(2)
      expect(modes(widgets)).toEqual([["Flex"], ["Coleta"]])
    })
    it("confere o total antes de 8x e ignora a parcela quando é ela que coincide", async () => {
      const { widgets, finish } = await openPages((id) =>
        detail(
          id,
          regular(259) +
            subtitle(
              id === "MLB2"
                ? amount(290) + " em 8x " + amount(36) + " sem juros"
                : amount(580) + " em 2x " + amount(290),
            ),
        ),
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([["Flex"], []])
    })
    it("ignora outras lojas antes do preço principal e aceita a segunda linha sem a classe part", async () => {
      const { widgets, finish } = await openPages(
        (id) =>
          '<div class="ui-pdp-other-sellers-item"><div class="ui-pdp-price">' +
          amount(290) +
          "</div></div>" +
          detail(id, regular(id === "MLB2" ? 290 : 289).replace(" ui-pdp-price__part", "")),
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([["Flex"], []])
    })
    it("ignora totais ocultos e dois blocos principais de preços concorrentes", async () => {
      const { widgets, finish } = await openPages((id) =>
        id === "MLB2"
          ? detail(
              id,
              regular(259) + subtitle("<span hidden>" + amount(290) + "</span> em outros meios"),
            )
          : detail(id, regular(290)) + '<div class="ui-pdp-price">' + amount(259) + "</div>",
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], []])
    })
    it("rejeita vendedor duplicado ou inválido nos links individuais", async () => {
      const { widgets, finish } = await openPages((id) =>
        detail(id).replace(
          "/loja/iguais",
          "/loja/iguais?seller_id=" + (id === "MLB2" ? "42#seller_id=48" : "0"),
        ),
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], []])
    })
    it("rejeita preços antigos ou de parcelas que coincidam com o preço da oferta", async () => {
      const { widgets, finish } = await openPages((id) =>
        detail(
          id,
          amount(259) +
            (id === "MLB2"
              ? "<del>" + amount(290) + "</del>"
              : '<span class="ui-pdp-price__installments">' + amount(290) + "</span>"),
        ),
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], []])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("descarta a oferta se a loja ou o destino da entrega mudar", async () => {
      const { widgets, finish } = await openPages((id) =>
        id === "MLB2"
          ? detail(id).replace("/loja/iguais", "/loja/outra")
          : detail(id).replace(">SP<", ">RJ<"),
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], []])
    })
    it.each([2, 3])(
      "valida Flex individual mesmo se o destino da quantidade %i mudar antes ou depois",
      async (q) => {
        const { widgets, finish, quantities } = await openPages(
          detail,
          link,
          true,
          "",
          [],
          "",
          undefined,
          q,
        )
        expect(await finish()).toEqual(["item_id:MLB2", "item_id:MLB3"])
        expect(quantities.at(-1)).toBeGreaterThanOrEqual(q)
        expect(modes(widgets)).toEqual([["Flex"], ["Coleta"]])
        expect(values(widgets)).toEqual(["—", "—"])
      },
    )
    it("a página individual pode confirmar Flex além da Coleta presente na lista", async () => {
      const { widgets, finish } = await openPages(detail, link, true, "", [], "", (card, id) =>
        id === "MLB2" ? withSeal(card, "Mercado Envios Coleta") : card,
      )
      expect(await finish()).toEqual(["item_id:MLB3", "item_id:MLB2"])
      expect(modes(widgets)).toEqual([["Coleta", "Flex"], ["Coleta"]])
    })
    it("continua na próxima oferta após 404", async () => {
      const { widgets, finish } = await openPages((id) => (id === "MLB2" ? 404 : detail(id)))
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([[], ["Coleta"]])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("aceita o título, respeita o ID da loja e continua se só uma página exceder o tempo", async () => {
      const { widgets, finish } = await openPages(
        (id) => {
          if (id === "MLB2") throw Object.assign(new Error("timeout"), { name: "TimeoutError" })
          return detail(id)
            .replace('class="ui-pdp-buybox"', 'data-testid="buy-box-container"')
            .replace(
              'class="ui-pdp-seller-summary__link" href="/loja/iguais"',
              'href="/loja/iguais?item_id=' + id + '"',
            )
            .replace(payment(id), "")
        },
        link.replace("Ver produto", '<h1 class="ui-pdp-title">Ferro</h1>'),
      )
      expect(await finish()).toEqual(["item_id:MLB2", "item_id:MLB3"])
      expect(modes(widgets)).toEqual([[], ["Coleta"]])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it("só associa os dados de envio da própria oferta e respeita a negativa de Flex", async () => {
      const { widgets, finish } = await openPages(
        (id) =>
          detail(id).replace("Mercado Envios Coleta", "Chegará amanhã") +
          '<script type="application/json" id="offers">' +
          JSON.stringify([
            {
              item_id: id,
              catalog_product_id: "MLB68773047",
              price: 290,
              currency_id: "BRL",
              shipping:
                id === "MLB2"
                  ? { logistic_type: "xd_drop_off", tags: ["self_service_out"] }
                  : { mode: "me1" },
            },
          ]) +
          "</script>",
      )
      expect(await finish()).toHaveLength(2)
      expect(modes(widgets)).toEqual([["Agência"], ["ME1"]])
      expect(values(widgets)).toEqual(["2", "3"])
    })
    it.each([403, 429])("para de consultar páginas após negativa %i", async (status) => {
      const { widgets, finish } = await openPages(() => status)
      expect(await finish()).toEqual(["item_id:MLB2"])
      expect(modes(widgets)).toEqual([[], []])
    })
    it("fecha o comparativo sem iniciar a leitura pendente", async () => {
      const { widgets, finish } = await openPages()
      await vi.advanceTimersByTimeAsync(200)
      expect(widgets.colMode.setAttribute).toHaveBeenCalledWith("aria-busy", "true")
      widgets.closeOffers.onclick?.()
      expect(await finish()).toEqual([])
    })
    it.each([
      [link, false],
      ["", true],
      [link.replace("MLB68773047", "MLB999"), true],
    ] as const)(
      "exige link do produto e autorização de consulta (%s, %s)",
      async (productLink, permission) => {
        const { widgets, finish } = await openPages(detail, productLink, permission)
        expect(await finish()).toEqual([])
        expect(modes(widgets)).toEqual([[], []])
        if (permission) expect(values(widgets)).toEqual(["2", "3"])
      },
    )
  })
  const consecutive = (end: number) => Array.from({ length: end }, (_, i) => i + 1)
  type Scenario =
    | "ok"
    | "403"
    | "429"
    | "wrong-quantity"
    | "wrong-product"
    | "delayed"
    | "partial"
    | "price"
    | "variant"
    | "stable"
    | "destination"
    | "empty"
    | "hidden"
    | "challenge"
    | "incomplete"
    | "minimum"
    | "iron-filter"
    | "limited-three"
    | "all-prices"
    | "shipping-cutoff"
    | "disabled-at-32"
    | "temporary-price"
    | "mixed-delivery"
  async function start(
    scenario: Scenario,
    limits: number[],
    offers: Record<string, unknown>[] = [],
    access: Record<string, unknown> = { canCheckPurchaseLimits: true },
    adaptCard?: AdaptCard,
  ) {
    const api = calculator("Ferro a vapor", 410, () => ({
      shippingEstimate: { source: "item", cost: 27.05 },
    }))
    api.input("cost", "273,00")
    api.input("tax", "4")
    await vi.advanceTimersByTimeAsync(50)
    const simulation = () => ["profit", "margin", "roi", "freight"].map(api.text)
    const before = simulation()
    expect(api.readPage).not.toHaveBeenCalled()
    api.readPage.mockImplementation(async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input), origin)
      const qty = Number(url.searchParams.get("quantity") ?? "1")
      if (qty > 1 && scenario === "delayed")
        await new Promise((resolve) => setTimeout(resolve, 2000))
      if (qty > 1 && scenario === "wrong-product") url.pathname = "/p/MLB999/s"
      const current = qty > 1 && scenario === "wrong-quantity" ? 1 : qty
      let html = list(current, limits, adaptCard)
      if (scenario === "iron-filter") {
        // The 10-row cap can hide a different seller that appears at 4 units.
        html = list(current, current >= 4 ? [...limits, 4] : limits, adaptCard)
      }
      if (
        (scenario === "shipping-cutoff" && qty > 32) ||
        (scenario === "disabled-at-32" && qty === 32) ||
        (scenario === "mixed-delivery" && qty > 8)
      ) {
        const disabled =
          '<span>No momento, não podemos enviar este produto para sua localização atual. Escolha outro produto ou altere o endereço de entrega.</span><button disabled class="ui-pdp-action--primary">'
        const selector = '<button class="ui-pdp-action--primary">'
        html =
          scenario === "mixed-delivery"
            ? html
                .split('<div class="ui-pdp-s-table__row">')
                .map((row) =>
                  row.includes("item_id=MLB3&") ? row.replace(selector, disabled) : row,
                )
                .join('<div class="ui-pdp-s-table__row">')
            : html.replaceAll(
                selector,
                scenario === "disabled-at-32"
                  ? '<button aria-disabled="true" class="ui-pdp-action--primary">'
                  : disabled,
              )
      }
      if (scenario === "temporary-price" && qty === 100) html = html.replaceAll(">290<", ">320<")
      if (scenario === "all-prices" && qty > 1)
        html = html.replaceAll(
          'class="andes-money-amount__fraction">',
          'class="andes-money-amount__fraction">1',
        )
      if ((scenario === "partial" && qty > 1) || (scenario === "limited-three" && qty === 3))
        html += '<nav class="andes-pagination"></nav>'
      if (scenario === "price" && qty > 1) html = html.replace(">270<", ">280<")
      if (scenario === "variant" || scenario === "stable") {
        const attrs =
          qty === 1
            ? "VOLTAGE:127V,COLOR:Azul"
            : "COLOR:Azul,VOLTAGE:" + (scenario === "variant" && qty >= 4 ? "220V" : "127V")
        html =
          '<a href="/ferro/p/MLB68773047/?attributes=' +
          encodeURIComponent(attrs) +
          '"><h1 class="ui-pdp-title">Ferro</h1></a>' +
          html
      }
      if (scenario === "destination")
        html +=
          '<span id="nav-global-location-popover-link">' +
          (qty >= 4 ? "outra cidade" : "cidade") +
          "</span>"
      if (scenario === "empty" || scenario === "hidden") {
        if (!limits.some((n) => n >= qty))
          html +=
            '<div role="alert" ' +
            (scenario === "hidden" ? "hidden" : "") +
            ">Não há ofertas para essa quantidade</div>"
      }
      if (scenario === "challenge" && qty > 1) html += '<form action="/captcha"></form>'
      if (scenario === "incomplete" && qty > 1)
        html += '<div class="ui-pdp-s-table__row">sem vendedor</div>'
      if (scenario === "minimum" && qty === 1)
        html = html.replace(
          'class="ui-pdp-s-table__row">',
          'class="ui-pdp-s-table__row"><span class="ui-pdp-s-available-quantity__title">+10 disponíveis</span>',
        )
      return Object.defineProperty(
        new Response(html, {
          status: qty > 1 && (scenario === "403" || scenario === "429") ? Number(scenario) : 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
        "url",
        { value: url.href },
      )
    })
    api.sendMessage.mockResolvedValueOnce({ ...catalog, offers, ...access })
    const pending = api.widgets.seeOffers.onclick?.()
    const finish = async () => {
      await vi.advanceTimersByTimeAsync(181_000)
      await pending
      expect(simulation()).toEqual(before)
      const requests = api.readPage.mock.calls.flatMap(([input, init]) => {
        const req = input instanceof Request ? input : null
        const url = new URL(req?.url ?? String(input), origin)
        expect(url.origin).toBe(origin)
        expect(init?.method ?? req?.method ?? "GET").toBe("GET")
        expect(init?.body ?? req?.body ?? null).toBeNull()
        if (url.searchParams.has("pdp_filters")) {
          expect(["stable", "variant"]).toContain(scenario)
          expect(url.pathname).toBe("/ferro/p/MLB68773047/")
          expect([...url.searchParams.keys()]).toEqual(["attributes", "pdp_filters"])
          expect(url.searchParams.get("attributes")).toBe("VOLTAGE:127V,COLOR:Azul")
          expect(url.searchParams.get("pdp_filters")).toMatch(/^item_id:MLB\d+$/)
          return []
        }
        expect(url.pathname).toMatch(/^\/(?:produto\/)?p\/MLB68773047\/s\/?$/)
        expect([...url.searchParams.keys()]).toEqual(
          url.searchParams.has("quantity") ? ["quantity"] : [],
        )
        const qty = Number(url.searchParams.get("quantity") ?? "1")
        expect(Number.isInteger(qty)).toBe(true)
        expect(qty).toBeGreaterThanOrEqual(1)
        expect(qty).toBeLessThanOrEqual(100)
        return qty
      })
      expect(requests[0]).toBe(1)
      expect(requests).toEqual(consecutive(requests.length))
      expect(requests.length).toBeLessThanOrEqual(100)
      expect(api.sendMessage.mock.calls.filter(([m]) => m.type === "BRANCH_CATALOG")).toHaveLength(
        1,
      )
      return requests
    }
    return { ...api, finish }
  }
  it.each([{}, { canCheckPurchaseLimits: false }, { canCheckPurchaseLimits: "true" }])(
    "não consulta quantidades sem autorização explícita da sessão %o",
    async (access) => {
      const { widgets, finish } = await start("ok", [18, 100], [], access)
      expect(await finish()).toEqual([1])
      expect(values(widgets)).toEqual(["—", "—"])
    },
  )
  it.each([
    ["conta na Branch", 0],
    ["conexão do Mercado Livre", 401],
    ["Limite de consultas", 429],
  ] as const)(
    "mostra o motivo sem disparar consulta sem autorização (%s)",
    async (message, status) => {
      const view = await start("ok", [5, 9], [], {
        canCheckPurchaseLimits: false,
        validationIssues: [{ source: "bulk", status }],
      })
      expect(await view.finish()).toEqual([1])
      expect(view.text("offerTime")).toContain(message)
    },
  )
  it("reabrir começa em 1 novamente e não exibe valores da consulta anterior", async () => {
    const { widgets, sendMessage, readPage, text } = await start("empty", [2, 3])
    await vi.advanceTimersByTimeAsync(130_000)
    expect(values(widgets)).toEqual(["2", "3"])
    widgets.closeOffers.onclick?.()
    sendMessage.mockResolvedValueOnce({ ...catalog, canCheckPurchaseLimits: true })
    await widgets.seeOffers.onclick?.()
    const count = readPage.mock.calls.length
    expect(widgets.colStock.setAttribute).toHaveBeenLastCalledWith("aria-busy", "true")
    expect(values(widgets)).toEqual(["—", "—"])
    expect(text("stockProgress")).toBe("Testando 2 un.")
    await vi.advanceTimersByTimeAsync(1250)
    expect(readPage).toHaveBeenCalledTimes(count + 1)
    await vi.advanceTimersByTimeAsync(130_000)
    expect(values(widgets)).toEqual(["2", "3"])
    expect(text("offerTime")).toContain("Limites de compra conferidos")
    expect(widgets.colStock.setAttribute).toHaveBeenLastCalledWith("aria-busy", "false")
    const calls = readPage.mock.calls.map(([url]) => String(url))
    expect(calls).toHaveLength(200)
    expect(calls.slice(count - 1)).toEqual(calls.slice(0, count - 1))
  })
  it.each(["fechar", "ocultar"] as const)(
    "não retoma a conferência depois de %s durante a pausa",
    async (action) => {
      const { widgets, sendMessage, readPage, document } = await start("empty", [2, 3])
      await vi.advanceTimersByTimeAsync(130_000)
      widgets.closeOffers.onclick?.()
      sendMessage.mockResolvedValueOnce({ ...catalog, canCheckPurchaseLimits: true })
      await widgets.seeOffers.onclick?.()
      const count = readPage.mock.calls.length
      if (action === "fechar") widgets.closeOffers.onclick?.()
      else document.hidden = true
      await vi.advanceTimersByTimeAsync(60000)
      expect(readPage).toHaveBeenCalledTimes(count)
    },
  )
  it("mantém os 10 anúncios iniciais ao trocar para 7 ofertas, uma delas nova", async () => {
    const { widgets, finish } = await start("iron-filter", [18, 100, 100, 5, 6, 14, 2, 2, 2, 2])
    const requests = await finish()
    expect(requests).toEqual(consecutive(100))
    expect(values(widgets)).toEqual(["18", "—", "—", "5", "6", "14", "2", "2", "2", "2"])
  })
  it("usa a página quando a lista oficial está restrita, sem atribuir Flex pelo prazo", async () => {
    const { widgets, finish, text } = await start("ok", [4, 100], [], {
      restricted: true,
      canCheckPurchaseLimits: true,
    })
    const requests = await finish()
    expect(requests).toEqual(consecutive(100))
    expect(values(widgets)).toEqual(["4", "—"])
    expect(widgets.colMode.hidden).toBe(false)
    expect(widgets.modeCoverage.textContent).toBe("0 de 2")
    expect(text("offerStatus")).toContain("Lista parcial")
    expect(text("offerTime")).toContain("100")
  })

  it("aproveita selos por anúncio da mesma loja e preço sem alterar as consultas nem as quantidades", async () => {
    const limits = [18, 2, 100]
    const control = await start("ok", limits)
    const sequence = await control.finish()
    const { widgets, finish } = await start("ok", limits, [], undefined, (card, id, q) => {
      if (id === "MLB2" && q === 2) return withSeal(card, "Envios Flex")
      if (id === "MLB3" && q === 4) return withSeal(card, "Mercado Envios Coleta")
      return card
    })
    expect(await finish()).toEqual(sequence)
    expect(values(widgets)).toEqual(values(control.widgets))
    expect(values(widgets)).toEqual(["18", "2", "—"])
    expect(widgets.colMode.hidden).toBe(false)
    expect(modes(widgets)).toEqual([[], ["Flex"], ["Coleta"]])
    expect(widgets.byMode.children.map((option) => option.textContent)).toEqual([
      "Logística",
      "Coleta",
      "Flex",
    ])
    widgets.byMode.value = "self_service"
    widgets.byMode.onchange?.()
    expect(values(widgets)).toEqual(["2"])
    widgets.byMode.value = "cross_docking"
    widgets.byMode.onchange?.()
    expect(values(widgets)).toEqual(["—"])
    widgets.clearFilters.onclick?.()
    expect(modes(widgets)).toEqual([[], ["Flex"], ["Coleta"]])
  })

  it("aproveita o JSON da página de quantidade para o mesmo vendedor sem consultas extras", async () => {
    const limits = [0, 2, 3]
    const offers = ["MLB2", "MLB3"].map((itemId) => ({ itemId, price: 290, sellerId: "42" }))
    const control = await start("ok", limits, offers)
    const expected = await control.finish()
    const { widgets, finish } = await start("ok", limits, offers, undefined, (card, id, q) => {
      if (q !== 2) return card
      const data = {
        item_id: id,
        catalog_product_id: catalog.productId,
        price: 290,
        currency_id: "BRL",
        seller_id: id === "MLB2" ? "42" : "99",
        shipping: { logistic_type: "cross_docking" },
      }
      return (
        card + '<script type="application/json" id="offers">' + JSON.stringify(data) + "</script>"
      )
    })
    expect(await finish()).toEqual(expected)
    expect(modes(widgets)).toEqual([["Coleta"], []])
    expect(values(widgets)).toEqual(values(control.widgets))
  })
  it("mantém os sinais iniciais e a negativa de Flex da API e descarta modalidades adicionais conflitantes", async () => {
    const { widgets, finish } = await start(
      "ok",
      [8, 8, 100],
      [
        {
          itemId: "MLB1",
          sellerId: "75",
          price: 270,
          logistics: "cross_docking",
          flexActive: false,
        },
      ],
      undefined,
      (card, id, q) => {
        if (id === "MLB1" && q === 2) return withSeal(card, "Envios Flex")
        if (id === "MLB2" && q === 1) return withSeal(card, "Envios Full")
        if (q === 2) return withSeal(card, "Postagem em agência")
        if (q === 4) return withSeal(card, "Mercado Envios Coleta")
        return card
      },
    )
    await finish()
    expect(modes(widgets)).toEqual([["Coleta"], ["FULL"], []])
    expect(widgets.byMode.children.map((option) => option.textContent)).toEqual([
      "Logística",
      "Coleta",
      "FULL",
    ])
  })

  it.each(["preço", "vendedor", "loja", "vendedor da API"] as const)(
    "rejeita selo de página de quantidade com divergência de %s",
    async (field) => {
      const offers =
        field === "vendedor da API" ? [{ itemId: "MLB1", sellerId: "75", price: 270 }] : []
      const { widgets, finish } = await start("ok", [4, 100], offers, undefined, (card, id, q) => {
        if (id !== "MLB1") return card
        if (field === "vendedor" || (field === "vendedor da API" && q === 2))
          card = card.replace(
            "item_id=MLB1",
            "item_id=MLB1&amp;seller_id=" + (q === 2 ? "96" : "75"),
          )
        if (q !== 2) return card
        if (field === "preço") card = card.replace(">270<", ">271<")
        if (field === "loja") card = card.replace("/loja/loja-0", "/loja/outra")
        return withSeal(card, "Envios Flex")
      })
      await finish()
      expect(widgets.colMode.hidden).toBe(false)
      expect(widgets.modeCoverage.textContent).toBe("0 de 2")
      expect(widgets.byMode.children.map((option) => option.textContent)).not.toContain("Flex")
      expect(values(widgets)[1]).toBe("—")
    },
  )

  it.each(["destination", "variant"] as const)(
    "remove selos adicionais e ignora a página divergente após mudança de %s",
    async (scenario) => {
      const { widgets, finish } = await start(scenario, [4, 100], [], undefined, (card, id, q) => {
        if (id === "MLB1" && q === 2) return withSeal(card, "Envios Flex")
        if (id === "MLB2" && q === 4) return withSeal(card, "Envios Full")
        return card
      })
      expect(await finish()).toEqual([1, 2, 3, 4])
      expect(widgets.colMode.hidden).toBe(false)
      expect(widgets.modeCoverage.textContent).toBe("0 de 2")
      expect(widgets.byMode.children.map((option) => option.textContent)).toEqual(["Logística"])
      expect(values(widgets)).toEqual(["—", "—"])
    },
  )

  it("ignora o selo de uma oferta com entrega bloqueada e aproveita o da oferta válida na mesma página", async () => {
    const { widgets, finish } = await start(
      "mixed-delivery",
      [14, 100, 100],
      [],
      undefined,
      (card, id, q) => {
        if (q !== 16) return card
        return withSeal(card, id === "MLB2" ? "Envios Flex" : "Envios Full")
      },
    )
    await finish()
    expect(modes(widgets)).toEqual([[], ["Flex"], []])
    expect(values(widgets)).toEqual(["14", "—", "—"])
  })

  it("não replica o seletor nas ofertas sem limite individual após recusa de entrega na unidade 33", async () => {
    const { widgets, finish, text } = await start(
      "shipping-cutoff",
      [18, 100, 100, 11, 10, 14, 3, 2, 2, 2],
    )
    expect(widgets.colStock.setAttribute).toHaveBeenLastCalledWith("aria-busy", "true")
    await vi.advanceTimersByTimeAsync(9100)
    expect(values(widgets)).toEqual(["—", "—", "—", "—", "—", "—", "3", "2", "2", "2"])
    expect(widgets.colStock.setAttribute).toHaveBeenLastCalledWith("aria-busy", "true")
    const requests = await finish()
    expect(requests).toEqual(consecutive(100))
    expect(values(widgets)).toEqual(["18", "—", "—", "11", "10", "14", "3", "2", "2", "2"])
    expect(text("offerTime")).toContain("entrega limitada")
    expect(widgets.offerRows.children[1].children[2].children[0].title).toContain("neste destino")
    expect(widgets.colStock.setAttribute).toHaveBeenLastCalledWith("aria-busy", "false")
  })
  it("um botão desativado não prova ausência nem cancela os outros intervalos", async () => {
    const { widgets, finish, text } = await start("disabled-at-32", [18, 100, 100, 14, 3, 2])
    const requests = await finish()
    expect(requests).toEqual(consecutive(100))
    expect(values(widgets)[0]).toBe("18")
    expect(values(widgets)[1]).toBe("—")
    expect(values(widgets).slice(3)).toEqual(["14", "3", "2"])
    expect(text("offerTime")).not.toContain("preços")
  })
  it("uma compra recusada não é confundida com uma compra possível em outra linha do mesmo lote", async () => {
    const { widgets, finish } = await start("mixed-delivery", [14, 100, 100])
    await finish()
    expect(values(widgets)).toEqual(["14", "—", "—"])
  })
  it("mantém apenas o limite confirmado após preços diferentes em uma consulta posterior", async () => {
    const { widgets, finish, text } = await start("temporary-price", [18, 100, 100])
    await finish()
    expect(values(widgets)[0]).toBe("18")
    expect(values(widgets).slice(1)).toEqual(["—", "—"])
    expect(text("offerTime")).toContain("preços mudaram")
  })
  it("uma página parcial com três unidades não interrompe os demais anúncios", async () => {
    const { widgets, finish } = await start("limited-three", [2, 100])
    await finish()
    expect(values(widgets)).toEqual(["—", "—"])
  })
  it("explica no rodapé quando nenhum preço corresponde", async () => {
    const { widgets, finish, text } = await start("all-prices", [2, 100])
    expect(await finish()).toEqual(consecutive(100))
    expect(values(widgets)).toEqual(["—", "—"])
    expect(text("offerTime")).toContain("Ofertas ou preços mudaram")
  })

  it("encontra os limites em conjunto, sem selecionar quantidades e sem confundir anúncios", async () => {
    const { widgets, finish } = await start("ok", [18, 100, 100, 4, 14, 2, 2, 2])
    const requests = await finish()
    expect(widgets.stockToggle).toBeUndefined()
    expect(widgets.stockQty).toBeUndefined()
    expect(values(widgets)).toEqual(["18", "—", "—", "4", "14", "2", "2", "2"])
    expect(requests).toEqual(consecutive(100))
  })
  it("protege a quantidade da conta e distingue dois anúncios da mesma loja com o mesmo preço", async () => {
    const { widgets, finish } = await start(
      "ok",
      [4, 2, 100],
      [{ itemId: "MLB1", sellerId: "99", price: 270, stock: "23" }],
    )
    await finish()
    expect(values(widgets)).toEqual(["23", "2", "—"])
  })
  it.each(["403", "429", "wrong-quantity", "wrong-product"] as const)(
    "interrompe a consulta em %s sem inferir ausência",
    async (scenario) => {
      const { widgets, finish } = await start(scenario, [2, 100, 4])
      expect(await finish()).toHaveLength(2)
      expect(widgets.colStock.setAttribute).toHaveBeenLastCalledWith("aria-busy", "false")
      expect(values(widgets)).toEqual(["—", "—", "—"])
    },
  )
  it("fecha o painel durante a leitura, aborta a requisição e ignora a resposta atrasada", async () => {
    const { widgets, readPage, finish } = await start("delayed", [2, 100, 4])
    for (let i = 0; i < 100 && readPage.mock.calls.length < 2; i++)
      await vi.advanceTimersByTimeAsync(100)
    expect(readPage).toHaveBeenCalledTimes(2)
    widgets.closeOffers.onclick?.()
    expect(widgets.colStock.setAttribute).toHaveBeenLastCalledWith("aria-busy", "false")
    const [input, init] = readPage.mock.calls[1]
    expect((init?.signal ?? (input instanceof Request ? input.signal : undefined))?.aborted).toBe(
      true,
    )
    const closed = values(widgets)
    expect(await finish()).toHaveLength(2)
    expect(widgets.offers.open).toBe(false)
    expect(values(widgets)).toEqual(closed)
  })

  it.each(["partial", "incomplete"] as const)("ignora ausência em página %s", async (scenario) => {
    const { widgets, finish } = await start(scenario, [1, 100])
    await finish()
    expect(values(widgets)).toEqual(["—", "—"])
  })
  it.each(["variant", "destination"] as const)(
    "descarta os limites já observados ao mudar %s",
    async (scenario) => {
      const { widgets, finish } = await start(scenario, [4, 100])
      expect(await finish()).toEqual([1, 2, 3, 4])
      expect(values(widgets)).toEqual(["—", "—"])
    },
  )
  it("aceita atributos equivalentes em ordem diferente e não sobrepõe preço alterado", async () => {
    const ok = await start("stable", [18, 100])
    await ok.finish()
    expect(values(ok.widgets)).toEqual(["18", "—"])
    const changed = await start("price", [4, 100])
    await changed.finish()
    expect(values(changed.widgets)).toEqual(["—", "—"])
  })
  it("não transforma mínimo de dez em uma unidade se o vendedor sumir", async () => {
    const { widgets, finish } = await start("minimum", [1, 100])
    await finish()
    expect(values(widgets)).toEqual(["—", "—"])
  })
  it("um resultado vazio requer mensagem explícita para a quantidade", async () => {
    const ok = await start("empty", [4])
    await ok.finish()
    expect(values(ok.widgets)).toEqual(["4"])
    const hidden = await start("hidden", [4])
    await hidden.finish()
    expect(values(hidden.widgets)).toEqual(["—"])
  })
  it.each(["403", "429", "challenge"] as const)(
    "ao receber %s interrompe e não tenta outra leitura ao reabrir",
    async (scenario) => {
      const { widgets, readPage, sendMessage, finish, text } = await start(scenario, [2, 100])
      expect(await finish()).toHaveLength(2)
      widgets.closeOffers.onclick?.()
      sendMessage.mockResolvedValueOnce(catalog)
      await widgets.seeOffers.onclick?.()
      await vi.advanceTimersByTimeAsync(5000)
      expect(readPage).toHaveBeenCalledTimes(2)
      expect(text("offerTime")).toContain("Consulta pausada pelo Mercado Livre")
    },
  )
  it("mostra 51 para a Arno em 52 e continua a conferir as duas outras ofertas até 100", async () => {
    const { widgets, finish, text } = await start(
      "ok",
      [100, 100, 100],
      [],
      undefined,
      (row, id, q) => {
        const button = '<button class="ui-pdp-action--primary">'
        if (id === "MLB1")
          row = row.replace("/loja/loja-0", "/loja/arno").replace(">Loja<", ">Arno<")
        if ((id === "MLB1" && q >= 52) || (id === "MLB2" && q >= 68) || (id === "MLB3" && q >= 91))
          return row.replace(button, '<span role="alert">Estoque indisponível</span>' + button)
        if (q === 52 && id === "MLB2")
          return row.replace(
            button,
            "<span>No momento, não podemos enviar este produto para sua localização atual.</span>" +
              button,
          )
        if (q === 52 && id === "MLB3")
          return row.replace(button, '<button disabled class="ui-pdp-action--primary">')
        return row
      },
    )
    await vi.advanceTimersByTimeAsync(51 * 1250 + 50)
    expect(text("stockProgress")).toBe("Testando 53 un.")
    expect(values(widgets)).toEqual(["51", "—", "—"])
    expect(await finish()).toEqual(consecutive(100))
    expect(values(widgets)).toEqual(["51", "67", "90"])
    expect(text("offerTime")).toContain("1 a 100")
  })
  it("mantém a recusa de estoque e reavalia os bloqueios de entrega e de compra", async () => {
    const { widgets, finish } = await start("ok", [100, 100, 100], [], undefined, (row, id, q) => {
      if (id === "MLB2" && q === 51)
        return row.replace(
          '<button class="ui-pdp-action--primary">',
          '<span>No momento, não podemos enviar este produto para sua localização atual.</span><button disabled class="ui-pdp-action--primary">',
        )
      if (id === "MLB3" && q === 5)
        return row.replace(
          '<button class="ui-pdp-action--primary">',
          '<span role="alert">Estoque indisponível</span><button class="ui-pdp-action--primary">',
        )
      if (id === "MLB1" && q === 56)
        return row.replace(
          '<button class="ui-pdp-action--primary">',
          '<button class="ui-pdp-action--primary andes-button--disabled">',
        )
      return row
    })
    expect(await finish()).toEqual(consecutive(100))
    expect(values(widgets)).toEqual(["—", "—", "4"])
  })
  it("não atribui limite idêntico a todos ao receber apenas aviso global de lista vazia", async () => {
    const { widgets, finish } = await start("empty", [12, 12, 12])
    expect(await finish()).toEqual(consecutive(100))
    expect(values(widgets)).toEqual(["—", "—", "—"])
  })
  it("confere o Arno de 1 em 1 mesmo com +50 e só fecha 92 após a ausência explícita em 93", async () => {
    const { widgets, finish, readPage, text } = await start(
      "empty",
      [92],
      [],
      undefined,
      (card, _id, q) => {
        const arno = card.replace("/loja/loja-0", "/loja/arno").replace(">Loja<", ">Arno<")
        return q === 1
          ? arno.replace(
              '<div class="ui-pdp-s-table__row">',
              '<div class="ui-pdp-s-table__row"><span class="ui-pdp-s-available-quantity__title">+50 disponíveis</span>',
            )
          : arno
      },
    )
    await vi.advanceTimersByTimeAsync(1350)
    expect(readPage).toHaveBeenCalledTimes(2)
    expect(values(widgets)).toEqual(["—"])
    expect(text("offerTime")).toContain("3 un.")
    expect(text("stockProgress")).toBe("Testando 3 un.")
    await vi.advanceTimersByTimeAsync(90 * 1250)
    expect(readPage).toHaveBeenCalledTimes(92)
    expect(values(widgets)).toEqual(["—"])
    expect(text("stockProgress")).toBe("Testando 93 un.")
    expect(widgets.colStock.setAttribute).toHaveBeenLastCalledWith("aria-busy", "true")
    expect(await finish()).toEqual(consecutive(100))
    expect(text("stockProgress")).toBe("")
    expect(values(widgets)).toEqual(["92"])
    expect(widgets.offerRows.children[0].children[2].children[0].title).toContain(
      "Limite de compra",
    )
    expect(text("offerTime")).toContain("Limites de compra conferidos")
    expect(widgets.colStock.setAttribute).toHaveBeenLastCalledWith("aria-busy", "false")
  })
  it.each(Array.from({ length: 12 }, (_, i) => 1 + 9 * i))(
    "cobre todos os limites de 1 a 100 sem saltar nem repetir uma consulta, lote iniciado em %i",
    async (first) => {
      // Keep each initial page under the ten-card cutoff. One response checks all its sellers.
      const limits = consecutive(Math.min(9, 101 - first)).map((n) => first + n - 1)
      const { finish, widgets } = await start("empty", limits)
      expect(await finish()).toEqual(consecutive(100))
      expect(values(widgets)).toEqual(limits.map((n) => (n === 100 ? "—" : String(n))))
    },
    30000,
  )
})

// Real public catalog IDs. Shipping, costs and service access below are fixtures.
it.each([
  ["Arno Ultragliss Plus", "MLB68773047", 269.99],
  ["Moto G06", "MLB79484490", 776],
  ["Tapo C320WS", "MLB19693785", 329.99],
  ["Mondial VSP40C", "MLB27577458", 198],
] as const)(
  "separa o Flex no produto e mantém o cálculo ao abrir concorrentes em %s",
  async (title, productId, price) => {
    const route = new URL("https://www.mercadolivre.com.br/produto/p/" + productId)
    const { widgets, input, text, sendMessage } = calculator(
      title,
      price,
      () => ({ fee: 20, shippingEstimate: { source: "item", cost: 20 } }),
      undefined,
      route,
    )
    await vi.advanceTimersByTimeAsync(25)
    input("cost", "100,00")
    const value = text("profit")
    expect(value).toBe("R$ " + (price - 140).toFixed(2).replace(".", ","))
    const base = {
      itemId: "MLB1",
      sellerId: "14",
      nickname: "A",
      price,
      logistics: "xd_drop_off",
      productFlex: "available",
    }
    sendMessage.mockResolvedValueOnce({
      ok: true,
      organizationId: "org",
      productId,
      offers: [
        base,
        { ...base, itemId: "MLB2", price: price + 1, flexActive: true },
        { ...base, itemId: "MLB3", price: price + 2, flexActive: false },
        { ...base, itemId: "MLB4", price: price + 3, productFlex: "denied" },
      ],
    })
    await widgets.seeOffers.onclick?.()
    const badges = () =>
      widgets.offerRows.children.map((r) => r.children[4].children.map((el) => el.textContent))
    expect(badges()).toEqual([
      ["Agência", "Flex no produto"],
      ["Agência", "Flex"],
      ["Agência"],
      ["Agência"],
    ])
    widgets.byMode.value = "self_service"
    widgets.byMode.onchange?.()
    expect(badges()).toEqual([["Agência", "Flex"]])
    widgets.closeOffers.onclick?.()
    expect(text("profit")).toBe(value)
  },
)

it.each(["stock", "purchasing", "finance"])(
  "bloqueia o download direto para o perfil %s",
  async (role) => {
    access.role = role
    try {
      const result = await GET(
        new Request("https://branchcommercehub.com/api/branch-hunter/download"),
      )
      expect(result.status).toBe(403)
    } finally {
      access.role = "owner"
    }
  },
)
