// Chrome Web Store requires manifest.json at the ZIP root. Never include the private pilot.
import { readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { zipSync } from "fflate"
import { extensionPackage } from "../lib/branch-hunter/package-files.mjs"

const root = new URL("../extensions/branch-hunter/", import.meta.url)
const { manifest, paths } = extensionPackage(
  JSON.parse(await readFile(new URL("manifest.json", root), "utf8")),
)
const files = {
  "manifest.json": Buffer.from(JSON.stringify(manifest, null, 2) + "\n"),
}
for (const path of paths) {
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
