import { describe, it, expect } from "vitest"
import { reconciliationSummary } from "./statement-reconciliation"
describe("Conferência de fatura por lançamento", () => {
  const lines = [
    { _id: "a", amount: 1990 },
    { _id: "b", amount: 6544 },
    { _id: "c", amount: -1990 },
  ]
  const imports = lines.map(({ _id, amount }) => ({ lineId: _id, amount }))
  it("confere centavos, distingue vínculos desfeitos e considera créditos", () => {
    expect(reconciliationSummary(lines, imports, 6544, false)).toMatchObject({
      matched: 6544,
      difference: 0,
      complete: true,
      pending: 0,
    })
    const result = reconciliationSummary(
      lines,
      [imports[1], { ...imports[0], undone: 33 }],
      6544,
      false,
    )
    expect(result).toMatchObject({ matched: 6544, difference: 0, complete: false, pending: 2 })
  })
  it("recusa duplicidade, valor divergente, total diferente e dados parciais", () => {
    expect(reconciliationSummary(lines, [...imports, imports[2]], 6544, false)).toMatchObject({
      inconsistent: true,
      complete: false,
      matched: 6544,
    })
    expect(
      reconciliationSummary(
        lines,
        [...imports.slice(1), { ...imports[0], amount: 1991 }],
        6544,
        false,
      ),
    ).toMatchObject({ inconsistent: true, complete: false, pending: 1 })
    expect(reconciliationSummary(lines, imports, 6545, false).complete).toBe(false)
    expect(reconciliationSummary(lines, imports, 6544, true).complete).toBe(false)
  })
})
