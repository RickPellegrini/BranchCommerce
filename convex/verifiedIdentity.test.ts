/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api } from "./_generated/api"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const issuer = "https://auth.example.test"
const subject = "user_a1B2c3D4e5F6g7H8i9J0k1L2m3N"
const identity = { issuer, subject }
const other = { issuer, subject: "user_ZyXwVuTsRqPoNmLkJiHgFeDcBa0" }
const customer = "loja@example.test"
const admin = "ricardo@branchcommercehub.com"
const now = Date.parse("2026-12-28T15:00:00-03:00")
const mock = vi.fn<typeof fetch>()
const signup = { name: "Loja fictícia" }

// The primary address is deliberately not first in the response.
function clerkUser(email = customer, status = "verified") {
  return {
    id: subject,
    primary_email_address_id: "idn_primary",
    email_addresses: [
      { id: "idn_secondary", email_address: admin, verification: { status: "verified" } },
      { id: "idn_primary", email_address: email, verification: { status } },
    ],
    banned: false,
    locked: false,
  }
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer)
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_fixture")
  vi.stubEnv("BRANCH_BILLING_MODE", "enforced")
  vi.stubEnv("MP_BILLING_ENV", "live")
  vi.stubEnv("ONBOARDING_EMAIL_ENABLED", "false")
  mock.mockReset().mockImplementation(async () => Response.json(clerkUser()))
  vi.stubGlobal("fetch", mock)
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("Verificação de identidade pelo Clerk", () => {
  it("recusa requisições anônimas sem consultar o provedor", async () => {
    const t = convexTest(schema, modules)
    expect(await t.action(api.verifiedIdentity.confirm, {})).toBe(false)
    expect(mock).not.toHaveBeenCalled()
  })
  it("usa diretamente o e-mail verificado no token", async () => {
    const user = convexTest(schema, modules).withIdentity({
      ...identity,
      email: customer,
      emailVerified: true,
    })
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(true)
    expect(mock).not.toHaveBeenCalled()
  })
  it.each([
    { name: "usuário inválido", claims: { issuer, subject: "invalid" } },
    { name: "emissor divergente", claims: { subject, issuer: "https://auth.other.test" } },
    {
      name: "e-mail explicitamente não verificado",
      claims: { ...identity, email: customer, emailVerified: false },
    },
  ])("rejeita $name sem consultar o provedor", async ({ claims }) => {
    const user = convexTest(schema, modules).withIdentity(claims)
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(false)
    await expect(user.mutation(api.organizations.createOwned, signup)).rejects.toThrow()
    expect(mock).not.toHaveBeenCalled()
  })
  it("sem credencial do servidor não aceita uma conta sem claims", async () => {
    vi.stubEnv("CLERK_SECRET_KEY", "")
    const user = convexTest(schema, modules).withIdentity(identity)
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(false)
    expect(mock).not.toHaveBeenCalled()
  })
  it("confirma o próprio usuário sem claims, permite cadastro e ignora o endereço secundário", async () => {
    const t = convexTest(schema, modules)
    const user = t.withIdentity(identity)
    await expect(user.mutation(api.organizations.createOwned, signup)).rejects.toThrow()
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(true)
    expect(mock).toHaveBeenCalledTimes(1)
    const [input, init] = mock.mock.calls[0]
    const req = new Request(input, init)
    expect(req.url).toBe("https://api.clerk.com/v1/users/" + subject)
    expect(req.method).toBe("GET")
    expect(req.redirect).toBe("error")
    expect(req.headers.get("Authorization")).toBe("Bearer sk_test_fixture")
    const id = await user.mutation(api.organizations.createOwned, signup)
    const current = await user.query(api.organizations.getCurrent, {})
    expect(current?.organization._id).toBe(id)
    expect(current?.membership).toMatchObject({
      authUserId: issuer + "|" + subject,
      clerkUserId: subject,
      email: customer,
      role: "owner",
    })
    expect(current?.access).toMatchObject({ gestao: false, hunter: false })
    await expect(user.mutation(api.platformOrganizations.activateOwner, {})).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.query("platformOwner").unique())).toBeNull()
  })
  it("aceita o endereço primário coincidente quando só falta o estado de verificação", async () => {
    const user = convexTest(schema, modules).withIdentity({ ...identity, email: customer })
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(true)
    await expect(user.mutation(api.organizations.createOwned, signup)).resolves.toBeTruthy()
  })
  it("não substitui endereço do token por um endereço diferente retornado pela API", async () => {
    const user = convexTest(schema, modules).withIdentity({ ...identity, email: admin })
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(false)
    await expect(user.mutation(api.platformOrganizations.activateOwner, {})).rejects.toThrow()
    await expect(user.mutation(api.organizations.createOwned, signup)).rejects.toThrow()
  })
  it.each([
    { name: "identificador divergente", body: { ...clerkUser(), id: other.subject } },
    { name: "primário ausente", body: { ...clerkUser(), primary_email_address_id: null } },
    {
      name: "primário inexistente",
      body: { ...clerkUser(), primary_email_address_id: "idn_unknown" },
    },
    { name: "primário não verificado", body: clerkUser(customer, "unverified") },
    { name: "conta banida", body: { ...clerkUser(), banned: true } },
    { name: "conta bloqueada", body: { ...clerkUser(), locked: true } },
    { name: "endereços ausentes", body: { id: subject } },
  ])("não autoriza com resposta incompleta ou inválida ($name)", async ({ body }) => {
    mock.mockResolvedValueOnce(Response.json(body))
    const user = convexTest(schema, modules).withIdentity(identity)
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(false)
    await expect(user.mutation(api.organizations.createOwned, signup)).rejects.toThrow()
  })
  it.each(["erro HTTP", "falha de rede", "JSON inválido"])(
    "falha de forma fechada em caso de %s",
    async (reason) => {
      if (reason === "erro HTTP")
        mock.mockResolvedValueOnce(Response.json(clerkUser(), { status: 503 }))
      else if (reason === "falha de rede") mock.mockRejectedValueOnce(new Error("timeout"))
      else mock.mockResolvedValueOnce(new Response("not json"))
      const user = convexTest(schema, modules).withIdentity(identity)
      expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(false)
      await expect(user.mutation(api.organizations.createOwned, signup)).rejects.toThrow()
    },
  )
  it("expira a confirmação temporária após dois minutos", async () => {
    const user = convexTest(schema, modules).withIdentity(identity)
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(true)
    vi.setSystemTime(now + 120001)
    await expect(user.mutation(api.organizations.createOwned, signup)).rejects.toThrow()
  })
  it.each([
    ["endereço principal deixou de estar verificado", 200],
    ["Clerk indisponível", 503],
  ] as const)("invalida a prova anterior assim que a renovação falha (%s)", async (_, status) => {
    const t = convexTest(schema, modules)
    const user = t.withIdentity(identity)
    const linked = { authUserId: issuer + "|" + subject, boundAt: now - 60000 }
    await t.run((ctx) => ctx.db.insert("platformOwner", linked))
    mock.mockResolvedValueOnce(Response.json(clerkUser(admin)))
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(true)
    expect(await user.mutation(api.platformOrganizations.activateOwner, {})).toBe(true)
    vi.setSystemTime(now + 60000)
    mock.mockResolvedValueOnce(Response.json(clerkUser(admin, "unverified"), { status }))
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(false)
    expect(mock).toHaveBeenCalledTimes(2)
    await expect(user.mutation(api.organizations.createOwned, signup)).rejects.toThrow()
    await expect(user.mutation(api.platformOrganizations.activateOwner, {})).rejects.toThrow()
    await expect(user.query(api.billing.overview, {})).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.query("platformOwner").unique())).toMatchObject(linked)
  })
  it("economiza consultas consecutivas e renova a confirmação antes de expirar", async () => {
    const t = convexTest(schema, modules)
    const user = t.withIdentity(identity)
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(true)
    vi.setSystemTime(now + 10000)
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(true)
    expect(mock).toHaveBeenCalledTimes(1)
    vi.setSystemTime(now + 60000)
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(true)
    expect(mock).toHaveBeenCalledTimes(2)
    vi.setSystemTime(now + 100000)
    await expect(user.mutation(api.organizations.createOwned, signup)).resolves.toBeTruthy()
    vi.setSystemTime(now + 180000)
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    expect(await t.run((ctx) => ctx.db.query("verifiedAddresses").first())).toBeNull()
  })
  it("não reaproveita a confirmação ao trocar de usuário nem contra uma negativa explícita", async () => {
    const t = convexTest(schema, modules)
    const user = t.withIdentity(identity)
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(true)
    for (const claims of [
      other,
      { ...identity, email: customer, emailVerified: false },
      { ...identity, email: admin },
    ]) {
      const denied = t.withIdentity(claims)
      await expect(denied.mutation(api.organizations.createOwned, signup)).rejects.toThrow()
    }
    expect(mock).toHaveBeenCalledTimes(1)
  })
  it("permite ativar a administração com identidade verificada e vínculo legítimo, sem transferi-lo", async () => {
    const t = convexTest(schema, modules)
    const user = t.withIdentity(identity)
    const linked = { authUserId: issuer + "|" + subject, boundAt: now - 60000 }
    await t.run((ctx) => ctx.db.insert("platformOwner", linked))
    await expect(user.mutation(api.platformOrganizations.activateOwner, {})).rejects.toThrow()
    mock.mockResolvedValueOnce(Response.json(clerkUser(admin)))
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(true)
    expect(await user.mutation(api.platformOrganizations.activateOwner, {})).toBe(true)
    expect((await user.query(api.platformOrganizations.listCustomers, {})).authorized).toBe(true)
    await expect(user.query(api.billing.overview, {})).resolves.toMatchObject({ companies: [] })
    const switched = t.withIdentity(other)
    await expect(switched.query(api.billing.overview, {})).rejects.toThrow()
    vi.setSystemTime(now + 120001)
    await expect(user.query(api.billing.overview, {})).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.query("platformOwner").unique())).toMatchObject(linked)
  })
  it("preserva vínculo com outra identidade mesmo quando o e-mail é o do titular", async () => {
    const t = convexTest(schema, modules)
    const linked = { authUserId: issuer + "|" + other.subject, boundAt: now - 60000 }
    await t.run((ctx) => ctx.db.insert("platformOwner", linked))
    const user = t.withIdentity(identity)
    mock.mockResolvedValueOnce(Response.json(clerkUser(admin)))
    expect(await user.action(api.verifiedIdentity.confirm, {})).toBe(true)
    await expect(user.mutation(api.platformOrganizations.activateOwner, {})).rejects.toThrow()
    await expect(user.query(api.billing.overview, {})).rejects.toThrow()
    expect(await t.run((ctx) => ctx.db.query("platformOwner").unique())).toMatchObject(linked)
  })
})
