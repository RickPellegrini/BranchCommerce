/// <reference types="vite/client" />
import type { FunctionArgs } from "convex/server"
import { convexTest } from "convex-test"
import { describe, expect, it } from "vitest"

import { stepMonth } from "../lib/finance/payment-calendar"
import { approved } from "../tests/cards-helper"
import { api } from "./_generated/api"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const month = "2024-12"
const opening = "1900-01"
const manual = { month: "2024-11", cents: 0, source: "manual" as const }
const imported = { month: "2024-10", cents: 12345, source: "ml" as const }
const empty = { opening: null, revision: 0, rows: [], guideCents: null }

async function setup() {
  const db = convexTest(schema, modules)
  const as = (subject: string) => db.withIdentity({ subject, issuer: "https://test.example" })
  const owner = as("owner")
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Empresa A" })
  const read = (period = month) =>
    owner.query(api.finance.taxHistory, { organizationId, month: period })
  const initial = { organizationId, month, opening, revision: 0, rows: [manual, imported] }
  const save = (args: Partial<FunctionArgs<typeof api.finance.saveTaxHistory>> = {}) =>
    owner.mutation(api.finance.saveTaxHistory, { ...initial, ...args })
  const guide = async () => {
    await owner.mutation(api.payables.setDasReminder, { organizationId, startMonth: "2025-01" })
    await owner.mutation(api.payables.create, {
      organizationId,
      dasPeriod: month,
      title: "DAS · Simples Nacional · 12/2024",
      amount: 450.12,
      type: "tax",
      dueDate: "2025-01-21",
      note: "",
      requestId: "das-1",
      repeatCount: 1,
    })
    return (await owner.query(api.payables.list, { organizationId, month: "2025-01" })).rows[0]._id
  }
  return { db, as, owner, organizationId, read, save, guide, initial }
}

describe("Histórico para estimativa de DAS", () => {
  it("preserva os meses ausentes, o zero e a origem sem criar custos, guias ou movimentos", async () => {
    const { owner, organizationId, read, save } = await setup()
    expect(await read()).toEqual(empty)
    expect(await save()).toBe(1)
    expect(await save()).toBe(1)
    expect(await save({ revision: 1, rows: [] })).toBe(1)
    expect(await read()).toEqual({
      opening,
      rows: [imported, manual],
      revision: 1,
      guideCents: null,
    })
    expect(await owner.query(api.finance.getSaleCosts, { organizationId, month })).toEqual([])
    expect(
      await owner.run(async (ctx) =>
        Promise.all([
          ctx.db.query("transactions").first(),
          ctx.db.query("bills").first(),
          ctx.db.query("financeDreSelections").first(),
        ]),
      ),
    ).toEqual([null, null, null])
  })

  it("retorna o mês escolhido e os 13 anteriores em ordem, sem vazar os vizinhos", async () => {
    const { read, save } = await setup()
    const rows = Array.from({ length: 13 }, (_, i) => ({
      ...manual,
      month: stepMonth(month, i - 13),
      cents: i,
    }))
    await save({ rows })
    const current = { ...imported, month }
    await save({ month: "2025-02", rows: [current, { ...manual, month: "2025-01" }], revision: 1 })
    await save({ month: "2024-11", rows: [{ ...manual, month: "2023-10" }], revision: 2 })
    expect((await read()).rows).toEqual([...rows, current])
    expect((await read("2025-01")).rows).toHaveLength(14)
  })

  it("salva a abertura sem histórico e protege o mês de abertura e o preenchimento manual", async () => {
    const { read, save } = await setup()
    expect(await save({ rows: [] })).toBe(1)
    await expect(save({ revision: 1, opening: "2019-01" })).rejects.toThrow(/abertura/)
    expect(await save({ revision: 1 })).toBe(2)
    const corrected = { ...imported, cents: 99, source: "manual" as const }
    expect(await save({ rows: [corrected], revision: 2 })).toBe(3)
    await expect(save({ rows: [{ ...manual, cents: 5 }, imported], revision: 3 })).rejects.toThrow(
      /manual/,
    )
    expect((await read()).rows).toEqual([corrected, manual])
  })

  it("evita perda de alterações simultâneas mesmo ao escolher outra competência", async () => {
    const { read, save } = await setup()
    const attempts = await Promise.allSettled([
      save({ rows: [manual] }),
      save({ month: "2025-01", rows: [imported] }),
    ])
    expect(attempts.map((a) => a.status).sort()).toEqual(["fulfilled", "rejected"])
    expect((await read()).rows).toHaveLength(1)
    expect((await read()).revision).toBe(1)
    await expect(save({ revision: 2, rows: [] })).rejects.toThrow(/histórico mudou/)
  })

  it("rejeita competências inválidas, em aberto, repetidas ou anteriores à abertura", async () => {
    const { read, save } = await setup()
    for (const args of [
      { opening: "1899-12" },
      { opening: "2024-00" },
      { opening: "2025-01" },
      { opening: manual.month },
      { month: "2024-13" },
      { rows: [manual, manual] },
      { rows: Array.from({ length: 14 }, () => manual) },
      { month: "2099-12", rows: [{ ...manual, month: "2099-11" }] },
      ...["2023-10", "2024-00", "2024-1", month, "2025-01"].map((value) => ({
        rows: [{ ...manual, month: value }],
      })),
    ])
      await expect(save(args)).rejects.toThrow()
    await expect(read("2024-13")).rejects.toThrow()
    expect(await read()).toEqual(empty)
    expect(await save({ opening: manual.month, rows: [manual] })).toBe(1)
  })

  it("valida centavos e revisão antes de gravar", async () => {
    const { read, save } = await setup()
    for (const value of [-1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(save({ revision: value })).rejects.toThrow()
      await expect(save({ rows: [manual, { ...imported, cents: value }] })).rejects.toThrow()
    }
    await expect(save({ rows: [{ ...manual, cents: 100_000_000_001 }] })).rejects.toThrow()
    expect(await read()).toEqual(empty)
  })

  it("exige os papéis corretos e isola por empresa o histórico, a revisão e a guia", async () => {
    const { db, as, owner, organizationId, read, save, guide, initial } = await setup()
    const { membership } = (await owner.query(api.organizations.getCurrent, {}))!
    const other = as("other")
    const otherId = await other.mutation(api.organizations.createOwned, { name: "Empresa B" })
    await guide()
    await owner.run((ctx) => ctx.db.patch(membership._id, { role: "finance" }))
    await save()
    expect((await read()).guideCents).toBe(45012)
    expect(await other.query(api.finance.taxHistory, { organizationId: otherId, month })).toEqual(
      empty,
    )
    await owner.run((ctx) => ctx.db.patch(membership._id, { role: "viewer" }))
    for (const user of [db, other, owner]) {
      await expect(user.query(api.finance.taxHistory, { organizationId, month })).rejects.toThrow()
      await expect(user.mutation(api.finance.saveTaxHistory, initial)).rejects.toThrow()
    }
  })

  it("usa o valor cheio por competência sem somar a saída após a baixa", async () => {
    const { owner, organizationId, guide, read } = await setup()
    const billId = await guide()
    expect((await read()).guideCents).toBe(45012)
    expect((await read("2025-01")).guideCents).toBeNull()
    await owner.mutation(
      api.payables.pay,
      await approved(owner, {
        organizationId,
        billId,
        recordCash: true,
        paidOn: "2025-01-20",
      }),
    )
    expect((await read()).guideCents).toBe(45012)
    await owner.run((ctx) => ctx.db.patch(billId, { dasPeriod: undefined }))
    expect((await read()).guideCents).toBeNull()
  })

  it("descarta guias sem vínculo explícito, de outro tipo ou duplicadas", async () => {
    const { owner, guide, read } = await setup()
    const id = await guide()
    await owner.run((ctx) => ctx.db.patch(id, { paidCents: 10000 }))
    expect((await read()).guideCents).toBe(45012)
    await owner.run((ctx) => ctx.db.patch(id, { type: "other" }))
    expect((await read()).guideCents).toBeNull()
    await owner.run((ctx) => ctx.db.patch(id, { type: "tax", dasPeriod: undefined }))
    expect((await read()).guideCents).toBeNull()
    await owner.run(async (ctx) => {
      await ctx.db.patch(id, { dasPeriod: month })
      const bill = (await ctx.db.get(id))!
      await ctx.db.insert("bills", {
        userId: bill.userId,
        organizationId: bill.organizationId,
        categoryId: bill.categoryId,
        title: bill.title,
        amount: bill.amount,
        dueDate: bill.dueDate,
        status: bill.status,
        type: "tax",
        kind: "payable",
        dasPeriod: month,
        createdAt: bill.createdAt,
        updatedAt: bill.updatedAt,
      })
    })
    expect((await read()).guideCents).toBeNull()
  })

  it("reconhece apenas DAS avulso inequívoco com competência explícita", async () => {
    const { owner, organizationId, read } = await setup()
    const categoryId = await owner.mutation(api.finance.addCategory, {
      organizationId,
      kind: "expense",
      name: "Impostos",
    })
    const input = {
      organizationId,
      categoryId,
      kind: "expense" as const,
      date: "2025-03-14",
      taxPeriod: month,
      description: "DAS - Simples Nacional",
      amount: 1183,
    }
    const id = await owner.mutation(api.finance.addTransaction, input)
    expect((await read()).guideCents).toBe(118300)
    expect((await read("2025-03")).guideCents).toBeNull()
    await owner.run((ctx) => ctx.db.patch(id, { description: "DAS do Simples Nacional · 12/2024" }))
    expect((await read()).guideCents).toBe(118300)
    for (const description of [
      "DAS do Simples Nacional · 01/2025",
      "Imposto das vendas",
      "DAS 01/2025",
      "DAS · parcela 1",
      "IPTU",
    ]) {
      await owner.run((ctx) => ctx.db.patch(id, { description }))
      expect((await read()).guideCents).toBeNull()
    }
    await owner.run((ctx) => ctx.db.patch(id, { description: "DAS · Simples Nacional · 12/2024" }))
    expect((await read()).guideCents).toBe(118300)
    await expect(
      owner.mutation(api.finance.addTransaction, { ...input, amount: 22.11 }),
    ).rejects.toThrow(/DAS/)
    // Legacy duplicates can predate the write guard and must stay ambiguous.
    const duplicate = await owner.run((ctx) =>
      ctx.db.insert("transactions", {
        ...input,
        amount: 22.11,
        userId: "legacy",
        createdAt: 1,
      }),
    )
    expect((await read()).guideCents).toBeNull()
    await owner.run((ctx) => ctx.db.delete(duplicate))
    await owner.mutation(api.finance.startReturnForTransaction, {
      organizationId,
      sourceTransactionId: id,
      reason: "other",
      note: "Estorno",
      creditAmount: input.amount,
    })
    expect((await read()).guideCents).toBeNull()
  })
})
