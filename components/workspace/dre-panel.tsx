"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { useMutation, useQuery } from "convex/react"
import {
  CircleCheck,
  ClipboardList,
  Columns2,
  Download,
  Receipt,
  TrendingUp,
  Wallet,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { WorkspaceSalesSummary } from "@/lib/mercadolivre/workspace-sales-summary"
import { excludedReasons } from "@/lib/finance/dre-reconciliation"
import {
  previousMonth,
  reconcileStatement,
  salesStatement,
  statementCsv,
  type SalesStatement,
} from "@/lib/finance/dre-statement"
import { Button } from "./primitives"
import { FlexCostNotice } from "./flex-cost-notice"
import { MissingPurchaseCosts } from "./missing-purchase-costs"
import { money } from "./workspace-finance"

type Scope = { organizationId: Id<"organizations">; month: string }
function useCash({ organizationId, month }: Scope) {
  const [year, m] = month.split("-").map(Number)
  return useQuery(api.finance.getWorkspaceSummary, {
    organizationId,
    startDate: month + "-01",
    endDate: month + "-" + new Date(Date.UTC(year, m, 0)).getUTCDate(),
    includeDre: true,
  })
}

const currency = (n: number | null | undefined) => (n == null ? "Pendente" : money(n))
const period = (month: string) => month.slice(-2) + "/" + month.slice(0, 4)

function Comparison({
  organizationId,
  month,
  statement,
  operating,
}: Scope & { statement: SalesStatement; operating: number | null }) {
  const prior = previousMonth(month)
  const cash = useCash({ organizationId, month: prior })
  const costs = useQuery(api.finance.getSaleCosts, { organizationId, month: prior })
  const [data, setData] = useState<WorkspaceSalesSummary | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ organizationId, month: prior, detail: "false" })
    fetch("/api/ml/workspace-sales-summary?" + params, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const response = await res.json()
        if (
          !res.ok ||
          !response.ok ||
          response.data?.organizationId !== organizationId ||
          response.data.month !== prior
        )
          throw Error()
        if (!controller.signal.aborted) setData(response.data)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [organizationId, prior])
  if (failed)
    return (
      <p className="bc-alert">
        Não foi possível consultar {period(prior)}. O demonstrativo atual foi preservado.
      </p>
    )
  if (!cash || !costs || !data || data.month !== prior || data.organizationId !== organizationId)
    return <p role="status">Conferindo {period(prior)}…</p>
  const previous = salesStatement(data, prior, costs)
  const rows = [
    ...statement.rows.slice(0, -1).map((row, i) => ({
      label: row.label,
      current: row.value,
      previous: previous.rows[i].value,
    })),
    {
      label: "Resultado gerencial",
      current: operating,
      previous: reconcileStatement(previous, cash).operating,
    },
  ]
  return (
    <div>
      <div className="bc-table-wrap">
        <table className="bc-table">
          <caption className="text-left pb-2 bc-subtle">
            Comparação dos meses até a última atualização de cada período
          </caption>
          <thead>
            <tr>
              <th>Conta</th>
              <th>{period(prior)}</th>
              <th>{period(month)}</th>
              <th>Diferença</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const change =
                r.current != null && r.previous != null
                  ? (Math.round(r.current * 100) - Math.round(r.previous * 100)) / 100
                  : null
              return (
                <tr key={r.label}>
                  <td>{r.label}</td>
                  <td>{currency(r.previous)}</td>
                  <td>{currency(r.current)}</td>
                  <td
                    className={
                      change ? (change < 0 ? "bc-value-negative" : "bc-value-positive") : ""
                    }
                  >
                    {change == null ? "—" : (change > 0 ? "+" : "") + money(change)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="bc-subtle">
        A diferença usa o valor atual menos o anterior. Custos aparecem com sinal negativo. O mês em
        andamento ainda pode mudar.
      </p>
    </div>
  )
}

type Draft = { revision: number; basis: string; groups: string[] }
export function DrePanel({
  organizationId,
  month,
  statement,
  summary,
  showListingCosts,
  onCostsSaved,
}: Scope & {
  onCostsSaved?: (notice: string) => void
  statement: SalesStatement
  summary: WorkspaceSalesSummary
  showListingCosts?: boolean
}) {
  const cash = useCash({ organizationId, month })
  const save = useMutation(api.finance.saveDreSelection)
  const [draft, setDraft] = useState<Draft>()
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState("")
  const [compare, setCompare] = useState(false)
  const listings = useRef<HTMLDetailsElement>(null)
  const focusListings =
    !!showListingCosts && !!cash && !!summary.productCosts?.missingByListing?.length
  useEffect(() => {
    const section = listings.current
    if (!focusListings || !section) return
    section.open = true
    section.querySelector("summary")?.focus({ preventScroll: true })
    section.scrollIntoView?.({ block: "start" })
  }, [focusListings])
  if (!cash) return <p role="status">Conferindo o caixa…</p>
  const audit = cash.reconciliation
  const selection = draft?.groups ?? audit?.selected ?? []
  const conflict = !!draft && (draft.revision !== audit?.revision || draft.basis !== audit?.basis)
  const { operating, estimate, reviewed, adjustment } = reconcileStatement(
    statement,
    cash,
    draft?.groups,
  )
  const salesIncomplete = statement.profit == null
  const canSave = audit && !audit.needsReview && !saving && !conflict && (!!draft || !reviewed)
  const pending = statement.missingCosts.map((c) => c.label)
  const coverage = summary.productCosts
  const previousAvailable = month > "2000-01"
  const exportCsv = () => {
    const csv = statementCsv(month, statement, cash)
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }))
    const a = document.createElement("a")
    a.href = url
    a.download = "DRE-gerencial-" + month + ".csv"
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function commit() {
    if (!audit || !canSave) return
    setSaving(true)
    setNotice("")
    try {
      await save({
        organizationId,
        month,
        groups: selection,
        revision: audit.revision,
        basis: audit.basis,
      })
      setDraft(undefined)
      setNotice("Seleção salva para " + period(month) + ".")
    } catch {
      setNotice(
        "Não foi possível salvar. Confira se o caixa ou a seleção mudou e revise os lançamentos.",
      )
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="bc-stack min-w-0">
      <div className="bc-row bc-between">
        <div className="bc-row">
          <h2 className="text-xl font-semibold">DRE gerencial</h2>
          <span className={operating == null ? "bc-tag warn" : "bc-tag good"}>
            {operating == null ? "Apuração parcial" : "Resultado calculado"}
          </span>
        </div>
        <div className="bc-row">
          {previousAvailable && (
            <Button
              variant="outline"
              size="sm"
              aria-expanded={compare}
              onClick={() => setCompare(!compare)}
            >
              <Columns2 size={16} />
              {compare ? "Ocultar comparação" : "Comparar com " + period(previousMonth(month))}
            </Button>
          )}
          <Button size="sm" disabled={!!draft || saving} onClick={exportCsv}>
            <Download size={16} />
            Exportar CSV
          </Button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          {
            label: "Receita de entregues",
            amount: summary.financial.gross,
            Icon: Receipt,
            tone: "green",
          },
          {
            label: "Resultado das vendas",
            amount: statement.profit,
            Icon: TrendingUp,
            tone: "teal",
          },
          { label: "Resultado gerencial", amount: operating, Icon: ClipboardList, tone: "purple" },
        ].map(({ label, amount, Icon, tone }) => (
          <div
            className={"bc-kpi tone-" + (amount != null && amount < 0 ? "rose" : tone)}
            key={label}
          >
            <div className="bc-row">
              <Icon size={17} />
              <span className="text-sm">{label}</span>
            </div>
            <strong
              className={
                "block mt-2 tabular-nums " +
                (amount == null ? "bc-subtle" : amount < 0 ? "bc-value-negative" : "")
              }
            >
              {currency(amount)}
            </strong>
          </div>
        ))}
      </div>
      {compare && (
        <section className="bc-panel min-w-0">
          <Comparison
            month={month}
            organizationId={organizationId}
            statement={statement}
            operating={operating}
          />
        </section>
      )}
      {salesIncomplete && (
        <div className="bc-alert" role="status">
          <strong>O que falta para calcular o resultado</strong>
          {!summary.financial.complete && <p>A consulta das vendas ou entregas está incompleta.</p>}
          {statement.conflicts.length > 0 && (
            <p>
              Confira os totais de {statement.conflicts.join(", ")}. Os valores diários e mensais
              precisam ser compatíveis entre si e cobrir os custos já conhecidos.
            </p>
          )}
          {!!coverage?.pendingDays?.length && (
            <p>
              Há vendas com preço de compra pendente. Valide o recebimento para atualizar a média
              desde a entrada no estoque.
            </p>
          )}
          {pending.length > 0 && <p>{pending.join(" · ")}</p>}
          <FlexCostNotice summary={summary} statement={statement} />
          {coverage && coverage.covered < coverage.delivered && (
            <p>
              {coverage.delivered - coverage.covered} de {coverage.delivered} pedidos entregues sem
              custo de mercadoria identificado pela data da venda.{" "}
              <Link href="/mercado-livre?tab=listings" className="underline">
                Conferir custos em Anúncios
              </Link>
            </p>
          )}
          <p className="bc-subtle">
            Revise a vigência dos custos e os registros complementares do período. Campos pendentes
            ficam sem valor até a confirmação.
          </p>
        </div>
      )}
      {!!coverage?.missingByListing?.length && (
        <details className="bc-panel min-w-0 scroll-mt-20" ref={listings}>
          <summary className="cursor-pointer font-semibold">
            Custos de compra a conferir ({coverage.missingByListing.length})
          </summary>
          <p className="bc-subtle my-3">
            A lista prioriza os anúncios com mais pedidos entregues sem custo no período. Confira a
            vigência a partir da primeira venda indicada. Uma compra com vários produtos pode
            aparecer em mais de uma linha.
          </p>
          <div className="bc-table-wrap max-h-96">
            <table className="bc-table">
              <thead>
                <tr>
                  <th>Produto e anúncio</th>
                  <th>SKU e variação</th>
                  <th>Pedidos</th>
                  <th>Primeira venda sem custo</th>
                  <th>Conferir</th>
                </tr>
              </thead>
              <tbody>
                {coverage.missingByListing.map((item) => (
                  <tr key={JSON.stringify([item.itemId, item.variationId, item.sku])}>
                    <td>
                      <strong className="block break-words">{item.title}</strong>
                      {item.title !== item.itemId && (
                        <small className="bc-subtle">{item.itemId}</small>
                      )}
                    </td>
                    <td className="break-words">
                      {item.sku || "Sem SKU"}
                      {item.variationId && (
                        <small className="block bc-subtle">Variação {item.variationId}</small>
                      )}
                    </td>
                    <td className="tabular-nums">
                      <strong>{item.orderCount}</strong>
                    </td>
                    <td className="tabular-nums whitespace-nowrap">
                      {item.firstDate.split("-").reverse().join("/")}
                    </td>
                    <td>
                      {item.pending
                        ? "Preço do recebimento"
                        : item.checkLink
                          ? "Vínculo e SKU"
                          : "Custo e vigência"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {onCostsSaved && summary.complete && summary.financial.complete && (
            <div>
              <MissingPurchaseCosts
                key={organizationId + ":" + month}
                organizationId={organizationId}
                month={month}
                gaps={coverage.missingByListing}
                onSaved={onCostsSaved}
              />
            </div>
          )}
          <Link href="/mercado-livre?tab=listings" className="mt-3 inline-block text-sm underline">
            Abrir Anúncios
          </Link>
        </details>
      )}
      <section className="bc-panel bc-stack min-w-0">
        <div>
          <h3 className="font-semibold">Vendas e custos</h3>
          <p className="bc-subtle">
            Pedidos criados em {period(month)} com entrega confirmada. Cada custo entra uma vez,
            pela origem indicada.
          </p>
        </div>
        <div className="bc-table-wrap">
          <table className="bc-table">
            <thead>
              <tr>
                <th>Conta</th>
                <th>Origem</th>
                <th className="text-right">Valor</th>
              </tr>
            </thead>
            <tbody>
              {statement.rows.map((x, i) => (
                <tr key={x.label}>
                  <td>
                    <strong>{x.label}</strong>
                  </td>
                  <td className="bc-subtle">
                    {x.source}
                    {statement.beforeCredit && x.label === "Logística própria Flex / Turbo" && (
                      <span className="block">
                        {money(statement.beforeCredit.logistics)} com repasse de frete a confirmar
                      </span>
                    )}
                  </td>
                  <td
                    className={
                      "text-right tabular-nums whitespace-nowrap " +
                      (i >= statement.rows.length - 2 && x.value != null
                        ? x.value < 0
                          ? "bc-value-negative"
                          : "bc-value-positive"
                        : "")
                    }
                  >
                    {x.value == null ? (
                      <span className="bc-tag warn">Pendente</span>
                    ) : i === statement.rows.length - 1 ? (
                      x.value.toFixed(2).replace(".", ",") + "%"
                    ) : (
                      money(x.value)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="bc-panel bc-stack min-w-0">
        <div className="bc-row bc-between">
          <h3 className="bc-row font-semibold">
            <Wallet size={18} />
            Conciliação com o caixa
          </h3>
          <Link href="/financeiro?tab=cash" className="text-sm underline">
            Conferir caixa
          </Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-3 text-sm">
          {[
            { name: "Entradas", value: cash.income },
            { name: "Saídas", value: cash.expense },
            { name: "Saldo do período", value: cash.result },
          ].map((r) => (
            <div key={r.name}>
              <span className="bc-subtle">{r.name}</span>
              <strong className="block">{currency(r.value)}</strong>
            </div>
          ))}
        </div>
        <p className="bc-subtle">
          O caixa segue as datas das movimentações. Só os complementos selecionados abaixo ajustam o
          resultado das vendas. Repasses do marketplace e apuração fiscal dependem de conferência
          separada.
        </p>
        {!audit ? (
          <p className="bc-alert error">
            A conferência excedeu o limite mensal de 2.000 lançamentos, 200 categorias ou 500
            contas. O resultado gerencial fica pendente.
          </p>
        ) : (
          <>
            {audit.excluded.length > 0 && (
              <details>
                <summary className="cursor-pointer text-sm font-semibold">
                  Valores separados para evitar duplicidade
                </summary>
                {audit.excluded.map((x) => (
                  <div className="bc-row bc-between py-2 text-sm" key={x.reason}>
                    <span>
                      {excludedReasons[x.reason]} ({x.count})
                    </span>
                    <strong>{x.reason === "invalid" ? "A conferir" : money(x.amount)}</strong>
                  </div>
                ))}
              </details>
            )}
            {audit.needsReview && (
              <p className="bc-alert error" role="alert">
                Há{" "}
                {audit.excluded.some((x) => x.reason === "invalid")
                  ? "lançamentos inconsistentes"
                  : "parcelas de crédito sem vínculo confirmado"}
                . Confira o caixa e as faturas antes de incluir complementos.
              </p>
            )}
            {audit.stale && (
              <p role="alert" className="bc-alert">
                O caixa mudou após a última conferência. Revise a seleção e salve novamente.
              </p>
            )}
            {audit.groups.length > 0 || audit.stale || !!draft ? (
              <>
                <div>
                  <h4 className="font-semibold">Complementos do mês</h4>
                  <p className="bc-subtle">
                    Marque só o que ainda falta no resultado. Exclua aportes, retiradas, repasses e
                    despesas já registradas. Se nada se aplica, confirme sem marcar.
                  </p>
                </div>
                {audit.groups.map((c) => (
                  <label className="bc-row bc-between cursor-pointer text-sm" key={c.id}>
                    <span className="bc-row">
                      <input
                        type="checkbox"
                        disabled={!!audit.needsReview || saving || conflict}
                        checked={selection.includes(c.id)}
                        onChange={(e) => {
                          setNotice("")
                          setDraft({
                            revision: audit.revision,
                            basis: audit.basis,
                            groups: e.target.checked
                              ? [...selection, c.id]
                              : selection.filter((id) => id !== c.id),
                          })
                        }}
                      />
                      <span>
                        {c.name}
                        <small className="block bc-subtle">
                          {c.source} · {c.count} {c.count === 1 ? "lançamento" : "lançamentos"}
                        </small>
                      </span>
                    </span>
                    <strong
                      className={c.kind === "expense" ? "bc-value-negative" : "bc-value-positive"}
                    >
                      {money(c.kind === "expense" ? -c.amount : c.amount)}
                    </strong>
                  </label>
                ))}
                {conflict && !saving && (
                  <p role="alert" className="bc-alert">
                    A seleção ou o caixa mudou durante a edição. Descarte o rascunho para conferir a
                    versão atual.
                  </p>
                )}
                {!conflict && !audit.needsReview && (
                  <div className="bc-alert">
                    <div className="bc-row bc-between">
                      <span>Ajuste dos complementos</span>
                      <strong>{money(adjustment)}</strong>
                    </div>
                    <div className="bc-row bc-between">
                      <span>
                        {reviewed && !draft
                          ? "Resultado gerencial"
                          : "Prévia do resultado gerencial"}
                      </span>
                      <strong>{currency(estimate)}</strong>
                    </div>
                  </div>
                )}
                <div className="bc-row">
                  <Button disabled={!canSave} onClick={commit}>
                    <CircleCheck size={16} />
                    {saving
                      ? "Salvando…"
                      : !draft && reviewed
                        ? "Seleção salva"
                        : "Confirmar seleção"}
                  </Button>
                  {draft && (
                    <Button
                      variant="outline"
                      disabled={saving}
                      onClick={() => {
                        setDraft(undefined)
                        setNotice("")
                      }}
                    >
                      Descartar rascunho
                    </Button>
                  )}
                  {draft && <span className="bc-subtle">Salve ou descarte antes de exportar.</span>}
                </div>
              </>
            ) : (
              <p className="bc-subtle">Nenhuma movimentação adicional para incluir neste mês.</p>
            )}
            {notice && (
              <p role="status" className="bc-subtle">
                {notice}
              </p>
            )}
          </>
        )}
      </section>
    </div>
  )
}
