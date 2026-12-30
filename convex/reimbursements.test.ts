/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { expect, it } from "vitest"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import schema from "./schema"
import { businessDay } from "../lib/finance/payment-calendar"
import { privateFileUrl } from "./privateFiles"
import { sampleFile } from "../tests/cards-helper"

const modules = import.meta.glob("./**/*.ts")
async function fixture() {
  const db = convexTest(schema, modules)
  const as = (subject: string) =>
    db.withIdentity({
      subject,
      issuer: "https://test.example",
      email: subject + "@example.test",
      emailVerified: true,
    })
  const owner = as("owner")
  const organizationId = await owner.mutation(api.organizations.createOwned, { name: "Empresa" })
  const add = async (role: "viewer" | "stock" | "finance" | "admin") => {
    const client = as(role)
    await client.run(async (ctx) =>
      ctx.db.insert("organizationMembers", {
        organizationId,
        authUserId: (await ctx.auth.getUserIdentity())!.tokenIdentifier,
        email: role + "@example.test",
        createdAt: 1,
        updatedAt: 1,
        role,
        status: "active",
      }),
    )
    return client
  }
  const [viewer, stock, finance, admin] = await Promise.all([
    add("viewer"),
    add("stock"),
    add("finance"),
    add("admin"),
  ])
  const foreign = as("foreign")
  await foreign.mutation(api.organizations.createOwned, { name: "Outra empresa" })
  const date = businessDay()
  const input = {
    organizationId,
    date,
    personalPayment: true,
    description: "Corrida para entrega",
    category: "Transporte",
    amountCents: 4201,
    requestId: "avulso",
  }
  const mine = async (user = viewer) =>
    (
      await user.query(api.reimbursements.mine, {
        organizationId,
        paginationOpts: { cursor: null, numItems: 12 },
      })
    ).page
  const bills = async () =>
    (await finance.query(api.payables.list, { organizationId, month: date.slice(0, 7) })).rows
  const cash = async () =>
    db.run((ctx) =>
      ctx.db
        .query("transactions")
        .withIndex("by_organization", (q) => q.eq("organizationId", organizationId))
        .take(10),
    )
  const approval = (id: Id<"opsTasks">, version = 1) => ({
    organizationId,
    id,
    version,
    action: "approve" as const,
    account: "Banco da empresa",
  })
  return {
    db,
    organizationId,
    owner,
    viewer,
    stock,
    finance,
    foreign,
    admin,
    input,
    date,
    mine,
    bills,
    cash,
    approval,
  }
}

it("sem cartão, envia uma única revisão, não expõe valores de terceiros e só gera uma saída depois da baixa", async () => {
  const {
    organizationId,
    owner,
    viewer,
    finance,
    stock,
    foreign,
    input,
    mine,
    bills,
    cash,
    approval,
    date,
  } = await fixture()
  expect(await viewer.query(api.ops.myReimbursements, { organizationId })).toBe(true)
  expect((await viewer.query(api.cards.overview, { organizationId })).cards).toEqual([])
  await expect(
    viewer.query(api.payables.list, { organizationId, month: date.slice(0, 7) }),
  ).rejects.toThrow()
  await expect(foreign.mutation(api.reimbursements.submit, input)).rejects.toThrow()
  const send = () => viewer.mutation(api.reimbursements.submit, input)
  const [id, again] = await Promise.all([send(), send()])
  expect(again).toBe(id)
  expect(await mine()).toMatchObject([{ id, status: "open", amountCents: 4201 }])
  expect(await mine(stock)).toEqual([])
  await expect(mine(foreign)).rejects.toThrow()
  await expect(
    viewer.mutation(api.reimbursements.submit, { ...input, amountCents: 4202 }),
  ).rejects.toThrow()
  expect(await bills()).toEqual([])
  expect((await owner.query(api.ops.queue, { organizationId })).rows).toMatchObject([
    { kind: "reimbursement", personalExpense: true, canApprove: true },
  ])
  const review = approval(id)
  await expect(finance.mutation(api.ops.decide, review)).rejects.toThrow()
  await expect(owner.mutation(api.ops.decide, { ...review, account: "" })).rejects.toThrow()
  await owner.mutation(api.ops.decide, review)
  await expect(owner.mutation(api.ops.decide, review)).rejects.toThrow()
  expect(await cash()).toHaveLength(0)
  expect(await mine()).toMatchObject([{ status: "approved" }])
  expect((await mine())[0]).not.toHaveProperty("account")
  const rows = await bills()
  expect(rows).toMatchObject([
    {
      managed: true,
      beneficiary: true,
      amount: 42.01,
      approval: "approved",
      account: "Banco da empresa",
      payee: "viewer@example.test",
    },
  ])
  const billId = rows[0]._id
  await expect(finance.mutation(api.payables.remove, { organizationId, billId })).rejects.toThrow()
  const pay = {
    organizationId,
    billId,
    expectedUpdatedAt: rows[0].updatedAt,
    requestId: "pay",
    recordCash: true,
    paidOn: date,
    proof: await sampleFile(finance, organizationId),
  }
  await finance.mutation(api.payables.pay, pay)
  await finance.mutation(api.payables.pay, pay)
  expect(await mine()).toMatchObject([{ status: "paid", paidOn: date }])
  expect(await cash()).toMatchObject([{ payableId: billId, amount: 42.01 }])
  expect(await send()).toBe(id)
  await owner.mutation(api.payables.reopen, {
    organizationId,
    billId,
    reason: "Conferir novamente",
  })
  expect(await cash()).toHaveLength(0)
  const [reopened] = await mine()
  expect(reopened.status).toBe("open")
  const projection = () => owner.query(api.outlook.cash, { organizationId, today: date, days: 30 })
  const dashboard = () => owner.query(api.finance.getDashboardData, { organizationId })
  expect(await bills()).toEqual([])
  expect((await dashboard()).bills).toEqual([])
  expect((await projection()).events).toEqual([])
  await owner.mutation(api.ops.decide, approval(id, reopened.version))
  const [approved] = await bills()
  expect(approved).toMatchObject({ _id: billId, approval: "approved" })
  expect((await dashboard()).bills).toHaveLength(1)
  expect((await projection()).events).toMatchObject([{ cents: -4201 }])
  await finance.mutation(api.payables.pay, {
    ...pay,
    proof: await sampleFile(finance, organizationId),
    expectedUpdatedAt: approved.updatedAt,
    requestId: "second",
  })
  await owner.mutation(api.payables.reopen, { organizationId, billId, reason: "Rever pagamento" })
  await owner.mutation(api.ops.decide, {
    ...approval(id, (await mine())[0].version),
    action: "reject",
    reason: "Despesa particular",
  })
  expect((await mine())[0].status).toBe("rejected")
  expect(await bills()).toEqual([])
  expect((await dashboard()).bills).toEqual([])
  expect((await projection()).events).toEqual([])
  expect(await cash()).toEqual([])
  const { payments } = await finance.query(api.payables.history, { organizationId, billId })
  expect(payments).toHaveLength(2)
  expect(payments.every((p) => p.reversed)).toBe(true)
})

it("não permite aprovação própria e mantém a conta pendente fora do caixa", async () => {
  const { owner, admin, input, approval, bills, cash } = await fixture()
  const id = await owner.mutation(api.reimbursements.submit, input)
  await expect(owner.mutation(api.ops.decide, approval(id))).rejects.toThrow(/Outro administrador/)
  expect(await bills()).toEqual([])
  await admin.mutation(api.ops.decide, approval(id))
  expect(await bills()).toHaveLength(1)
  expect(await cash()).toHaveLength(0)
})

it("valida data, categoria e confirmação, corrige devoluções sem abrir um segundo pedido e descarta recusas", async () => {
  const { owner, viewer, stock, organizationId, input, mine, bills } = await fixture()
  for (const invalid of [
    { description: " " },
    { amountCents: 0 },
    { amountCents: 1.5 },
    { personalPayment: false },
    { date: "2024-02-30" },
    { date: "2099-12-31" },
    { category: "Inexistente" },
  ])
    await expect(
      viewer.mutation(api.reimbursements.submit, { ...input, ...invalid }),
    ).rejects.toThrow()
  const id = await viewer.mutation(api.reimbursements.submit, input)
  const decide = {
    organizationId,
    id,
    action: "return" as const,
    reason: "Corrija o valor.",
    version: 1,
  }
  await owner.mutation(api.ops.decide, decide)
  expect(await mine()).toMatchObject([{ status: "returned", reason: decide.reason }])
  const corrected = {
    ...input,
    requestId: "revisar",
    revision: { id, version: 2 },
    amountCents: 2211,
  }
  await expect(stock.mutation(api.reimbursements.submit, corrected)).rejects.toThrow()
  expect(await viewer.mutation(api.reimbursements.submit, corrected)).toBe(id)
  await expect(viewer.mutation(api.reimbursements.submit, corrected)).rejects.toThrow()
  await expect(viewer.mutation(api.reimbursements.submit, input)).rejects.toThrow()
  expect(await mine()).toMatchObject([{ status: "open", amountCents: 2211 }])
  await owner.mutation(api.ops.decide, { ...decide, action: "reject", version: 3 })
  expect(await mine()).toMatchObject([{ status: "rejected" }])
  expect(await bills()).toHaveLength(0)
})

it("vincula só o comprovante próprio e isola anexos privados, sem liberar outros tipos de upload", async () => {
  const { owner, viewer, stock, foreign, organizationId, input, mine } = await fixture()
  const upload = (kind: string) =>
    viewer.fetch("/api/files", {
      method: "POST",
      headers: { "x-file-name": "recibo.pdf", "x-file-org": organizationId, "x-file-kind": kind },
      body: "%PDF-1.7",
    })
  expect((await upload("invoice")).ok).toBe(false)
  expect((await upload("proof")).ok).toBe(false)
  const { id: receipt } = (await (await upload("personalReceipt")).json()) as { id: Id<"opsFiles"> }
  const link = privateFileUrl("operations", organizationId, receipt)
  expect((await viewer.fetch(link)).status).toBe(404)
  await expect(stock.mutation(api.reimbursements.submit, { ...input, receipt })).rejects.toThrow()
  await viewer.mutation(api.reimbursements.submit, { ...input, receipt })
  expect((await mine())[0].receipt).toBe(receipt)
  expect((await viewer.fetch(link)).status).toBe(200)
  expect((await owner.fetch(link)).status).toBe(200)
  expect((await stock.fetch(link)).status).toBe(404)
  expect((await foreign.fetch(link)).status).toBe(404)
  await expect(
    viewer.mutation(api.reimbursements.submit, { ...input, requestId: "outra", receipt }),
  ).rejects.toThrow()
  expect(await mine()).toHaveLength(1)
})
