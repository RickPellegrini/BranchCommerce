"use client"
import { allowedPage, settingsHref } from "@/lib/tenant/navigation"
import { HelpHint } from "./help-hint"
import Link from "next/link"
import { useEffect, useState } from "react"
import { useQuery, useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { api } from "@/convex/_generated/api"
import { ListingCostEditor } from "./listing-cost-editor"
import { ListingMargin, useMarginTarget } from "./listing-margin"
import {
  canGroupCosts,
  createQuoteQueue,
  currentForListing,
  type ListingTerms,
} from "@/lib/mercadolivre/listing-margin"
import type { Id } from "@/convex/_generated/dataModel"
import { normalizeItemId, mlImageUrl } from "@/lib/mercadolivre/item-images"
import { ProductImage, useProductImages } from "./product-image"
import { Button, Input } from "./primitives"
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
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
type Listing = ListingTerms & {
  title: string
  secure_thumbnail?: string | null
  status?: string | null
  sold_quantity?: number | null
  catalog_listing?: boolean | null
  catalog_product_id?: string | null
  competition?: CatalogCompetition | null
  permalink?: string | null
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
        const first: Result = j.data
        // For ordinary accounts, load the entire filtered list before grouping, so the
        // catalogue and traditional listings can be on different provider pages.
        if (
          !catalog &&
          offset === 0 &&
          first.paging.total > first.paging.limit &&
          first.paging.total <= 200
        ) {
          const extra: Result[] = []
          for (
            let start = first.paging.limit;
            start < first.paging.total;
            start += first.paging.limit
          ) {
            const pageParams = new URLSearchParams(params)
            pageParams.set("offset", String(start))
            const response = await fetch(`/api/ml/workspace-listings?${pageParams}`, {
              signal: controller.signal,
              cache: "no-store",
            })
            const next = await response.json()
            if (
              !response.ok ||
              !next.ok ||
              next.data.organizationId !== organizationId ||
              next.data.paging.total !== first.paging.total ||
              next.data.paging.offset !== start
            )
              break
            extra.push(next.data)
          }
          const all = [first, ...extra]
          const merged = [...new Map(all.flatMap((p) => p.listings).map((r) => [r.id, r])).values()]
          if (merged.length === first.paging.total && all.every((p) => p.complete)) {
            if (!controller.signal.aborted)
              setData({
                ...first,
                listings: merged,
                paging: { ...first.paging, limit: first.paging.total },
              })
            return
          }
        }
        if (!controller.signal.aborted) setData(first)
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
  const current = useQuery(api.organizations.getCurrent, {})
  const canCost =
    current?.organization._id === organizationId &&
    ["owner", "admin", "finance"].includes(current.membership.role)
  const costInputs = rows
    .filter((r) => !r.hasVariations)
    .map((r) => ({
      itemId: r.id,
      ...(r.sku ? { sku: r.sku } : {}),
      ...(r.catalog_product_id ? { catalogId: r.catalog_product_id } : {}),
    }))
  const costs = useQuery(
    api.finance.getListingCosts,
    canCost && !catalog && data?.organizationId === organizationId
      ? { organizationId, listings: costInputs }
      : "skip",
  )
  const defaults = useQuery(
    api.finance.getMarketplaceCostDefaults,
    canCost && !catalog ? { organizationId } : "skip",
  )
  const [enqueue] = useState(createQuoteQueue)
  const { target, control } = useMarginTarget(organizationId)
  const byItem = new Map(costs?.results.map((info) => [info.itemId, info]))
  const [pendingOnly, setPendingOnly] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importDate, setImportDate] = useState(
    new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date()),
  )
  const [importError, setImportError] = useState("")
  const [importBusy, setImportBusy] = useState(false)
  const saveCosts = useMutation(api.finance.saveProductCosts)
  const importable =
    costs?.results.filter((x) => !x.current && x.legacy !== null && !x.conflict) ?? []
  const counts = Object.fromEntries(
    competitionStates.map((state) => [
      state.key,
      rows.filter((row) => (row.competition?.status ?? "unknown") === state.key).length,
    ]),
  )
  const visible = rows
    .filter((row) => !pendingOnly || !currentForListing(row, byItem.get(row.id)?.current))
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
    const skuMatches =
      row.sku && !row.hasVariations ? rows.filter((r) => r.sku === row.sku && !r.hasVariations) : []
    const catalogs = new Set(
      skuMatches.flatMap((r) => (r.catalog_product_id ? [r.catalog_product_id] : [])),
    )
    const key = catalog
      ? row.competition?.catalog_product_id || row.catalog_product_id || row.id
      : row.sku &&
          !row.hasVariations &&
          catalogs.size <= 1 &&
          (!costs || canGroupCosts(skuMatches, byItem))
        ? "sku:" + row.sku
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
          <div className="bc-help-title">
            <h2>{catalog ? "Disputas de catálogo" : "Seus anúncios"}</h2>
            <HelpHint label={catalog ? "Disputas de catálogo" : "Seus anúncios"}>
              {catalog
                ? "Compare sua oferta com a oferta vencedora quando os dados estiverem disponíveis."
                : canCost
                  ? "Acompanhe preço, envio e vínculo de cada anúncio com o custo do SKU."
                  : "Acompanhe preço, envio e SKU de cada anúncio."}
            </HelpHint>
          </div>
          <p className="bc-subtle">
            {catalog
              ? "Acompanhe a posição dos seus anúncios e compare os preços da disputa."
              : canCost
                ? "Confira os preços e custos de cada oferta."
                : "Confira os preços e a logística de cada oferta."}
          </p>
        </div>
        <Button variant="outline" onClick={reset}>
          <RefreshCw size={15} /> Atualizar
        </Button>
      </div>
      {!catalog && canCost && costs && importable.length > 0 && (
        <section className="bc-panel">
          <div className="bc-row bc-between">
            <div>
              <strong>Recuperamos seus custos anteriores</strong>
              <p className="bc-subtle">
                {importable.length} anúncios com valor encontrado na base anterior, prontos para
                confirmar.
              </p>
            </div>
            <Button variant="outline" onClick={() => setImportOpen(!importOpen)}>
              {importOpen ? "Fechar" : "Usar custos anteriores"}
            </Button>
          </div>
          {importOpen && (
            <form
              className="bc-cost-edit"
              onSubmit={async (e) => {
                e.preventDefault()
                setImportBusy(true)
                setImportError("")
                const share = new FormData(e.currentTarget).get("share") === "on"
                try {
                  const byPrice = new Map<number, typeof costInputs>()
                  for (const c of importable) {
                    const listing = costInputs.find((x) => x.itemId === c.itemId)
                    if (listing && c.legacy !== null)
                      byPrice.set(c.legacy, [...(byPrice.get(c.legacy) ?? []), listing])
                  }
                  for (const [unitCost, listings] of byPrice)
                    for (let i = 0; i < listings.length; i += 100)
                      await saveCosts({
                        organizationId,
                        listings: listings.slice(i, i + 100),
                        validFrom: importDate,
                        unitCost,
                        fromLegacy: true,
                        shareReference: share,
                      })
                  setImportOpen(false)
                } catch (err) {
                  setImportError(
                    err instanceof ConvexError && typeof err.data === "string"
                      ? err.data
                      : "Falha ao importar. Confira os custos já salvos.",
                  )
                } finally {
                  setImportBusy(false)
                }
              }}
            >
              <label className="bc-field">
                Válidos desde
                <Input
                  type="date"
                  required
                  max={new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(
                    new Date(),
                  )}
                  value={importDate}
                  onChange={(e) => setImportDate(e.target.value)}
                />
              </label>
              <p className="bc-subtle">
                Confirme desde quando o custo vale. Só entram anúncios sem variações com o mesmo
                código de anúncio e SKU do estoque anterior.
              </p>
              {costs.canShare && (
                <label className="bc-row text-sm">
                  <input name="share" type="checkbox" /> Permitir que outras empresas usem esses
                  custos como referência de catálogo
                </label>
              )}
              {importError && <p className="bc-alert error">{importError}</p>}
              <Button disabled={importBusy} type="submit">
                {importBusy ? "Registrando…" : "Confirmar custos anteriores"}
              </Button>
            </form>
          )}
        </section>
      )}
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
              <option value="default">Ordem padrão</option>
              <option value="price">Maior preço</option>
              {canCost && <option value="sales">Mais vendidos</option>}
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
        {!catalog && canCost && (
          <>
            <div className="bc-row bc-between mt-3">
              <label className="bc-row text-sm">
                <input
                  type="checkbox"
                  checked={pendingOnly}
                  onChange={(e) => setPendingOnly(e.target.checked)}
                />{" "}
                Somente anúncios sem custo configurado
              </label>
              {control}
            </div>
            {defaults?.length === 0 && (
              <p className="mt-2 text-sm text-muted-foreground">
                Para preencher embalagem, imposto e custo Flex automaticamente,{" "}
                {allowedPage(current.membership.role, "settings") ? (
                  <Link className="underline text-primary" href={settingsHref("custos")}>
                    configure os custos padrão da empresa
                  </Link>
                ) : (
                  "peça ao administrador que configure os custos padrão da empresa"
                )}
                .
              </p>
            )}
          </>
        )}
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
          <RefreshCw className="animate-spin" size={24} /> Sincronizando anúncios…
        </div>
      ) : (
        <>
          {!data.complete && (
            <div role="status" className="bc-alert">
              Alguns detalhes dos anúncios estão indisponíveis.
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
                            {list.length > 1 ? `${list.length} anúncios · mesmo produto` : first.id}
                          </span>
                          {catalog && first.catalog_listing && (
                            <span className="bc-chip premium">
                              <Layers size={13} /> Catálogo
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="bc-listing-actions">
                        {catalog && list.length === 1 && (
                          <CompetitionBadge competition={first.competition} />
                        )}
                        {href && list.length === 1 && (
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
                                {canCost && (
                                  <div>
                                    <small>Preço para competir</small>
                                    <strong>{format(c?.price_to_win, c?.currency_id)}</strong>
                                  </div>
                                )}
                              </div>
                              {!c && (
                                <p className="bc-market-note">
                                  <CircleHelp size={14} /> O Mercado Livre não confirmou a posição
                                  deste anúncio.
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
                      <div className="bc-catalog-offers">
                        {list.map((row) => (
                          <div className="bc-catalog-offer" key={row.id}>
                            <div className="bc-row bc-between">
                              <div className="bc-listing-badges">
                                <ListingStatus status={row.status} />
                                <ListingType type={row.listing_type_id} />
                                <LogisticsBadge type={row.shipping?.logistic_type} />
                                {row.catalog_listing && (
                                  <span className="bc-chip premium">
                                    <Layers size={13} /> Catálogo
                                  </span>
                                )}
                                {list.length > 1 && <span className="bc-subtle">{row.id}</span>}
                                {canCost && (
                                  <span className="bc-subtle">
                                    {row.sold_quantity?.toLocaleString("pt-BR") ?? "—"} un. vendidas
                                  </span>
                                )}
                              </div>
                              {list.length > 1 && safeListingUrl(row.permalink) && (
                                <a
                                  className="bc-icon-link"
                                  href={safeListingUrl(row.permalink)!}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label="Abrir anúncio"
                                >
                                  <ExternalLink size={15} />
                                </a>
                              )}
                            </div>
                            {canCost && !row.hasVariations && costs && defaults !== undefined ? (
                              <ListingMargin
                                organizationId={organizationId}
                                row={row}
                                current={byItem.get(row.id)?.current ?? null}
                                defaults={defaults?.[0] ?? null}
                                target={target}
                                enqueue={enqueue}
                              />
                            ) : (
                              <div className="bc-listing-metrics">
                                <div>
                                  <small>Preço atual</small>
                                  <strong>{format(row.price, row.currency_id)}</strong>
                                </div>
                                {canCost && !row.hasVariations && (
                                  <p className="bc-market-note" role="status">
                                    Carregando custos…
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {canCost &&
                      costs &&
                      !catalog &&
                      (list.some((r) => r.hasVariations) ? (
                        <p className="bc-market-note">
                          Este anúncio tem variações. O custo por variação ainda não está
                          disponível.
                        </p>
                      ) : (
                        <ListingCostEditor
                          organizationId={organizationId}
                          listings={costInputs.filter((r) => list.some((l) => l.id === r.itemId))}
                          info={list.flatMap((row) => {
                            const entry = byItem.get(row.id)
                            if (!entry) return []
                            return [{ ...entry, current: currentForListing(row, entry.current) }]
                          })}
                          canShare={costs.canShare}
                        />
                      ))}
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
