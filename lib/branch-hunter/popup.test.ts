import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { JSDOM } from "jsdom"
import { afterEach, expect, it, vi } from "vitest"
import * as preferences from "@/extensions/branch-hunter/src/preferences.js"
import manifest from "@/extensions/branch-hunter/manifest.json"

const root = "extensions/branch-hunter/"
const source = (file: string) => readFileSync(root + file, "utf8")
const origin = "https://branchcommercehub.com"
const app = { id: 7, url: origin + "/dashboard", windowId: 3 }
const product = { id: 8, url: "https://www.mercadolivre.com.br/p/MLB68773047" }
const profile = {
  name: "Empresa A",
  organizationId: "org",
  role: "owner",
  access: { hunter: true, gestao: true },
  hunterProfile: "a".repeat(64),
  defaults: { taxRate: 4, packaging: 0.5, flexCost: 12.9 },
}
let dom: JSDOM
afterEach(() => dom.window.close())

async function popup({ tabs = [app], data = profile, status = 200, page = product.url } = {}) {
  dom = new JSDOM(source("popup/popup.html"), {
    url: "chrome-extension://hunter/popup/popup.html",
    runScripts: "outside-only",
  })
  const { window } = dom
  const get = (id: string) => window.document.getElementById(id) as HTMLInputElement
  const fetch = vi.fn(async () => Response.json({ ok: status === 200, data }, { status }))
  const save = vi.fn(async () => {})
  const read = vi.fn(async () => null)
  const chromeTabs = {
    query: vi.fn(async (query: { active?: boolean }) =>
      query.active ? [{ ...product, url: page }] : tabs,
    ),
    create: vi.fn(),
    update: vi.fn(),
    sendMessage: vi.fn(async () => ({ ok: true })),
  }
  const executeScript = vi.fn(async ({ func, args }) => [
    {
      result: await runInNewContext("(" + func.toString() + ")(...args)", {
        args,
        location: { origin },
        fetch,
        AbortSignal,
      }),
    },
  ])
  Object.assign(window, {
    chrome: {
      runtime: { getManifest: () => manifest },
      tabs: chromeTabs,
      scripting: { executeScript },
      windows: { update: vi.fn() },
    },
    prefs: { ...preferences, savePreferences: save, readPreferences: read },
  })
  window.eval(source("src/ml-page-utils.js"))
  const script = source("popup/popup.js").replace(
    /^import ([\s\S]*?) from "\.\.\/src\/preferences\.js"/,
    "const $1 = window.prefs;",
  )
  window.eval("(()=>{" + script + "})()")
  await vi.waitFor(() => expect(get("refresh").disabled).toBe(false))
  return { get, fetch, read, save, chromeTabs, executeScript }
}

it("abre o login oficial sem enviar dados do anúncio ou abrir uma segunda aba", async () => {
  const { get, chromeTabs, read, executeScript } = await popup({ tabs: [] })
  expect(get("version").textContent).toBe("v" + manifest.version)
  expect(get("actionText").textContent).toBe("Entrar na Branch")
  expect(get("summary").hidden).toBe(true)
  expect(read).not.toHaveBeenCalled()
  expect(executeScript).not.toHaveBeenCalled()
  get("open").click()
  await vi.waitFor(() =>
    expect(chromeTabs.create).toHaveBeenCalledWith({ url: origin + "/branch-hunter" }),
  )
})

it("reutiliza a aba da autenticação sem interromper o login", async () => {
  const { get, chromeTabs, read } = await popup({
    tabs: [{ ...app, url: origin + "/sign-in" }],
    status: 401,
  })
  get("open").click()
  await vi.waitFor(() => expect(chromeTabs.update).toHaveBeenCalledWith(app.id, { active: true }))
  expect(chromeTabs.create).not.toHaveBeenCalled()
  expect(read).not.toHaveBeenCalled()
})

it.each([[app, { ...app, id: 9 }], [{ ...app, discarded: true }]])(
  "evita consultar uma sessão ambígua ou suspensa %#",
  async (...tabs) => {
    const { get, executeScript, read } = await popup({ tabs })
    expect(get("summary").hidden).toBe(true)
    expect(executeScript).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
  },
)

it("não mostra preferências nem custos com o plano bloqueado", async () => {
  const { get, read } = await popup({
    data: { ...profile, access: { hunter: false, gestao: true } },
  })
  expect(get("actionText").textContent).toBe("Ver assinatura")
  expect(get("summary").hidden).toBe(true)
  expect(get("costs").hidden).toBe(true)
  expect(read).not.toHaveBeenCalled()
})

it("a revisão antecipa os custos da empresa e só salva localmente após confirmação", async () => {
  const { get, save, read, fetch, chromeTabs } = await popup()
  expect(fetch).toHaveBeenCalledWith(
    "/api/workspace/context?hunter=popup",
    expect.objectContaining({ mode: "same-origin", credentials: "same-origin", cache: "no-store" }),
  )
  expect(read).toHaveBeenCalledWith(profile.hunterProfile)
  expect(get("review").hidden).toBe(false)
  expect(get("actionText").textContent).toBe("Abrir calculadora")
  get("review").click()
  expect(get("taxInput").value).toBe("4")
  expect(get("packInput").value).toBe("0,50")
  expect(save).not.toHaveBeenCalled()
  get("taxInput").value = "100,01"
  get("save").click()
  expect(get("status").textContent).toContain("imposto")
  expect(save).not.toHaveBeenCalled()
  get("taxInput").value = "4.25"
  get("listingInput").value = "gold_pro"
  get("save").click()
  await vi.waitFor(() =>
    expect(chromeTabs.sendMessage).toHaveBeenCalledWith(
      product.id,
      { type: "BRANCH_PREFERENCES_CHANGED" },
      { frameId: 0 },
    ),
  )
  expect(save).toHaveBeenCalledWith(profile.hunterProfile, {
    taxRate: 4.25,
    packaging: 0.5,
    listing: "gold_pro",
  })
  expect(get("listingValue").textContent).toBe("Premium")
  expect(get("review").hidden).toBe(true)
  get("edit").click()
  get("reset").click()
  await vi.waitFor(() => expect(save).toHaveBeenLastCalledWith(profile.hunterProfile, null))
  expect(get("taxValue").textContent).toBe("0%")
})

it("bloqueia a gravação se o usuário ou a empresa mudar durante a edição", async () => {
  const data = { ...profile }
  const { get, save, read } = await popup({ data, page: "https://www.mercadolivre.com.br/" })
  expect(get("actionText").textContent).toBe("Abrir Mercado Livre")
  get("edit").click()
  get("copy").click()
  data.hunterProfile = "b".repeat(64)
  get("save").click()
  await vi.waitFor(() => expect(get("status").textContent).toContain("Nenhum padrão"))
  expect(read).toHaveBeenLastCalledWith(data.hunterProfile)
  expect(save).not.toHaveBeenCalled()
})

it("rejeita valores não monetários e perfis inválidos antes de gravar", async () => {
  for (const taxRate of [Infinity, NaN, 101, -1, 2.444])
    await expect(
      preferences.savePreferences(profile.hunterProfile, { ...preferences.initial, taxRate }),
    ).rejects.toThrow("Confira")
  await expect(
    preferences.savePreferences(profile.hunterProfile, {
      ...preferences.initial,
      listing: "outro",
    }),
  ).rejects.toThrow("Confira")
  await expect(preferences.readPreferences("")).rejects.toThrow("Perfil inválido")
})
