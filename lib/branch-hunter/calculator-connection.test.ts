import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { JSDOM } from "jsdom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import manifest from "@/extensions/branch-hunter/manifest.json"

const origin = "https://branchcommercehub.com"
const sender = { id: "hunter", url: "https://www.mercadolivre.com.br/p/MLB123", frameId: 0 }
const company = { organizationId: "org-A" }
const item = { type: "BRANCH_ITEM", params: { item_id: "MLB456", title: "Ferro Arno" } }
const quote = {
  type: "BRANCH_V2_QUOTE",
  params: { ...company, item_id: "MLB456", price: "410", listing_type_id: "gold_special" },
}
const ok = (data: object) => Response.json({ ok: true, data })
const fetchApp = vi.fn()
const tabs = vi.fn()
const execute = vi.fn()
const register = vi.fn()
const readPreferences = vi.hoisted(() => vi.fn())
vi.mock(import("@/extensions/branch-hunter/src/preferences.js"), async (importOriginal) => ({
  ...(await importOriginal()),
  readPreferences,
}))

async function request(message: object) {
  return new Promise((resolve, reject) => {
    if (!register.mock.calls[0][0](message, sender, resolve)) reject(new Error("Request ignored"))
  })
}

describe("Conexão da calculadora com a aba da empresa", () => {
  beforeEach(async () => {
    vi.resetModules()
    vi.resetAllMocks()
    tabs.mockResolvedValue([{ id: 12, url: origin + "/dashboard" }])
    // Like Chrome, execute a serialized function in a separate context. There
    // is deliberately no content script, listener or tabs.sendMessage here.
    execute.mockImplementation(async ({ func, args }) => [
      {
        result: await runInNewContext("(" + func.toString() + ")(...args)", {
          args,
          location: { origin },
          fetch: fetchApp,
          URLSearchParams,
          AbortSignal,
        }),
      },
    ])
    vi.stubGlobal("chrome", {
      runtime: { id: sender.id, onMessage: { addListener: register } },
      tabs: { query: tabs },
      scripting: { executeScript: execute },
    })
    await import("@/extensions/branch-hunter/src/background.js")
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each([true, false, undefined])(
    "autoriza a extensão com o acesso retornado pela empresa (%s)",
    async (hunter) => {
      fetchApp.mockResolvedValueOnce(ok({ ...company, access: { hunter } }))
      const result = await request({ type: "BRANCH_ACCESS", params: {} })
      expect(result).toMatchObject({ ok: hunter === true })
      if (hunter) expect(result).toEqual({ ok: true, ...company })
      expect(readPreferences).not.toHaveBeenCalled()
      expect(fetchApp).toHaveBeenCalledTimes(1)
      expect(fetchApp.mock.calls[0][0]).toBe("/api/workspace/context")
    },
  )

  it.each([null, { taxRate: 4, packaging: 0.5, listing: "gold_special" }])(
    "consulta só as preferências do perfil autorizado pela Branch (%#)",
    async (preferences) => {
      const hunterProfile = "af23".repeat(16)
      fetchApp.mockResolvedValueOnce(
        ok({ ...company, access: { hunter: true }, hunterProfile, defaults: { taxRate: 7 } }),
      )
      readPreferences.mockResolvedValueOnce(preferences)
      const result = await request({
        type: "BRANCH_ACCESS",
        params: { hunterProfile: "0".repeat(64), preferences: { taxRate: 99 } },
      })
      expect(readPreferences).toHaveBeenCalledExactlyOnceWith(hunterProfile)
      expect(result).toEqual({ ok: true, ...company, hunterProfile, preferences })
      expect(fetchApp.mock.calls[0][0]).toBe("/api/workspace/context")
    },
  )

  it.each([
    { hunter: false, hunterProfile: "a".repeat(64) },
    { hunter: true, hunterProfile: "a".repeat(63) },
    { hunter: true, hunterProfile: "z".repeat(64) },
  ])(
    "não lê preferências sem autorização ou perfil válido (%#)",
    async ({ hunter, hunterProfile }) => {
      fetchApp.mockResolvedValueOnce(ok({ ...company, access: { hunter }, hunterProfile }))
      const result = await request({ type: "BRANCH_ACCESS", params: {} })
      expect(readPreferences).not.toHaveBeenCalled()
      expect(result).not.toHaveProperty("preferences")
      if (!hunter) expect(result).toMatchObject({ ok: false })
    },
  )

  it("bloqueia o acesso em caso de falha ao ler preferências locais", async () => {
    const hunterProfile = "b".repeat(64)
    fetchApp.mockResolvedValueOnce(ok({ ...company, access: { hunter: true }, hunterProfile }))
    readPreferences.mockRejectedValueOnce(new Error("storage"))
    const result = await request({ type: "BRANCH_ACCESS", params: {} })
    expect(readPreferences).toHaveBeenCalledExactlyOnceWith(hunterProfile)
    expect(result).toMatchObject({ ok: false })
    expect(result).not.toHaveProperty("preferences")
  })

  it("interrompe a identificação de produto quando há troca de empresa", async () => {
    fetchApp.mockResolvedValueOnce(ok({ organizationId: "other" }))
    expect(await request({ ...item, params: { ...item.params, ...company } })).toMatchObject({
      ok: false,
    })
    expect(fetchApp).toHaveBeenCalledTimes(1)
  })
  it.each([0, 20])(
    "abre a página %i do catálogo em uma chamada quando a empresa é conhecida",
    async (offset) => {
      fetchApp.mockResolvedValueOnce(
        ok({ ...company, company: "Loja A", offers: [], productId: "MLB123" }),
      )
      const params = {
        ...company,
        product_id: "MLB123",
        offset,
        price: "999",
        category_id: "MLB111",
        title: "ignore",
      }
      await expect(request({ type: "BRANCH_CATALOG", params })).resolves.toMatchObject({
        ok: true,
        offers: [],
        company: "Loja A",
      })
      expect(fetchApp).toHaveBeenCalledTimes(1)
      expect(fetchApp.mock.calls[0][0]).toBe(
        "/api/ml/catalog-offers?organizationId=org-A&product_id=MLB123&offset=" + offset,
      )
      expect(fetchApp.mock.calls[0][1]).toMatchObject({
        credentials: "same-origin",
        mode: "same-origin",
        cache: "no-store",
      })
      fetchApp.mockResolvedValueOnce(ok({ organizationId: "other" }))
      await expect(request({ type: "BRANCH_CATALOG", params })).resolves.toMatchObject({
        ok: false,
        error: expect.stringContaining("Empresa alterada"),
      })
      expect(fetchApp).toHaveBeenCalledTimes(2)
    },
  )
  it("descobre a empresa se o usuário abriu o catálogo antes da calculadora carregar", async () => {
    fetchApp
      .mockResolvedValueOnce(ok({ ...company, name: "Loja A" }))
      .mockResolvedValueOnce(ok({ ...company, offers: [], productId: "MLB123" }))
    await expect(
      request({ type: "BRANCH_CATALOG", params: { product_id: "MLB123" } }),
    ).resolves.toMatchObject({ ok: true, company: "Loja A" })
    expect(fetchApp.mock.calls.map(([path]) => path)).toEqual([
      "/api/workspace/context",
      "/api/ml/catalog-offers?organizationId=org-A&product_id=MLB123",
    ])
  })
  it.each([401, 403])(
    "interrompe o catálogo sem refazer a consulta quando a sessão muda (%i)",
    async (status) => {
      fetchApp.mockResolvedValueOnce(
        Response.json({ ok: false, error: "Empresa alterada. Recarregue o anúncio." }, { status }),
      )
      await expect(
        request({ type: "BRANCH_CATALOG", params: { ...company, product_id: "MLB123" } }),
      ).resolves.toMatchObject({
        ok: false,
        error: expect.stringContaining(
          status === 401 ? "Entre na BranchCommerce" : "Empresa alterada",
        ),
      })
      expect(fetchApp).toHaveBeenCalledTimes(1)
    },
  )
  it("filtra o parâmetro legado de Flex e os campos do vendedor antes de consultar a empresa", async () => {
    fetchApp.mockResolvedValueOnce(ok({ ...company, offers: [], productId: "MLB123" }))
    await expect(
      request({
        type: "BRANCH_CATALOG",
        params: {
          ...company,
          product_id: "MLB123",
          candidate_ids: "MLB12",
          check_flex: "1",
          seller_id: "42",
        },
      }),
    ).resolves.toMatchObject({ offers: [] })
    expect(fetchApp).toHaveBeenCalledTimes(1)
    expect(fetchApp.mock.calls[0][0]).toBe(
      "/api/ml/catalog-offers?organizationId=org-A&product_id=MLB123&candidate_ids=MLB12",
    )
  })
  it("consulta o anúncio sem depender de um receptor instalado na aba já aberta", async () => {
    expect(manifest.permissions).toContain("scripting")
    expect(manifest.background.type).toBe("module")
    fetchApp
      .mockResolvedValueOnce(ok(company))
      .mockResolvedValueOnce(ok({ ...company, itemId: "MLB456", category: "MLB789" }))
    await expect(request(item)).resolves.toMatchObject({ ok: true, itemId: "MLB456" })
    expect(tabs).toHaveBeenCalledWith({ url: [origin + "/*"] })
    expect(execute.mock.calls[0][0]).toMatchObject({
      target: { tabId: 12, frameIds: [0] },
      world: "ISOLATED",
    })
    expect(fetchApp.mock.calls[1][0]).toBe(
      "/api/ml/calculator-item?organizationId=org-A&item_id=MLB456&title=Ferro+Arno",
    )
  })

  it("envia só o título se a página não identificar a oferta", async () => {
    fetchApp
      .mockResolvedValueOnce(ok(company))
      .mockResolvedValueOnce(
        ok({ ...company, itemId: null, category: "MLB789", categorySource: "suggestion" }),
      )
    await expect(
      request({ type: item.type, params: { title: "Ferro Arno", id: "MLB123", catalog: "true" } }),
    ).resolves.toMatchObject({ ok: true, itemId: null, categorySource: "suggestion" })
    expect(fetchApp.mock.calls[1][0]).toBe(
      "/api/ml/calculator-item?organizationId=org-A&title=Ferro+Arno",
    )
  })

  it.each([
    ["gold_special", 45.1],
    ["gold_pro", 65.6],
  ] as const)("devolve a tarifa total de %s", async (listing, saleFee) => {
    fetchApp
      .mockResolvedValueOnce(ok(company))
      .mockResolvedValueOnce(ok({ ...company, saleFee, shippingCost: 0 }))
    const params = { ...quote.params, listing_type_id: listing, extra: "ignored" }
    await expect(request({ ...quote, params })).resolves.toMatchObject({
      ok: true,
      fee: saleFee,
      shippingCost: 0,
    })
    const [url, options] = fetchApp.mock.calls[1]
    expect(options).toMatchObject({ credentials: "same-origin", mode: "same-origin" })
    expect(url).toContain("/api/ml/quote?")
    expect(url).toContain("listing_type_id=" + listing)
    expect(url).not.toContain("extra")
  })

  it("interrompe a cotação se a empresa mudou", async () => {
    fetchApp.mockResolvedValueOnce(ok({ organizationId: "org-B" }))
    await expect(request(quote)).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("Empresa alterada"),
    })
    expect(fetchApp).toHaveBeenCalledTimes(1)
  })

  it("recusa o resultado se a empresa da resposta estiver incorreta", async () => {
    fetchApp
      .mockResolvedValueOnce(ok(company))
      .mockResolvedValueOnce(ok({ organizationId: "org-B", saleFee: 1 }))
    await expect(request(quote)).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("Empresa alterada"),
    })
  })

  it("confere a origem após a navegação antes de consultar a sessão", async () => {
    const { queryBranch } = await import("@/extensions/branch-hunter/src/app-bridge.js")
    vi.stubGlobal("location", { origin: "https://www.mercadolivre.com.br" })
    vi.stubGlobal("fetch", fetchApp)
    await expect(queryBranch(origin, item.type, item.params)).resolves.toMatchObject({ ok: false })
    expect(fetchApp).not.toHaveBeenCalled()
  })

  it("não escolhe uma empresa quando há zero ou várias abas", async () => {
    tabs.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: 12, url: origin + "/dashboard" },
      { id: 14, url: origin + "/financeiro" },
    ])
    await expect(request(item)).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("Abra a BranchCommerce"),
    })
    await expect(request(item)).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("uma aba"),
    })
    expect(execute).not.toHaveBeenCalled()
  })

  it("não envia dados para abas sem origem visível ou para outro site", async () => {
    tabs.mockResolvedValueOnce([{ id: 12 }, { id: 13, url: sender.url }])
    await expect(request(item)).resolves.toMatchObject({ ok: false })
    expect(execute).not.toHaveBeenCalled()
  })

  it("rejeita outros remetentes, domínios e subquadros", () => {
    const onMessage = register.mock.calls[0][0]
    for (const change of [
      { id: "other" },
      { frameId: 2 },
      { url: "https://falsomercadolivre.com.br/p/MLB123" },
    ]) {
      expect(onMessage(item, { ...sender, ...change }, vi.fn())).toBe(false)
    }
    expect(tabs).not.toHaveBeenCalled()
  })

  it("explica quando é preciso entrar na conta ou retomar a aba", async () => {
    fetchApp.mockResolvedValueOnce(new Response(null, { status: 401 }))
    await expect(request(item)).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("Entre na BranchCommerce"),
    })
    execute.mockRejectedValueOnce(
      new Error("Could not establish connection. Receiving end does not exist."),
    )
    await expect(request(item)).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("Confira se a aba"),
    })
  })
})

describe("Leitura da oferta aberta na calculadora", () => {
  const source = readFileSync("extensions/branch-hunter/src/ml-page-utils.js", "utf8")
  const path = "/ferro-arno/p/MLB68773047"
  const title = "Ferro Arno"
  function page(link: string) {
    const { document, location } = new JSDOM(
      '<h1 class="ui-pdp-title">Ferro Arno</h1><aside><a href="/MLB-9999999999-outro">Outro vendedor</a></aside>',
      { url: "https://www.mercadolivre.com.br" + link },
    ).window
    const readOffer = runInNewContext(source + "\nBranchHunterPageUtils.readOffer", {
      URL,
      URLSearchParams,
      location,
      document,
    })
    return { document, readOffer }
  }

  it.each([
    ["/MLB-1234567890-ferro-arno", "MLB1234567890"],
    [path + "?pdp_filters=item_id%3AMLB1234567890", "MLB1234567890"],
    [path + "#origin=share&wid=MLB1234567890", "MLB1234567890"],
    [path + "?wid=MLB68773047", undefined],
    [path + "?wid=MLB1234567890&item_id=MLB5555555555", undefined],
  ])("distingue oferta de produto em %s", (link, item_id) => {
    expect(page(link).readOffer()).toEqual({
      item_id,
      category_id: undefined,
      title,
      ...(link.includes("/p/MLB68773047") ? { product_id: "MLB68773047" } : {}),
    })
  })

  it("relê a oferta quando o anúncio aparece depois do título e ignora recomendações", () => {
    const { document, readOffer } = page(path)
    expect(readOffer().item_id).toBeUndefined()
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div class="ui-pdp-actions__item">Anúncio #1234567890</div>',
    )
    expect(readOffer().item_id).toBe("MLB1234567890")
    document.head.insertAdjacentHTML("beforeend", '<meta name="category_id" content="MLB789">')
    document.body.insertAdjacentHTML(
      "beforeend",
      '<form action="/checkout"><input name="item_id" value="MLB456"></form>',
    )
    expect(readOffer()).toEqual({
      item_id: "MLB456",
      category_id: "MLB789",
      title,
      product_id: "MLB68773047",
    })
  })
})

it("bloqueia o Hunter ao perder sessão e encerra o monitor ao trocar de página", async () => {
  const notify = vi.fn()
  const sendMessage = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, organizationId: "A" })
    .mockResolvedValueOnce({ ok: true, organizationId: "B" })
    .mockRejectedValueOnce(new Error("offline"))
  const world = {
    chrome: { runtime: { sendMessage } },
    document: new EventTarget(),
    ...{ addEventListener: vi.fn(), removeEventListener: vi.fn() },
  }
  const watch = runInNewContext(
    readFileSync("extensions/branch-hunter/src/access.js", "utf8") + "\nwatchBranchAccess",
    world,
  )
  const stop = watch(notify)
  await new Promise((resolve) => setTimeout(resolve, 0))
  for (let i = 0; i < 2; i++) {
    world.document.dispatchEvent(new Event("visibilitychange"))
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  stop()
  world.document.dispatchEvent(new Event("visibilitychange"))
  expect(notify.mock.calls).toEqual([["A"], ["B"], [null]])
  expect(sendMessage).toHaveBeenCalledTimes(3)
})
