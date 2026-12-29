import { describe, expect, it } from "vitest"
import { summarizeBatch } from "../../scripts/audit-nfe"

const issuer = "12345678000195"
const invoice = {
  kind: "invoice" as const,
  issuer,
  key: "chave-privada",
  series: "1",
  number: "5",
  date: "2026-01-01",
  amountCents: 1301,
  software: "Tiny ERP",
}
const cancel = { ...invoice, kind: "cancel" as const, amountCents: 0, software: "" }
const other = {
  ...invoice,
  key: "outra-chave",
  series: "2",
  amountCents: 425,
  software: "conteúdo privado",
}

describe("conferência local do lote de NF-e", () => {
  it("conta apenas uma vez os originais e não expõe os identificadores nem o texto livre", () => {
    const report = summarizeBatch([cancel, other, invoice], "12.345.678/0001-95", 2, {
      series: 1,
      number: 5,
    })
    expect(report).toMatchObject({
      revisar: false,
      xmls: 5,
      copiasIdenticas: 2,
      notas: 2,
      ativas: 1,
      canceladas: 1,
      totalCentavos: 1726,
      ativasCentavos: 425,
      canceladasCentavos: 1301,
      aplicativosDeclarados: { tinyERP: 1, outros: 1 },
      consulta: { serie: 1, numero: 5, situacao: "cancelada" },
    })
    const out = JSON.stringify(report)
    for (const value of [issuer, invoice.key, other.key, other.software])
      expect(out).not.toContain(value)
    expect(summarizeBatch([other], issuer, 0, { series: 2, number: 5 }).consulta?.situacao).toBe(
      "ativa no lote",
    )
  })
  it("separa a busca por série e a ausência externa à faixa", () => {
    const result = summarizeBatch([invoice], issuer, 0, { series: 2, number: 5 })
    expect(result).toMatchObject({
      revisar: true,
      consulta: { situacao: "ausente do lote" },
      series: [{ serie: 1, lacunas: [] }],
    })
  })
  it("representa lacunas por intervalos sem alocar o espaço de todos os números", () => {
    const report = summarizeBatch(
      [{ ...other, series: "1", number: "999999999" }, invoice],
      issuer,
      0,
    )
    expect(report).toMatchObject({
      revisar: true,
      series: [{ serie: 1, primeira: 5, ultima: 999999999, lacunas: [{ de: 6, ate: 999999998 }] }],
    })
  })
  it("recusa emitente divergente, conflito de numeração e totais que perderiam precisão", () => {
    expect(() => summarizeBatch([invoice], "00000000000000", 0)).toThrow(/CNPJ/)
    expect(() => summarizeBatch([invoice, { ...other, series: "1" }], issuer, 0)).toThrow(
      /chaves diferentes/,
    )
    expect(() =>
      summarizeBatch([invoice, { ...other, amountCents: Number.MAX_SAFE_INTEGER }], issuer, 0),
    ).toThrow(/limite/)
  })
  it("não infere o saldo se faltar a nota original ou se os eventos não forem coerentes", () => {
    expect(() => summarizeBatch([cancel], issuer, 0)).toThrow(/sem a nota original/)
    expect(() => summarizeBatch([invoice, cancel, cancel], issuer, 0)).toThrow(/eventos/)
    expect(() => summarizeBatch([invoice, { ...cancel, date: "2025-12-31" }], issuer, 0)).toThrow(
      /anterior/,
    )
  })
})
