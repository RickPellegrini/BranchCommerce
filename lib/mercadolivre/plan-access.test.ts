import { beforeEach, expect, it, vi } from "vitest"
import { GET as catalog } from "@/app/api/ml/catalog-offers/route"
import { GET as flex } from "@/app/api/ml/catalog-flex/route"
import { GET as quote } from "@/app/api/ml/quote/route"
import { GET as item } from "@/app/api/ml/calculator-item/route"
import { GET as account } from "@/app/api/ml/workspace-account/route"
import { GET as download } from "@/app/api/branch-hunter/download/route"
import { GET as context } from "@/app/api/workspace/context/route"
import { GET as orders } from "@/app/api/ml/workspace-orders/route"
import { GET as listings } from "@/app/api/ml/workspace-listings/route"
import { GET as summaries } from "@/app/api/ml/workspace-sales-summary/route"
import { GET as images } from "@/app/api/ml/workspace-item-images/route"
import { GET as shipping } from "@/app/api/ml/shipping-validation/route"

const mocks = vi.hoisted(() => ({
  current: vi.fn(),
  getMlConnectionByAppUser: vi.fn(),
  getValidMlConnection: vi.fn(),
  fetchMlApi: vi.fn(),
  pilot: vi.fn(),
}))
vi.mock("@/lib/auth/server", () => ({ requireAuthenticatedAppUserId: async () => "user" }))
vi.mock("@/lib/auth/convex-http", () => ({
  getConvexHttpClient: async () => ({ query: mocks.current }),
}))
vi.mock("@/lib/mercadolivre/storage", () => mocks)
vi.mock("@/lib/branch-hunter/stock-access", () => ({ canCheckPurchaseLimits: mocks.pilot }))

const company = {
  organization: { _id: "org", name: "Teste" },
  membership: { role: "owner", authUserId: "user" },
}
const access = { hunter: true, gestao: false, enforced: true }
const request = (query = "") => new Request("https://local.test/api/?organizationId=org" + query)
const unchanged = () => {
  expect(mocks.getValidMlConnection).not.toHaveBeenCalled()
  expect(mocks.getMlConnectionByAppUser).not.toHaveBeenCalled()
  expect(mocks.fetchMlApi).not.toHaveBeenCalled()
  expect(mocks.pilot).not.toHaveBeenCalled()
}
beforeEach(() => vi.resetAllMocks())
it.each([undefined, { hunter: false, gestao: false, enforced: true }])(
  "não fornece download nem consultas sem autorização do plano (%j)",
  async (access) => {
    mocks.current.mockResolvedValue({ ...company, access })
    for (const [route, params] of [
      [catalog, "&product_id=MLB123"],
      [flex, "&product_id=MLB7&candidate_ids=MLB1"],
      [item, "&item_id=MLB111"],
      [quote, "&price=99&category_id=MLB123&listing_type_id=gold_special"],
      [account, ""],
      [download, ""],
    ] as const) {
      expect((await route(request(params))).status).toBe(403)
    }
    unchanged()
  },
)
it("não aceita o plano indicado no URL, mesmo que o assinante Hunter seja proprietário", async () => {
  mocks.current.mockResolvedValue({ ...company, access })
  for (const route of [orders, listings, summaries, images, shipping]) {
    expect(
      (await route(request("&gestao=true&feature=hunter&ids=MLB111&month=2026-01"))).status,
    ).toBe(403)
  }
  unchanged()
})
it("mantém o contexto e a configuração da conta para o assinante Hunter", async () => {
  mocks.current.mockResolvedValue({ ...company, access })
  mocks.getMlConnectionByAppUser.mockResolvedValue(null)
  const data = (await (await context()).json()).data
  expect(data).toEqual({ organizationId: "org", name: "Teste", role: "owner", access })
  expect((await account(request())).status).toBe(200)
  expect(mocks.getMlConnectionByAppUser).toHaveBeenCalledWith("user", "org", "hunter")
  expect(mocks.fetchMlApi).not.toHaveBeenCalled()
})
it.each(["finance", "stock", "purchasing"])(
  "aplica a permissão do download também ao contexto e às consultas para %s",
  async (role) => {
    mocks.current.mockResolvedValue({
      ...company,
      access,
      membership: { ...company.membership, role },
    })
    expect((await (await context()).json()).data.access.hunter).toBe(false)
    expect((await download(request())).status).toBe(403)
    expect((await catalog(request("&product_id=MLB123"))).status).toBe(403)
    expect(
      (await quote(request("&price=99&category_id=MLB123&listing_type_id=gold_special"))).status,
    ).toBe(403)
    unchanged()
  },
)
