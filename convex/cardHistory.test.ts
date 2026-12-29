/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, describe, expect, it, vi } from "vitest"
import { api } from "./_generated/api"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const entry = { month: "2024-01", payments: [12345, 678] }

async function setup() {
  const db = convexTest(schema, modules)
  const as = (subject: string) => db.withIdentity({ issuer: "https://example.test", subject })
  const owner = as("owner")
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Empresa A" })
  const [member] = (await owner.query(api.cards.overview, { organizationId })).members
  const fields = {
    organizationId,
    memberId: member._id,
    alias: "Compras",
    ownership: "business" as const,
    payer: "company" as const,
    mixed: false,
    closes: 25,
    due: 10,
    account: "Corrente",
  }
  const cardId = await owner.mutation(api.cards.save, fields)
  const card = { organizationId, cardId }
  const record = (month: string, payments = entry.payments) =>
    owner.mutation(api.cards.recordHistory, { ...card, month, payments })
  const history = () => owner.query(api.cards.paidHistory, card)
  const purchase = (firstDate: string) =>
    owner.mutation(api.cards.add, {
      ...card,
      requestId: firstDate,
      title: "Compra",
      date: "2024-01-05",
      firstDate,
      amountCents: 5500,
      installments: 1,
      alreadyPaid: 0,
      interest: 0,
      stock: false,
    })
  const cycles = () => owner.query(api.cards.cycles, { ...card, from: entry.month })
  return { db, as, owner, card, fields, record, history, purchase, cycles }
}

describe("Histórico de faturas pagas antes do controle do cartão", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("preserva os pagamentos em centavos, ordena por mês e não duplica reenvios", async () => {
    const { record, history } = await setup()
    const [first, retry] = await Promise.all([record(entry.month), record(entry.month)])
    expect(first).toEqual(expect.any(String))
    expect(retry).toBe(first)
    await record("2023-12", [1])
    await expect(record(entry.month, [13023])).rejects.toThrow()
    await expect(record(entry.month, [12345, 679])).rejects.toThrow()
    expect(await history()).toMatchObject([
      { ...entry, total: 13023 },
      { month: "2023-12", payments: [1], total: 1 },
    ])
  })

  it("não cria ciclos, despesas, contas ou baixas e mantém o caixa e a DRE", async () => {
    const { db, owner, card, record } = await setup()
    const summary = () =>
      owner.query(api.finance.getWorkspaceSummary, {
        organizationId: card.organizationId,
        startDate: "2024-01-01",
        endDate: "2024-01-31",
        includeDre: true,
      })
    const before = await summary()
    await record(entry.month)
    expect(await summary()).toEqual(before)
    expect(await owner.query(api.cards.timeline, { ...card, from: entry.month })).toEqual([])
    await db.run(async (ctx) => {
      const tables = ["cardCycles", "cardLines", "bills", "billPayments", "transactions"] as const
      for (const table of tables) expect(await ctx.db.query(table).first(), table).toBeNull()
    })
  })

  it("usa o primeiro mês controlado, mesmo com ciclos cadastrados fora de ordem e lacunas", async () => {
    const { record, history, purchase, cycles } = await setup()
    await purchase("2024-04-10")
    await purchase("2024-02-10")
    const before = await cycles()
    expect(before).toMatchObject([{ month: "2024-02" }, { month: "2024-04" }])
    await record(entry.month)
    for (const month of ["2024-02", "2024-03", "2024-05"])
      await expect(record(month)).rejects.toThrow()
    expect(await history()).toMatchObject([entry])
    expect(await cycles()).toEqual(before)
  })

  it("sinaliza só o mês que ganhou uma fatura e mantém separados os valores e pagamentos", async () => {
    const { record, history, purchase, cycles } = await setup()
    const id = await record(entry.month)
    await record("2023-12", [900])
    expect(await history()).toMatchObject([{ superseded: false }, { superseded: false }])
    await purchase("2024-01-10")
    expect(await record(entry.month)).toBe(id)
    expect(await history()).toEqual([
      { ...entry, total: 13023, superseded: true },
      { month: "2023-12", payments: [900], total: 900, superseded: false },
    ])
    expect(await cycles()).toMatchObject([{ month: entry.month, total: 5500, paidCents: 0 }])
  })

  it("sem ciclo, só aceita o mês após o dia do vencimento em São Paulo", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2024-01-11T02:59:59Z"))
    const { record, history } = await setup()
    await expect(record(entry.month)).rejects.toThrow()
    await expect(record("2024-02")).rejects.toThrow()
    vi.setSystemTime(new Date("2024-01-11T03:00:00Z"))
    await record(entry.month)
    expect(await history()).toMatchObject([entry])
  })

  it("valida o mês e exige de um a vinte pagamentos positivos em centavos inteiros", async () => {
    const { record, history } = await setup()
    for (const month of ["", "2024-1", "2024-00", "2024-13", "2024-01-10"])
      await expect(record(month)).rejects.toThrow()
    const twenty = Array.from({ length: 20 }, () => 1)
    for (const values of [[], [5, 0], [5, -1], [1.5], [99_999_999_999, 1], [...twenty, 1]])
      await expect(record(entry.month, values)).rejects.toThrow()
    expect(await history()).toEqual([])
    await record(entry.month, twenty)
    expect(await history()).toMatchObject([{ payments: twenty, total: 20 }])
  })

  it("recusa cartão arquivado ou pessoal, inclusive quando a empresa paga", async () => {
    const { owner, fields, card, record } = await setup()
    await record("2023-12")
    for (const payer of ["company", "holder"] as const) {
      const cardId = await owner.mutation(api.cards.save, {
        ...fields,
        alias: "Pessoal " + payer,
        ownership: "personal",
        payer,
      })
      await expect(
        owner.mutation(api.cards.recordHistory, { ...card, cardId, ...entry }),
      ).rejects.toThrow()
      await expect(owner.query(api.cards.paidHistory, { ...card, cardId })).rejects.toThrow()
    }
    const current = await owner.run((ctx) => ctx.db.get(card.cardId))
    await owner.mutation(api.cards.archive, {
      ...card,
      archived: true,
      updatedAt: current!.updatedAt,
    })
    await expect(record(entry.month)).rejects.toThrow()
  })

  it("isola cartões e exige acesso financeiro na empresa ativa para ler e gravar", async () => {
    const { db, as, owner, fields, card, record, history } = await setup()
    const otherCard = await owner.mutation(api.cards.save, { ...fields, alias: "Viagens" })
    const foreign = as("foreign")
    const organizationId = await foreign.mutation(api.organizations.createOwned, {
      name: "Empresa B",
    })
    const setRole = (role: "finance" | "stock") =>
      owner.run((ctx) => ctx.db.patch(fields.memberId, { role }))
    await setRole("finance")
    await record(entry.month)
    const other = { ...card, cardId: otherCard }
    await owner.mutation(api.cards.recordHistory, { ...other, ...entry, payments: [100] })
    expect(await owner.query(api.cards.paidHistory, other)).toMatchObject([{ total: 100 }])
    expect(await history()).toMatchObject([entry])
    await setRole("stock")
    for (const [user, scope] of [
      [db, card],
      [owner, card],
      [foreign, card],
      [foreign, { ...card, organizationId }],
    ] as const) {
      await expect(user.query(api.cards.paidHistory, scope)).rejects.toThrow()
      for (const month of [entry.month, "2023-12"])
        await expect(
          user.mutation(api.cards.recordHistory, { ...scope, ...entry, month }),
        ).rejects.toThrow()
    }
  })
})
