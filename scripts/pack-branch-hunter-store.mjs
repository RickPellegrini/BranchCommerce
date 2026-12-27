// Chrome Web Store requires manifest.json at the ZIP root. Never include the private pilot.
import { readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { zipSync } from "fflate"

const root = new URL("../extensions/branch-hunter/", import.meta.url)
const manifest = JSON.parse(await readFile(new URL("manifest.json", root), "utf8"))
for (const group of manifest.content_scripts) {
  group.js = group.js.filter((entry) => entry !== "src/purchase-limits.js")
}
const files = {
  "manifest.json": Buffer.from(JSON.stringify(manifest, null, 2) + "\n"),
}
const paths = new Set([
  ...Object.values(manifest.icons),
  ...Object.values(manifest.action.default_icon),
  manifest.action.default_popup,
  "popup/popup.js",
  manifest.background.service_worker,
  "src/app-bridge.js",
  "src/catalog-history.js",
  ...manifest.content_scripts.flatMap((group) => group.js),
  "demo/index.html",
  "demo/busca.html",
  "demo/demo.css",
  "demo/demo.js",
  "demo/fones.webp",
])
for (const path of paths) {
  if (
    !/^(icons|popup|src|demo)\/[\w./-]+$/.test(path) ||
    path.includes("..") ||
    path.includes("purchase-limits")
  )
    throw Error("Arquivo inesperado: " + path)
  files[path] = await readFile(new URL(path, root))
}
for (const name of ["demo/index.html", "demo/busca.html", manifest.action.default_popup]) {
  for (const [, ref] of files[name].toString("utf8").matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (ref.startsWith("https:")) continue
    const local = new URL(ref, new URL(name, root))
    const path = fileURLToPath(local).slice(fileURLToPath(root).length)
    if (!Object.hasOwn(files, path)) throw Error("Referência ausente: " + ref)
  }
}
const out = process.argv[2] || "Branch-Hunter-" + manifest.version + "-Chrome-Web-Store.zip"
await writeFile(out, zipSync(files, { level: 9 }))
console.log(out, Object.keys(files).length, "arquivos")
