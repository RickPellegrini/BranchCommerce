"use client"
import { settingsHref } from "@/lib/tenant/navigation"
import { useEffect, useState, useSyncExternalStore } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { OrderProduct, OrderStatus, useProductImages } from "./product-image"
import { Button } from "./primitives"
import {
  ShoppingBag,
  Store,
  Layers,
  RefreshCw,
  Settings2,
  ArrowLeft,
  ArrowRight,
} from "lucide-react"
import Link from "next/link"
import { WorkspaceListings } from "./workspace-listings"

type Order = {
  id: string | number
  status?: string | null
  date_created?: string | null
  total_amount?: number | null
  currency_id?: string | null
  order_items?: { item: { id?: string | null; title?: string | null } }[] | null
}
type Orders = {
  organizationId: string
  fetchedAt: string
  paging: { total: number; offset: number; limit: number }
  results: Order[]
}
export function WorkspaceMarketplace({
  organizationId,
  managers,
  canViewReports,
}: {
  organizationId: Id<"organizations">
  managers: boolean
  canViewReports: boolean
}) {
  const requestedTab = useSyncExternalStore(
    () => () => {},
    () => new URLSearchParams(window.location.search).get("tab") === "listings",
    () => false,
  )
  const [selectedTab, setTab] = useState<"orders" | "listings" | "catalog" | null>(null)
  const tab = selectedTab ?? (requestedTab ? "listings" : "orders")
  const [offset, setOffset] = useState(0)
  const [data, setData] = useState<Orders | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    if (tab !== "orders") return
    const controller = new AbortController()
    fetch(
      `/api/ml/workspace-orders?organizationId=${encodeURIComponent(organizationId)}&offset=${offset}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (res) => {
        const json = await res.json()
        if (!res.ok || !json.ok || json.data.organizationId !== organizationId)
          throw new Error(json.error ?? "Resposta inválida.")
        return json.data as Orders
      })
      .then((result) => {
        setData(result)
        setLoading(false)
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(err.message)
          setData(null)
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [organizationId, offset, refresh, tab])
  const images = useProductImages(
    organizationId,
    tab === "orders"
      ? (data?.results.flatMap((row) => row.order_items?.map((x) => x.item.id) ?? []) ?? [])
      : [],
  )
  function go(next: number) {
    setLoading(true)
    setError("")
    setData(null)
    setOffset(next)
    setRefresh((r) => r + 1)
  }
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold">Mercado Livre</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Gerencie vendas, anúncios e disputas de catálogo da sua conta conectada.
          </p>
        </div>
        <div className="bc-row">
          {managers && (
            <Button variant="outline" asChild>
              <Link href={settingsHref("integracao")}>
                <Settings2 size={17} /> Integração
              </Link>
            </Button>
          )}
          {tab === "orders" && (
            <Button variant="outline" onClick={() => go(offset)}>
              <RefreshCw size={16} /> Atualizar
            </Button>
          )}
        </div>
      </div>
      <div className="bc-market-tabs" aria-label="Seções Mercado Livre">
        {(
          [
            { id: "orders", label: "Pedidos", icon: ShoppingBag },
            { id: "listings", label: "Anúncios", icon: Store },
            { id: "catalog", label: "Catálogos", icon: Layers },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
            <Icon size={19} />
            {label}
          </button>
        ))}
      </div>
      {tab !== "orders" ? (
        <WorkspaceListings key={tab} organizationId={organizationId} catalog={tab === "catalog"} />
      ) : (
        <section className="rounded-2xl border bg-card overflow-hidden">
          <div className="border-b px-5 py-4">
            <h2 className="font-semibold">Pedidos</h2>
            {data && (
              <p className="text-xs text-muted-foreground">
                Mercado Livre · {new Date(data.fetchedAt).toLocaleString("pt-BR")}
              </p>
            )}
          </div>
          {loading ? (
            <p className="p-6 text-muted-foreground">Carregando pedidos…</p>
          ) : error ? (
            <p role="alert" className="p-6 text-destructive">
              {error}
            </p>
          ) : data?.results.length === 0 ? (
            <p className="p-6 text-muted-foreground">Nenhum pedido encontrado.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="bc-table">
                <thead>
                  <tr className="text-muted-foreground">
                    <th>Produto</th>
                    <th>Status</th>
                    <th>Data</th>
                    {canViewReports && <th className="pr-4 text-right">Total</th>}
                  </tr>
                </thead>
                <tbody>
                  {data?.results.map((order) => (
                    <tr key={String(order.id)} className="border-t">
                      <td className="p-4">
                        <OrderProduct items={order.order_items} images={images} />
                      </td>
                      <td>
                        <OrderStatus status={order.status} />
                      </td>
                      <td className="whitespace-nowrap">
                        {order.date_created
                          ? new Date(order.date_created).toLocaleDateString("pt-BR")
                          : "—"}
                      </td>
                      {canViewReports && (
                        <td className="pr-4 text-right whitespace-nowrap">
                          {order.total_amount != null && order.currency_id
                            ? order.total_amount.toLocaleString("pt-BR", {
                                style: "currency",
                                currency: order.currency_id,
                              })
                            : "—"}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data && (
            <div className="flex items-center justify-between gap-2 border-t p-4 text-sm">
              <span>{data.paging.total} pedidos encontrados</span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  disabled={offset === 0}
                  onClick={() => go(Math.max(0, offset - 20))}
                >
                  <ArrowLeft size={15} /> Anterior
                </Button>
                <Button
                  variant="outline"
                  disabled={offset + data.paging.limit >= data.paging.total}
                  onClick={() => go(offset + data.paging.limit)}
                >
                  Próxima <ArrowRight size={15} />
                </Button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
