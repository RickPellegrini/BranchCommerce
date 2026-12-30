"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { Button } from "./primitives"
import { stageBatch } from "./stock-batch"
import { Box, Boxes, ChevronDown, PackageCheck, Truck, Warehouse } from "lucide-react"
import { useQueries } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { valueInventory } from "@/lib/finance/outlook"
import { brDate } from "@/lib/finance/payment-calendar"
import { earlier } from "@/lib/mercadolivre/full-planning"
import { formatReais, useBusinessDay } from "./payable-notice"

type Inventory = FunctionReturnType<typeof api.supply.inventory>
type Read = FunctionReturnType<typeof api.outlook.stock>
type Alerts = Omit<FunctionReturnType<typeof api.full.alerts>[number], "sku">[]

// Stock staff retain the restricted alerts query. The administrative view
// derives the same alerts from one read instead of running Full's plan twice.
export function useStockOutlook(organizationId: Id<"organizations">, inventory: Inventory) {
  const today = useBusinessDay()
  const admin = inventory.admin
  const queries = useMemo(() => {
    const args: Record<string, string> = { organizationId }
    if (admin) args.today = today
    return { result: { query: admin ? api.outlook.stock : api.full.alerts, args } }
  }, [admin, organizationId, today])
  const { result } = useQueries(queries)
  const failed = result instanceof Error
  const data: Read | undefined = admin && !failed ? result : undefined
  const versions = new Map(inventory.products.map((p) => [p._id, p.version]))
  const products = data?.products.filter((p) => p.version === versions.get(p.productId))
  const alerts: Alerts | undefined = failed
    ? undefined
    : !admin
      ? result
      : products?.flatMap((p) => {
          const rows: Alerts = []
          const base = { productId: p.productId }
          if (p.transferQty) rows.push({ ...base, kind: "transfer", quantity: p.transferQty })
          if (p.plan?.buy) rows.push({ ...base, kind: "purchase", quantity: p.plan.buy })
          return rows
        })
  return { alerts, failed, data, today, products }
}

const integer = (n: number) => n.toLocaleString("pt-BR")
const rate = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 })

type Projection = Read["products"][number]
type Product = Inventory["products"][number]

export const stockFree = (p: Product) => (p.quantity ?? 0) - (p.reserved ?? 0)
export function stockSignals(p?: Projection) {
  const projected = !!p?.plan && p.units !== null
  return {
    projected,
    risk: projected && (!!p?.plan?.gap || (p?.plan?.coverage ?? Infinity) < 7),
    slow: projected && p?.units === 0 && Math.max(0, p.available) + p.full > 0,
  }
}

export function StockOutlook({ inventory }: { inventory: Inventory }) {
  const { products, finance, truncated } = inventory
  const values = valueInventory(products)
  if (!values || !products.length) return null
  const free = products.reduce((n, p) => n + Math.max(0, stockFree(p)), 0)
  const full = values.full.units - values.fullBlocked
  const reserved = products.reduce((n, p) => n + (p.reserved ?? 0), 0)
  const incoming = products.some((p) => p.incoming === null)
    ? null
    : products.reduce((n, p) => n + (p.incoming ?? 0), 0)
  const cost = (group: typeof values.total) =>
    group.units && group.units === group.unpriced
      ? "Custo pendente"
      : formatReais(group.cents / 100) + (group.unpriced ? " parcial" : "")
  return (
    <section className="bc-panel sp-overview" aria-label="Saldos do estoque">
      {truncated && (
        <p role="status" className="sp-warning">
          Visão parcial. Os saldos e filtros consideram somente os produtos carregados.
        </p>
      )}
      <dl className="sp-stock-totals">
        {(
          [
            [Boxes, "Disponível", free + full, "Depósito + Full"],
            [Warehouse, "Depósito livre", free, integer(reserved) + " em reserva"],
            [Box, "Full livre", full, integer(values.transit.units) + " em trânsito"],
            [Truck, "A receber", incoming, "Compras em aberto"],
          ] as const
        ).map(([Icon, title, units, caption]) => (
          <div key={title}>
            <dt>
              <Icon size={17} aria-hidden="true" />
              {title}
            </dt>
            <dd>{units === null ? "Conferir" : integer(units) + " un."}</dd>
            <dd>{caption}</dd>
          </div>
        ))}
      </dl>
      <details className="sp-valuation">
        <summary>
          <span>
            <PackageCheck aria-hidden="true" />
            Inventário
          </span>
          <span>
            {integer(values.total.units)} un.{finance && " · " + cost(values.total)}
          </span>
          <ChevronDown aria-hidden="true" />
        </summary>
        <dl>
          {(
            [
              ["Depósito", values.depot],
              ["Em trânsito ao Full", values.transit],
              ["Mercado Livre Full", values.full],
            ] as const
          ).map(([name, group]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{integer(group.units)} un.</dd>
              {finance && <dd>{cost(group)}</dd>}
            </div>
          ))}
        </dl>
        <small>
          O inventário inclui {integer(reserved)} un. reservadas no depósito e{" "}
          {integer(values.fullBlocked)} un. bloqueadas no Full. Avarias no depósito ficam de fora (
          {integer(values.damaged)} un.).
          {finance &&
            !!values.total.unpriced &&
            " Custo pendente em " + integer(values.total.unpriced) + " un."}
        </small>
      </details>
    </section>
  )
}

type Transfer = { product: Product; quantity: number }

export function StockBatch({
  organizationId,
  transfers,
}: {
  organizationId: Id<"organizations">
  transfers: Transfer[]
}) {
  const [goal, setGoal] = useState("20")
  const [excluded, setExcluded] = useState<string[]>([])
  const chosen = transfers.filter((t) => !excluded.includes(t.product._id))
  const total = chosen.reduce((n, t) => n + t.quantity, 0)
  const valid = Number.isSafeInteger(+goal) && +goal > 0 && +goal <= 1000000
  const need = +goal - total
  if (!transfers.length) return null
  return (
    <details className="sp-batch">
      <summary>
        <span>
          <Truck aria-hidden="true" />
          Lote Full · {integer(total)} un.
        </span>
        <span aria-live="polite">
          {!valid
            ? "Confira a meta"
            : need > 0
              ? (need === 1 ? "Falta 1 un." : "Faltam " + integer(need) + " un.") +
                " para juntar " +
                integer(+goal)
              : "Meta de " + integer(+goal) + " un. atingida"}
        </span>
        <span>
          Planejar lote <ChevronDown aria-hidden="true" />
        </span>
      </summary>
      <div>
        <div className="sp-batch-goal">
          <label>
            Meta do lote (un.)
            <input
              type="number"
              min={1}
              max={1000000}
              step={1}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
            />
          </label>
          <p>
            A meta vale para este planejamento e pode ser alterada. Confira os limites, os prazos e
            o destino no Mercado Livre. A lista inclui todos os SKUs elegíveis, mesmo fora do
            filtro.
          </p>
        </div>
        <div className="sp-batch-items">
          {transfers.map(({ product: p, quantity }) => (
            <label key={p._id}>
              <input
                type="checkbox"
                checked={!excluded.includes(p._id)}
                onChange={(e) =>
                  setExcluded(
                    e.target.checked ? excluded.filter((id) => id !== p._id) : [...excluded, p._id],
                  )
                }
              />
              <span>
                {p.sku} {p.variation} · {p.name}
              </span>
              <strong>{integer(quantity)} un.</strong>
            </label>
          ))}
        </div>
        <div className="sp-links">
          {chosen.length > 100 ? (
            <small className="sp-attention">Selecione até 100 produtos por lote.</small>
          ) : chosen.length === 0 ? (
            <small>Selecione ao menos um SKU.</small>
          ) : (
            valid && (
              <>
                <Button size="sm" asChild variant={need > 0 ? "outline" : "default"}>
                  <Link
                    href="/envios-full?lote=estoque"
                    onClick={() =>
                      stageBatch(
                        organizationId,
                        chosen.map(({ product, quantity }) => ({
                          productId: product._id,
                          quantity,
                        })),
                      )
                    }
                  >
                    Revisar rascunho · {integer(total)} un.
                  </Link>
                </Button>
                <small>
                  {need > 0 ? "Abaixo da meta. Você pode aguardar outros SKUs. " : ""}Nada é salvo
                  ou reservado ao abrir.
                </small>
              </>
            )
          )}
        </div>
      </div>
    </details>
  )
}

export function StockProjection({
  product,
  p,
  today,
  finance,
  transfer,
  suggest,
  forecast,
}: {
  product: Product
  p?: Projection
  today: string
  finance: boolean
  transfer?: number
  suggest?: number | null
  forecast: boolean
}) {
  const plan = p?.plan
  const free = Math.max(0, stockFree(product))
  const showFull = !!transfer || !!suggest
  if (!forecast && !showFull) return null
  return (
    <div className="sp-projection">
      {showFull && (
        <div>
          <strong>
            Full · {transfer ? integer(transfer) + " un. para juntar ao lote" : "Aguardar"}
          </strong>
          <p>
            {suggest != null
              ? "O Mercado Livre sugeriu " + integer(suggest) + " un."
              : "Sugestão recebida do Mercado Livre."}{" "}
            Depósito livre · {integer(product.quantity ?? 0)} em estoque −{" "}
            {integer(product.reserved ?? 0)} em reserva = {integer(stockFree(product))} un.
          </p>
          <small>
            {product.transit
              ? "Já há " + integer(product.transit) + " un. em trânsito. Aguarde a entrada no Full."
              : !free
                ? "Sem saldo livre para transferir."
                : suggest && free < suggest
                  ? "O lote fica limitado ao saldo livre de " +
                    integer(free) +
                    " un. Agrupe com outros SKUs."
                  : "Usamos a maior sugestão exata das últimas 24 h. Junte essas unidades a outros SKUs no mesmo lote."}
          </small>
        </div>
      )}
      {forecast &&
        (!p || !plan || p.units === null ? (
          <small className="sp-warning">
            {p?.reason ||
              "Sem projeção. Confira os vínculos, as contagens e a sincronização dos últimos 30 dias."}
          </small>
        ) : (
          <div>
            <strong>
              {plan.buy === null ? "Sem vendas para estimar compra" : "Como calculamos a compra"}
            </strong>
            <p>
              {integer(p.units)} un. vendidas no Mercado Livre nos últimos 30 dias completos (
              {rate.format(p.units / 30)} un./dia).
            </p>
            {plan.buy !== null && (
              <>
                <dl className="sp-math">
                  <div>
                    <dt>
                      Meta de {p.days} dias · {integer(p.units)} ÷ 30 × {p.days}
                    </dt>
                    <dd>{integer(Math.ceil((p.units * p.days) / 30))} un.</dd>
                  </div>
                  {(
                    [
                      ["Depósito livre", Math.max(0, p.available)],
                      ["Full livre", p.full],
                      ["Em trânsito ao Full", p.transit],
                      ["A receber até a meta", plan.incoming],
                    ] as const
                  ).map(([title, n]) => (
                    <div key={title}>
                      <dt>{title}</dt>
                      <dd>
                        {n > 0 ? "− " : ""}
                        {integer(n)} un.
                      </dd>
                    </div>
                  ))}
                  <div>
                    <dt>{plan.buy ? "Compra estimada" : "Meta coberta"}</dt>
                    <dd>{integer(plan.buy)} un.</dd>
                  </div>
                </dl>
                {(p.units * p.days) % 30 !== 0 && (
                  <small>A meta em unidades é arredondada para cima.</small>
                )}
                {!!plan.buy &&
                  finance &&
                  !product.pendingCost &&
                  product.unitCost !== undefined && (
                    <b>{formatReais(product.unitCost * plan.buy)} ao custo médio atual</b>
                  )}
                {!!plan.buy && (
                  <small>
                    Estimativa pelo ritmo de vendas pagas. Revise a meta em Configurar antes de
                    comprar.
                  </small>
                )}
              </>
            )}
            {plan.coverage !== null && (
              <small className={stockSignals(p).risk ? "sp-attention" : undefined}>
                {plan.coverage > 3650
                  ? "Cobertura acima de 10 anos"
                  : (plan.coverage === 0
                      ? "Menos de 1 dia"
                      : plan.coverage === 1
                        ? "1 dia"
                        : integer(plan.coverage) + " dias") +
                    " de cobertura com o saldo livre. Ruptura sem reposição em " +
                    brDate(earlier(today, -plan.coverage)) +
                    "."}
              </small>
            )}
            {plan.gap && (
              <small className="sp-attention">
                Risco de ruptura antes da entrega. Avalie antecipar a compra.
              </small>
            )}
            {!!plan.unconfirmed && (
              <small>{integer(plan.unconfirmed)} un. atrasadas ou sem data, fora do cálculo.</small>
            )}
            {plan.late && <small>Compras com entrega após a meta ficam fora do cálculo.</small>}
            {showFull && (
              <small>
                Transferir para o Full só muda o local das unidades e não altera a compra estimada.
              </small>
            )}
          </div>
        ))}
    </div>
  )
}
