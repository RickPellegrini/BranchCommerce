"use client"

import { useEffect, useRef, useState } from "react"
import {
  CircleCheck,
  CircleAlert,
  RotateCw,
  ShoppingBag,
  Package,
  ReceiptText,
  BadgePercent,
  Truck,
  type LucideIcon,
} from "lucide-react"
import {
  type ListingTerms,
  type ListingQuote,
  type ListingCost,
  type createQuoteQueue,
  quotePath,
  listingMargin,
  readQuote,
} from "@/lib/mercadolivre/listing-margin"
import type { CostDefaults } from "@/lib/mercadolivre/product-costs"
import { Input } from "./primitives"
import { HelpHint } from "./help-hint"
import "./listing-margin.css"

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
const percent = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 })
const currency = (n: number | null) => (n === null ? "—" : money.format(n))
const statusText = { loss: "Prejuízo", low: "Abaixo da meta", ok: "Na meta", pending: "Pendente" }

function CostPart({
  icon: Icon,
  kind,
  label,
  note,
  amount,
}: {
  icon: LucideIcon
  kind: "purchase" | "packaging" | "tax" | "fee" | "shipping"
  label: string
  note?: string
  amount: number | null
}) {
  return (
    <div data-cost={kind}>
      <dt>
        <Icon aria-hidden="true" size={17} strokeWidth={1.8} />
        {label}
        {note && <span>{note}</span>}
      </dt>
      <dd>{currency(amount)}</dd>
    </div>
  )
}

function validTarget(value: string) {
  return /^\d+(?:\.\d{0,2})?$/.test(value) && Number(value) <= 100
}

export function useMarginTarget(organizationId: string) {
  const name = "branch.listing-margin." + organizationId
  const [value, set] = useState(() => {
    try {
      const saved = localStorage.getItem(name)
      if (saved && validTarget(saved)) return saved
    } catch {
      /* The adjustment still works without persistent browser storage. */
    }
    return "15"
  })
  const [confirmed, confirmValue] = useState(value)
  const valid = validTarget(value)
  const target = valid ? Number(value) : Number(confirmed)
  const control = (
    <div className="bc-margin-target">
      <label>
        Meta de margem (%)
        <Input
          type="number"
          min="0"
          max="100"
          step="0.01"
          value={value}
          aria-invalid={!valid}
          onChange={(e) => {
            const next = e.target.value
            set(next)
          }}
          onBlur={() => {
            if (!valid) return set(confirmed)
            confirmValue(value)
            try {
              localStorage.setItem(name, value)
            } catch {
              /* Session only. */
            }
          }}
        />
      </label>
      <HelpHint label="Meta de margem">
        A margem de contribuição usa o preço atual menos o custo do produto, embalagem, imposto,
        tarifa e frete para uma unidade, antes das despesas mensais. A meta fica salva por empresa
        neste navegador.
      </HelpHint>
      {!valid && <span role="alert">Use de 0 a 100.</span>}
    </div>
  )
  return { target, control }
}

export function ListingMargin({
  organizationId,
  row,
  current,
  defaults,
  target,
  enqueue,
}: {
  organizationId: string
  row: ListingTerms
  current: ListingCost | null
  defaults: CostDefaults | null
  target: number
  enqueue: ReturnType<typeof createQuoteQueue>
}) {
  const container = useRef<HTMLDivElement>(null)
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<{
    path: string
    attempt: number
    quote: ListingQuote | null
  }>()
  const path = quotePath(organizationId, row)
  const quote =
    path && result?.path === path && result.attempt === attempt ? result.quote : undefined
  const loading = !!path && quote === undefined
  useEffect(() => {
    if (!path || !container.current) return
    const controller = new AbortController()
    const { signal } = controller
    const load = () =>
      enqueue(signal, async () => {
        let quote: ListingQuote | null = null
        try {
          const res = await fetch(path, {
            cache: "no-store",
            signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
          })
          if (res.ok) quote = readQuote(await res.json(), organizationId)
        } catch {
          /* Keep cost entries visible and offer a retry. */
        }
        if (!signal.aborted) setResult({ path, attempt, quote })
      })
    if (typeof IntersectionObserver === "undefined") {
      load()
      return () => controller.abort()
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect()
          load()
        }
      },
      { rootMargin: "300px" },
    )
    observer.observe(container.current)
    return () => {
      observer.disconnect()
      controller.abort()
    }
  }, [path, attempt, enqueue, organizationId])
  const m = listingMargin(row, current, defaults, quote, target)
  const missing = [
    m.purchase === null && "compra",
    m.packaging === null && "embalagem",
    m.tax === null && "imposto",
    m.flex && m.shipping === null && "custo Flex/Turbo",
  ].filter(Boolean)
  const failed = !loading && (m.fee === null || (!m.flex && m.shipping === null))
  return (
    <div ref={container} className="bc-unit-cost" aria-busy={loading}>
      <dl className="bc-unit-totals">
        <div>
          <dt>Preço atual</dt>
          <dd>{currency(row.currency_id === "BRL" ? (row.price ?? null) : null)}</dd>
        </div>
        <div>
          <dt>{m.total === null ? "Custo parcial / un." : "Custo total estimado / un."}</dt>
          <dd>{currency(m.subtotal)}</dd>
        </div>
        <div>
          <dt>Resultado estimado / un.</dt>
          <dd className={m.status === "loss" ? "bc-value-negative" : ""}>{currency(m.net)}</dd>
        </div>
        <div className="bc-unit-margin" data-state={m.status}>
          <dt>Margem estimada</dt>
          <dd>
            {m.margin !== null &&
              (m.roundedUpToLimit ? "Menos de " : "") + percent.format(m.margin || 0) + "%"}
            <span>
              {loading ? (
                "Cotando…"
              ) : (
                <>
                  {m.status === "ok" ? <CircleCheck size={13} /> : <CircleAlert size={13} />}
                  {statusText[m.status]}
                </>
              )}
            </span>
          </dd>
        </div>
      </dl>
      <dl className="bc-unit-parts" aria-label="Composição do custo por unidade">
        <CostPart kind="purchase" icon={ShoppingBag} label="Compra" amount={m.purchase} />
        <CostPart
          kind="packaging"
          icon={Package}
          label="Embalagem"
          note={m.packaging === null ? undefined : m.customPackaging ? "SKU" : "Padrão"}
          amount={m.packaging}
        />
        <CostPart
          kind="tax"
          icon={ReceiptText}
          label="Imposto"
          note={m.rate === null ? undefined : percent.format(m.rate) + "%"}
          amount={m.tax}
        />
        <CostPart kind="fee" icon={BadgePercent} label="Tarifa ML" amount={m.fee} />
        <CostPart
          kind="shipping"
          icon={Truck}
          label={m.flex ? "Frete contratado" : "Frete ML"}
          amount={m.shipping}
        />
      </dl>
      {missing.length > 0 && (
        <p className="bc-market-note">Falta cadastrar ou confirmar {missing.join(", ")}.</p>
      )}
      {failed && (
        <p className="bc-market-note">
          {!path
            ? "Verifique o preço, o plano e a categoria deste anúncio."
            : "O Mercado Livre não confirmou todos os custos."}
          {path && (
            <button type="button" className="bc-unit-retry" onClick={() => retry((n) => n + 1)}>
              <RotateCw size={12} /> Tentar novamente
            </button>
          )}
        </p>
      )}
      {quote?.partial && m.fee !== null && (
        <p className="bc-market-note">Tarifa de referência com dados parciais de envio.</p>
      )}
      {m.flex && (
        <p className="bc-market-note">Frete de um envio, antes de créditos do Mercado Livre.</p>
      )}
    </div>
  )
}
