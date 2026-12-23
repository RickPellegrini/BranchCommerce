import { runInNewContext } from "node:vm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import manifest from "@/extensions/branch-hunter/manifest.json"

const origin = "https://branchcommercehub.com"
const sender = { id: "hunter", url: "https://www.mercadolivre.com.br/p/MLB123", frameId: 0 }
const company = { organizationId: "org-A" }
const item = { type: "BRANCH_ITEM", params: { id: "MLB123", catalog: true } }
const quote = {
  type: "BRANCH_V2_QUOTE",
  params: { ...company, item_id: "MLB456", price: "410", listing_type_id: "gold_special" },
}
const ok = (data: object) => Response.json({ ok: true, data })
const fetchApp = vi.fn()
const tabs = vi.fn()
const execute = vi.fn()
const register = vi.fn()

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
      "/api/ml/calculator-item?organizationId=org-A&id=MLB123&catalog=true",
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
