// Both download channels ship the same runtime. Type declarations and other
// development files in the source directory must stay out of the extension.
/** @param {typeof import("../../extensions/branch-hunter/manifest.json")} source */
export function extensionPackage(source, includePilot = false) {
  const manifest = {
    ...source,
    content_scripts: source.content_scripts.map((group) => ({
      ...group,
      js: group.js.filter((file) => includePilot || file !== "src/purchase-limits.js"),
    })),
  }
  const paths = new Set([
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    manifest.action.default_popup,
    "popup/popup.js",
    "popup/popup.css",
    "src/preferences.js",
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
      (!includePilot && path.includes("purchase-limits"))
    )
      throw Error("Arquivo inesperado: " + path)
  }
  return { manifest, paths }
}
