import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GET } from "@/app/api/workspace/context/route"

const { client, query } = vi.hoisted(() => ({ client: vi.fn(), query: vi.fn() }))
vi.mock("@/lib/auth/convex-http", () => ({ getConvexHttpClient: client }))

const current = {
  membership: { _id: "membership-1", role: "owner", email: "private@example.test" },
  organization: { _id: "org-1", name: "Empresa" },
  access: { hunter: true, gestao: true, enforced: true },
}
const popup = new Request(
  "https://example.test/api/workspace/context?hunter=popup&organizationId=other",
)
const costs = { taxRate: 4, packaging: 0.5, flexCost: 12.9 }

beforeEach(() => {
  client.mockReset().mockResolvedValue({ query })
  query.mockReset()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-30T02:59:59Z"))
})

afterEach(() => vi.useRealTimers())

describe("Contexto da extensão Hunter", () => {
  it("exige login e uma empresa ativa", async () => {
    client.mockRejectedValueOnce(new Error("auth"))
    expect((await GET(popup)).status).toBe(401)
    expect(client).toHaveBeenCalledWith({ requireAuth: true })
    query.mockResolvedValueOnce(null)
    expect((await GET(popup)).status).toBe(403)
    expect(query).toHaveBeenCalledTimes(1)
  })

  it("isola preferências por vínculo e empresa sem consultar custos no contexto normal", async () => {
    query.mockResolvedValueOnce(current)
    const response = await GET()
    const { data } = await response.json()
    expect(response.headers.get("cache-control")).toContain("no-store")
    expect(data).toEqual({
      name: "Empresa",
      role: "owner",
      organizationId: "org-1",
      access: current.access,
      hunterProfile: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    query.mockResolvedValueOnce({
      ...current,
      membership: { ...current.membership, email: "changed@example.test" },
    })
    expect((await (await GET()).json()).data.hunterProfile).toBe(data.hunterProfile)
    for (const variant of [
      { membership: { ...current.membership, _id: "membership-2" } },
      { organization: { ...current.organization, _id: "org-2" } },
    ]) {
      query.mockResolvedValueOnce({ ...current, ...variant })
      const { data: other } = await (await GET()).json()
      expect(other.hunterProfile).toMatch(/^[0-9a-f]{64}$/)
      expect(other.hunterProfile).not.toBe(data.hunterProfile)
    }
    expect(query).toHaveBeenCalledTimes(4)
  })

  it.each([
    { membership: { role: "owner" } },
    { membership: { ...current.membership, _id: " " } },
    { organization: { ...current.organization, _id: "" } },
    { access: { ...current.access, hunter: false } },
    { membership: { ...current.membership, role: "finance" } },
    { membership: { ...current.membership, role: "stock" } },
    { membership: { ...current.membership, role: "purchasing" } },
  ])("omite perfil e custos sem vínculo válido ou autorização (%#)", async (variant) => {
    query.mockResolvedValueOnce({ ...current, ...variant })
    const { data } = await (await GET(popup)).json()
    expect(data).not.toHaveProperty("hunterProfile")
    expect(data).not.toHaveProperty("defaults")
    expect(query).toHaveBeenCalledTimes(1)
  })

  it.each(["viewer", "operator"])(
    "permite preferências pessoais sem consultar custos para %s",
    async (role) => {
      query.mockResolvedValueOnce({ ...current, membership: { ...current.membership, role } })
      const { data } = await (await GET(popup)).json()
      expect(data.hunterProfile).toMatch(/^[0-9a-f]{64}$/)
      expect(data).not.toHaveProperty("defaults")
      expect(query).toHaveBeenCalledTimes(1)
    },
  )

  it.each(["owner", "admin"])("mostra ao %s só os padrões vigentes em São Paulo", async (role) => {
    const future = { taxRate: null, packaging: 0, flexCost: 0 }
    const entries = [
      { ...future, validFrom: "2026-12-30" },
      { ...costs, validFrom: "2026-12-29", packagingFull: 2 },
      { ...costs, validFrom: "2026-12-01", flexCost: 22 },
    ]
    for (const expected of [costs, future]) {
      query
        .mockResolvedValueOnce({ ...current, membership: { ...current.membership, role } })
        .mockResolvedValueOnce(entries)
      const { data } = await (await GET(popup)).json()
      expect(data.defaults).toEqual(expected)
      vi.setSystemTime(new Date("2026-12-30T03:00:00Z"))
    }
    expect(getFunctionName(query.mock.calls[1][0])).toBe("finance:getMarketplaceCostDefaults")
    expect(query.mock.calls[1][1]).toEqual({ organizationId: "org-1" })
  })

  it.each([12.9, 0, null])(
    "no plano Hunter consulta apenas o Flex vigente (%s)",
    async (flexCost) => {
      query
        .mockResolvedValueOnce({ ...current, access: { ...current.access, gestao: false } })
        .mockResolvedValueOnce(flexCost)
      const { data } = await (await GET(popup)).json()
      expect(data.defaults).toEqual(
        flexCost === null ? null : { taxRate: null, packaging: null, flexCost },
      )
      expect(getFunctionName(query.mock.calls[1][0])).toBe("finance:getHunterFlexCost")
      expect(query.mock.calls[1][1]).toEqual({ organizationId: "org-1" })
      expect(query).toHaveBeenCalledTimes(2)
    },
  )

  it("preserva o acesso sem custos atuais ou se a consulta de custos falhar", async () => {
    for (const result of [
      null,
      [],
      [{ ...costs, validFrom: "2026-12-30" }],
      new Error("indisponível"),
    ]) {
      query.mockResolvedValueOnce(current)
      if (result instanceof Error) query.mockRejectedValueOnce(result)
      else query.mockResolvedValueOnce(result)
      const response = await GET(popup)
      expect(response.status).toBe(200)
      const { data } = await response.json()
      expect(data.hunterProfile).toMatch(/^[0-9a-f]{64}$/)
      expect(data.access.hunter).toBe(true)
      expect(data.defaults).toBeNull()
    }
  })
})
