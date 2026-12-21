const productionOrigin = "https://branchcommercehub.com"
const originFiles = ["manifest.json", "src/background.js", "popup/popup.html"] as const

type DeploymentEnvironment = {
  VERCEL_ENV?: string
  VERCEL_URL?: string
  VERCEL_BRANCH_URL?: string
}

function previewOrigin(host: string | undefined): string | null {
  if (!host || !/^[a-z0-9][a-z0-9.-]*\.vercel\.app$/i.test(host)) return null
  return new URL(`https://${host}`).origin
}

export function extensionOrigin(env: DeploymentEnvironment, requestUrl: string): string {
  if (env.VERCEL_ENV === "production") return productionOrigin
  if (env.VERCEL_ENV !== "preview") throw new Error("Ambiente de extensão não configurado.")
  const origins = [previewOrigin(env.VERCEL_URL), previewOrigin(env.VERCEL_BRANCH_URL)].filter(
    (origin): origin is string => !!origin,
  )
  const requestOrigin = new URL(requestUrl).origin
  if (origins.includes(requestOrigin)) return requestOrigin
  if (origins[0]) return origins[0]
  throw new Error("Domínio de preview não configurado.")
}

export function bindExtensionOrigin(files: Record<string, Uint8Array>, origin: string) {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  for (const file of originFiles) {
    const key = `branch-hunter/${file}`
    if (!files[key]) throw new Error(`Arquivo de extensão ausente: ${file}`)
    const content = decoder.decode(files[key])
    if (!content.includes(productionOrigin)) throw new Error(`Origem de extensão ausente: ${file}`)
    files[key] = encoder.encode(content.replaceAll(productionOrigin, origin))
  }
}
