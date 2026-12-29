// @vitest-environment jsdom
import { createElement } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { Id } from "@/convex/_generated/dataModel"
import { ProductAdsSpend } from "@/components/workspace/product-ads-spend"

const organizationId = "companyA" as Id<"organizations">
const scope = { organizationId, month: "2026-12" }
const report = {
  ...scope,
  from: "2026-12-01",
  to: "2026-12-29",
  cost: 41.65,
  clicks: 42,
  revenue: 113.96,
}
const click = () => fireEvent.click(screen.getByRole("button", { name: "Consultar Mercado Ads" }))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("consulta o mês somente por solicitação e não lança valores ao conferir", async () => {
  const get = vi.fn().mockResolvedValue(Response.json({ ok: true, data: report }))
  vi.stubGlobal("fetch", get)
  const { rerender } = render(createElement(ProductAdsSpend, scope))
  expect(get).not.toHaveBeenCalled()
  click()
  const content = (await screen.findByRole("status")).textContent
  expect(content).toContain("01/12/2026 a 29/12/2026")
  expect(content).toContain("41,65")
  expect(content).toContain("113,96")
  expect(get.mock.calls).toEqual([
    ["/api/ml/workspace-ads?organizationId=companyA&month=2026-12", { cache: "no-store" }],
  ])
  rerender(
    createElement(ProductAdsSpend, { ...scope, organizationId: "companyB" as Id<"organizations"> }),
  )
  expect(screen.queryByRole("status")).toBeNull()
})
it.each([
  { month: "2026-11" },
  { organizationId: "companyB" },
  { from: "2026-11-30" },
  { cost: null },
])("descarta retorno divergente %j", async (change) => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ ok: true, data: { ...report, ...change } })),
  )
  render(createElement(ProductAdsSpend, scope))
  click()
  expect((await screen.findByRole("alert")).textContent).toContain("Não foi possível")
  expect(screen.queryByRole("status")).toBeNull()
})
