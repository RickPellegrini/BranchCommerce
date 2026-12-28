/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import schema from "./schema"
import { prices, type Plan } from "./billingAccess"
import { businessDay } from "../lib/finance/payment-calendar"

const modules = import.meta.glob("./**/*.ts")
const serverKey = "synthetic-only"
const identity = (subject: string) => ({
  subject,
  issuer: "https://local.example",
  email: subject + "@example.invalid",
  emailVerified: true,
})
beforeEach(() => {
  vi.stubEnv("STORE_SERVER_KEY", serverKey)
  vi.stubEnv("BRANCH_BILLING_MODE", "enforced")
  vi.stubEnv("MP_BILLING_ENV", "live")
  vi.stubEnv("BRANCH_ORGANIZATION_ID", "")
})
afterEach(() => vi.unstubAllEnvs())

// All records, including "live" fixtures, are local to the in-memory database.
async function fixture() {
  const t = convexTest(schema, modules)
  const owner = t.withIdentity(identity("owner"))
  const organizationId = await owner.mutation(api.organizations.createOwned, {
    name: "Teste de isolamento",
  })
  const org = { organizationId }
  const current = () => owner.query(api.organizations.getCurrent, {})
  const creds = { ...org, serverKey }
  const link = () =>
    owner.mutation(api.mercadolivre.upsertConnection, {
      ...creds,
      mlUserId: "987",
      accessToken: "example",
      refreshToken: "example",
      expiresIn: 7200,
      expiresAt: Date.now() + 7200000,
    })
  const payment = (plan: Plan, env: "live" | "test" = "live") =>
    t.run(async (ctx) => {
      const now = Date.now()
      const amountCents = prices[plan]
      const contractId = await ctx.db.insert("billingContracts", {
        ...org,
        env,
        reference: "test",
        plan,
        amountCents,
        createdAt: now,
        createdBy: "local",
        state: "authorized",
        stateAt: now,
      })
      return ctx.db.insert("billingPayments", {
        ...org,
        env,
        contractId,
        paymentId: "test",
        amountCents,
        status: "approved",
        updatedAt: now,
        approvedAt: now,
        startsAt: now - 1000,
        until: now + 3600000,
      })
    })
  return { t, owner, org, current, creds, link, payment }
}

describe("Autorização pelo plano da empresa no Convex", () => {
  it("permite criar e selecionar empresa sem plano, mas recusa leitura, gravação e integração", async () => {
    const { owner, org, current, link } = await fixture()
    expect((await current())?.access).toEqual({ hunter: false, gestao: false, enforced: true })
    expect(await owner.query(api.organizations.listMine, {})).toHaveLength(1)
    expect(await owner.mutation(api.organizations.setActive, org)).toBe(org.organizationId)
    await expect(owner.query(api.cards.overview, org)).rejects.toThrow(/plano/)
    await expect(
      owner.mutation(api.finance.addCategory, { ...org, name: "Teste", kind: "expense" }),
    ).rejects.toThrow(/plano/)
    await expect(owner.query(api.finance.getHunterFlexCost, org)).rejects.toThrow(/plano/)
    await expect(link()).rejects.toThrow(/plano/)
  })
  it("separa o piloto por empresa e ambiente e preserva o modo desligado e a Branch interna", async () => {
    const { owner, org, payment, current } = await fixture()
    vi.stubEnv("BRANCH_BILLING_MODE", "pilot")
    vi.stubEnv("MP_BILLING_ENV", "test")
    vi.stubEnv("BRANCH_BILLING_ORG_IDS", "other")
    const open = { hunter: true, gestao: true, enforced: false }
    expect((await current())?.access).toEqual(open)
    vi.stubEnv("BRANCH_BILLING_ORG_IDS", "other, " + org.organizationId)
    expect((await current())?.access.gestao).toBe(false)
    await payment("gestao", "test")
    expect((await current())?.access).toEqual({ ...open, enforced: true })
    vi.stubEnv("MP_BILLING_ENV", "live")
    await expect(owner.query(api.cards.overview, org)).rejects.toThrow(/plano/)
    vi.stubEnv("BRANCH_BILLING_MODE", "off")
    expect((await current())?.access).toEqual(open)
    vi.stubEnv("BRANCH_BILLING_MODE", "enforced")
    vi.stubEnv("BRANCH_ORGANIZATION_ID", org.organizationId)
    expect((await current())?.access).toEqual(open)
  })
  it("limita Hunter à conexão da calculadora e ao Flex vigente, sem expor os relatórios", async () => {
    const { t, owner, org, creds, current, link, payment } = await fixture()
    await payment("hunter")
    expect((await current())?.access).toEqual({ hunter: true, gestao: false, enforced: true })
    await link()
    const lookup = { ...creds, feature: "hunter" as const }
    expect((await owner.query(api.mercadolivre.getConnectionByAppUser, lookup))?.mlUserId).toBe(
      "987",
    )
    await expect(
      owner.query(api.mercadolivre.getConnectionByAppUser, { ...org, feature: "hunter" }),
    ).rejects.toThrow(/servidor/)
    await expect(owner.query(api.mercadolivre.getConnectionByAppUser, creds)).rejects.toThrow(
      /plano/,
    )
    await expect(owner.query(api.mercadolivre.getAnyConnection, { serverKey })).rejects.toThrow(
      /plano/,
    )
    await t.run(async (ctx) => {
      for (const [validFrom, flexCost] of [
        ["2020-01-01", 12.9],
        ["2099-01-01", 30],
      ] as const) {
        await ctx.db.insert("marketplaceCostDefaults", {
          ...org,
          validFrom,
          flexCost,
          packaging: 1.5,
          taxRate: 6,
          updatedAt: 1,
        })
      }
    })
    expect(await owner.query(api.finance.getHunterFlexCost, org)).toBe(12.9)
    await expect(owner.query(api.finance.getMarketplaceCostDefaults, org)).rejects.toThrow(/plano/)
    await expect(owner.query(api.administrativeDocuments.listDocuments, org)).rejects.toThrow(
      /plano/,
    )
    await expect(
      owner.mutation(api.products.add, { sku: "42", nome: "Teste", quantidade: 1 }),
    ).rejects.toThrow(/plano/)
  })
  it.each(["gestao", "mentoria"] as const)(
    "respeita o papel e o vínculo do usuário mesmo com %s pago",
    async (plan) => {
      const { t, owner, org, creds, current, payment } = await fixture()
      const paid = await payment(plan)
      expect((await current())?.access).toEqual({ hunter: true, gestao: true, enforced: true })
      await owner.query(api.cards.overview, org)
      const buyer = t.withIdentity(identity("buyer"))
      await owner.mutation(api.organizations.inviteMember, {
        ...org,
        email: identity("buyer").email,
        role: "purchasing",
      })
      await buyer.mutation(api.organizations.acceptPendingInvitations, {})
      await expect(
        buyer.query(api.mercadolivre.getConnectionByAppUser, { ...creds, feature: "hunter" }),
      ).rejects.toThrow(/permissao/)
      const other = t.withIdentity(identity("other"))
      await other.mutation(api.organizations.createOwned, { name: "Outra empresa" })
      await expect(
        other.query(api.mercadolivre.getConnectionByAppUser, { ...creds, feature: "hunter" }),
      ).rejects.toThrow(/organizacao/)
      await t.run((ctx) => ctx.db.patch(paid, { status: "charged_back" }))
      await expect(owner.query(api.cards.overview, org)).rejects.toThrow(/plano/)
      expect((await current())?.access.hunter).toBe(false)
    },
  )
  it("interrompe documentos, monitor e automações após o fim da cobertura, preservando histórico", async () => {
    const { t, owner, org, link, payment } = await fixture()
    const paid = await payment("gestao")
    await link()
    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob(["file"], { type: "application/pdf" })),
    )
    const id = await owner.mutation(api.administrativeDocuments.registerDocument, {
      ...org,
      storageId,
      title: "Contrato",
      fileName: "contrato.pdf",
      fileType: "application/pdf",
      fileSize: 4,
      category: "Contratos",
    })
    const download = () =>
      owner.query(internal.privateFiles.resolveDownload, { ...org, source: "administrative", id })
    expect((await download())?.storageId).toBe(storageId)
    await owner.mutation(api.products.add, { sku: "42", nome: "Teste", quantidade: 1 })
    expect(await t.query(internal.products.listarTodosAtivos, {})).toHaveLength(1)
    const memberId = (await owner.query(api.cards.overview, org)).members[0]._id
    const cardId = await owner.mutation(api.cards.save, {
      ...org,
      memberId,
      alias: "Teste",
      ownership: "business",
      mixed: false,
      payer: "company",
      closes: 25,
      due: 10,
      account: "Teste",
    })
    const { cfg, sub } = await t.run(async (ctx) => {
      const cfg = await ctx.db.insert("fullConfig", {
        ...org,
        sellerId: "987",
        actor: "local",
        enabled: true,
        updatedAt: 1,
      })
      const sub = await ctx.db.insert("cardSubscriptions", {
        ...org,
        cardId,
        title: "teste",
        titleKey: "teste",
        date: "2020-01-01",
        firstDate: "2020-02-10",
        dueDay: 10,
        nextDate: "2020-02-01",
        runOn: "2020-02-01",
        nextDue: "2020-03-10",
        amountCents: 1300,
        active: true,
        actor: "local",
        clerkUserId: "owner",
        requestId: "test",
      })
      await ctx.db.patch(paid, { until: Date.now() - 1 })
      return { cfg, sub }
    })
    expect(await download()).toBeNull()
    expect(await t.query(internal.products.listarTodosAtivos, {})).toEqual([])
    expect(await t.mutation(internal.fullChanges.start, { id: cfg })).toBeNull()
    await t.mutation(api.fullChanges.notice, {
      serverKey,
      sellerId: "987",
      resource: "/orders/123",
    })
    expect(await t.run((ctx) => ctx.db.query("fullInbox").first())).toBeNull()
    await t.mutation(internal.cards.renewSubscription, { id: sub, today: businessDay() })
    const renewal = await t.run((ctx) => ctx.db.get(sub))
    expect(renewal).toMatchObject({ nextDate: "2020-02-01", nextDue: "2020-03-10", active: true })
    expect((renewal?.runOn ?? "") > businessDay()).toBe(true)
    expect(await t.run((ctx) => ctx.db.query("cardLines").first())).toBeNull()
    await t.run((ctx) => ctx.db.patch(paid, { until: Date.now() + 100000 }))
    expect((await download())?.storageId).toBe(storageId)
    expect(await t.mutation(internal.fullChanges.start, { id: cfg })).toBeTruthy()
  })
})

it("não herda o plano nem o papel ao trocar a empresa ativa em outra aba", async () => {
  const { owner, org, payment, t } = await fixture()
  await payment("gestao")
  const member = t.withIdentity(identity("multi"))
  const empty = await member.mutation(api.organizations.createOwned, { name: "Sem assinatura" })
  await owner.mutation(api.organizations.inviteMember, {
    ...org,
    email: identity("multi").email,
    role: "viewer",
  })
  await member.mutation(api.organizations.acceptPendingInvitations, {})
  const oldTab = t.withIdentity(identity("multi"))
  expect((await oldTab.query(api.organizations.getCurrent, {}))?.access.hunter).toBe(false)
  await expect(oldTab.query(api.billing.access, org)).rejects.toThrow(/negado/)
  await expect(
    oldTab.query(api.mercadolivre.getConnectionByAppUser, { ...org, feature: "hunter", serverKey }),
  ).rejects.toThrow(/organizacao/)
  await member.mutation(api.organizations.setActive, org)
  expect((await oldTab.query(api.organizations.getCurrent, {}))?.access.hunter).toBe(true)
  await expect(oldTab.query(api.finance.getMarketplaceCostDefaults, org)).rejects.toThrow(
    /permissao/,
  )
  await expect(oldTab.query(api.billing.access, { organizationId: empty })).rejects.toThrow(
    /negado/,
  )
  await member.mutation(api.organizations.setActive, { organizationId: empty })
  await expect(
    oldTab.query(api.finance.getMarketplaceCostDefaults, { organizationId: empty }),
  ).rejects.toThrow(/plano/)
})
