"use client"
import { useEffect, useState } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { normalizeItemId, mlImageUrl } from "@/lib/mercadolivre/item-images"
import { ProductImage, useProductImages } from "./product-image"
import { Button, Input } from "./primitives"
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  CircleHelp,
  ExternalLink,
  Layers,
  Package,
  RefreshCw,
  Search,
  Store,
  Tag,
  TrendingDown,
  TrendingUp,
} from "lucide-react"
import {
  CompetitionBadge,
  competitionStates,
  ListingStatus,
  ListingType,
  LogisticsBadge,
} from "./marketplace-badges"
import {
  safeListingUrl,
  winnerDifference,
  type CatalogCompetition,
} from "@/lib/mercadolivre/catalog-competition"
type Listing = {
  id: string
  title: string
  secure_thumbnail?: string | null
  price?: number | null
  currency_id?: string | null
  status?: string | null
  sold_quantity?: number | null
  catalog_listing?: boolean | null
  catalog_product_id?: string | null
  competition?: CatalogCompetition | null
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
  const [competitionFilter, setCompetitionFilter] = useState("all")
  const [sort, setSort] = useState("default")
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
    setCompetitionFilter("all")
    setRefresh((r) => r + 1)
  }
  const rows = data?.listings ?? []
  const counts = Object.fromEntries(
    competitionStates.map((state) => [
      state.key,
      rows.filter((row) => (row.competition?.status ?? "unknown") === state.key).length,
    ]),
  )
  const visible = rows
    .filter(
      (row) =>
        !catalog ||
        competitionFilter === "all" ||
        (row.competition?.status ?? "unknown") === competitionFilter,
    )
    .sort((a, b) => {
      if (sort === "price") return (b.price ?? -1) - (a.price ?? -1)
      if (sort === "sales") return (b.sold_quantity ?? -1) - (a.sold_quantity ?? -1)
      if (sort === "gap")
        return (
          (winnerDifference(b.competition) ?? -Infinity) -
          (winnerDifference(a.competition) ?? -Infinity)
        )
      return 0
    })
  const groups = new Map<string, Listing[]>()
  for (const row of visible) {
    const key = catalog
      ? row.competition?.catalog_product_id || row.catalog_product_id || row.id
      : row.id
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  const format = (n?: number | null, currency?: string | null) =>
    n != null && currency === "BRL"
      ? n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
      : "—"
  const total = data?.paging.total
  return (
    <div className="bc-stack">
      <div className="bc-row bc-between bc-market-heading">
        <div>
          <h2>{catalog ? "Disputas de catálogo" : "Seus anúncios"}</h2>
          <p className="bc-subtle">
            {catalog
              ? "Acompanhe a posição dos seus anúncios e compare os preços da disputa."
              : "Acompanhe suas publicações, preços e modalidades de envio."}
          </p>
        </div>
        <Button variant="outline" onClick={reset}>
          <RefreshCw size={15} /> Atualizar
        </Button>
      </div>
      {catalog ? (
        <div className="bc-catalog-summary" aria-label="Status dos anúncios desta página">
          <button
            type="button"
            className="bc-market-stat"
            aria-pressed={competitionFilter === "all"}
            onClick={() => setCompetitionFilter("all")}
          >
            <span className="bc-stat-icon neutral">
              <Layers size={20} />
            </span>
            <span>
              <small>Total no filtro</small>
              <strong>{total?.toLocaleString("pt-BR") ?? "—"}</strong>
            </span>
          </button>
          {competitionStates.map((state) => (
            <button
              key={state.key}
              type="button"
              className="bc-market-stat"
              aria-pressed={competitionFilter === state.key}
              onClick={() => setCompetitionFilter(state.key)}
            >
              <span className={`bc-stat-icon ${state.tone}`}>
                <state.icon size={20} />
              </span>
              <span>
                <small>{state.label}</small>
                <strong>{data ? counts[state.key] : "—"}</strong>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="bc-listing-overview">
          <div className="bc-market-stat">
            <span className="bc-stat-icon positive">
              <Store size={22} />
            </span>
            <span>
              <small>Anúncios no filtro</small>
              <strong>{total?.toLocaleString("pt-BR") ?? "—"}</strong>
            </span>
          </div>
          <div className="bc-market-stat">
            <span className="bc-stat-icon premium">
              <Layers size={22} />
            </span>
            <span>
              <small>Catálogo nesta página</small>
              <strong>{data ? rows.filter((r) => r.catalog_listing).length : "—"}</strong>
            </span>
          </div>
          <div className="bc-market-stat">
            <span className="bc-stat-icon logistics-full">
              <Package size={22} />
            </span>
            <span>
              <small>Full nesta página</small>
              <strong>
                {data
                  ? rows.filter((r) => r.shipping?.logistic_type === "fulfillment").length
                  : "—"}
              </strong>
            </span>
          </div>
        </div>
      )}
      <section className="bc-panel bc-market-toolbar">
        <form
          className="bc-market-filters"
          onSubmit={(e) => {
            e.preventDefault()
            setQ(search.trim())
            reset()
          }}
        >
          <div className="bc-search-field">
            <Search size={17} />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar título ou ID"
              aria-label="Buscar anúncios"
            />
          </div>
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
          <label className="bc-sort-field">
            <ArrowDownUp size={16} />
            <select
              aria-label="Ordenar nesta página"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              <option value="default">Ordem da API</option>
              <option value="price">Maior preço</option>
              <option value="sales">Mais vendidos</option>
              {catalog && <option value="gap">Maior diferença</option>}
            </select>
          </label>
          <Button type="submit">
            <Search size={16} /> Buscar
          </Button>
        </form>
        <div className="bc-row bc-between bc-market-meta">
          <span>
            {data
              ? `Mostrando ${visible.length} de ${rows.length} anúncios desta página`
              : "Consultando Mercado Livre…"}
          </span>
          {data && (
            <span>Atualizado às {new Date(data.fetchedAt).toLocaleTimeString("pt-BR")}</span>
          )}
        </div>
        {catalog && (
          <p className="bc-market-note">
            <CircleHelp size={14} /> Os indicadores de disputa e a ordenação consideram a página
            carregada, não toda a conta.
          </p>
        )}
      </section>
      {error ? (
        <div className="bc-alert error" role="alert">
          {error}
        </div>
      ) : !data ? (
        <div className="bc-panel bc-empty" role="status">
          <RefreshCw className="animate-spin" size={24} /> Consultando a API oficial…
        </div>
      ) : (
        <>
          {!data.complete && (
            <div role="status" className="bc-alert">
              Alguns detalhes dos anúncios não foram retornados pela API.
            </div>
          )}
          {!groups.size ? (
            <div className="bc-panel bc-empty">
              <Package size={30} />
              <strong>Nenhum anúncio encontrado</strong>
              <p>Altere a busca ou os filtros.</p>
            </div>
          ) : (
            <div className="bc-listing-cards">
              {[...groups.entries()].map(([id, list]) => {
                const first = list[0]
                const href = safeListingUrl(first.permalink)
                return (
                  <article className="bc-listing-card" key={id}>
                    <div className="bc-listing-top">
                      <div className="bc-listing-photo">
                        <ProductImage
                          src={
                            mlImageUrl(first.secure_thumbnail) ??
                            images[normalizeItemId(first.id) ?? ""]
                          }
                        />
                      </div>
                      <div className="bc-listing-identity">
                        <h3>{first.title}</h3>
                        <div className="bc-listing-ref">
                          {first.sku && (
                            <span className="bc-sku">
                              <Tag size={12} />
                              {first.sku}
                            </span>
                          )}
                          <span>
                            {catalog && list.length > 1
                              ? `${list.length} anúncios vinculados nesta página`
                              : first.id}
                          </span>
                          {first.catalog_listing && (
                            <span className="bc-chip premium">
                              <Layers size={13} /> Catálogo
                            </span>
                          )}
                        </div>
                        {!catalog && (
                          <div className="bc-listing-badges">
                            <ListingStatus status={first.status} />
                            <ListingType type={first.listing_type_id} />
                            <LogisticsBadge type={first.shipping?.logistic_type} />
                          </div>
                        )}
                      </div>
                      <div className="bc-listing-actions">
                        {catalog && list.length === 1 && (
                          <CompetitionBadge competition={first.competition} />
                        )}
                        {href && (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bc-button bc-button-outline bc-button-size-sm"
                          >
                            <ExternalLink size={14} /> Abrir anúncio
                          </a>
                        )}
                      </div>
                    </div>
                    {catalog ? (
                      <div className="bc-catalog-offers">
                        {list.map((row) => {
                          const c = row.competition
                          const delta = winnerDifference(c)
                          const rowHref = safeListingUrl(row.permalink)
                          return (
                            <div key={row.id} className="bc-catalog-offer">
                              <div className="bc-row bc-between bc-offer-top">
                                <div className="bc-listing-badges">
                                  <CompetitionBadge competition={c} />
                                  <ListingType type={row.listing_type_id} />
                                  <LogisticsBadge type={row.shipping?.logistic_type} />
                                  <span className="bc-subtle">{row.id}</span>
                                </div>
                                {rowHref && list.length > 1 && (
                                  <a
                                    className="bc-icon-link"
                                    href={rowHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`Abrir anúncio ${row.id}`}
                                  >
                                    <ArrowUpRight size={16} />
                                  </a>
                                )}
                              </div>
                              <div className="bc-listing-metrics">
                                <div>
                                  <small>Seu preço</small>
                                  <strong>
                                    {format(
                                      c?.current_price ?? row.price,
                                      c?.currency_id ?? row.currency_id,
                                    )}
                                  </strong>
                                </div>
                                <div>
                                  <small>Preço do ganhador</small>
                                  <strong>
                                    {format(c?.winner?.price, c?.winner?.currency_id)}
                                  </strong>
                                </div>
                                <div>
                                  <small>Diferença de preço</small>
                                  <strong
                                    className={
                                      delta == null
                                        ? ""
                                        : delta > 0
                                          ? "bc-value-negative"
                                          : delta < 0
                                            ? "bc-value-positive"
                                            : ""
                                    }
                                  >
                                    {delta == null ? (
                                      "—"
                                    ) : (
                                      <>
                                        {delta > 0 ? (
                                          <TrendingUp size={15} />
                                        ) : delta < 0 ? (
                                          <TrendingDown size={15} />
                                        ) : null}
                                        {delta > 0 ? "+" : ""}
                                        {format(delta, "BRL")}
                                      </>
                                    )}
                                  </strong>
                                </div>
                                <div>
                                  <small>Preço competitivo (API)</small>
                                  <strong>{format(c?.price_to_win, c?.currency_id)}</strong>
                                </div>
                              </div>
                              {!c && (
                                <p className="bc-market-note">
                                  <CircleHelp size={14} /> A API não confirmou a posição deste
                                  anúncio.
                                </p>
                              )}
                              {c?.status === "listed" && (
                                <p className="bc-market-note">
                                  <CircleHelp size={14} /> O Mercado Livre informa que este anúncio
                                  está listado, mas não está disputando a primeira posição.
                                </p>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="bc-listing-metrics bc-listing-metrics-plain">
                        <div>
                          <small>Preço atual</small>
                          <strong>{format(first.price, first.currency_id)}</strong>
                        </div>
                        <div>
                          <small>Unidades vendidas (API)</small>
                          <strong>{first.sold_quantity?.toLocaleString("pt-BR") ?? "—"}</strong>
                        </div>
                        <div>
                          <small>Identificação SKU</small>
                          <strong className="bc-metric-text">
                            {first.sku ? (
                              <>
                                <CheckCircle2 size={15} className="bc-value-positive" />
                                Informado
                              </>
                            ) : (
                              <>
                                <CircleHelp size={15} /> Não informado
                              </>
                            )}
                          </strong>
                        </div>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}
          <div className="bc-row bc-between bc-pagination">
            <Button
              variant="outline"
              disabled={offset === 0}
              onClick={() => {
                setData(null)
                setError("")
                setCompetitionFilter("all")
                setOffset((o) => Math.max(0, o - data.paging.limit))
              }}
            >
              <ArrowLeft size={16} /> Anterior
            </Button>
            <span className="bc-subtle">Página {Math.floor(offset / data.paging.limit) + 1}</span>
            <Button
              variant="outline"
              disabled={offset + data.paging.limit >= data.paging.total}
              onClick={() => {
                setData(null)
                setError("")
                setCompetitionFilter("all")
                setOffset((o) => o + data.paging.limit)
              }}
            >
              Próxima <ArrowRight size={16} />
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
