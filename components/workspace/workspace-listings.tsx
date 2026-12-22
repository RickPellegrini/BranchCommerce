"use client"
import { useEffect, useState } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { normalizeItemId, mlImageUrl } from "@/lib/mercadolivre/item-images"
import { ProductCell, useProductImages } from "./product-image"
import { Button, Input, Section } from "./primitives"
type Listing = {
  id: string
  title: string
  secure_thumbnail?: string | null
  price?: number | null
  currency_id?: string | null
  status?: string | null
  sold_quantity?: number | null
  catalog_listing?: boolean | null
  listing_type_id?: string | null
  permalink?: string | null
  shipping?: { logistic_type?: string | null } | null
  sku?: string | null
}
type Result = {
  organizationId: string
  paging: { total: number; offset: number; limit: number }
  listings: Listing[]
  complete: boolean
  fetchedAt: string
}
export function WorkspaceListings({
  organizationId,
  catalog,
}: {
  organizationId: Id<"organizations">
  catalog: boolean
}) {
  const [status, setStatus] = useState("active"),
    [search, setSearch] = useState(""),
    [q, setQ] = useState(""),
    [offset, setOffset] = useState(0),
    [refresh, setRefresh] = useState(0)
  const [data, setData] = useState<Result | null>(null),
    [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({
      organizationId,
      status,
      offset: String(offset),
      catalog: String(catalog),
      q,
    })
    fetch(`/api/ml/workspace-listings?${params}`, { signal: controller.signal, cache: "no-store" })
      .then(async (r) => {
        const j = await r.json()
        if (!r.ok || !j.ok || j.data.organizationId !== organizationId)
          throw Error(j.error ?? "Resposta inválida.")
        if (!controller.signal.aborted) setData(j.data)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message)
      })
    return () => controller.abort()
  }, [organizationId, status, offset, catalog, q, refresh])
  const images = useProductImages(
    organizationId,
    data?.listings.filter((row) => !mlImageUrl(row.secure_thumbnail)).map((row) => row.id) ?? [],
  )
  function reset() {
    setData(null)
    setError("")
    setOffset(0)
    setRefresh((r) => r + 1)
  }
  return (
    <Section
      title={catalog ? "Anúncios de catálogo" : "Anúncios da conta"}
      description="Dados retornados diretamente da conta Mercado Livre vinculada."
    >
      <form
        className="bc-row mb-4"
        onSubmit={(e) => {
          e.preventDefault()
          setQ(search.trim())
          reset()
        }}
      >
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar título ou ID"
          aria-label="Buscar anúncios"
        />
        <select
          aria-label="Status do anúncio"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value)
            reset()
          }}
        >
          <option value="active">Ativos</option>
          <option value="paused">Pausados</option>
          <option value="closed">Encerrados</option>
        </select>
        <Button type="submit">Buscar</Button>
        <Button type="button" variant="outline" onClick={reset}>
          Atualizar
        </Button>
      </form>
      {error ? (
        <p role="alert" className="bc-alert">
          {error}
        </p>
      ) : !data ? (
        <p className="bc-subtle">Consultando anúncios…</p>
      ) : (
        <>
          <div className="bc-row bc-between mb-4">
            <strong>{data.paging.total.toLocaleString("pt-BR")} anúncios no filtro</strong>
            <span className="bc-subtle">
              Atualizado {new Date(data.fetchedAt).toLocaleTimeString("pt-BR")}
            </span>
          </div>
          {!data.complete && (
            <p role="status" className="bc-alert">
              Alguns detalhes não foram retornados pela API.
            </p>
          )}
          {data.listings.length === 0 ? (
            <p className="bc-empty">Nenhum anúncio retornado neste filtro.</p>
          ) : (
            <div className="bc-table-wrap">
              <table className="bc-table">
                <thead>
                  <tr>
                    <th>Produto</th>
                    <th>Preço</th>
                    <th>Unidades vendidas</th>
                    <th>Modalidade</th>
                    <th>Logística</th>
                  </tr>
                </thead>
                <tbody>
                  {data.listings.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <ProductCell
                          title={row.title}
                          src={
                            mlImageUrl(row.secure_thumbnail) ??
                            images[normalizeItemId(row.id) ?? ""]
                          }
                        />
                        <div className="bc-subtle">
                          {row.id}
                          {row.sku ? ` · SKU ${row.sku}` : ""}
                          {row.catalog_listing ? " · Catálogo" : ""}
                        </div>
                      </td>
                      <td>
                        {row.price != null && row.currency_id === "BRL"
                          ? row.price.toLocaleString("pt-BR", {
                              style: "currency",
                              currency: "BRL",
                            })
                          : (row.price ?? "—")}
                      </td>
                      <td>{row.sold_quantity ?? "—"}</td>
                      <td>
                        {row.listing_type_id === "gold_pro"
                          ? "Premium"
                          : row.listing_type_id === "gold_special"
                            ? "Clássico"
                            : (row.listing_type_id ?? "—")}
                      </td>
                      <td>{row.shipping?.logistic_type ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="bc-row bc-between mt-4">
            <Button
              variant="outline"
              disabled={offset === 0}
              onClick={() => {
                setData(null)
                setError("")
                setOffset((o) => Math.max(0, o - data.paging.limit))
              }}
            >
              Anterior
            </Button>
            <Button
              variant="outline"
              disabled={offset + data.paging.limit >= data.paging.total}
              onClick={() => {
                setData(null)
                setError("")
                setOffset((o) => o + data.paging.limit)
              }}
            >
              Próxima
            </Button>
          </div>
        </>
      )}
    </Section>
  )
}
