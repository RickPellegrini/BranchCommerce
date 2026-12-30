import { expect, it } from "vitest"
import { parseDasGuide } from "./das-guide"
const sample =
  "Documento de Arrecadação do Simples Nacional\nCNPJ 12.345.678/0001-90 Período de Apuração Novembro/2025 Data de Vencimento 22/12/2025 Pagar este documento até 22/12/2025 Valor Total do Documento 1.234,56 11/2025 IRPJ 0,14 Emitido em 01/12/2025"
const read = (s: string) => parseDasGuide(s, "12345678000190", "2025-11")
it("lê apenas a competência e o total, sem confundir emissão ou tributos individuais", () => {
  expect(read(sample)).toEqual({
    period: "2025-11",
    issuer: "12345678000190",
    dueDate: "2025-12-22",
    cents: 123456,
    payUntil: "2025-12-22",
    principal: null,
  })
  expect(read(sample.replace("Novembro/2025", "11/2025")).cents).toBe(123456)
})
it.each([
  "texto escaneado",
  sample.replace("1.234,56", "0,00"),
  sample.replace("12.345", "11.222"),
  sample.replace("Novembro", "Março"),
  sample.replace("22/12", "30/02"),
  sample.replace("22/12", "23/12"),
  sample + " Valor Total do Documento 21,34",
  sample + " 85800000000-1 12300000000-2 00000000000-3 00000000000-4",
  sample + " Parcelamento",
  sample + " 10/2025",
  sample.replaceAll("22/12", "32/12"),
])("não registra uma guia inválida ou ambígua, caso %#", (value) =>
  expect(() => read(value)).toThrow(),
)
it("respeita vencimento original e separa encargos da guia reemitida", () => {
  const second = sample.replace("até 22/12", "até 30/12") + " Totais 1.200,00 34,56 1.234,56"
  expect(read(second)).toMatchObject({
    principal: 120000,
    cents: 123456,
    dueDate: "2025-12-22",
    payUntil: "2025-12-30",
  })
  expect(() => read(second.replace("34,56 1.", "34,55 1."))).toThrow()
})
