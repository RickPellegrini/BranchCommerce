import { spawnSync } from "node:child_process"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it, expect } from "vitest"
import { countsInCash } from "./cash"

const org = "synthetic-private-id"
const base = { organizationId: org, description: "Dado sigiloso", categoryId: "private-category" }
const entry = {
  ...base,
  kind: "expense" as const,
  amount: 600,
  date: "2025-01-01",
  _id: "private-entry",
}
const part = { ...entry, paymentMethod: "credit" as const, payStatus: "pending" as const }
const invoice = {
  ...base,
  _id: "private-bill",
  amount: 600,
  kind: "payable",
  type: "card",
  dueDate: "2025-01-08",
  status: "paid",
  paidOn: "2025-02-01",
}
function audit(
  entries: unknown[],
  bills: unknown[],
  organization = org,
  start = "2025-01",
  end = "2025-02",
) {
  const folder = mkdtempSync(join(tmpdir(), "test-credit-"))
  try {
    for (const [table, docs] of Object.entries({ transactions: entries, bills })) {
      mkdirSync(join(folder, table))
      writeFileSync(
        join(folder, table, "documents.jsonl"),
        docs.map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join("\n"),
      )
    }
    const result = spawnSync(
      process.execPath,
      ["scripts/audit-credit.mjs", folder, organization, start, end],
      { encoding: "utf8" },
    )
    expect(result.stdout + result.stderr).not.toMatch(/private|sigiloso|test-credit-/i)
    return { code: result.status, report: result.stdout ? JSON.parse(result.stdout) : null }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

describe("Auditoria local de crédito", () => {
  it("reconcilia 6000/10 e separa pagamentos pela data efetiva, inclusive fora do recorte", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      ...part,
      _id: "private-" + i,
      date: "2025-" + String(i + 1).padStart(2, "0") + "-01",
      ...(i === 0 ? { payStatus: "paid" as const, payableId: invoice._id } : {}),
    }))
    const cash = {
      ...entry,
      payableId: invoice._id,
      date: invoice.paidOn,
      payStatus: "paid" as const,
    }
    const bill = { ...invoice, installmentIds: [rows[0]._id], cashTransactionId: cash._id }
    const all = [...rows, cash]
    const { report, code } = audit(all, [bill], org, "2025-01", "2025-12")
    expect(code).toBe(0)
    expect(report.months).toHaveLength(12)
    expect(report.months[0]).toMatchObject({
      beforeCents: -60000,
      afterCents: 0,
      deltaCents: 60000,
      paidLinked: { count: 1, cents: 60000 },
    })
    expect(report.months[1]).toMatchObject({
      beforeCents: -120000,
      afterCents: -60000,
      pendingUnlinked: { count: 1, cents: 60000 },
    })
    expect(
      report.months.reduce((total: number, m: { afterCents: number }) => total + m.afterCents, 0),
    ).toBe(-all.filter(countsInCash).reduce((n, t) => n + t.amount * 100, 0))
    expect(audit(all, [bill], org, "2025-02", "2025-02").code).toBe(0)
  })
  it("mantém valores iguais independentes e ignora outra empresa", () => {
    const entries = [
      { ...part, payStatus: "paid" },
      { ...entry, _id: "other" },
      { ...entry, _id: "credit", kind: "income", amount: 1200.01 },
      { ...part, _id: "foreign", organizationId: "other-org", amount: 9999999 },
    ]
    const { report, code } = audit(entries, [invoice])
    expect(code).toBe(0)
    expect(report.months[0]).toMatchObject({
      beforeCents: 1,
      afterCents: 1,
      paidUnlinked: { count: 1 },
      paidUnlinkedInvoices: { count: 1 },
      inconsistentLinks: 0,
    })
    expect(audit(entries, [invoice], "missing").code).toBe(1)
  })
  it("sinaliza vínculo quebrado ou em outra empresa e preserva o cálculo para dados classificáveis", () => {
    const { report, code } = audit(
      [
        { ...part, payableId: "foreign" },
        { ...entry, _id: "bad", date: "2025-02-30" },
        "{invalid private",
      ],
      [
        { ...invoice, installmentIds: ["missing"] },
        { ...invoice, _id: "foreign", organizationId: "other-org" },
      ],
    )
    expect(code).toBe(2)
    expect(report.unassignedInvalid).toBe(1)
    expect(report.months[0]).toMatchObject({ pendingLinked: { count: 1 }, inconsistentLinks: 2 })
    expect(report.months[1].invalidRecords).toBe(1)
  })
  it("rejeita períodos inconsistentes sem revelar entradas", () => {
    expect(audit([part], [], org, "2025-02", "2025-01")).toEqual({ code: 1, report: null })
  })
})
