// Server-side only. This reader imports records for the company's archive.
// A signature based on an embedded certificate does NOT establish trust in
// the issuer or in the SEFAZ protocol. Never use it to authorize a sale.
import { createHash, verify, X509Certificate } from "node:crypto"
import { crc32, inflateRawSync } from "node:zlib"
import { SaxesParser } from "saxes"

export type ParsedFiscal = {
  kind: "invoice" | "cancel"
  key: string
  issuer: string
  protocol: string
  date: string
  raw: Uint8Array
  series: string
  number: string
  amountCents: number
  items: { sku: string; name: string; qty: string }[]
  reference: string
  software: string
  eventSequence: string
  eventProtocol: string
}

const batchLimit = 2 * 1024 * 1024
const xmlLimit = 300 * 1024
const nf = "http://www.portalfiscal.inf.br/nfe"
const ds = "http://www.w3.org/2000/09/xmldsig#"
const canonicalAlgorithm = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"
const utf8 = new TextDecoder("utf-8", { fatal: true })

// Only static, client-safe messages; never include parser text, filenames or document data.
export class InvalidUpload extends Error {}
function check(ok: unknown, reason = "XML fiscal inválido ou incompatível."): asserts ok {
  if (!ok) throw new InvalidUpload(reason)
}

// Decode only regular XML entries in a classic, single-disk ZIP. Never write
// paths to disk. The inflater enforces the real byte limit even if the ZIP
// declares a smaller entry. The CRC is checked on both stored and deflated XML.
function* xmlFiles(input: Buffer) {
  if (input.readUInt16LE(0) !== 0x4b50) {
    check(input.length <= xmlLimit, "Cada XML pode ter no máximo 300 KiB.")
    yield input
    return
  }
  const reason = "Envie um ZIP íntegro, sem senha, contendo somente XMLs de NF-e."
  const end = input.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  check(
    end >= 0 &&
      end + 22 + input.readUInt16LE(end + 20) === input.length &&
      input.readUInt32LE(end + 4) === 0,
    reason,
  )
  const count = input.readUInt16LE(end + 10)
  check(
    count > 0 && count <= 100 && count === input.readUInt16LE(end + 8),
    "O ZIP deve conter de 1 a 100 entradas.",
  )
  const directory = input.readUInt32LE(end + 16)
  check(directory + input.readUInt32LE(end + 12) === end, reason)
  let pos = directory
  let total = 0
  const names = new Set<string>()
  const ranges: { start: number; end: number }[] = []
  for (let i = 0; i < count; i++) {
    check(
      pos + 46 <= end &&
        input.readUInt32LE(pos) === 0x02014b50 &&
        input.readUInt16LE(pos + 34) === 0,
      reason,
    )
    const method = input.readUInt16LE(pos + 10)
    const flags = input.readUInt16LE(pos + 8)
    const crc = input.readUInt32LE(pos + 16)
    const compressed = input.readUInt32LE(pos + 20)
    const size = input.readUInt32LE(pos + 24)
    const filenameLength = input.readUInt16LE(pos + 28)
    const start = input.readUInt32LE(pos + 42)
    const path = input.subarray(pos + 46, pos + 46 + filenameLength)
    const name = utf8.decode(path)
    pos += 46 + filenameLength + input.readUInt16LE(pos + 30) + input.readUInt16LE(pos + 32)
    check(
      pos <= end &&
        filenameLength <= 512 &&
        name &&
        !names.has(name) &&
        !name.startsWith("/") &&
        !name.split("/").some((part) => part === "." || part === "..") &&
        !/[\\:\0]/.test(name),
      reason,
    )
    names.add(name)
    check(
      (flags & ~0x080e) === 0 &&
        (method === 0 || method === 8) &&
        start + 30 <= directory &&
        input.readUInt32LE(start) === 0x04034b50 &&
        input.readUInt16LE(start + 6) === flags &&
        input.readUInt16LE(start + 8) === method &&
        input.readUInt16LE(start + 26) === filenameLength &&
        input.subarray(start + 30, start + 30 + filenameLength).equals(path),
      reason,
    )
    const offset = start + 30 + filenameLength + input.readUInt16LE(start + 28)
    const limit = offset + compressed
    check(limit <= directory && !ranges.some((r) => r.start < limit && start < r.end), reason)
    ranges.push({ start, end: limit })
    if ((flags & 8) === 0) {
      check(
        input.readUInt32LE(start + 14) === crc &&
          input.readUInt32LE(start + 18) === compressed &&
          input.readUInt32LE(start + 22) === size,
        reason,
      )
    }
    const directoryEntry = name.endsWith("/")
    check(directoryEntry ? size === 0 : /\.xml$/i.test(name) && size > 0 && compressed > 0, reason)
    total += size
    check(
      size <= xmlLimit && total <= batchLimit,
      "Limite de 300 KiB por XML e 2 MiB após descompactar.",
    )
    const data = input.subarray(offset, limit)
    const bytes = method === 8 ? inflateRawSync(data, { maxOutputLength: Math.max(1, size) }) : data
    check(bytes.length === size && crc32(bytes) === crc, reason)
    if (!directoryEntry) yield bytes
  }
  check(pos === end, reason)
}

type Element = {
  name: string
  namespace: string
  attrs: Record<string, string>
  parts: (Element | string)[]
}

function readTree(bytes: Uint8Array) {
  const parser = new SaxesParser({ xmlns: true })
  let root: Element | undefined
  const stack: Element[] = []
  const ids = new Set<string>()
  let tags = 0,
    signatures = 0
  parser.on("doctype", () => check(false))
  parser.on("processinginstruction", () => check(false))
  parser.on("xmldecl", (decl) =>
    check(decl.version === "1.0" && (!decl.encoding || /^utf-8$/i.test(decl.encoding))),
  )
  parser.on("opentag", (tag) => {
    const parent = stack.at(-1)
    const signature = tag.local === "Signature"
    const namespace = signature || parent?.namespace === ds ? ds : nf
    check(
      ++tags <= 14000 &&
        stack.length < 36 &&
        tag.uri === namespace &&
        !tag.prefix &&
        /^[A-Za-z][\w.-]*$/.test(tag.local),
    )
    if (signature) check(++signatures === 1)
    const attrs: Record<string, string> = Object.create(null)
    check(Object.keys(tag.attributes).length <= 16)
    for (const attr of Object.values(tag.attributes)) {
      if (attr.name === "xmlns") continue
      check(!attr.prefix && !attr.uri && /^[A-Za-z][\w.-]*$/.test(attr.name))
      attrs[attr.name] = attr.value
    }
    if (attrs.Id !== undefined) {
      check(!ids.has(attrs.Id))
      ids.add(attrs.Id)
    }
    const node: Element = { name: tag.local, namespace, attrs, parts: [] }
    if (parent) parent.parts.push(node)
    else root = node
    stack.push(node)
  })
  const addText = (text: string) => {
    stack.at(-1)?.parts.push(text)
  }
  parser.on("text", addText)
  parser.on("cdata", addText)
  parser.on("closetag", () => stack.pop())
  parser.write(utf8.decode(bytes)).close()
  check(root && root.namespace === nf && signatures === 1)
  return root
}
function elements(parent: Element, name: string) {
  return parent.parts.filter(
    (part): part is Element => typeof part !== "string" && part.name === name,
  )
}
function one(parent: Element, name: string) {
  const matches = elements(parent, name)
  check(matches.length === 1)
  return matches[0]
}
function value(parent: Element, name: string, max = 80) {
  const node = one(parent, name)
  check(node.parts.every((part) => typeof part === "string"))
  const text = node.parts.join("").trim()
  check(text.length > 0 && text.length <= max)
  return text
}

// Restricted C14N 1.0 profile for default-namespace NF-e and XMLDSig only.
// readTree rejects namespace prefixes and processing instructions. Saxes
// resolves character references and normalizes line endings before this step.
function canonical(node: Element, inherited = ""): string {
  const ns = node.namespace === inherited ? "" : ' xmlns="' + node.namespace + '"'
  const attrs = Object.keys(node.attrs)
    .sort()
    .map((k) => {
      const s = node.attrs[k]
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll('"', "&quot;")
        .replaceAll("\t", "&#x9;")
        .replaceAll("\n", "&#xA;")
        .replaceAll("\r", "&#xD;")
      return " " + k + '="' + s + '"'
    })
    .join("")
  const parts = node.parts
    .map((p) =>
      typeof p === "string"
        ? p
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll("\r", "&#xD;")
        : canonical(p, node.namespace),
    )
    .join("")
  return "<" + node.name + ns + attrs + ">" + parts + "</" + node.name + ">"
}
function binary(parent: Element, name: string, max = 16384) {
  const base64 = value(parent, name, max).replace(/\s/g, "")
  const bytes = Buffer.from(base64, "base64")
  check(bytes.toString("base64") === base64)
  return bytes
}
function verifyLocalSignature(envelope: Element, payload: Element, protocol?: Element) {
  const sig = one(envelope, "Signature")
  const info = one(sig, "SignedInfo")
  const ref = one(info, "Reference")
  const transforms = elements(one(ref, "Transforms"), "Transform")
  check(
    ref.attrs.URI === "#" + payload.attrs.Id &&
      one(info, "CanonicalizationMethod").attrs.Algorithm === canonicalAlgorithm &&
      transforms.length === 2 &&
      transforms[0].attrs.Algorithm === ds + "enveloped-signature" &&
      transforms[1].attrs.Algorithm === canonicalAlgorithm,
  )
  const algorithm = one(info, "SignatureMethod").attrs.Algorithm
  const sha1 = algorithm === ds + "rsa-sha1"
  check(sha1 || algorithm === "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256")
  check(
    one(ref, "DigestMethod").attrs.Algorithm ===
      (sha1 ? ds + "sha1" : "http://www.w3.org/2001/04/xmlenc#sha256"),
  )
  const hash = sha1 ? "sha1" : "sha256"
  const digest = createHash(hash).update(canonical(payload)).digest()
  check(
    digest.equals(binary(ref, "DigestValue")) &&
      (!protocol || digest.equals(binary(protocol, "digVal"))),
    "O conteúdo do XML não corresponde à assinatura ou ao protocolo.",
  )
  const cert = new X509Certificate(binary(one(one(sig, "KeyInfo"), "X509Data"), "X509Certificate"))
  const pub = cert.publicKey
  check(
    pub.asymmetricKeyType === "rsa" &&
      (pub.asymmetricKeyDetails?.modulusLength ?? 0) <= 8192 &&
      verify(hash, Buffer.from(canonical(info)), pub, binary(sig, "SignatureValue")),
    "A assinatura do XML não confere.",
  )
}

function digit(base: string) {
  let total = 0
  for (let i = 0; i < base.length; i++)
    total += (base.charCodeAt(base.length - 1 - i) - 48) * (2 + (i % 8))
  const mod = total % 11
  return String(mod < 2 ? 0 : 11 - mod)
}
function dateOf(timestamp: string) {
  const date = timestamp.slice(0, 10)
  check(
    /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:[0-5]\d[+-]\d{2}:\d{2}$/.test(timestamp) &&
      Number.isFinite(Date.parse(timestamp)) &&
      new Date(date).toISOString().slice(0, 10) === date,
  )
  return date
}
function authorization(parent: Element) {
  const protocol = value(parent, "nProt")
  check(/^\d{15,17}$/.test(protocol))
  return protocol
}
function parseOne(bytes: Uint8Array): ParsedFiscal {
  const root = readTree(bytes)
  const cancel = root.name === "procEventoNFe"
  check((cancel || root.name === "nfeProc") && root.attrs.versao === (cancel ? "1.00" : "4.00"))
  const data = one(root, cancel ? "evento" : "NFe")
  const content = one(data, cancel ? "infEvento" : "infNFe")
  const response = one(
    one(root, cancel ? "retEvento" : "protNFe"),
    cancel ? "infEvento" : "infProt",
  )
  const key = value(response, "chNFe")
  const issuer = value(cancel ? content : one(content, "emit"), "CNPJ")
  const fields = cancel ? content : one(content, "ide")
  check(
    value(response, "tpAmb") === "1" && value(fields, "tpAmb") === "1",
    "O arquivo contém dados de homologação.",
  )
  check(
    /^\d{6}[0-9A-Z]{12}\d{26}$/.test(key) &&
      key.slice(20, 22) === "55" &&
      key.slice(6, 20) === issuer &&
      !/^(.)\1+$/.test(issuer) &&
      digit(issuer.slice(0, 12)) === issuer[12] &&
      digit(issuer.slice(0, 13)) === issuer[13] &&
      key[43] === digit(key.slice(0, 43)),
    "Chave de acesso ou CNPJ da NF-e inválido.",
  )
  const series = String(Number(key.slice(22, 25)))
  const number = String(Number(key.slice(25, 34)))
  check(number !== "0")
  const common = { key, issuer, series, number, raw: Uint8Array.from(bytes) }
  const status = value(response, "cStat")
  if (cancel) {
    const eventSequence = value(content, "nSeqEvento")
    check(
      ["135", "155"].includes(status) &&
        value(content, "chNFe") === key &&
        value(content, "tpEvento") === "110111" &&
        value(response, "tpEvento") === "110111" &&
        /^[1-9]\d?$/.test(eventSequence) &&
        value(response, "nSeqEvento") === eventSequence &&
        content.attrs.Id === "ID110111" + key + eventSequence.padStart(2, "0"),
      "Cancelamento sem confirmação ou incompatível com a NF-e.",
    )
    verifyLocalSignature(data, content)
    return {
      ...common,
      kind: "cancel",
      protocol: authorization(one(content, "detEvento")),
      eventProtocol: authorization(response),
      eventSequence,
      date: dateOf(value(response, "dhRegEvento")),
      amountCents: 0,
      items: [],
      reference: "",
      software: "",
    }
  }
  const date = dateOf(value(fields, "dhEmi"))
  check(
    ["100", "150"].includes(status) &&
      content.attrs.Id === "NFe" + key &&
      content.attrs.versao === "4.00" &&
      value(fields, "mod") === "55" &&
      value(fields, "tpNF") === "1" &&
      value(fields, "finNFe") === "1",
    "Envie NF-e de saída normal, modelo 55, com protocolo de autorização.",
  )
  check(
    key.slice(0, 2) === value(fields, "cUF") &&
      key.slice(2, 6) === date.slice(2, 4) + date.slice(5, 7) &&
      value(fields, "serie").padStart(3, "0") === key.slice(22, 25) &&
      value(fields, "nNF").padStart(9, "0") === key.slice(25, 34) &&
      value(fields, "tpEmis") === key[34] &&
      value(fields, "cNF") === key.slice(35, 43) &&
      value(fields, "cDV") === key[43],
  )
  verifyLocalSignature(data, content, response)
  const total = value(one(one(content, "total"), "ICMSTot"), "vNF")
  check(/^\d{1,13}\.\d{2}$/.test(total))
  const details = elements(content, "det")
  check(details.length > 0 && details.length <= 200, "A NF-e precisa conter de 1 a 200 itens.")
  const items = details.map((line, index) => {
    const product = one(line, "prod")
    const qty = value(product, "qCom")
    check(
      line.attrs.nItem === String(index + 1) &&
        /^\d{1,11}(\.\d{1,4})?$/.test(qty) &&
        Number(qty) > 0,
    )
    return { sku: value(product, "cProd", 60), name: value(product, "xProd", 120), qty }
  })
  const purchase = elements(content, "compra")
  check(purchase.length <= 1)
  const reference =
    purchase[0] && elements(purchase[0], "xPed").length ? value(purchase[0], "xPed", 60) : ""
  return {
    ...common,
    kind: "invoice",
    date,
    protocol: authorization(response),
    amountCents: Number(total.replace(".", "")),
    items,
    reference,
    software: value(fields, "verProc", 20),
    eventSequence: "",
    eventProtocol: "",
  }
}

export function parseFiscalUpload(bytes: Uint8Array, onDuplicate?: () => void): ParsedFiscal[] {
  try {
    check(bytes.length > 0 && bytes.length <= batchLimit, "Envie um XML ou ZIP de até 2 MiB.")
    const documents = new Map<string, ParsedFiscal>()
    const protocols = new Map<string, string>()
    let issuer: string | undefined
    for (const file of xmlFiles(Buffer.from(bytes))) {
      const doc = parseOne(file)
      check(!issuer || issuer === doc.issuer, "Separe os documentos por CNPJ emitente.")
      issuer = doc.issuer
      const id = doc.key + ":" + doc.kind + ":" + doc.eventSequence
      const prior = documents.get(id)
      check(
        !prior || file.equals(prior.raw),
        "O lote contém versões diferentes do mesmo documento.",
      )
      check(
        !protocols.has(doc.key) || protocols.get(doc.key) === doc.protocol,
        "O protocolo do cancelamento difere do da nota.",
      )
      protocols.set(doc.key, doc.protocol)
      if (prior) onDuplicate?.()
      documents.set(id, doc)
    }
    check(documents.size, "Nenhum XML de NF-e encontrado.")
    return [...documents.values()].sort(
      (a, b) => Number(a.kind === "cancel") - Number(b.kind === "cancel"),
    )
  } catch (error) {
    // Library exceptions can contain buyer information or untrusted XML.
    if (error instanceof InvalidUpload) throw error
    throw new InvalidUpload("Não foi possível validar o arquivo. Confira o XML ou ZIP original.")
  }
}
