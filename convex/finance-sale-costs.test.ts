/// <reference types="vite/client" />
import type { FunctionArgs } from "convex/server"
import { convexTest } from "convex-test"
import { describe, expect, it, vi } from "vitest"
import { api } from "./_generated/api"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const month = "2024-12"
const legacy = { merchandise: 120.56, taxes: 42.33, other: 15.9 }
const setCosts = api.finance.setSaleCosts

async function setup() {
  const db = convexTest(schema, modules)
  const owner = db.withIdentity({ subject: "owner", issuer: "https://test.example" })
  await owner.mutation(api.organizations.createOwned, { name: "Empresa de teste" })
  const { organization, membership } = (await owner.query(api.organizations.getCurrent, {}))!
  const organizationId = organization._id
  const save = (
    input: Omit<FunctionArgs<typeof setCosts>, "organizationId" | "period">,
    period = month,
  ) => owner.mutation(setCosts, { organizationId, period, ...input })
  const read = () => owner.query(api.finance.getSaleCosts, { organizationId, month })
  return { db, owner, organizationId, membership, save, read }
}

describe("Custos complementares das vendas", () => {
  it("salva o imposto do mês sozinho sem atribuir zero às demais despesas ou aos dias", async () => {
    const { save, read } = await setup()
    await save({ taxes: 322.45, expectedUpdatedAt: null })
    await save({ other: 10.35, expectedUpdatedAt: null }, month + "-02")
    const [monthly, daily] = await read()
    expect(monthly).toMatchObject({ period: month, taxes: 322.45, updatedAt: expect.any(Number) })
    expect(monthly.merchandise).toBeUndefined()
    expect(monthly.other).toBeUndefined()
    expect(daily).toMatchObject({ period: month + "-02", other: 10.35 })
    expect(daily.taxes).toBeUndefined()
    expect(daily.merchandise).toBeUndefined()
    await expect(save(legacy)).rejects.toThrow()
    expect(await read()).toEqual([monthly, daily])
    await save({ other: 0, expectedUpdatedAt: monthly.updatedAt })
    expect(await read()).toMatchObject([{ _id: monthly._id, taxes: 322.45, other: 0 }, daily])
  })

  it("preserva campos omitidos, limpa só os marcados com null e distingue zero de ausência", async () => {
    const { save, read } = await setup()
    await save(legacy)
    const [original] = await read()
    await save({ other: 0, merchandise: null, expectedUpdatedAt: original.updatedAt })
    const [edited] = await read()
    expect(edited).toMatchObject({ _id: original._id, taxes: legacy.taxes, other: 0 })
    expect(edited.merchandise).toBeUndefined()
    await save({ taxes: null, expectedUpdatedAt: edited.updatedAt })
    const [zero] = await read()
    expect(zero.taxes).toBeUndefined()
    expect(zero.other).toBe(0)
    await expect(save({ other: null, expectedUpdatedAt: zero.updatedAt })).rejects.toThrow()
    expect(await read()).toEqual([zero])
  })

  it("aceita o formato antigo apenas com os três valores numéricos", async () => {
    const { save, read } = await setup()
    await save(legacy)
    const before = await read()
    for (const input of [
      { taxes: 22 },
      { other: 0, taxes: 55 },
      { ...legacy, taxes: null },
      { ...legacy, merchandise: null },
      { ...legacy, other: null },
    ])
      await expect(save(input)).rejects.toThrow()
    expect(await read()).toEqual(before)
    await save({ ...legacy, taxes: 0 })
    expect(await read()).toMatchObject([{ ...legacy, taxes: 0, _id: before[0]._id }])
  })

  it("não cria registro vazio, fora do período ou com valores negativos ou inválidos", async () => {
    const { save, read } = await setup()
    for (const input of [
      {},
      { taxes: null, merchandise: null, other: null },
      { taxes: -1, other: 25 },
      { taxes: 19.999 },
      { merchandise: 0.001 },
      { merchandise: Number.NaN },
      { other: Number.POSITIVE_INFINITY },
      { other: 1_000_000_001 },
    ])
      await expect(save({ ...input, expectedUpdatedAt: null })).rejects.toThrow()
    for (const period of ["2024-00", "2024-13", "2024-02-30", "2024-12-32", "2024-12-1"])
      await expect(save({ taxes: 15, expectedUpdatedAt: null }, period)).rejects.toThrow()
    expect(await read()).toEqual([])
  })

  it("rejeita criação duplicada e edição de versão inexistente ou desatualizada", async () => {
    const { save, read } = await setup()
    await expect(save({ taxes: 5, expectedUpdatedAt: 123 })).rejects.toThrow()
    const first = { taxes: 25, expectedUpdatedAt: null }
    await save(first)
    const [created] = await read()
    await expect(save(first)).rejects.toThrow()
    await save({ taxes: 30, expectedUpdatedAt: created.updatedAt })
    const [updated] = await read()
    await expect(save({ ...legacy, expectedUpdatedAt: created.updatedAt })).rejects.toThrow()
    expect(await read()).toEqual([updated])
    expect(updated.taxes).toBe(30)
  })

  it("só aceita uma alteração por versão mesmo no mesmo milissegundo", async () => {
    const { save, read } = await setup()
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      await save({ taxes: 5, expectedUpdatedAt: null })
      const [{ updatedAt }] = await read()
      const results = await Promise.allSettled(
        [30, 55].map((other) => save({ other, expectedUpdatedAt: updatedAt })),
      )
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"])
      const [row] = await read()
      expect(row.updatedAt).toBeGreaterThan(updatedAt)
      expect(row).toMatchObject({ taxes: 5, other: results[0].status === "fulfilled" ? 30 : 55 })
    } finally {
      vi.useRealTimers()
    }
  })

  it("exige permissão financeira na empresa ativa e isola o mesmo mês de empresas diferentes", async () => {
    const { owner, db, organizationId, membership, save, read } = await setup()
    const outsider = db.withIdentity({ subject: "outsider", issuer: "https://test.example" })
    await outsider.mutation(api.organizations.createOwned, { name: "Outra empresa" })
    const otherOrg = (await outsider.query(api.organizations.getCurrent, {}))!.organization._id
    const input = { organizationId, period: month, taxes: 5, expectedUpdatedAt: null }
    await expect(db.mutation(setCosts, input)).rejects.toThrow()
    await expect(outsider.mutation(setCosts, input)).rejects.toThrow()
    await expect(owner.mutation(setCosts, { ...input, organizationId: otherOrg })).rejects.toThrow()
    await outsider.mutation(setCosts, { ...input, organizationId: otherOrg, taxes: 88 })
    await db.run((ctx) => ctx.db.patch(membership._id, { role: "viewer" }))
    await expect(save({ taxes: 12, expectedUpdatedAt: null })).rejects.toThrow()
    await db.run((ctx) => ctx.db.patch(membership._id, { role: "finance" }))
    await save({ taxes: 25, expectedUpdatedAt: null })
    const [row] = await read()
    await expect(
      outsider.mutation(setCosts, { ...input, expectedUpdatedAt: row.updatedAt }),
    ).rejects.toThrow()
    await expect(
      outsider.query(api.finance.getSaleCosts, { organizationId, month }),
    ).rejects.toThrow()
    expect(await read()).toMatchObject([{ taxes: 25 }])
    expect(
      await outsider.query(api.finance.getSaleCosts, { organizationId: otherOrg, month }),
    ).toMatchObject([{ taxes: 88 }])
  })
})
