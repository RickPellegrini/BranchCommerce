// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { getFunctionName } from "convex/server"
import { CompanyLogoSettings } from "@/components/workspace/company-logo"
import { IntegrationCard } from "@/components/workspace/integration-card"
import { MarketplaceCostSettings } from "@/components/workspace/marketplace-cost-settings"
import { OpsPreferences } from "@/components/workspace/ops-workspace"
import type { Id } from "@/convex/_generated/dataModel"

const organizationId = "org_example" as Id<"organizations">
const save = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))

vi.mock("convex/react", () => ({
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => (value: unknown) =>
    save(getFunctionName(ref), value),
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(ref)
    if (name === "ops:preferences") return { reviewAdjustments: true, alertDays: [7, 3, 1] }
    if (name === "finance:getMarketplaceCostDefaults")
      return [{ packaging: 1.5, packagingFull: 1.5, flexCost: 9, taxRate: 4 }]
    throw Error(name)
  },
}))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  save.mockClear()
})

it("permite escolher vários avisos e desligar a conferência de estoque na empresa atual", async () => {
  render(createElement(OpsPreferences, { organizationId }))
  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(3)
  fireEvent.click(screen.getByRole("checkbox", { name: "3 dias" }))
  fireEvent.click(screen.getByRole("checkbox", { name: "2 dias" }))
  fireEvent.click(screen.getByRole("switch", { name: /Conferir ajustes de estoque/ }))
  fireEvent.click(screen.getByRole("button", { name: "Salvar avisos" }))
  await screen.findByText("Preferências salvas.")
  expect(save).toHaveBeenCalledWith("ops:configure", {
    organizationId,
    reviewAdjustments: false,
    alertDays: [7, 2, 1],
  })
  fireEvent.click(screen.getByRole("checkbox", { name: "1 dia" }))
  expect(screen.queryByText("Preferências salvas.")).toBeNull()
})

it("mantém vírgula decimal, zero explícito e valor omitido ao salvar custos", async () => {
  render(createElement(MarketplaceCostSettings, { organizationId }))
  fireEvent.click(screen.getByRole("button", { name: "Ajuda: Custo Flex" }))
  expect(
    screen.getByRole("button", { name: "Ajuda: Custo Flex" }).getAttribute("aria-expanded"),
  ).toBe("true")
  expect(save).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText(/Embalagem por unidade/), { target: { value: "0,75" } })
  fireEvent.change(screen.getByLabelText(/Imposto sobre produtos/), { target: { value: "" } })
  fireEvent.change(screen.getByLabelText(/Custo próprio/), { target: { value: "0" } })
  fireEvent.change(screen.getByLabelText("Válidos desde"), { target: { value: "2025-03-04" } })
  fireEvent.click(screen.getByRole("button", { name: "Salvar custos padrão" }))
  await screen.findByText("Custos padrão salvos.")
  expect(save).toHaveBeenCalledWith("finance:setMarketplaceCostDefaults", {
    organizationId,
    packaging: 0.75,
    flexCost: 0,
    validFrom: "2025-03-04",
  })
})

it("restringe a edição da identidade aos gestores e recusa arquivos inválidos antes do envio", async () => {
  const props = { organizationId, name: "Loja", logo: "logo.webp" }
  const { rerender } = render(createElement(CompanyLogoSettings, { ...props, managers: false }))
  expect(screen.queryByRole("button")).toBeNull()
  rerender(createElement(CompanyLogoSettings, { ...props, managers: true }))
  fireEvent.change(screen.getByLabelText("Selecionar logo"), {
    target: { files: [new File(["x"], "arquivo.txt", { type: "text/plain" })] },
  })
  await screen.findByText(/Use PNG, JPG ou WebP/)
  expect(save).not.toHaveBeenCalled()
})

it("mantém os controles de conexão restritos e pede confirmação antes de desconectar", async () => {
  const connection = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      ok: true,
      data: {
        organizationId,
        configured: true,
        connected: true,
        verified: true,
        nickname: "LOJA",
        sellerId: "123",
      },
    }),
  })
  vi.stubGlobal("fetch", connection)
  const { rerender } = render(
    createElement(IntegrationCard, { organizationId, managers: false, settings: true }),
  )
  await screen.findByText("Conectado")
  expect(screen.queryByRole("link", { name: "Reconectar" })).toBeNull()
  expect(screen.queryByRole("button", { name: "Desconectar" })).toBeNull()
  rerender(createElement(IntegrationCard, { organizationId, managers: true, settings: true }))
  expect(screen.getByRole("link", { name: "Reconectar" }).getAttribute("href")).toBe(
    "/api/ml/connect?organizationId=org_example",
  )
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false)
  fireEvent.click(screen.getByRole("button", { name: "Desconectar" }))
  expect(confirm).toHaveBeenCalledOnce()
  expect(connection).toHaveBeenCalledOnce()
})
