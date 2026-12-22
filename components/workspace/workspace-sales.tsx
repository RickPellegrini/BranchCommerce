"use client"
import { useEffect, useState } from "react"
import Link from "next/link"
import { ShoppingBag, ArrowUpRight } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import { OrderProduct, OrderStatus, useProductImages } from "./product-image"
import { Section } from "./primitives"
type Sales = {
  organizationId: string
  fetchedAt: string
  paging: { total: number }
  results: {
    id: string | number
    status?: string | null
    date_created?: string | null
    total_amount?: number | null
    currency_id?: string | null
    order_items?: { item: { id?: string | null; title?: string | null } }[] | null
  }[]
}
export function WorkspaceSales({
  organizationId,
  managers,
}: {
  organizationId: Id<"organizations">
  managers: boolean
}) {
  const [data, setData] = useState<Sales | null>(null),
    [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    fetch(
      `/api/ml/workspace-orders?organizationId=${encodeURIComponent(organizationId)}&offset=0`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (r) => {
        const j = await r.json()
        if (!r.ok || !j.ok || j.data.organizationId !== organizationId)
          throw Error(j.error ?? "Não foi possível consultar os pedidos.")
        return j.data as Sales
      })
      .then(setData)
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : "Não foi possível consultar os pedidos.")
      })
    return () => controller.abort()
  }, [organizationId])
  const images = useProductImages(
    organizationId,
    data?.results.slice(0, 5).flatMap((row) => row.order_items?.map((x) => x.item.id) ?? []) ?? [],
  )
  return (
    <Section
      title="Vendas no Mercado Livre"
      description="Pedidos retornados pela API oficial, sem estimativas."
    >
      {error ? (
        <div className="bc-empty">
          <ShoppingBag size={29} />
          <strong>Não foi possível consultar os pedidos.</strong>
          <p role="alert">{error}</p>
          <p>
            {managers
              ? "Verifique a conta vinculada nas configurações."
              : "Peça ao responsável pela empresa para verificar a conexão."}
          </p>
          {managers && (
            <Link className="bc-button" href="/organizacoes">
              Configurar integração
            </Link>
          )}
        </div>
      ) : !data ? (
        <p className="bc-subtle">Consultando pedidos…</p>
      ) : (
        <>
          <div className="bc-row bc-between mb-4">
            <div>
              <div className="bc-subtle">Pedidos informados pela API</div>
              <strong className="text-3xl">{data.paging.total.toLocaleString("pt-BR")}</strong>
            </div>
            <Link className="bc-button bc-button-outline" href="/mercado-livre">
              Abrir pedidos <ArrowUpRight size={16} />
            </Link>
          </div>
          {data.results.length === 0 && (
            <p className="bc-subtle">Nenhum pedido retornado pela API da conta conectada.</p>
          )}
          {data.results.length > 0 && (
            <div className="bc-table-wrap">
              <table className="bc-table">
                <thead>
                  <tr>
                    <th>Produto</th>
                    <th>Status</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {data.results.slice(0, 5).map((r) => (
                    <tr key={r.id}>
                      <td>
                        <OrderProduct items={r.order_items} images={images} />
                      </td>
                      <td>
                        <OrderStatus status={r.status} />
                      </td>
                      <td>
                        {r.total_amount != null && r.currency_id
                          ? r.total_amount.toLocaleString("pt-BR", {
                              style: "currency",
                              currency: r.currency_id,
                            })
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Section>
  )
}
