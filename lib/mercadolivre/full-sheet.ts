// Limit decompressed bytes. Unknown fonts and image-only PDFs require human entry.
const decode = (b: Uint8Array) => new TextDecoder("latin1").decode(b)
export async function readSheet(file: File) {
  if (!file.size || file.size > 4 * 1024 * 1024) throw Error("Use uma folha de até 4 MB.")
  if (/\.(csv|txt)$/i.test(file.name)) return file.text()
  const bytes = new Uint8Array(await file.arrayBuffer())
  const raw = decode(bytes)
  if (!raw.startsWith("%PDF-") || raw.includes("/Encrypt"))
    throw Error("Use o PDF sem senha ou CSV.")
  let budget = 8000000,
    steps = 0
  const pieces: string[] = []
  for (const match of raw.matchAll(/\bstream\r?\n/g)) {
    if (++steps > 200) break
    const start = match.index + match[0].length
    const end = raw.indexOf("endstream", start)
    const header = raw.slice(Math.max(0, match.index - 250), match.index)
    if (end < 0 || header.includes("/Image")) continue
    let text = ""
    if (header.includes("/FlateDecode")) {
      try {
        const reader = new Blob([bytes.slice(start, end)])
          .stream()
          .pipeThrough(new DecompressionStream("deflate"))
          .getReader()
        for (;;) {
          const next = await reader.read()
          if (next.done) break
          budget -= next.value.length
          if (budget < 0) {
            await reader.cancel()
            break
          }
          text += decode(next.value)
        }
      } catch {
        continue
      }
    } else {
      text = raw.slice(start, end)
      budget -= text.length
    }
    if (budget < 0) throw Error("PDF muito grande para a leitura automática.")
    for (const m of text.matchAll(/\(((?:[^()\\]|\\.){1,180})\)|\b(?:T\*|T[dD]|ET)\b/g)) {
      if (pieces.length > 50000) throw Error("Confira o PDF manualmente.")
      pieces.push(
        m[1]
          ? m[1]
              .replace(/\\([0-7]{3})/g, (_, v: string) => String.fromCharCode(parseInt(v, 8)))
              .replace(/\\([()\\])/g, "$1")
          : "\n",
      )
    }
  }
  return pieces.join(" ")
}

export function extractSheet<T extends { sku: string; productId: string; variation: string }>(
  text: string,
  products: T[],
) {
  if (text.length > 1000000) throw Error("Folha extensa. Importe uma remessa por vez.")
  const inboundId = text.match(
    /(?:envio|remessa|inbound)(?:\s+full)?\s*(?:n[°º.]?)?\s*[:#-]?\s*(\d{3,24})\b/i,
  )?.[1]
  const found = new Map<string, { productId: T["productId"]; quantity: number }>()
  const uncertain: string[] = []
  const skuMap = new Map<string, T[]>()
  for (const p of products) {
    const key = p.sku.trim().toUpperCase()
    skuMap.set(key, [...(skuMap.get(key) ?? []), p])
  }
  for (const row of text.split(/[\r\n]+/).slice(0, 5000)) {
    const value = row.trim()
    if (!value || value.length > 300) continue
    const parsed = value.match(
      /^(?:SKU\s*[:#]?\s*)?([^\s,;]+)[\s;,]+(?:(.+?)\s*[,;]\s*)?(?:x|qtd\.?|quantidade)?\s*[:=]?\s*(\d{1,6})(?:\s*(?:un(?:id(?:ades)?)?\.?))?$/i,
    )
    if (!parsed) {
      if (/^SKU\s*[:#]/i.test(value)) uncertain.push(value)
      continue
    }
    const [, sku, variation, qty] = parsed
    const candidates = (skuMap.get(sku.toUpperCase()) ?? []).filter((p) =>
      variation ? p.variation.toUpperCase() === variation.trim().toUpperCase() : true,
    )
    const p = candidates[0]
    if (candidates.length !== 1 || Number(qty) < 1 || found.has(p.productId)) {
      uncertain.push(value)
      continue
    }
    found.set(p.productId, { productId: p.productId, quantity: Number(qty) })
  }
  return { inboundId, items: [...found.values()], uncertain }
}
