// @vitest-environment jsdom
import { createElement } from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { WorkspaceDocuments } from "@/components/workspace/workspace-documents"

const data = vi.hoisted(() => ({
  role: "owner",
  archive: new Map<string, { id: string; name: string; at: number; size: number }[]>(),
  queries: vi.fn(),
  more: "",
  loadMore: vi.fn(),
  organization: {
    _id: "company",
    hiddenDefaultDocumentFolders: ["Contratos"],
    customDocumentFolders: ["Design"],
  },
  documents: ["Design", "Comprovantes", "CCMEI", ""].map((category, index) => ({
    _id: "doc" + index,
    title: "Documento " + index,
    fileName: index + ".pdf",
    category,
    source: category === "Comprovantes" ? "payment_proof" : "administrative",
    fileSize: 256,
    createdAt: 1,
  })),
}))
vi.mock("@clerk/nextjs", () => ({ useUser: () => ({ user: { id: "test" } }) }))
vi.mock("convex/react", () => ({
  useConvex: () => ({}),
  useMutation: () => vi.fn(),
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === "organizations:getCurrent"
      ? { organization: data.organization, membership: { role: data.role } }
      : data.documents,
  usePaginatedQuery: (
    ref: Parameters<typeof getFunctionName>[0],
    scope: { organizationId: string; kind: string } | "skip",
  ) => {
    if (scope === "skip") return { results: [], status: "Exhausted", loadMore: data.loadMore }
    data.queries(getFunctionName(ref), scope)
    return {
      results: data.archive.get(scope.kind) ?? [],
      status: scope.kind === data.more ? "CanLoadMore" : "Exhausted",
      loadMore: data.loadMore,
    }
  },
}))
beforeEach(() => {
  data.role = "owner"
  data.archive.clear()
  data.queries.mockClear()
  data.more = ""
  data.loadMore.mockClear()
})
afterEach(cleanup)
const show = () =>
  render(
    createElement(WorkspaceDocuments, {
      organizationId: "company" as Id<"organizations">,
    }),
  )

it("usa a cor do cartão na coluna Pasta, inclusive em pasta personalizada e comprovantes", () => {
  show()
  const table = within(screen.getByRole("table"))
  expect(table.getAllByRole("columnheader").map((el) => el.textContent)).toEqual([
    "Documento",
    "Pasta",
    "Categoria",
    "Tamanho",
    "Data",
    "Ações",
  ])
  for (const folder of ["Design", "Comprovantes", "CCMEI"]) {
    const card = screen.getByText(folder, { selector: "strong" }).closest("button")!
    const tone = card.querySelector(".bc-folder-icon")?.className.match(/tone-\w+/)?.[0]
    expect(tone).toBeTruthy()
    const icon = table.getByRole("img", { name: "Pasta " + folder })
    expect(icon.classList.contains(tone!)).toBe(true)
    expect(icon.closest("td")?.nextElementSibling?.textContent).toBe(folder)
  }
  expect(table.getByText("Sem pasta")).toBeTruthy()
  expect(table.getAllByRole("button", { name: "Editar" })).toHaveLength(3)
})

it("preserva a cor da pasta quando a lista é filtrada", () => {
  show()
  const before = screen.getByRole("img", { name: "Pasta Design" }).className
  fireEvent.change(screen.getByLabelText("Categoria"), { target: { value: "Design" } })
  expect(screen.getByRole("img", { name: "Pasta Design" }).className).toBe(before)
  expect(screen.getAllByRole("row")).toHaveLength(2)
})

it("reúne os comprovantes e mostra os arquivos operacionais por data com download privado", () => {
  data.archive.set("proof", [{ id: "p1", name: "recibo-op.pdf", at: 7, size: 123 }])
  data.archive.set("invoice", [{ id: "nf1", name: "nota-op.pdf", at: 5, size: 123 }])
  show()
  const table = within(screen.getByRole("table"))
  const rows = table.getAllByRole("row")
  expect(rows).toHaveLength(7)
  expect(rows[1].textContent).toContain("recibo-op")
  expect(rows[2].textContent).toContain("nota-op")
  expect(screen.getAllByRole("option", { name: "Comprovantes" })).toHaveLength(1)
  fireEvent.change(screen.getByLabelText("Categoria"), { target: { value: "Comprovantes" } })
  expect(table.getAllByRole("row")).toHaveLength(3)
  expect(table.getByText("Documento 1")).toBeTruthy()
  expect(table.getAllByRole("img", { name: "Pasta Comprovantes" })).toHaveLength(2)
  const link = table.getByRole("link", { name: /Baixar/ })
  const url = new URL(link.getAttribute("href")!, window.location.origin)
  expect(url.origin).toBe(window.location.origin)
  expect(url.pathname).toBe("/api/files")
  expect(Object.fromEntries(url.searchParams)).toEqual({
    source: "operations",
    organizationId: "company",
    id: "p1",
  })
  expect(link.hasAttribute("download")).toBe(true)
  expect(table.queryByRole("button", { name: /Editar|Arquivar/ })).toBeNull()
})

it("não consulta etiquetas como financeiro e não mostra dados de operação sem acesso", () => {
  data.role = "finance"
  data.archive.set("label", [{ id: "l1", name: "etiqueta-op.pdf", at: 7, size: 123 }])
  data.archive.set("boleto", [{ id: "b1", name: "boleto-op.pdf", at: 6, size: 123 }])
  const view = show()
  expect(data.queries).toHaveBeenCalledWith("ops:archive", {
    organizationId: "company",
    kind: "boleto",
  })
  expect(data.queries).not.toHaveBeenCalledWith(
    "ops:archive",
    expect.objectContaining({ kind: "label" }),
  )
  expect(screen.getByRole("table").textContent).toContain("boleto-op")
  expect(screen.getByRole("table").textContent).not.toContain("etiqueta-op")
  data.queries.mockClear()
  data.role = "viewer"
  view.rerender(
    createElement(WorkspaceDocuments, { organizationId: "company" as Id<"organizations"> }),
  )
  expect(data.queries).not.toHaveBeenCalled()
  expect(view.container.textContent).not.toContain("boleto-op")
})

it("busca mais documentos operacionais quando há uma próxima página", () => {
  data.archive.set("label", [{ id: "l1", name: "etiqueta-op.pdf", at: 7, size: 123 }])
  data.more = "label"
  show()
  expect(screen.getByRole("table").textContent).toContain("etiqueta-op")
  fireEvent.click(screen.getByRole("button", { name: /Carregar mais/i }))
  expect(data.loadMore).toHaveBeenCalledTimes(1)
})
