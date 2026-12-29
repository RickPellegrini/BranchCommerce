import type { FiscalPreview } from "./types"

const nfe = "http://www.portalfiscal.inf.br/nfe"

// Display only. Read the single ML XML after both server checks. Neither the
// import payload nor the decision to authorize an invoice uses these figures.
export function xmlPreviewTotals(bytes: ArrayBuffer, preview: FiscalPreview) {
  const [row] = preview.rows
  if (preview.rows.length !== 1 || row.kind !== "invoice" || bytes.byteLength > 300 * 1024) return
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    if (/<!DOCTYPE/i.test(text)) return
    const doc = new DOMParser().parseFromString(text, "application/xml")
    const root = doc.documentElement
    if (root.namespaceURI !== nfe || root.localName !== "nfeProc") return
    const child = (parent: Element, name: string) => {
      const matches = Array.from(parent.children).filter(
        (el) => el.localName === name && el.namespaceURI === nfe,
      )
      if (matches.length !== 1) throw new Error()
      return matches[0]
    }
    const field = (parent: Element, name: string) => {
      const el = child(parent, name)
      if (el.childElementCount) throw new Error()
      return el.textContent.trim()
    }
    const info = child(child(root, "NFe"), "infNFe")
    const identity = child(info, "ide")
    if (
      field(child(info, "emit"), "CNPJ") !== preview.issuer ||
      field(identity, "nNF").padStart(9, "0") !== row.number.padStart(9, "0") ||
      field(identity, "serie").padStart(3, "0") !== row.series.padStart(3, "0")
    )
      return
    const totals = child(child(info, "total"), "ICMSTot")
    const cents = (name: string) => {
      const raw = field(totals, name)
      if (!/^\d{1,13}\.\d{2}$/.test(raw)) throw new Error()
      return Number(raw.replace(".", ""))
    }
    if (cents("vNF") !== row.amountCents) return
    const products = cents("vProd")
    const discount = cents("vDesc")
    const freight = cents("vFrete")
    const total = row.amountCents
    return { products, discount, freight, total, remaining: total - products + discount - freight }
  } catch {
    // Keep the original validated preview if optional details cannot be read.
    return
  }
}
