"use client"

import { useMemo, useState } from "react"
import { ChevronDown, Search } from "lucide-react"
import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import { skuLabels, skuProfitability } from "@/lib/finance/sku-profitability"
import { Button, Input } from "./primitives"
import "./sku-profitability.css"

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 })
const money = (cents: number | null) => (cents == null ? "Pendente" : currency.format(cents / 100))
const fold = (value: string) =>
  value.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/\p{M}/gu, "")
const fields = Object.keys(skuLabels) as (keyof typeof skuLabels)[]

export function SkuProfitability({ summary }: { summary: WorkspaceSalesSummary }) {
  const report = useMemo(() => skuProfitability(summary), [summary])
  const [filter, setFilter] = useState("all")
  const [term, setTerm] = useState("")
  const [limit, setLimit] = useState(8)
  const query = fold(term.trim())
  const rows = report.rows.filter(
    (row) =>
      (filter === "all" ||
        (filter === "pending" && row.profit == null) ||
        (filter === "loss" && row.profit != null && row.profit < 0) ||
        (filter === "nosku" && !row.sku)) &&
      (!query ||
        [row.sku, row.title, ...row.listings, ...row.orders].some((v) => fold(v).includes(query))),
  )
  return (
    <section className="bc-panel bc-stack bc-sku-report" aria-label="Rentabilidade por SKU">
      <div>
        <h2>Rentabilidade por SKU</h2>
        <p className="bc-subtle">
          Vendas entregues no recorte de pedidos do mês. O resultado por SKU exclui Ads, despesas
          gerais e ajustes sem vínculo com o item.
        </p>
      </div>
      {report.partial && (
        <p className="bc-alert" role="status">
          Consulta parcial. Há vendas ou envios por confirmar. Os resultados não cobrem o mês
          inteiro.
        </p>
      )}
      {!!report.unassigned.length && (
        <details>
          <summary>Pedidos sem rateio ({report.unassigned.length})</summary>
          <p>
            Confira a moeda e os itens destes pedidos no Mercado Livre. O custo do envio
            compartilhado fica pendente.
          </p>
          <small>{report.unassigned.map((id) => "#" + id).join(" · ")}</small>
        </details>
      )}
      {report.rows.length ? (
        <>
          <div className="bc-row bc-sku-tools">
            <label className="bc-search-field">
              <Search size={16} aria-hidden />
              <Input
                type="search"
                aria-label="Buscar SKU, produto, anúncio ou pedido"
                placeholder="SKU, produto, anúncio ou pedido"
                value={term}
                onChange={(event) => {
                  setTerm(event.target.value)
                  setLimit(8)
                }}
              />
            </label>
            <select
              aria-label="Filtrar rentabilidade"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value)
                setLimit(8)
              }}
            >
              <option value="all">Todos ({report.rows.length})</option>
              <option value="loss">Prejuízo ({report.losses})</option>
              <option value="pending">Pendentes ({report.pending})</option>
              <option value="nosku">
                Sem SKU ({report.rows.filter((row) => !row.sku).length})
              </option>
            </select>
          </div>
          <div>
            <div className="bc-sku-columns bc-sku-header" aria-hidden>
              <span>SKU / Produto</span>
              <span>Receita</span>
              <span>Custos</span>
              <span>Resultado</span>
              <span>Margem do SKU</span>
            </div>
            {rows.slice(0, limit).map((row) => (
              <details key={row.key} className="bc-sku-entry">
                <summary className="bc-sku-columns">
                  <span>
                    <strong>
                      {row.sku || "Sem SKU · " + (row.listings[0] || "#" + row.orders[0])}
                    </strong>
                    <small>{row.title}</small>
                    <small>
                      {row.units} un. · {row.orders.length}{" "}
                      {row.orders.length === 1 ? "pedido" : "pedidos"}
                      {row.allocated ? " · Com rateio" : ""}
                    </small>
                  </span>
                  <span>
                    <small>Receita</small>
                    {money(row.gross)}
                  </span>
                  <span>
                    <small>Custos</small>
                    {money(row.expense)}
                  </span>
                  <strong
                    className={
                      row.profit == null
                        ? ""
                        : row.profit < 0
                          ? "bc-value-negative"
                          : "bc-value-positive"
                    }
                  >
                    <small>Resultado</small>
                    {money(row.profit)}
                  </strong>
                  <span>
                    <small>Margem do SKU</small>
                    {row.margin == null ? "—" : percent.format(row.margin / 100)}
                  </span>
                  <ChevronDown size={16} aria-hidden />
                </summary>
                <div className="bc-sku-detail">
                  {!!row.missing.length && (
                    <p>
                      Confira os dados que faltam para calcular o resultado (
                      {row.missing.join(", ")}).
                    </p>
                  )}
                  <dl>
                    {fields.map((field) => (
                      <div key={field}>
                        <dt>{skuLabels[field]}</dt>
                        <dd>{money(row[field])}</dd>
                      </div>
                    ))}
                  </dl>
                  {!!row.listings.length && (
                    <small>Anúncios e variações · {row.listings.join(" / ")}</small>
                  )}
                  <small>Pedidos · {row.orders.map((id) => "#" + id).join(" · ")}</small>
                </div>
              </details>
            ))}
            {!rows.length && (
              <p role="status" className="bc-empty">
                Nenhum resultado para os filtros atuais.
              </p>
            )}
          </div>
          <div className="bc-row bc-between">
            <small role="status">
              {Math.min(limit, rows.length)} de {rows.length} · {report.losses} com prejuízo ·{" "}
              {report.pending} pendentes no período
            </small>
            {limit < rows.length && (
              <Button size="sm" variant="outline" onClick={() => setLimit(limit + 20)}>
                Ver mais produtos
              </Button>
            )}
          </div>
          <details>
            <summary>Como o resultado é calculado?</summary>
            <p>
              Usamos os custos vigentes na venda para cada anúncio e variação. O total do pedido é
              distribuído pelo valor dos itens. Frete, contrato e repasse da entrega são contados
              uma vez por envio, na proporção da receita. O repasse reduz o custo. Se faltar um
              valor, o resultado fica pendente.
            </p>
            <p>
              A margem divide o resultado pela receita. Itens sem SKU aparecem separados por anúncio
              e variação.
            </p>
          </details>
        </>
      ) : (
        <p className="bc-subtle">Nenhuma venda entregue com itens disponíveis para este cálculo.</p>
      )}
    </section>
  )
}
