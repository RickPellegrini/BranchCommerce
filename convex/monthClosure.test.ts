/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { it, expect, afterEach, vi } from "vitest"
import { api } from "./_generated/api"
import schema from "./schema"
const modules = import.meta.glob("./**/*.ts")
const serverKey = "test-server-only"
afterEach(() => vi.unstubAllEnvs())
async function setup() {
  vi.stubEnv("STORE_SERVER_KEY", serverKey)
  const test = convexTest(schema, modules)
  const as = (subject: string) => test.withIdentity({ subject, issuer: "https://test.example" })
  const owner = as("one")
  const other = as("other")
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Empresa" })
  const month = "2024-11"
  const scope = { organizationId, month }
  const issuer = "12345678000190"
  await owner.run((ctx) =>
    ctx.db.insert("fiscalProfiles", {
      organizationId,
      issuer,
      total: 0,
      canceled: 0,
      activeCents: 0,
      matched: 0,
      revision: 1,
    }),
  )
  const bill = {
    organizationId,
    dasPeriod: month,
    guideIssuer: issuer,
    repeatCount: 1,
    title: "DAS · Simples Nacional · 11/2024",
    dueDate: "2024-12-20",
    amount: 4.13,
    note: "",
    type: "tax" as const,
    requestId: "pdf",
  }
  const cash = await owner.query(api.finance.getWorkspaceSummary, {
    organizationId,
    startDate: month + "-01",
    endDate: month + "-30",
    includeDre: true,
  })
  const close = {
    ...scope,
    serverKey,
    previous: null,
    cashBasis: cash.reconciliation!.basis,
    revision: 0,
    costRevision: "[]",
    taxRevision: 0,
    orders: 1,
    salesCents: 10000,
    taxCents: 413,
    costCents: 9000,
    adjustmentCents: 0,
    operatingCents: 1000,
    mpCheckedAt: new Date().toISOString(),
    csv: "Relatório",
  }
  return { owner, other, scope, bill, close }
}
it("vincula guia ao CNPJ certo e não duplica ao reenviar, mesmo sem lembrete", async () => {
  const { owner, other, scope, bill } = await setup()
  await expect(other.mutation(api.payables.create, bill)).rejects.toThrow()
  await expect(
    owner.mutation(api.payables.create, { ...bill, guideIssuer: "outro" }),
  ).rejects.toThrow()
  await owner.mutation(api.payables.create, bill)
  await owner.mutation(api.payables.create, bill)
  await expect(
    owner.mutation(api.payables.create, { ...bill, requestId: "second" }),
  ).rejects.toThrow()
  expect((await owner.query(api.finance.taxHistory, scope)).guideCents).toBe(413)
  expect(await owner.run((ctx) => ctx.db.query("transactions").first())).toBeNull()
})
it("revalida origens, protege o fechamento contra edição e mantém histórico após reabrir", async () => {
  const { owner, other, scope, bill, close } = await setup()
  await expect(owner.mutation(api.finance.closeMonth, close)).rejects.toThrow()
  await owner.mutation(api.payables.create, bill)
  for (const patch of [
    { serverKey: "" },
    { cashBasis: "old" },
    { operatingCents: 0 },
    { revision: 2 },
    { taxRevision: 3 },
    { costRevision: "outdated" },
    { taxCents: 410 },
  ]) {
    await expect(owner.mutation(api.finance.closeMonth, { ...close, ...patch })).rejects.toThrow()
  }
  await expect(other.mutation(api.finance.closeMonth, close)).rejects.toThrow()
  const closureId = await owner.mutation(api.finance.closeMonth, close)
  await expect(owner.mutation(api.finance.closeMonth, close)).rejects.toThrow()
  await expect(other.query(api.finance.monthClosure, scope)).rejects.toThrow()
  const closed = await owner.query(api.finance.monthClosure, scope)
  expect(closed.active?._id).toBe(closureId)
  await expect(
    owner.mutation(api.finance.setSaleCosts, {
      organizationId: scope.organizationId,
      period: scope.month,
      other: 25,
    }),
  ).rejects.toThrow(/fechado/)
  const billId = await owner.run(async (ctx) => (await ctx.db.query("bills").first())!._id)
  await expect(
    owner.mutation(api.payables.remove, { organizationId: scope.organizationId, billId }),
  ).rejects.toThrow(/fechado/)
  await expect(
    owner.mutation(api.finance.reopenMonth, { ...scope, closureId, reason: "" }),
  ).rejects.toThrow()
  await owner.mutation(api.finance.reopenMonth, { ...scope, closureId, reason: "Ajustar a guia" })
  const latest = await owner.query(api.finance.monthClosure, scope)
  expect(latest.active).toBeNull()
  expect(latest.history[0]).toMatchObject({ csv: "Relatório", reason: "Ajustar a guia" })
  await expect(owner.mutation(api.finance.closeMonth, close)).rejects.toThrow()
})
