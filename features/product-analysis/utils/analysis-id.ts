export type MercadoLivreAnalysisIdKind = "item" | "catalog_product" | "user_product"

const ANALYSIS_ID_PATTERN = /\b(MLBU-?\d+|MLB-P-?\d+|MLB-?\d+)\b/i
const ANALYSIS_ID_GLOBAL_PATTERN = /\b(MLBU-?\d+|MLB-P-?\d+|MLB-?\d+)\b/gi
const ITEM_PARAM_KEYS = ["wid", "item_id", "itemId", "item"] as const
const CATALOG_PARAM_KEYS = ["catalog_product_id", "catalogProductId"] as const
const USER_PRODUCT_PARAM_KEYS = ["user_product_id", "userProductId"] as const

export function normalizeMercadoLivreAnalysisId(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const userProduct = trimmed.match(/^MLBU-?(\d+)$/i)
  if (userProduct) return `MLBU${userProduct[1]}`

  const catalogProduct = trimmed.match(/^MLB-P-?(\d+)$/i)
  if (catalogProduct) return `MLB-P-${catalogProduct[1]}`

  const item = trimmed.match(/^MLB-?(\d+)$/i)
  if (item) return `MLB${item[1]}`

  return null
}

export function classifyMercadoLivreAnalysisId(id: string): MercadoLivreAnalysisIdKind | null {
  const normalized = normalizeMercadoLivreAnalysisId(id)
  if (!normalized) return null
  if (normalized.startsWith("MLBU")) return "user_product"
  if (normalized.startsWith("MLB-P-")) return "catalog_product"
  return "item"
}

function inputCandidates(input: string) {
  const sanitized = input.trim().replace(/\\&/g, "&").replace(/\\#/g, "#")
  const candidates = [sanitized]
  try {
    candidates.push(decodeURIComponent(sanitized))
  } catch {
    // Keep the raw input when it is not URI-encoded.
  }
  return Array.from(new Set(candidates.filter(Boolean)))
}

function normalizeParamId(value: string, kind: MercadoLivreAnalysisIdKind): string | null {
  const direct = normalizeMercadoLivreAnalysisId(value)
  if (direct && classifyMercadoLivreAnalysisId(direct) === kind) return direct

  for (const match of value.matchAll(ANALYSIS_ID_GLOBAL_PATTERN)) {
    const normalized = normalizeMercadoLivreAnalysisId(match[1])
    if (normalized && classifyMercadoLivreAnalysisId(normalized) === kind) return normalized
  }

  return null
}

function findParamId(
  params: URLSearchParams,
  keys: readonly string[],
  kind: MercadoLivreAnalysisIdKind,
) {
  for (const key of keys) {
    for (const value of params.getAll(key)) {
      const normalized = normalizeParamId(value, kind)
      if (normalized) return normalized
    }
  }
  return null
}

function extractPreferredIdFromUrl(candidate: string) {
  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return null
  }

  const hashParams = url.hash.startsWith("#")
    ? new URLSearchParams(url.hash.slice(1))
    : new URLSearchParams()
  const paramSets = [url.searchParams, hashParams]

  for (const params of paramSets) {
    const itemId = findParamId(params, ITEM_PARAM_KEYS, "item")
    if (itemId) return itemId
  }

  for (const params of paramSets) {
    const catalogId = findParamId(params, CATALOG_PARAM_KEYS, "catalog_product")
    if (catalogId) return catalogId
  }

  for (const params of paramSets) {
    const userProductId = findParamId(params, USER_PRODUCT_PARAM_KEYS, "user_product")
    if (userProductId) return userProductId
  }

  return null
}

export function extractMercadoLivreAnalysisId(input: string): string | null {
  const candidates = inputCandidates(input)

  for (const candidate of candidates) {
    const direct = normalizeMercadoLivreAnalysisId(candidate)
    if (direct) return direct
  }

  for (const candidate of candidates) {
    const preferredUrlId = extractPreferredIdFromUrl(candidate)
    if (preferredUrlId) return preferredUrlId
  }

  for (const candidate of candidates) {
    const match = candidate.match(ANALYSIS_ID_PATTERN)
    if (!match?.[1]) continue

    const normalized = normalizeMercadoLivreAnalysisId(match[1])
    if (normalized) return normalized
  }

  return null
}
