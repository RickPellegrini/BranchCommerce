"use client"
import { useEffect, useState } from "react"
import { normalizeItemId, mlImageUrl } from "@/lib/mercadolivre/item-images"
import { Package, CheckCircle2, XCircle, Clock, CircleHelp } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
export function useProductImages(
  organizationId: Id<"organizations">,
  items: (string | null | undefined)[],
) {
  const ids = [...new Set(items.map(normalizeItemId).filter((id): id is string => id !== null))]
    .slice(0, 40)
    .sort()
    .join(",")
  const [value, setValue] = useState<{ key: string; images: Record<string, string> }>({
    key: "",
    images: {},
  })
  const key = organizationId + ":" + ids
  useEffect(() => {
    if (!ids) return
    const controller = new AbortController()
    fetch(
      `/api/ml/workspace-item-images?organizationId=${encodeURIComponent(organizationId)}&ids=${encodeURIComponent(ids)}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (r) => {
        const j = await r.json()
        if (r.ok && j.ok && j.data.organizationId === organizationId && !controller.signal.aborted)
          setValue({ key, images: j.data.images })
      })
      .catch(() => {})
    return () => controller.abort()
  }, [organizationId, ids, key])
  return value.key === key ? value.images : {}
}
export function ProductImage({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState<string | null>(null)
  const valid = mlImageUrl(src)
  return (
    <span className="bc-product-image">
      {src && valid && failed !== src ? (
        // Product thumbnail comes from the official Mercado Livre API.
        <img src={valid} alt="" loading="lazy" onError={() => setFailed(src)} />
      ) : (
        <Package size={21} aria-hidden="true" />
      )}
    </span>
  )
}
export function ProductCell({ title, src }: { title: string; src?: string | null }) {
  return (
    <div className="bc-product-cell">
      <ProductImage src={src} />
      <strong>{title}</strong>
    </div>
  )
}
export function OrderProduct({
  items,
  images,
}: {
  items?: { item: { id?: string | null; title?: string | null } }[] | null
  images: Record<string, string>
}) {
  if (!items?.length) return <ProductCell title="Produto não informado" />
  return (
    <div className="grid gap-2">
      {items.map((line, i) => (
        <ProductCell
          key={i}
          title={line.item.title ?? "Produto não informado"}
          src={line.item.id ? images[normalizeItemId(line.item.id) ?? ""] : null}
        />
      ))}
    </div>
  )
}
export function OrderStatus({ status }: { status?: string | null }) {
  const label: Record<string, string> = {
    paid: "Pago",
    cancelled: "Cancelado",
    confirmed: "Confirmado",
    payment_required: "Aguardando pagamento",
    payment_in_process: "Pagamento em análise",
  }
  const Icon =
    status === "paid" || status === "confirmed"
      ? CheckCircle2
      : status === "cancelled"
        ? XCircle
        : status && label[status]
          ? Clock
          : CircleHelp
  const tone =
    status === "paid" || status === "confirmed"
      ? "positive"
      : status === "cancelled"
        ? "negative"
        : status && label[status]
          ? "caution"
          : "neutral"
  return (
    <span className={`bc-chip ${tone}`} title={status ?? undefined}>
      <Icon size={14} />
      {status ? (label[status] ?? "Status não identificado") : "Não informado"}
    </span>
  )
}
