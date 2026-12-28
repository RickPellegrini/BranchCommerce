import { createHash } from "node:crypto"
import { zipSync } from "fflate"
import { describe, expect, it } from "vitest"
import { InvalidUpload, parseFiscalUpload } from "./parse"

// Public test certificate and signatures over the two synthetic XML elements
// below. No production documents, credentials or private key are used here.
const certificate =
  "MIICrzCCAZegAwIBAgIBKjANBgkqhkiG9w0BAQsFADAbMRkwFwYDVQQDDBBQYXJzZXIgVGVzdCBPbmx5MB4XDTI2MDEwMTAwMDAwMFoXDTMwMDEwMTAwMDAwMFowGzEZMBcGA1UEAwwQUGFyc2VyIFRlc3QgT25seTCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoCggEBAOu5vJC6lLI0ubLAC207n/wzogW1qo3htweWvHZ5kdBXbLR1cjcTvkViSwWEUCkhi1rJMAQ8qrap0wQ3+0MXIsiSbBwe6unTrors2RePsvtxvV62RZ1KQfW0bzKiDCmwZPra7hjQchLMN8bJXFnYrPXvgIhJnwQajReJsbcn8BSpvRLmLjw2w9+51pjNLkDJ5sFhd9RfMQrFad2E0utwqelNB3s6sHtwsaAwy5CLbWUDH3+ODQvXGpnPlio0TYI79B0i2D4dA4d0W7y9RRakHyYaN1/YqzdEzinvoDArGzbv4zNF4vkXtY3rXDLq9nAS32N83FrD/ouYhg3sdGzp2NMCAwEAATANBgkqhkiG9w0BAQsFAAOCAQEA2Ob2KptIHMp2O9vtS4uRA++GTd/wphVfi+5djHFAhio74wJa3O1HAfYJi888EO4EioNAyzJ1izaOJRDc6cohCp/6mE8AtDJ0Z+acDBfF0nn421FMBLizICRIBvVh/WskFPgvwEQyFf//bDhcITl0y4eeM2TgCBIpR0oScx6a+hT/tUeahR21dRUfvE8cCSjpa6++3JC1TuKdSkheXlJLvpoAFhkdBHmz4c6DI0UhA9SF98x7Cw0ipVRNjo5+rjdE96oacm1X9sfOru0OAf5nigEBP11Y2vfnrQpEPRyDKq381NNYRQ0g+hs3RC/s/D8xIT2sMjJ84iH6suSGTSXOYw=="
const signedInvoice =
  "ehnoI12CUyecpsY2bFWlBjsftLx1BDc+/3jjZFwcpBiTCGC9S/HnOLaNIW36WCXvCVmF4v4aYp2adZUg7HO5lIc0zqdW64H012VmLOOYFbzXC3Mapg98UW6ycqlDE43AXHXQQBLUZDo0f3HnelN/0jHr8akN0QhAvY9A/hlzfIkZ/y/BqXxN9NuE3+Hu0IDN2SG54rqCZpsZIgU6kkiPuf2WAv2WHe8dVcKTlqRTiLNoqCbQigwt+sn9kVk0O45dVwOCZwxdCc9fWaD/rQR/mPvZ/uIq6y7EWDCxwzwKNACNo+0jC8jlPBMm2SAyFkO8ppikExkx//eztSsLzNuFkA=="
const signedCancel =
  "RUGdaGi2esazBwft++NAeaNc5Qt1SsUkvhZpeyrfHvjJBcfMo6JwDm+D+kLE+xK6GkFVHsN6y61cpL9XxHVL7PQQoR607fvxNy3fpsjAs0p+oP4Ie6jKTPI1AqWflVu6ul9HE3KGL8/3ZrSLeQky+D43TlHQo1mMoLFLMEZcNkKk2WnjJUWXb/0QUtqUlUWm2rRnnMSOEsLcfatP4TimBAF1nIEBzqhg7+KFBM93z9HsQJEsui/R44tDOY6w2De0Tqs9bWwF1iHiNgZclaDe9QqOCWTCAWwGy44zNCozboHBXilswYNVHRKBwB8twAlZc5aH8aTmCFAygJuT/QQXLA=="
const nf = "http://www.portalfiscal.inf.br/nfe"
const ds = "http://www.w3.org/2000/09/xmldsig#"
const canonical = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"
const key = "35260112345678000195550010000000121123456786"
const protocol = "100000000000001"
const eventProtocol = "100000000000002"
const issuer = "12345678000195"
const when = "2026-01-31T23:15:20-03:00"

function signed(payload: string, id: string, signature: string) {
  const digest = createHash("sha1").update(payload).digest("base64")
  const info =
    '<SignedInfo xmlns="' +
    ds +
    '">' +
    '<CanonicalizationMethod Algorithm="' +
    canonical +
    '"></CanonicalizationMethod>' +
    '<SignatureMethod Algorithm="' +
    ds +
    'rsa-sha1"></SignatureMethod>' +
    '<Reference URI="#' +
    id +
    '"><Transforms>' +
    '<Transform Algorithm="' +
    ds +
    'enveloped-signature"></Transform>' +
    '<Transform Algorithm="' +
    canonical +
    '"></Transform></Transforms>' +
    '<DigestMethod Algorithm="' +
    ds +
    'sha1"></DigestMethod>' +
    "<DigestValue>" +
    digest +
    "</DigestValue></Reference></SignedInfo>"
  const xml =
    payload +
    '<Signature xmlns="' +
    ds +
    '">' +
    info +
    "<SignatureValue>" +
    signature +
    "</SignatureValue><KeyInfo><X509Data>" +
    "<X509Certificate>" +
    certificate +
    "</X509Certificate></X509Data></KeyInfo></Signature>"
  return { xml, digest }
}
function sale() {
  const payload =
    '<infNFe xmlns="' +
    nf +
    '" Id="NFe' +
    key +
    '" versao="4.00">' +
    "<ide><cUF>35</cUF><cNF>12345678</cNF><mod>55</mod><serie>1</serie><nNF>12</nNF>" +
    "<dhEmi>" +
    when +
    "</dhEmi><tpNF>1</tpNF><tpEmis>1</tpEmis><cDV>6</cDV><tpAmb>1</tpAmb>" +
    "<finNFe>1</finNFe><verProc>Exemplo</verProc></ide><emit><CNPJ>" +
    issuer +
    "</CNPJ></emit>" +
    '<det nItem="1"><prod><cProd>SKU-A</cProd><xProd>Peça A &amp; B</xProd><qCom>1.0000</qCom>' +
    "<xPed>100000000000000</xPed></prod></det>" +
    '<det nItem="2"><prod><cProd>SKU-B</cProd><xProd>Peça C</xProd><qCom>2.0000</qCom></prod></det>' +
    "<total><ICMSTot><vNF>129.99</vNF></ICMSTot></total><compra><xPed>1000000000000009</xPed></compra></infNFe>"
  const result = signed(payload, "NFe" + key, signedInvoice)
  return (
    '<nfeProc xmlns="' +
    nf +
    '" versao="4.00"><NFe>' +
    result.xml +
    '</NFe><protNFe versao="4.00"><infProt><tpAmb>1</tpAmb><chNFe>' +
    key +
    "</chNFe><nProt>" +
    protocol +
    "</nProt><digVal>" +
    result.digest +
    "</digVal><cStat>100</cStat></infProt></protNFe></nfeProc>"
  )
}
function cancellation() {
  const id = "ID110111" + key + "01"
  const common = "<chNFe>" + key + "</chNFe><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento>"
  const payload =
    '<infEvento xmlns="' +
    nf +
    '" Id="' +
    id +
    '"><tpAmb>1</tpAmb><CNPJ>' +
    issuer +
    "</CNPJ>" +
    common +
    "<detEvento><nProt>" +
    protocol +
    "</nProt></detEvento></infEvento>"
  return (
    '<procEventoNFe xmlns="' +
    nf +
    '" versao="1.00"><evento versao="1.00">' +
    signed(payload, id, signedCancel).xml +
    '</evento><retEvento versao="1.00"><infEvento>' +
    "<tpAmb>1</tpAmb><cStat>155</cStat>" +
    common +
    "<dhRegEvento>2026-02-02T11:00:00-03:00</dhRegEvento><nProt>" +
    eventProtocol +
    "</nProt></infEvento></retEvento></procEventoNFe>"
  )
}
const encode = (body: string) => new TextEncoder().encode(body)
const parse = (body: string) => parseFiscalUpload(encode(body))
const invoice = sale()
const cancel = cancellation()

describe("arquivo fiscal", () => {
  it("preserva o XML, data local, centavos, itens e referência longa sem confundir com a referência de item", () => {
    const out = parse(invoice)
    expect(out).toHaveLength(1)
    expect(out[0]).toEqual({
      kind: "invoice",
      key,
      issuer,
      protocol,
      date: "2026-01-31",
      series: "1",
      number: "12",
      amountCents: 12999,
      items: [
        { sku: "SKU-A", name: "Peça A & B", qty: "1.0000" },
        { sku: "SKU-B", name: "Peça C", qty: "2.0000" },
      ],
      reference: "1000000000000009",
      software: "Exemplo",
      eventSequence: "",
      eventProtocol: "",
      raw: encode(invoice),
    })
  })
  it.each([0, 6] as const)(
    "aceita ZIP com nível %i, deduplica cópias idênticas e ordena a nota antes do cancelamento",
    (level) => {
      const zip = zipSync(
        {
          "cancelamento.XML": encode(cancel),
          "notas/a.xml": encode(invoice),
          "b.xml": encode(invoice),
        },
        { level },
      )
      let duplicates = 0
      const records = parseFiscalUpload(zip, () => duplicates++)
      expect(duplicates).toBe(1)
      expect(records).toMatchObject([
        { kind: "invoice", key },
        {
          kind: "cancel",
          key,
          protocol,
          eventProtocol,
          eventSequence: "1",
          date: "2026-02-02",
          series: "1",
          number: "12",
          amountCents: 0,
          items: [],
        },
      ])
    },
  )
  it("aceita eventos separados confirmados, não eventos sem vínculo", () => {
    expect(parse(cancel.replace(">155<", ">135<"))[0].kind).toBe("cancel")
    expect(() => parse(cancel.replace(">155<", ">136<"))).toThrow()
    expect(() => parse(cancel.replace("110111", "110110"))).toThrow()
    expect(() => parse(cancel.replace("2026-02-02", "2026-02-31"))).toThrow()
  })
  it("recusa documentos conflitantes e protocolo que não corresponde ao cancelamento", () => {
    const changed = encode(invoice.replace(protocol, "100000000000005"))
    expect(() =>
      parseFiscalUpload(zipSync({ "a.xml": encode(invoice), "b.xml": changed })),
    ).toThrow(/versões/)
    expect(() => parseFiscalUpload(zipSync({ "a.xml": changed, "b.xml": encode(cancel) }))).toThrow(
      /protocolo/,
    )
  })
  it("recusa troca de valor, chave, assinatura, digest do protocolo, emissão de teste, duplicidade e namespace falso", () => {
    for (const altered of [
      invoice.replace("129.99", "129.90"),
      invoice.replaceAll(key, key.slice(0, -1) + "3"),
      invoice.replace(signedInvoice, "YWJj"),
      invoice.replace(/<digVal>.*?<\/digVal>/, "<digVal>YWJj</digVal>"),
      invoice.replace('URI="#NFe', 'URI="#fake'),
      invoice.replace(">100<", ">204<"),
      invoice.replace("<tpAmb>1", "<tpAmb>2"),
      invoice.replace("<mod>55", "<mod>65"),
      invoice.replace("<tpNF>1", "<tpNF>0"),
      invoice.replace("<finNFe>1", "<finNFe>2"),
      invoice.replace("<nNF>12", "<nNF>11"),
      invoice.replace("<cStat>", "<cStat>100</cStat><cStat>"),
      invoice.replace("<protNFe ", '<protNFe xmlns="urn:fake" '),
      invoice.replace("<infProt>", '<infProt Id="NFe' + key + '">'),
      invoice.replace(nf, "urn:fake"),
      invoice.replace("<CNPJ>" + issuer, "<CNPJ>10000000000001"),
    ]) {
      expect(altered).not.toBe(invoice)
      expect(() => parse(altered)).toThrow()
    }
  })
  it("recusa DTD, instruções externas, texto malformado e profundidade excessiva sem expor conteúdo", () => {
    for (const altered of [
      '<!DOCTYPE nfeProc [<!ENTITY bad "dado-privado">]>' + invoice,
      '<?xml-stylesheet type="text/xsl" href="dado-privado"?>' + invoice,
      invoice.replace("Peça C", "&dado-privado;"),
      invoice.replace("<NFe>", "<dados>".repeat(64) + "<NFe>"),
      invoice.slice(0, -5),
    ]) {
      expect(() => parse(altered)).toThrow(InvalidUpload)
      expect(() => parse(altered)).toThrow(/^((?!dado-privado).)*$/)
    }
  })
  it("aceita diretórios vazios com arquivos XML aninhados sem extrair seu conteúdo em disco", () => {
    const zip = zipSync({ "notas/": new Uint8Array(), "notas/nota.xml": encode(invoice) })
    expect(parseFiscalUpload(zip)).toMatchObject([{ kind: "invoice", key }])
  })
  it("rejeita caminhos inseguros, arquivos aninhados e ZIPs truncados, alterados ou excessivos", () => {
    const data = encode(invoice)
    const zip = zipSync({ "a.xml": data }, { level: 0 })
    const modified = zip.slice()
    modified[40] ^= 1
    const large = encode("a".repeat(301 * 1024))
    const compressed = zipSync({ "grande.xml": large })
    const forged = Buffer.from(compressed)
    forged.writeUInt32LE(100, 22)
    forged.writeUInt32LE(100, forged.readUInt32LE(forged.length - 6) + 24)
    for (const invalid of [
      zipSync({ "../a.xml": data }),
      zipSync({ "nested.zip": zip }),
      zip.subarray(0, -2),
      modified,
      compressed,
      forged,
      large,
      new Uint8Array(2 * 1024 * 1024 + 1),
      zipSync(Object.fromEntries(Array.from({ length: 101 }, (_, i) => [i + ".xml", data]))),
      zipSync(
        Object.fromEntries(
          Array.from({ length: 8 }, (_, i) => [
            i + ".xml",
            encode(invoice.padEnd(280 * 1024, " ")),
          ]),
        ),
      ),
    ])
      expect(() => parseFiscalUpload(invalid)).toThrow()
  })
})
