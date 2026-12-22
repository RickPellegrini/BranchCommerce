/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, describe, expect, it, vi } from "vitest"
import { api } from "./_generated/api"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const identity = (subject: string, email = `${subject}@example.test`, emailVerified = true) => ({
  subject,
  issuer: "https://auth.example.test",
  email,
  emailVerified,
})
const period = { startDate: "2026-01-01", endDate: "2026-12-31" }
async function fixture() {
  const t = convexTest(schema, modules)
  const a = t.withIdentity(identity("a"))
  const b = t.withIdentity(identity("b"))
  const orgA = await a.mutation(api.organizations.createOwned, { name: "Company A" })
  const orgB = await b.mutation(api.organizations.createOwned, { name: "Company B" })
  return { t, a, b, orgA, orgB }
}

afterEach(() => vi.unstubAllEnvs())

describe("SaaS tenant isolation", () => {
  it("only creates an owned company during onboarding", async () => {
    const { a } = await fixture()
    await expect(a.mutation(api.organizations.createOwned, { name: "Extra" })).rejects.toThrow()
    expect(await a.query(api.organizations.listMine, {})).toHaveLength(1)
  })
  it("isolates finance, documents, memberships, and active company", async () => {
    const { a, b, orgA, orgB } = await fixture()
    const cat = await a.mutation(api.finance.addCategory, {
      organizationId: orgA,
      name: "Revenue",
      kind: "income",
    })
    await a.mutation(api.finance.addTransaction, {
      organizationId: orgA,
      categoryId: cat,
      kind: "income",
      amount: 120.35,
      date: "2026-06-01",
      description: "Sale",
    })
    expect(
      (await a.query(api.finance.getWorkspaceSummary, { organizationId: orgA, ...period })).income,
    ).toBe(120.35)
    expect(
      (await b.query(api.finance.getWorkspaceSummary, { organizationId: orgB, ...period })).income,
    ).toBe(0)
    await expect(
      b.query(api.finance.getWorkspaceSummary, { organizationId: orgA, ...period }),
    ).rejects.toThrow()
    await expect(
      b.query(api.administrativeDocuments.listDocuments, { organizationId: orgA }),
    ).rejects.toThrow()
    await expect(b.query(api.organizations.listMembers, { organizationId: orgA })).rejects.toThrow()
    await expect(
      b.mutation(api.organizations.setActive, { organizationId: orgA }),
    ).rejects.toThrow()
    await expect(
      b.mutation(api.finance.updateCategory, {
        organizationId: orgB,
        categoryId: cat,
        name: "Hijack",
      }),
    ).rejects.toThrow()
  })
  it("keeps custom folders and logos private to each organization", async () => {
    const { t, a, b, orgA, orgB } = await fixture()
    await a.mutation(api.administrativeDocuments.createFolder, {
      organizationId: orgA,
      name: "Notas fiscais",
    })
    expect(
      (await a.query(api.organizations.getCurrent, {}))?.organization.customDocumentFolders,
    ).toEqual(["Notas fiscais"])
    expect(
      (await b.query(api.organizations.getCurrent, {}))?.organization.customDocumentFolders,
    ).toBeUndefined()
    await expect(
      b.mutation(api.administrativeDocuments.createFolder, {
        organizationId: orgA,
        name: "Invasão",
      }),
    ).rejects.toThrow()
    await expect(
      a.mutation(api.administrativeDocuments.createFolder, {
        organizationId: orgA,
        name: "notas FISCAIS",
      }),
    ).rejects.toThrow()
    await expect(
      a.mutation(api.administrativeDocuments.createFolder, {
        organizationId: orgA,
        name: "Contratos",
      }),
    ).rejects.toThrow()
    const logo = "data:image/png;base64,iVBORw0KGgo="
    await a.mutation(api.organizations.setLogo, { organizationId: orgA, logoDataUrl: logo })
    expect((await a.query(api.organizations.getCurrent, {}))?.organization.logoDataUrl).toBe(logo)
    expect(
      (await b.query(api.organizations.getCurrent, {}))?.organization.logoDataUrl,
    ).toBeUndefined()
    await expect(
      b.mutation(api.organizations.setLogo, { organizationId: orgA, logoDataUrl: null }),
    ).rejects.toThrow()
    await expect(
      a.mutation(api.organizations.setLogo, {
        organizationId: orgA,
        logoDataUrl: "data:image/svg+xml;base64,PHN2Zz4=",
      }),
    ).rejects.toThrow()
    const storageId = await t.run(async (ctx) =>
      ctx.storage.store(new Blob(["test"], { type: "application/pdf" })),
    )
    const args = {
      title: "Nota",
      category: "Notas fiscais",
      fileName: "nota.pdf",
      fileType: "application/pdf",
      fileSize: 4,
      storageId,
    }
    await a.mutation(api.administrativeDocuments.registerDocument, {
      organizationId: orgA,
      ...args,
    })
    await expect(
      b.mutation(api.administrativeDocuments.registerDocument, { organizationId: orgB, ...args }),
    ).rejects.toThrow("Pasta")
    const docs = await a.query(api.administrativeDocuments.listDocuments, { organizationId: orgA })
    expect(docs[0].category).toBe("Notas fiscais")
    await a.mutation(api.organizations.setLogo, { organizationId: orgA, logoDataUrl: null })
    expect(
      (await a.query(api.organizations.getCurrent, {}))?.organization.logoDataUrl,
    ).toBeUndefined()
  })
  it("does not infer access from matching email or unverified invitations", async () => {
    const { t, a, orgA } = await fixture()
    const impostor = t.withIdentity(identity("impostor", "a@example.test"))
    await expect(
      impostor.query(api.finance.getWorkspaceSummary, { organizationId: orgA, ...period }),
    ).rejects.toThrow()
    await a.mutation(api.organizations.inviteMember, {
      organizationId: orgA,
      email: "viewer@example.test",
      role: "viewer",
    })
    const unchecked = t.withIdentity(identity("viewer", "viewer@example.test", false))
    expect(
      (await unchecked.mutation(api.organizations.acceptPendingInvitations, {})).accepted,
    ).toBe(0)
    const viewer = t.withIdentity(identity("viewer"))
    expect((await viewer.mutation(api.organizations.acceptPendingInvitations, {})).accepted).toBe(1)
    expect((await viewer.query(api.organizations.getCurrent, {}))?.membership.role).toBe("viewer")
    await expect(
      viewer.query(api.finance.getWorkspaceSummary, { organizationId: orgA, ...period }),
    ).rejects.toThrow()
    await expect(
      viewer.mutation(api.organizations.inviteMember, {
        organizationId: orgA,
        email: "other@example.test",
        role: "owner",
      }),
    ).rejects.toThrow()
  })
  it("requires server credentials AND company membership to access provider tokens", async () => {
    const { a, b, orgA, orgB } = await fixture()
    vi.stubEnv("STORE_SERVER_KEY", "test-server-key")
    const connection = {
      organizationId: orgA,
      serverKey: "test-server-key",
      mlUserId: "123",
      accessToken: "test-access",
      refreshToken: "test-refresh",
      expiresIn: 60,
      expiresAt: Date.now() + 60000,
    }
    await a.mutation(api.mercadolivre.upsertConnection, connection)
    await expect(
      a.query(api.mercadolivre.getConnectionByAppUser, { organizationId: orgA }),
    ).rejects.toThrow()
    await expect(
      b.query(api.mercadolivre.getConnectionByAppUser, {
        organizationId: orgA,
        serverKey: "test-server-key",
      }),
    ).rejects.toThrow()
    expect(
      await b.query(api.mercadolivre.getConnectionByAppUser, {
        organizationId: orgB,
        serverKey: "test-server-key",
      }),
    ).toBeNull()
    await expect(
      b.mutation(api.mercadolivre.upsertConnection, { ...connection, organizationId: orgB }),
    ).rejects.toThrow()
  })
  it("prevents admin privilege escalation and removal of the last owner", async () => {
    const { t, a, orgA } = await fixture()
    await a.mutation(api.organizations.inviteMember, {
      organizationId: orgA,
      email: "admin@example.test",
      role: "admin",
    })
    const admin = t.withIdentity(identity("admin"))
    await admin.mutation(api.organizations.acceptPendingInvitations, {})
    await expect(
      admin.mutation(api.organizations.inviteMember, {
        organizationId: orgA,
        email: "other@example.test",
        role: "owner",
      }),
    ).rejects.toThrow()
    const owner = (await a.query(api.organizations.listMembers, { organizationId: orgA })).find(
      (item) => item.role === "owner",
    )!
    await expect(
      admin.mutation(api.organizations.disableMember, { memberId: owner._id }),
    ).rejects.toThrow()
    await expect(
      a.mutation(api.organizations.disableMember, { memberId: owner._id }),
    ).rejects.toThrow()
  })
})

describe("Titular da plataforma", () => {
  it("restringe leitura e escrita ao titular verificado e vinculado", async () => {
    const { t, orgA, a } = await fixture()
    const email = "ricardo@branchcommercehub.com"
    const owner = t.withIdentity(identity("owner-global", email))
    const other = t.withIdentity(identity("other", "guilherme@branchcommercehub.com"))
    vi.stubEnv("PLATFORM_ADMIN_EMAILS", "guilherme@branchcommercehub.com")
    await expect(owner.query(api.platformOrganizations.listCustomers, {})).resolves.toMatchObject({
      authorized: false,
    })
    for (const denied of [a, other, t.withIdentity(identity("fake", email, false))]) {
      await expect(denied.mutation(api.platformOrganizations.activateOwner, {})).rejects.toThrow()
      await expect(
        denied.mutation(api.platformOrganizations.suspendOrganization, { organizationId: orgA }),
      ).rejects.toThrow()
      await expect(
        denied.mutation(api.platformOrganizations.inspectCosts, { organizationId: orgA }),
      ).rejects.toThrow()
    }
    await owner.mutation(api.platformOrganizations.activateOwner, {})
    await owner.mutation(api.platformOrganizations.activateOwner, {})
    await expect(
      t
        .withIdentity(identity("replacement", email))
        .mutation(api.platformOrganizations.activateOwner, {}),
    ).rejects.toThrow()
    expect((await owner.query(api.platformOrganizations.listCustomers, {})).authorized).toBe(true)
    expect(await owner.query(api.organizations.listMine, {})).toHaveLength(0)
    expect(
      await owner.mutation(api.platformOrganizations.inspectCosts, { organizationId: orgA }),
    ).toMatchObject({ rule: null, linked: false })
    expect(await t.run((ctx) => ctx.db.query("platformSupportLog").collect())).toHaveLength(1)
  })
})
it("isola créditos por empresa e envio e distingue zero de ausência", async () => {
  const { a, b, orgA, orgB } = await fixture()
  const data = { organizationId: orgA, shipmentId: "17", credit: 1 }
  const read = { organizationId: orgA, shipmentIds: ["17", "17"] }
  await a.mutation(api.finance.saveFlexCredit, data)
  expect(await a.query(api.finance.flexCredits, read)).toEqual([{ shipmentId: "17", credit: 1 }])
  await expect(b.mutation(api.finance.saveFlexCredit, data)).rejects.toThrow()
  await expect(b.query(api.finance.flexCredits, read)).rejects.toThrow()
  expect(await b.query(api.finance.flexCredits, { ...read, organizationId: orgB })).toEqual([])
  await a.mutation(api.finance.saveFlexCredit, { ...data, credit: 0 })
  expect(await a.query(api.finance.flexCredits, read)).toEqual([{ shipmentId: "17", credit: 0 }])
  await a.mutation(api.finance.saveFlexCredit, { ...data, credit: null })
  expect(await a.query(api.finance.flexCredits, read)).toEqual([])
})
