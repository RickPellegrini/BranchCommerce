import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
const org = {
  _id: "synthetic-interno",
  name: "Branch Commerce Hub",
  slug: "branch-commerce-hub",
  status: "active",
  isPlatform: true,
}
const other = { _id: "synthetic-estranho", name: "Outra", status: "active" }
const tx = {
  _id: "synthetic-compra",
  categoryId: "synthetic-cat",
  organizationId: org._id,
  date: "2025-01-12",
  kind: "expense",
  amount: 600,
  description: "sigiloso",
}
const part = { ...tx, paymentMethod: "credit", payStatus: "pending" }
const bill = {
  _id: "synthetic-fatura",
  categoryId: tx.categoryId,
  organizationId: org._id,
  kind: "payable",
  type: "card",
  amount: 600,
  dueDate: "2025-01-20",
  paidOn: "2025-01-19",
  status: "paid",
  cashTransactionId: "synthetic-cash",
}
const cash = {
  ...tx,
  _id: bill.cashTransactionId,
  date: bill.paidOn,
  payableId: bill._id,
  payStatus: "paid",
}
function run(transactions, bills = [], organizations = [org, other]) {
  const dir = mkdtempSync(join(tmpdir(), "synthetic-"))
  try {
    for (const [key, lines] of Object.entries({
      organizations,
      transactions,
      bills,
    })) {
      mkdirSync(join(dir, key))
      writeFileSync(
        join(dir, key, "documents.jsonl"),
        lines.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("\n"),
      )
    }
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("./caixa.mjs", import.meta.url)), dir, "2025-01"],
      { encoding: "utf8" },
    )
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic|sigiloso|Commerce Hub/i)
    return {
      status: result.status,
      ...(result.stdout ? JSON.parse(result.stdout) : {}),
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
test("compra de 6000 em dez vezes, sem duplicar saldo pago e sem misturar empresas", () => {
  const installments = Array.from({ length: 10 }, (_, i) => ({
    ...part,
    _id: "synthetic-" + i,
    date: "2025-" + String(i + 1).padStart(2, "0") + "-01",
    ...(i ? {} : { payableId: bill._id, payStatus: "paid" }),
  }))
  const result = run(
    [...installments, cash, { ...tx, organizationId: other._id, amount: 90000 }],
    [{ ...bill, installmentIds: [installments[0]._id] }],
  )
  assert.equal(result.status, 0)
  assert.equal(result.inicio, "2024-12")
  assert.equal(result.fim, "2025-10")
  assert.equal(result.meses.length, 11)
  assert.equal(result.meses[1].faturasComSomaVinculadaExata.centavos, 60000)
  assert.equal(result.meses[1].faturasComSaidaConferida.centavos, 60000)
  assert.equal(
    result.meses.reduce((s, r) => s + r.saldoNovoCentavos, 0),
    -60000,
  )
  assert.equal(
    result.meses.reduce((s, r) => s + r.saldoAnteriorCentavos, 0),
    -660000,
  )
})
test("valores iguais sem vínculo só geram hipóteses", () => {
  const result = run(
    [
      cash,
      { ...part, payStatus: "paid" },
      { ...tx, _id: "synthetic-manual", date: cash.date, origin: "Manual" },
    ],
    [bill],
  )
  assert.equal(result.status, 2)
  assert.equal(result.classificacao, "conferir")
  assert.equal(result.prioridades[0].nivel, 2)
  assert.equal(result.meses[1].hipoteses.mesmoValorParcelaPaga.quantidade, 1)
  assert.equal(result.meses[1].hipoteses.mesmoValorAvulsoNoDia.quantidade, 1)
  assert.equal(result.meses[1].saldoNovoCentavos, -180000)
})
test("distingue pendência de saída e erro de vínculo e identifica meses futuros abertos", () => {
  const future = {
    ...bill,
    _id: "synthetic-futuro",
    status: "pending",
    dueDate: "2025-05-01",
    cashTransactionId: undefined,
    paidOn: undefined,
  }
  const result = run(
    [cash, part, { ...part, _id: "synthetic-bad", payableId: bill._id }, "{inválido"],
    [bill, future],
  )
  assert.equal(result.status, 2)
  assert.equal(result.classificacao, "dados_inconsistentes")
  assert.equal(result.prioridades[0].nivel, 1)
  assert.equal(result.invalidosSemMes, 1)
  assert.equal(result.meses[1].hipoteses.mesmoValorParcelaPendente.quantidade, 1)
  assert.equal(result.meses[1].vinculosInconsistentes, 1)
  assert.equal(result.meses.at(-1).faturasEmAberto.centavos, 60000)
  assert.deepEqual(
    result.meses.map((x) => x.mes),
    ["2024-12", "2025-01", "2025-05"],
  )
})
test("pagamento só na agenda sem saída automática", () => {
  const result = run(
    [{ ...part, payableId: bill._id, payStatus: "paid" }],
    [{ ...bill, cashTransactionId: undefined, installmentIds: [part._id] }],
  )
  assert.equal(result.meses[1].saldoNovoCentavos, 0)
  assert.equal(result.meses[1].faturasSemSaidaAutomatica.quantidade, 1)
  assert.equal(result.prioridades[0].nivel, 3)
})
test("falha fechada se organização ambígua, inativa, ausente ou sem registros", () => {
  assert.equal(run([tx], [], [org, { ...other, name: "Branch" }]).status, 1)
  assert.equal(run([tx], [], [{ ...org, status: "suspended" }]).status, 1)
  assert.equal(run([tx], [], [other]).status, 1)
  assert.equal(run([]).status, 1)
})
