import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { strFromU8, unzipSync } from "fflate"
import { JSDOM } from "jsdom"
import { beforeAll, expect, it, vi } from "vitest"

let archive: Record<string, Uint8Array>
const file = (name: string) => strFromU8(archive[name])

beforeAll(() => {
  const dir = mkdtempSync(path.join(tmpdir(), "branch-store-"))
  try {
    const dest = path.join(dir, "store.zip")
    execFileSync(process.execPath, ["scripts/pack-branch-hunter-store.mjs", dest])
    archive = unzipSync(readFileSync(dest))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it("empacota a edição pública sem o piloto ou scripts de demonstração nos anúncios", () => {
  const manifest = JSON.parse(file("manifest.json"))
  expect(manifest.manifest_version).toBe(3)
  expect(manifest.permissions).toEqual(["scripting"])
  expect(manifest.host_permissions).toEqual([
    "https://*.mercadolivre.com.br/*",
    "https://branchcommercehub.com/*",
  ])
  expect(archive["src/purchase-limits.js"]).toBeUndefined()
  expect(archive["branch-hunter/manifest.json"]).toBeUndefined()
  for (const group of manifest.content_scripts) {
    for (const asset of group.js) {
      expect(asset).toMatch(/^src\//)
      expect(archive[asset]).toBeDefined()
    }
  }
  for (const n of [16, 32, 48, 128]) {
    const png = Buffer.from(archive[manifest.icons[n]])
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([n, n])
  }
  expect(file(manifest.action.default_popup)).toContain("../demo/index.html")
})

it("inclui os estilos e os módulos de preferências e do popup no ZIP da loja", () => {
  const { action } = JSON.parse(file("manifest.json"))
  const url = new URL(action.default_popup, "chrome-extension://branch/")
  const { window } = new JSDOM(file(action.default_popup), { url: url.href })
  try {
    const { document } = window
    const css = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')
    const script = document.querySelector<HTMLScriptElement>('script[type="module"]')
    expect(css?.href).toBe("chrome-extension://branch/popup/popup.css")
    expect(script?.src).toBe("chrome-extension://branch/popup/popup.js")
    for (const asset of ["popup/popup.css", "popup/popup.js", "src/preferences.js"]) {
      expect(archive[asset]?.length).toBeGreaterThan(0)
    }
  } finally {
    window.close()
  }
})

function demo(page: string) {
  const dom = new JSDOM(file("demo/" + page.split("?")[0]), {
    url: "chrome-extension://branch/demo/" + page,
    runScripts: "outside-only",
  })
  const { window } = dom
  const sendMessage = vi.fn()
  const fetch = vi.fn()
  Object.assign(window, {
    chrome: {
      runtime: {
        getManifest: () => JSON.parse(file("manifest.json")),
        onMessage: { addListener: vi.fn() },
        sendMessage,
      },
    },
    fetch,
  })
  const roots: ShadowRoot[] = []
  const attach = window.Element.prototype.attachShadow
  window.Element.prototype.attachShadow = function (options) {
    const root = attach.call(this, options)
    roots.push(root)
    return root
  }
  for (const el of window.document.scripts) {
    const script = new URL(el.src).pathname.slice(1)
    window.eval(file(script))
  }
  return {
    window,
    roots,
    stop: () => {
      window.close()
      expect(sendMessage).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    },
  }
}

it("simula o lucro localmente e não oferece concorrentes no exemplo tradicional", async () => {
  for (const model of [0, 1, 2, 3]) {
    const { roots, stop } = demo("index.html?modelo=" + model)
    try {
      const root = roots[0]
      const button = root.querySelector<HTMLButtonElement>("#seeOffers")!
      expect(button.hidden).toBe(model === 1 || model === 2)
      if (model === 0) {
        await vi.waitFor(() =>
          expect(root.getElementById("profit")?.textContent).toContain("66,01"),
        )
        root.querySelector<HTMLButtonElement>("#gold_pro")!.click()
        expect(root.getElementById("profit")?.textContent).toContain("53,52")
      }
    } finally {
      stop()
    }
  }
})
it("classifica os quatro exemplos de busca sem acessar o Mercado Livre", () => {
  const { roots, stop } = demo("busca.html")
  try {
    const count = (kind: string) =>
      roots.filter((root) => root.querySelector('[data-kind="' + kind + '"]')).length
    expect(count("catalog")).toBe(2)
    expect(count("traditional")).toBe(2)
  } finally {
    stop()
  }
})
