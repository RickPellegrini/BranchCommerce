import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GET } from "@/app/api/ml/workspace-ads/route"
import { adsPeriod } from "./product-ads"

const mocks = vi.hoisted(() => ({
  current: vi.fn(),
  connection: vi.fn(),
  recheck: vi.fn(),
  fetch: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "member" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: mocks.current }),
}))
vi.mock("@/lib/mercadolivre/storage", () => ({
  getValidMlConnection: mocks.connection,
  getMlConnectionByAppUser: mocks.recheck,
}))

const org = {
  access: { gestao: true },
  organization: { _id: "one" },
  membership: { role: "finance", authUserId: "member" },
}
const linked = { _id: "account", organizationId: "one", mlUserId: "77", accessToken: "private" }
const advertiser = { advertiser_id: 100, site_id: "MLB", advertiser_name: "private" }
const valid = { cost: 19.9, clicks: 3, total_amount: 245.61, advertising_items_quantity: 2 }
const request = (params = "organizationId=one&month=2026-12") =>
  GET(new Request("https://app.test/api/ml/workspace-ads?" + params))
function reply(data: unknown, status = 200) {
  mocks.fetch.mockResolvedValueOnce(Response.json(data, { status }))
}
function account() {
  reply({ id: 77, site_id: "MLB", email: "private" })
  reply({ advertisers: [{ ...advertiser, site_id: "MLA" }, advertiser] })
}
const first = {
  paging: { limit: 1, total: 2, offset: 0 },
  results: [
    {
      id: 1,
      metrics: { cost: 1.55, clicks: 3, total_amount: 199.25, advertising_items_quantity: 1 },
    },
  ],
}
const last = {
  paging: { limit: 1, total: 2, offset: 1 },
  results: [{ id: 2, metrics: { cost: 2.25, clicks: 9, total_amount: 100.75 } }],
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-30T01:00:00.000Z"))
  vi.resetAllMocks()
  vi.stubGlobal("fetch", mocks.fetch)
  mocks.current.mockResolvedValue(org)
  mocks.connection.mockResolvedValue(linked)
  mocks.recheck.mockResolvedValue(linked)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("Consulta de Product Ads", () => {
  it("usa datas locais inclusivas, inclusive em ano bissexto", () => {
    expect(adsPeriod("2026-11")).toEqual({ from: "2026-11-01", to: "2026-11-30" })
    vi.setSystemTime(new Date("2024-03-01T01:00:00Z"))
    expect(adsPeriod("2024-02")).toEqual({ from: "2024-02-01", to: "2024-02-29" })
    expect(() => adsPeriod("2024-03")).toThrow()
  })
  it.each(["2026-13", "2026-12-03", "2027-01", "2026-09", "2026-12&month=2026-11"])(
    "recusa período ambíguo, futuro ou incompleto %s",
    async (month) => {
      expect((await request("organizationId=one&month=" + month)).ok).toBe(false)
      expect(mocks.fetch).not.toHaveBeenCalled()
    },
  )
  it("consulta o resumo uma vez e só devolve totais da conta, sem credenciais, dados de campanhas ou cache", async () => {
    account()
    reply({ ...first, metrics_summary: valid })
    const response = await request("organizationId=one&month=2026-12&advertiser_id=201")
    expect(response.headers.get("cache-control")).toContain("no-store")
    expect(await response.json()).toEqual({
      ok: true,
      data: {
        organizationId: "one",
        month: "2026-12",
        from: "2026-12-01",
        to: "2026-12-29",
        cost: 19.9,
        clicks: 3,
        revenue: 245.61,
        sales: 2,
      },
    })
    expect(mocks.connection).toHaveBeenCalledWith("member", "one")
    expect(mocks.recheck).toHaveBeenCalledWith("member", "one")
    expect(mocks.fetch).toHaveBeenCalledTimes(3)
    const urls = mocks.fetch.mock.calls.map(([url, options]) => {
      expect(new URL(url).origin).toBe("https://api.mercadolibre.com")
      expect(options).toMatchObject({
        method: "GET",
        redirect: "error",
        cache: "no-store",
        headers: { Authorization: "Bearer private" },
      })
      return new URL(url)
    })
    expect(urls[0].pathname).toBe("/users/me")
    expect(urls[1].pathname + urls[1].search).toBe("/advertising/advertisers?product_id=PADS")
    expect(urls[2].pathname).toBe("/advertising/MLB/advertisers/100/product_ads/campaigns/search")
    expect(mocks.fetch.mock.calls[1][1].headers["Api-Version"]).toBe("1")
    expect(mocks.fetch.mock.calls[2][1].headers["Api-Version"]).toBe("2")
    expect(Object.fromEntries(urls[2].searchParams)).toEqual({
      date_from: "2026-12-01",
      date_to: "2026-12-29",
      limit: "50",
      offset: "0",
      metrics: "cost,clicks,total_amount,advertising_items_quantity",
      metrics_summary: "true",
    })
  })
  it("soma todas as campanhas sem resumo válido e não inventa vendas ausentes", async () => {
    account()
    reply({ ...first, metrics_summary: { cost: null } })
    reply(last)
    expect((await (await request()).json()).data).toMatchObject({
      cost: 3.8,
      clicks: 12,
      revenue: 300,
      sales: null,
    })
    expect(new URL(mocks.fetch.mock.calls[3][0]).searchParams.get("offset")).toBe("1")
  })
  it.each([
    { ...last, paging: { ...last.paging, total: 3 } },
    { ...last, paging: { ...last.paging, offset: 0 } },
    { ...last, results: [] },
    { ...last, results: [{ id: "1", metrics: valid }] },
    { ...last, results: [{ id: 2, advertiser_id: 201, metrics: valid }] },
    { ...last, results: [{ id: 2, metrics: { cost: null } }] },
    { ...last, results: [{ id: 2, metrics: { cost: -1 } }] },
    { ...last, results: [{ id: 2, metrics: { cost: "0" } }] },
  ])("não usa páginas incompletas, duplicadas ou divergentes %#", async (page) => {
    account()
    reply(first)
    reply(page)
    expect((await request()).status).toBe(502)
  })
  it("descarta um resumo incompatível com as campanhas retornadas", async () => {
    account()
    reply({ ...first, paging: { ...first.paging, total: 1 }, metrics_summary: valid })
    expect((await request()).status).toBe(502)
  })
  it("distingue ausência de dados de custo zero confirmado", async () => {
    const empty = { paging: { offset: 0, limit: 50, total: 0 }, results: [] }
    account()
    reply(empty)
    expect((await request()).status).toBe(422)
    account()
    reply({ ...empty, metrics_summary: { cost: 0 } })
    expect((await (await request()).json()).data).toMatchObject({
      cost: 0,
      clicks: null,
      revenue: null,
      sales: null,
    })
    account()
    reply({ ...first, metrics_summary: { cost: 0 } })
    expect((await request()).status).toBe(502)
  })
  it("recusa troca de empresa e papel sem acesso antes de consultar o provedor", async () => {
    expect((await request("organizationId=two&month=2026-12")).status).toBe(403)
    mocks.current.mockResolvedValue({ ...org, membership: { ...org.membership, role: "operator" } })
    expect((await request()).status).toBe(403)
    expect(mocks.connection).not.toHaveBeenCalled()
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
  it("confere usuário ML e empresa vinculados", async () => {
    mocks.connection.mockResolvedValueOnce({ ...linked, organizationId: "two" })
    expect((await request()).status).toBe(409)
    expect(mocks.fetch).not.toHaveBeenCalled()
    reply({ id: 1234 })
    expect((await request()).status).toBe(409)
    expect(mocks.fetch).toHaveBeenCalledTimes(1)
  })
  it.each([
    { advertisers: [advertiser], paging: { offset: 0, total: 2 } },
    { advertisers: [] },
    { advertisers: [{ ...advertiser, site_id: "MLM" }] },
    { advertisers: [advertiser, { ...advertiser, advertiser_id: 901 }] },
    { advertisers: [{ ...advertiser, advertiser_id: "../other" }] },
    { advertisers: [{ ...advertiser, user_id: 79 }] },
  ])("exige um único anunciante brasileiro autorizado %#", async (list) => {
    reply({ id: 77 })
    reply(list)
    expect((await request()).ok).toBe(false)
    expect(mocks.fetch).toHaveBeenCalledTimes(2)
  })
  it("não devolve o resultado se a empresa ou a conexão mudar", async () => {
    account()
    reply({ ...first, metrics_summary: valid })
    mocks.current.mockResolvedValueOnce(org).mockResolvedValueOnce(null)
    expect((await request()).status).toBe(403)
    account()
    reply({ ...first, metrics_summary: valid })
    mocks.recheck.mockResolvedValueOnce({ ...linked, mlUserId: "78" })
    expect((await request()).status).toBe(409)
  })
  it.each([206, 302, 401, 403, 404, 429, 500])(
    "sanitiza erro do provedor %i sem assumir gasto zero",
    async (status) => {
      reply({ id: 77 })
      reply({ message: "private" }, status)
      const response = await request()
      expect(response.ok).toBe(false)
      const data = await response.json()
      expect(data.error).not.toContain("private")
      expect(data.data).toBeUndefined()
    },
  )
})
