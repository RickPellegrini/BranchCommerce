/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import type { FunctionReturnType } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { api } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const adminEmail = "ricardo@branchcommercehub.com"
const identity = (subject: string, email = subject + "@example.test", emailVerified = true) => ({
  subject,
  issuer: "https://example.test",
  email,
  emailVerified,
  name: "Nome " + subject,
})
const first = { paginationOpts: { cursor: null, numItems: 15 } }
async function fixture() {
  const db = convexTest(schema, modules)
  const admin = db.withIdentity(identity("platform", adminEmail))
  const owner = db.withIdentity(identity("tenant"))
  const other = db.withIdentity(identity("neighbor"))
  const a = await owner.mutation(api.organizations.createOwned, { name: "Loja A" })
  const b = await other.mutation(api.organizations.createOwned, { name: "Loja B" })
  await admin.mutation(api.platformOrganizations.activateOwner, {})
  return { db, admin, owner, other, a, b }
}
beforeEach(() => {
  vi.stubEnv("BRANCH_ORGANIZATION_ID", "")
  vi.stubEnv("BRANCH_BILLING_MODE", "off")
  vi.stubEnv("MP_BILLING_ENV", "test")
})
afterEach(() => vi.unstubAllEnvs())

it("nega o diretório, a equipe, a ficha e a auditoria a todas as identidades fora do vínculo", async () => {
  const { db, owner, a } = await fixture()
  const org = { organizationId: a }
  for (const forbidden of [
    owner,
    db.withIdentity(identity("platform", adminEmail, false)),
    db.withIdentity(identity("other", adminEmail)),
    db.withIdentity(identity("platform", "other@example.test")),
  ]) {
    await expect(forbidden.query(api.platformConsole.directory, first)).rejects.toThrow()
    await expect(forbidden.query(api.platformConsole.audit, first)).rejects.toThrow()
    await expect(
      forbidden.query(api.platformConsole.members, { ...first, ...org }),
    ).rejects.toThrow()
    await expect(
      forbidden.query(api.platformConsole.invitations, { ...first, ...org }),
    ).rejects.toThrow()
    await expect(forbidden.mutation(api.platformConsole.inspect, org)).rejects.toThrow()
  }
  await expect(db.query(api.platformConsole.directory, first)).rejects.toThrow()
  expect(await db.run((ctx) => ctx.db.query("platformSupportLog").first())).toBeNull()
})

it("preserva empresa, cargos, logins duplicados e convites sem misturar equipes ou identificar o login interno", async () => {
  const { admin, db, owner, other, a, b } = await fixture()
  const org = { organizationId: a }
  expect(await owner.mutation(api.platformConsole.visit, org)).toBe(true)
  expect(await owner.mutation(api.platformConsole.visit, org)).toBe(false)
  expect(await other.mutation(api.platformConsole.visit, org)).toBe(false)
  expect(await admin.mutation(api.platformConsole.visit, org)).toBe(false)
  await owner.mutation(api.organizations.inviteMember, {
    ...org,
    email: "new@example.test",
    role: "operator",
  })
  await db.run(async (ctx) => {
    const now = Date.now()
    const login = await ctx.db.insert("organizationMembers", {
      ...org,
      authUserId: "sensitive-account",
      email: "TENANT@example.test",
      status: "active",
      role: "finance",
      createdAt: now,
      updatedAt: now,
    })
    await ctx.db.insert("organizationMembers", {
      ...org,
      authUserId: "former",
      status: "disabled",
      role: "purchasing",
      createdAt: now,
      updatedAt: now,
    })
    await ctx.db.insert("paymentCards", {
      ...org,
      memberId: login,
      holder: "sensitive-account",
      payer: "holder",
      archived: false,
      mixed: false,
      ownership: "personal",
      alias: "protected-alias",
      account: "protected-account",
      holderName: "protected-name",
      closes: 10,
      due: 12,
      updatedAt: now,
    })
  })
  const { page } = await admin.query(api.platformConsole.directory, first)
  const row = page.find((c) => c.organizationId === a)!
  expect(row).toMatchObject({
    memberCount: 1,
    loginCount: 2,
    pendingCount: 1,
    ownerEmail: "tenant@example.test",
    teamPartial: false,
  })
  expect(row.members.find((m) => m.role === "owner")).toMatchObject({
    name: "Nome tenant",
    lastAccessAt: expect.any(Number),
  })
  expect(row.members.find((m) => m.role === "finance")).toMatchObject({
    email: "tenant@example.test",
    reimbursements: true,
    lastAccessAt: null,
  })
  expect(row.invitations).toMatchObject([{ role: "operator", email: "new@example.test" }])
  expect(page.find((c) => c.organizationId === b)).toMatchObject({
    memberCount: 1,
    loginCount: 1,
    pendingCount: 0,
    ownerEmail: "neighbor@example.test",
  })
  expect(JSON.stringify(page)).not.toMatch(
    /authUserId|clerkUserId|sensitive-account|protected-|logoDataUrl/,
  )
  expect((await admin.query(api.platformConsole.members, { ...org, ...first })).page).toEqual(
    row.members,
  )
  expect((await admin.query(api.platformConsole.invitations, { ...org, ...first })).page).toEqual(
    row.invitations,
  )
  expect(await admin.query(api.organizations.listMine, {})).toEqual([])
})

it("suspende e reativa apenas com motivo explícito, protege a empresa canônica e não altera o contrato", async () => {
  const { admin, db, a, b, owner } = await fixture()
  vi.stubEnv("BRANCH_ORGANIZATION_ID", b)
  vi.stubEnv("BRANCH_BILLING_MODE", "pilot")
  vi.stubEnv("BRANCH_BILLING_ORG_IDS", a)
  const org = { organizationId: a },
    reason = "Revisar cadastro"
  const contract = await db.run((ctx) =>
    ctx.db.insert("billingContracts", {
      ...org,
      env: "test",
      reference: "private",
      plan: "hunter",
      state: "authorized",
      providerId: "hidden",
      amountCents: 1990,
      createdBy: "private",
      createdAt: Date.now(),
      stateAt: Date.now(),
    }),
  )
  await expect(
    admin.mutation(api.platformOrganizations.suspendOrganization, { organizationId: b, reason }),
  ).rejects.toThrow()
  await expect(
    admin.mutation(api.platformOrganizations.suspendOrganization, { ...org, reason: " " }),
  ).rejects.toThrow()
  await admin.mutation(api.platformOrganizations.suspendOrganization, { ...org, reason })
  await expect(
    admin.mutation(api.platformOrganizations.suspendOrganization, { ...org, reason }),
  ).rejects.toThrow()
  expect(await owner.mutation(api.platformConsole.visit, org)).toBe(false)
  const { page } = await admin.query(api.platformConsole.directory, first)
  expect(page.find((c) => c.organizationId === a)).toMatchObject({
    organizationStatus: "suspended",
    renewing: true,
    gestao: false,
    hunter: false,
  })
  expect(page.find((c) => c.organizationId === b)).toMatchObject({
    isPlatform: true,
    status: "internal",
  })
  expect((await admin.mutation(api.platformConsole.inspect, org)).history).toContainEqual(
    expect.objectContaining({ action: "Empresa suspensa", reason }),
  )
  await admin.mutation(api.platformOrganizations.reactivateOrganization, { ...org, reason })
  expect((await admin.query(api.platformConsole.audit, first)).page).toHaveLength(3)
  expect((await db.run((ctx) => ctx.db.get(contract)))?.state).toBe("authorized")
  await db.run((ctx) => ctx.db.patch(a, { status: "archived" }))
  await expect(
    admin.mutation(api.platformOrganizations.reactivateOrganization, { ...org, reason }),
  ).rejects.toThrow()
})

it("exibe apenas diagnósticos e histórico de uma empresa sem credenciais, mensagens brutas ou dados de operação", async () => {
  const { db, a, b, admin } = await fixture()
  const now = Date.now()
  await db.run(async (ctx) => {
    await ctx.db.insert("mercadoLivreAccounts", {
      organizationId: a,
      appUserId: "private",
      mlUserId: "private",
      accessToken: "private",
      refreshToken: "private",
      expiresAt: now,
      expiresIn: 120,
      createdAt: now,
      updatedAt: now,
    })
    await ctx.db.insert("externalSyncStatus", {
      organizationId: a,
      appUserId: "private",
      message: "private",
      statsJson: "private",
      lastSuccessAt: now,
      status: "success",
      provider: "mercado_livre",
      updatedAt: now,
    })
    await ctx.db.insert("billingEvents", {
      organizationId: b,
      env: "test",
      event: "payment.rejected.999",
      at: now,
    })
    await ctx.db.insert("billingEvents", {
      organizationId: a,
      env: "live",
      event: "payment.rejected.999",
      at: now,
    })
    await ctx.db.insert("billingEvents", {
      organizationId: a,
      env: "test",
      event: "payment.approved.private",
      reference: "private",
      at: now,
    })
  })
  const report = await admin.mutation(api.platformConsole.inspect, { organizationId: a })
  expect(report.syncs).toEqual([
    { provider: "mercado_livre", status: "success", lastSuccessAt: now, updatedAt: now },
  ])
  expect(report.linked).toBe(true)
  expect(report.history).toHaveLength(2)
  expect(report.history.map((h) => h.action)).toContain("Pagamento aprovado")
  expect(JSON.stringify(report)).not.toMatch(
    /private|accessToken|refreshToken|authUserId|recusado|mlUserId/,
  )
  expect((await admin.mutation(api.platformConsole.inspect, { organizationId: b })).linked).toBe(
    false,
  )
})

it("registra alterações de equipe e distingue o convite inicial da adesão do dono", async () => {
  const { admin, db, a, owner } = await fixture()
  const org = { organizationId: a }
  const fresh = await admin.mutation(api.platformOrganizations.createCustomerWithOwnerInvite, {
    name: "Convite",
    ownerEmail: "guest@example.test",
  })
  const row = (await admin.query(api.platformConsole.directory, first)).page.find(
    (c) => c.organizationId === fresh.organizationId,
  )
  expect(row).toMatchObject({
    ownerPending: true,
    ownerEmail: "guest@example.test",
    memberCount: 0,
    pendingCount: 1,
  })
  await owner.mutation(api.organizations.inviteMember, {
    ...org,
    email: "ops@example.test",
    role: "stock",
  })
  await db.withIdentity(identity("ops")).mutation(api.organizations.acceptPendingInvitations, {})
  const memberId = (await owner.query(api.organizations.listMembers, org)).find(
    (m) => m.role === "stock",
  )!._id
  await owner.mutation(api.organizations.updateMemberRole, { memberId, role: "finance" })
  await owner.mutation(api.organizations.disableMember, { memberId })
  const logs = (await admin.mutation(api.platformConsole.inspect, org)).history
  expect(logs.filter((l) => l.actor === "Equipe")).toHaveLength(4)
  expect(logs).toContainEqual(
    expect.objectContaining({
      action: "Cargo alterado",
      reason: expect.stringMatching(/Estoque.*Financeiro/),
    }),
  )
})

it("pagina mais de 150 empresas sem ocultar suspensas ou arquivadas", async () => {
  const { admin, db } = await fixture()
  await db.run(async (ctx) => {
    for (let i = 0; i < 154; i++)
      await ctx.db.insert("organizations", {
        name: "Empresa " + i,
        slug: "empresa-" + i,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        createdByUserId: "fake",
        status: i === 0 ? "archived" : i === 1 ? "suspended" : "active",
      })
  })
  let cursor: string | null = null
  const ids = new Set<Id<"organizations">>()
  const states = new Set<string>()
  for (let pass = 0; pass < 20; pass++) {
    const result: FunctionReturnType<typeof api.platformConsole.directory> = await admin.query(
      api.platformConsole.directory,
      {
        paginationOpts: { cursor, numItems: 15 },
      },
    )
    for (const c of result.page) {
      ids.add(c.organizationId)
      states.add(c.organizationStatus)
    }
    if (result.isDone) break
    cursor = result.continueCursor
  }
  expect(ids.size).toBe(156)
  expect(states.size).toBe(3)
})
it("sinaliza equipe parcial e permite continuar a lista após 200 membros sem trazer dados de outra empresa", async () => {
  const { admin, db, a } = await fixture()
  await db.run(async (ctx) => {
    for (let i = 0; i < 210; i++) {
      await ctx.db.insert("organizationMembers", {
        organizationId: a,
        role: "operator",
        authUserId: "login" + i,
        status: "active",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      })
    }
  })
  const row = (await admin.query(api.platformConsole.directory, first)).page.find(
    (o) => o.organizationId === a,
  )!
  expect(row.teamPartial).toBe(true)
  expect(row.loginCount).toBe(200)
  const ids = new Set<string>()
  let cursor: string | null = null
  for (let page = 0; page < 6; page++) {
    const result: FunctionReturnType<typeof api.platformConsole.members> = await admin.query(
      api.platformConsole.members,
      { organizationId: a, paginationOpts: { cursor, numItems: 50 } },
    )
    for (const member of result.page) ids.add(member.id)
    if (result.isDone) break
    cursor = result.continueCursor
  }
  expect(ids.size).toBe(211)
})
