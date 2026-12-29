/// <reference types="vite/client" />
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api, internal } from "./_generated/api"
import { day, plusMonths, prices, type Plan } from "./billingAccess"
import { mailReport } from "./onboardingMail"
import { mailCopy, type MailKind } from "./onboardingMailCopy"
import schema from "./schema"

const modules = import.meta.glob("./**/*.ts")
const now = Date.parse("2026-12-28T14:30:00-03:00")
const adminMail = "equipe@branchcommercehub.com"
const customer = "cliente@loja-ficticia.com.br"
const mock = vi.fn<typeof fetch>()
const env = {
  ONBOARDING_EMAIL_ENABLED: "true",
  ONBOARDING_EMAIL_ADMIN: adminMail,
  ONBOARDING_EMAIL_FROM: "conta@mail.branchcommercehub.com",
  RESEND_API_KEY: "re_fixture",
  CONVEX_CLOUD_URL: "https://adorable-cheetah-84.convex.cloud",
  APP_URL: "https://branchcommercehub.com",
  BRANCH_BILLING_MODE: "enforced",
  MP_BILLING_ENV: "live",
  MP_BILLING_ACCESS_TOKEN: "fixture",
  MP_BILLING_WEBHOOK_SECRET: "fixture",
  MP_BILLING_COLLECTOR_ID: "123",
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
  mock.mockReset().mockImplementation(async () => Response.json({ id: "accepted" }))
  vi.stubGlobal("fetch", mock)
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
function sent(index = 0) {
  return JSON.parse(String(mock.mock.calls[index][1]?.body)) as {
    to: string[]
    subject: string
    text: string
    html: string
  }
}

async function setup(email = customer, emailVerified = true) {
  const t = convexTest(schema, modules)
  const issuer = "https://auth.example.test"
  const owner = t.withIdentity({ subject: "owner", issuer, email, emailVerified })
  const organizationId = await owner.mutation(api.organizations.createOwned, {
    name: "Loja fictícia",
  })
  const admin = t.withIdentity({
    subject: "root",
    issuer,
    email: "ricardo@branchcommercehub.com",
    emailVerified: true,
  })
  await t.run((ctx) =>
    ctx.db.insert("platformOwner", { authUserId: issuer + "|root", boundAt: now }),
  )
  const jobs = () => t.run((ctx) => ctx.db.query("onboardingMailJobs").take(50))
  async function job(kind: MailKind) {
    const row = (await jobs()).find((j) => j.kind === kind)
    if (!row) throw new Error("Mensagem ausente " + kind)
    return row
  }
  const deliver = async (kind: MailKind) =>
    t.action(internal.onboardingMail.deliver, { id: (await job(kind))._id })
  async function reserve(plan: Plan = "hunter") {
    const reference = "contract",
      providerId = "provider"
    await owner.mutation(internal.billing.reserve, { organizationId, plan, reference })
    await t.mutation(internal.billing.finish, {
      reference,
      result: { providerId, url: "https://www.mercadopago.com.br/checkout/demo" },
    })
    return {
      reference,
      providerId,
      paymentId: "100",
      status: "approved" as const,
      amountCents: prices[plan],
      approvedAt: now,
      updatedAt: now,
      ...(plan === "mentoria" ? {} : { cycleAt: now }),
    }
  }
  return { t, owner, admin, organizationId, jobs, job, deliver, reserve }
}

describe("E-mails transacionais do onboarding", () => {
  it("restringe os links à Branch e formata dia local, valor e razão social", () => {
    const info = {
      company: "Loja & Cia <script>https://evil.example</script>",
      plan: "gestao" as const,
    }
    const receipt = mailCopy({
      ...info,
      kind: "renewed",
      amountCents: 5990,
      until: Date.parse("2027-01-02T01:00:00Z"),
    })
    expect(receipt.html).toContain("Loja &amp; Cia")
    expect(receipt.html).not.toMatch(/<script>|evil\.example/)
    expect(receipt.text).toContain("R$ 59,90")
    expect(receipt.text).toContain("01/01/2027")
    expect(receipt.text).toContain("https://branchcommercehub.com/assinatura")
    expect(mailCopy({ ...info, kind: "approved" }).html).toContain(
      "https://branchcommercehub.com/dashboard",
    )
  })
  it.each([
    ["ONBOARDING_EMAIL_ENABLED", "false"],
    ["ONBOARDING_EMAIL_ADMIN", "admin@estranho.com.br"],
    ["ONBOARDING_EMAIL_FROM", "sender@branchcommercehub.com.evil.com"],
    ["RESEND_API_KEY", ""],
    ["APP_URL", "https://branchcommercehub.com@evil.example"],
    ["CONVEX_CLOUD_URL", "https://test.convex.cloud"],
    ["MP_BILLING_ENV", "test"],
    ["BRANCH_BILLING_MODE", "pilot"],
  ])("não enfileira se a configuração %s não for de produção", async (key, value) => {
    vi.stubEnv(key, value)
    const { t, jobs } = await setup()
    expect(await t.run(mailReport)).toMatchObject({ configured: false })
    expect(await jobs()).toEqual([])
  })
  it("exige a verificação também no servidor ao criar a empresa em produção", async () => {
    await expect(setup(customer, false)).rejects.toThrow("Confirme seu e-mail")
    expect(mock).not.toHaveBeenCalled()
  })
  it.each([
    ["cliente@example.com", true],
    ["abc@testuser.com", true],
    ["cliente@loja.test", true],
    ["cliente+clerk_test@loja-ficticia.com.br", true],
  ] as const)("ignora contas de teste (%s)", async (email, verified) => {
    const { jobs } = await setup(email, verified)
    expect(await jobs()).toEqual([])
  })
  it("habilitar o serviço não envia e-mails retroativos de contratos antigos", async () => {
    vi.stubEnv("ONBOARDING_EMAIL_ENABLED", "false")
    const { t, reserve, jobs } = await setup()
    const payment = await reserve()
    vi.stubEnv("ONBOARDING_EMAIL_ENABLED", "true")
    expect(await t.mutation(internal.billing.recordPayment, payment)).toBe(true)
    await t.mutation(internal.onboardingMail.dispatch, {})
    expect(await jobs()).toEqual([])
    expect(mock).not.toHaveBeenCalled()
  })
  it("desativar e reativar não reenvia mensagens descartadas", async () => {
    const { t, job, deliver } = await setup()
    vi.stubEnv("ONBOARDING_EMAIL_ENABLED", "false")
    await t.mutation(internal.onboardingMail.dispatch, {})
    vi.stubEnv("ONBOARDING_EMAIL_ENABLED", "true")
    await deliver("welcome")
    expect((await job("welcome")).status).toBe("skipped")
    expect(mock).not.toHaveBeenCalled()
  })
  it("só agenda a mensagem de boas-vindas uma vez, mesmo com duas execuções", async () => {
    const { t, job, deliver } = await setup()
    await t.mutation(internal.onboardingMail.dispatch, {})
    await t.mutation(internal.onboardingMail.dispatch, {})
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    await deliver("welcome")
    expect(mock).toHaveBeenCalledTimes(1)
    expect(mock.mock.calls[0][0]).toBe("https://api.resend.com/emails")
    expect(sent()).toMatchObject({ to: [customer], subject: "Boas-vindas à Branch" })
    const j = await job("welcome")
    expect(j).toMatchObject({ status: "accepted", attempts: 1 })
    expect(JSON.stringify(j)).not.toMatch(/@|re_fixture/)
  })
  it("confere novamente o e-mail do proprietário antes de entregar", async () => {
    const { t, job, deliver } = await setup()
    const { memberId } = await job("welcome")
    await t.run((ctx) => ctx.db.patch(memberId, { email: "outro@loja-ficticia.com.br" }))
    await deliver("welcome")
    expect((await job("welcome")).status).toBe("skipped")
    expect(mock).not.toHaveBeenCalled()
  })
  it("impede envio à empresa interna, inclusive após agendamento", async () => {
    const { organizationId, deliver, job } = await setup()
    vi.stubEnv("BRANCH_ORGANIZATION_ID", organizationId)
    await deliver("welcome")
    expect((await job("welcome")).status).toBe("skipped")
    expect(mock).not.toHaveBeenCalled()
  })
  it("descarta mensagens vencidas e não cria uma campanha ao reativar", async () => {
    const { deliver, job } = await setup()
    vi.setSystemTime(now + day)
    await deliver("welcome")
    expect((await job("welcome")).status).toBe("skipped")
    expect(mock).not.toHaveBeenCalled()
  })
  it("aguarda 2h e lembra do checkout somente se o pagamento não começou", async () => {
    const { reserve, deliver } = await setup()
    await reserve()
    await deliver("checkout")
    expect(mock).not.toHaveBeenCalled()
    vi.setSystemTime(now + day / 12)
    await deliver("checkout")
    expect(sent().text).toContain("https://branchcommercehub.com/assinatura")
    expect(sent().html).not.toContain("mercadopago.com.br")
  })
  it.each(["pending", "approved", "rejected"] as const)(
    "suprime abandono quando há um pagamento %s",
    async (status) => {
      const { t, reserve, job, deliver } = await setup()
      const p = await reserve()
      await t.mutation(internal.billing.recordPayment, { ...p, status })
      vi.setSystemTime(now + day / 12)
      await deliver("checkout")
      expect((await job("checkout")).status).toBe("skipped")
      expect(mock).not.toHaveBeenCalled()
    },
  )
  it("deduplica a compra, separa os destinatários, lembra em 24h e confirma a renovação", async () => {
    const { t, reserve, jobs, deliver } = await setup()
    const p = await reserve()
    for (let i = 0; i < 3; i++) await t.mutation(internal.billing.recordPayment, p)
    await deliver("approved")
    await deliver("newSale")
    await deliver("incomplete")
    expect(mock).toHaveBeenCalledTimes(2)
    expect(sent().to).toEqual([customer])
    expect(sent().text).toContain("R$ 19,90")
    expect(sent().text).toContain("/branch-hunter")
    expect(sent(1).to).toEqual([adminMail])
    expect(sent(1).text).toContain("/admin/assinaturas")
    vi.setSystemTime(now + day)
    await deliver("incomplete")
    expect(sent(2).text).toContain("Retome o checklist")
    const next = plusMonths(now, 1)
    vi.setSystemTime(next)
    await t.mutation(internal.billing.recordPayment, {
      ...p,
      paymentId: "101",
      cycleAt: next,
      updatedAt: next,
      approvedAt: next,
    })
    await deliver("renewed")
    expect(sent(3).subject).toContain("Renovação confirmada")
    expect((await jobs()).filter((j) => j.kind === "newSale")).toHaveLength(1)
    expect((await jobs()).filter((j) => j.kind === "approved")).toHaveLength(1)
  })
  it("suprime o lembrete de 24h após concluir a configuração", async () => {
    const { owner, t, organizationId, reserve, deliver, job } = await setup()
    const p = await reserve()
    await t.mutation(internal.billing.recordPayment, p)
    await t.run((ctx) =>
      ctx.db.insert("mercadoLivreAccounts", {
        appUserId: "owner",
        organizationId,
        mlUserId: "123",
        accessToken: "fixture",
        refreshToken: "fixture",
        expiresIn: 100,
        expiresAt: now + 100000,
        createdAt: now,
        updatedAt: now,
      }),
    )
    for (const step of ["extension", "costs", "simulation"])
      await owner.mutation(api.onboarding.update, {
        organizationId,
        step,
        action: step === "costs" ? "skip" : "done",
      })
    vi.setSystemTime(now + day)
    await deliver("incomplete")
    expect((await job("incomplete")).status).toBe("skipped")
    expect(mock).not.toHaveBeenCalled()
  })
  it("só avisa sobre recusa enquanto ela continuar pendente", async () => {
    const { t, reserve, job, deliver } = await setup()
    const p = await reserve()
    await t.mutation(internal.billing.recordPayment, {
      ...p,
      status: "rejected",
      approvedAt: undefined,
    })
    await t.mutation(internal.billing.recordPayment, { ...p, updatedAt: now + 1 })
    await deliver("rejected")
    expect((await job("rejected")).status).toBe("skipped")
    expect(mock).not.toHaveBeenCalled()
  })
  it("avisa da recusa e do cancelamento mas não lembra da configuração após desistência", async () => {
    const { t, reserve, job, deliver } = await setup()
    const p = await reserve("gestao")
    await t.mutation(internal.billing.recordPayment, {
      ...p,
      status: "rejected",
      approvedAt: undefined,
    })
    await deliver("rejected")
    expect(sent().subject).toContain("Pagamento recusado")
    await t.mutation(internal.billing.recordPayment, { ...p, updatedAt: now + 1 })
    await t.mutation(internal.billing.recordSubscription, {
      reference: p.reference,
      providerId: p.providerId,
      status: "cancelled",
      updatedAt: now + 2,
    })
    await deliver("cancelled")
    expect(sent(1).subject).toContain("Renovação cancelada")
    vi.setSystemTime(now + day)
    await deliver("incomplete")
    expect((await job("incomplete")).status).toBe("skipped")
    expect(mock).toHaveBeenCalledTimes(2)
  })
  it("preserva o comprador quando outro titular sugere o encontro", async () => {
    const { t, organizationId, reserve, deliver, admin } = await setup()
    const issuer = "https://auth.example.test"
    const other = t.withIdentity({
      subject: "partner",
      issuer,
      email: "socio@loja-ficticia.com.br",
      emailVerified: true,
    })
    await t.run((ctx) =>
      ctx.db.insert("organizationMembers", {
        organizationId,
        role: "owner",
        authUserId: issuer + "|partner",
        status: "active",
        createdAt: now,
        updatedAt: now,
      }),
    )
    const payment = await reserve("mentoria")
    await t.mutation(internal.billing.recordPayment, payment)
    await other.mutation(api.onboarding.update, { organizationId, requestedDate: "2026-12-29" })
    await deliver("meeting")
    expect(sent().to).toEqual([adminMail])
    await admin.mutation(api.billing.schedule, { organizationId, startsAt: now + day })
    await deliver("scheduled")
    expect(sent(1).to).toEqual([customer])
  })
  it("acompanha solicitação, agendamento, aviso de 7 dias e término da mentoria", async () => {
    const { t, owner, admin, organizationId, reserve, jobs, deliver } = await setup()
    const p = await reserve("mentoria")
    await t.mutation(internal.billing.recordPayment, p)
    await deliver("approved")
    expect(sent().text).toContain("R$ 750,00")
    expect(sent().text).toContain("Combine a data")
    for (let i = 0; i < 2; i++)
      await owner.mutation(api.onboarding.update, { organizationId, requestedDate: "2026-12-29" })
    expect((await jobs()).filter((j) => j.kind === "meeting")).toHaveLength(1)
    await deliver("meeting")
    expect(sent(1).to).toEqual([adminMail])
    expect(sent(1).text).toContain("29/12/2026")
    const startsAt = now + day
    const until = plusMonths(startsAt, 3)
    await admin.mutation(api.billing.schedule, { organizationId, startsAt })
    await deliver("scheduled")
    expect(sent(2).text).toContain("29/12/2026")
    expect(sent(2).text).toContain("29/03/2027")
    await deliver("ending")
    expect(mock).toHaveBeenCalledTimes(3)
    vi.setSystemTime(until - 7 * day)
    await deliver("ending")
    await deliver("adminEnding")
    expect(sent(3).to).toEqual([customer])
    expect(sent(4).to).toEqual([adminMail])
    vi.setSystemTime(until)
    await deliver("ended")
    expect(sent(5).text).toContain("sem renovação automática")
  })
  it("não avisa a equipe de uma preferência de data já confirmada", async () => {
    const { t, owner, admin, organizationId, reserve, deliver, job } = await setup()
    await t.mutation(internal.billing.recordPayment, await reserve("mentoria"))
    await owner.mutation(api.onboarding.update, { organizationId, requestedDate: "2026-12-29" })
    await admin.mutation(api.billing.schedule, { organizationId, startsAt: now + day })
    await deliver("meeting")
    expect((await job("meeting")).status).toBe("skipped")
    expect(mock).not.toHaveBeenCalled()
  })
  it("não envia mensagens de acesso após reembolso", async () => {
    const { t, reserve, deliver } = await setup()
    const p = await reserve()
    await t.mutation(internal.billing.recordPayment, p)
    await t.mutation(internal.billing.recordPayment, {
      ...p,
      status: "refunded",
      updatedAt: now + 1,
    })
    await deliver("approved")
    await deliver("newSale")
    vi.setSystemTime(now + day)
    await deliver("incomplete")
    expect(mock).not.toHaveBeenCalled()
  })
  it("reutiliza a chave em falhas de rede e HTTP 429 com espera progressiva", async () => {
    const { job, deliver } = await setup()
    mock
      .mockRejectedValueOnce(new Error(customer))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
    await deliver("welcome")
    await deliver("welcome")
    expect(mock).toHaveBeenCalledTimes(1)
    vi.setSystemTime((await job("welcome")).nextAt)
    await deliver("welcome")
    vi.setSystemTime((await job("welcome")).nextAt)
    await deliver("welcome")
    const row = await job("welcome")
    expect(row).toMatchObject({ status: "accepted", httpStatus: 200, attempts: 3 })
    expect(JSON.stringify(row)).not.toContain(customer)
    for (const [, req] of mock.mock.calls)
      expect(new Headers(req?.headers).get("Idempotency-Key")).toBe("branch/" + row._id)
  })
  it("falhas permanentes viram contagem administrativa e não são repetidas", async () => {
    const { owner, admin, job, deliver } = await setup()
    mock.mockResolvedValueOnce(new Response(customer, { status: 401 }))
    await deliver("welcome")
    await deliver("welcome")
    const row = await job("welcome")
    expect(row).toMatchObject({ status: "failed", attempts: 1, httpStatus: 401 })
    expect(JSON.stringify(row)).not.toContain(customer)
    await expect(owner.query(api.billing.overview, {})).rejects.toThrow()
    expect((await admin.query(api.billing.overview, {})).mail).toEqual({
      configured: true,
      failed: 1,
      limited: false,
    })
    expect(mock).toHaveBeenCalledTimes(1)
  })
  it("limita novas tentativas de respostas ambíguas a cinco envios", async () => {
    const { deliver, job } = await setup()
    mock.mockImplementation(async () => Response.json({ error: "not acknowledged" }))
    for (let i = 0; i < 6; i++) {
      vi.setSystemTime((await job("welcome")).nextAt)
      await deliver("welcome")
    }
    expect(await job("welcome")).toMatchObject({ status: "failed", attempts: 5 })
    expect(mock).toHaveBeenCalledTimes(5)
  })
})
