"use client"

import Link from "next/link"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { useMutation, useQuery } from "convex/react"
import {
  CircleCheck,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  PackageCheck,
  Percent,
  ShoppingBag,
  SlidersHorizontal,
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
import { MonthReview, type Closure } from "./month-review"
import { money } from "./workspace-finance"
import "./home-results.css"
import "./dre-panel.css"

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
      label: row.label === "Logística própria Flex / Turbo" ? "Entrega própria" : row.label,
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
      <div
        className="bc-table-wrap dre-comparison"
        tabIndex={0}
        role="region"
        aria-label="Comparação mensal"
      >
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
  taxForecast,
  closure,
  guide,
  additionalCosts,
}: Scope & {
  closure?: Closure
  guide?: number | null
  taxForecast?: ReactNode
  additionalCosts?: ReactNode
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
  const { operating, estimate, reviewed, adjustment, partialOperating } = reconcileStatement(
    statement,
    cash,
    draft?.groups,
  )
  const displayedOperating = operating ?? partialOperating
  const preview = statement.beforeCredit
  const result = preview ?? statement
  const cost =
    result.total ?? (statement.breakdown.some((row) => row.value != null) ? statement.known : null)
  const other = statement.breakdown.find((row) => row.label === "Outras despesas / Ads")
  const reviewStatus =
    !audit || audit.needsReview || conflict || audit.stale
      ? "Revisar caixa"
      : draft
        ? "Alterações sem salvar"
        : !reviewed
          ? "Confirmar seleção"
          : !audit.groups.length
            ? "Sem ajustes"
            : "Seleção salva"
  const cashAction = !reviewed || !!draft
  const metrics = [
    {
      label: preview ? "Vendas · resultado parcial" : "Resultado das vendas",
      value: result.profit == null ? "Em apuração" : money(result.profit),
      negative: (result.profit ?? 0) < 0,
      Icon: TrendingUp,
    },
    {
      label: "Margem",
      value:
        result.margin == null
          ? "—"
          : result.margin.toLocaleString("pt-BR", {
              minimumFractionDigits: 1,
              maximumFractionDigits: 1,
            }) + "%",
      negative: (result.margin ?? 0) < 0,
      Icon: Percent,
    },
    { label: "Receita entregue", value: currency(summary.financial.gross), Icon: ShoppingBag },
    {
      label: result.total == null ? "Custos parciais" : "Custos",
      value: currency(cost),
      Icon: Receipt,
    },
  ]
  const canSave = audit && !audit.needsReview && !saving && !conflict && (!!draft || !reviewed)
  const pending = statement.missingCosts
    .map((c) => c.label)
    .filter(
      (label) => !statement.conflicts.includes(label) && label !== "Logística própria Flex / Turbo",
    )
  const delivered = summary.financial.completed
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
    <div className="dre-panel">
      <section aria-label="Resumo do mês" className="bc-home-result">
        <div className="hr-stats">
          {metrics.map(({ label, value, negative, Icon }) => (
            <div className="hr-stat" key={label}>
              <div>
                <Icon size={16} aria-hidden />
                {label}
              </div>
              <strong data-negative={negative}>{value}</strong>
            </div>
          ))}
        </div>
        <div className="hr-status">
          <span>
            <PackageCheck size={16} aria-hidden />
            {delivered == null
              ? "Entregas em conferência"
              : delivered === 1
                ? "1 pedido entregue"
                : delivered + " pedidos entregues"}
          </span>
          {preview ? (
            <div className="dre-warning">
              <CircleAlert size={15} aria-hidden />
              Frete a confirmar
            </div>
          ) : operating != null ? (
            <span>
              <CircleCheck size={15} aria-hidden /> Resultado calculado
            </span>
          ) : (
            <div className="dre-warning">
              <CircleAlert size={15} aria-hidden />
              {statement.profit == null ? "Vendas em conferência" : "Caixa a conferir"}
            </div>
          )}
          {summary.das && guide == null && (
            <span className="dre-warning">Resultado provisório até receber o DAS</span>
          )}
          <div className="dre-actions">
            {previousAvailable && (
              <Button
                variant="outline"
                size="sm"
                aria-expanded={compare}
                onClick={() => setCompare(!compare)}
              >
                <Columns2 size={16} aria-hidden />
                {compare ? "Ocultar comparação" : "Comparar com " + period(previousMonth(month))}
              </Button>
            )}
            <Button size="sm" disabled={!!draft || saving} onClick={exportCsv}>
              <Download size={16} aria-hidden /> Exportar CSV
            </Button>
          </div>
        </div>
        {preview ? (
          <div className="dre-check">
            <div>
              <FlexCostNotice summary={summary} statement={statement} />
              <small>A comparação e o CSV mantêm o resultado em aberto até a confirmação.</small>
            </div>
            <Link href={"/financeiro?month=" + month + "&frete=conferir"}>
              Conferir frete <ChevronRight size={15} aria-hidden />
            </Link>
          </div>
        ) : (
          statement.profit == null && (
            <div className="dre-check" role="status">
              <div>
                {!summary.financial.complete ? (
                  <p>
                    Algumas vendas ou entregas ainda não foram confirmadas. Atualize os dados do
                    mês.
                  </p>
                ) : (
                  <>
                    {pending.length > 0 && <p>Falta conferir · {pending.join(" · ")}</p>}
                    <FlexCostNotice summary={summary} statement={statement} />
                  </>
                )}
                {statement.conflicts.length > 0 && (
                  <p>
                    Confira os totais do mês e os lançamentos diários de{" "}
                    {statement.conflicts.join(", ")}. Há valores divergentes.
                  </p>
                )}
                {!!coverage?.pendingDays?.length && (
                  <p>Valide o preço de compra nos recebimentos para atualizar o custo médio.</p>
                )}
                {coverage && coverage.covered < coverage.delivered && (
                  <p>
                    {coverage.delivered - coverage.covered} de {coverage.delivered} pedidos sem
                    custo de compra na data da venda.
                  </p>
                )}
              </div>
              {coverage && coverage.covered < coverage.delivered && (
                <Link href="/mercado-livre?tab=listings">
                  Conferir anúncios <ChevronRight size={15} aria-hidden />
                </Link>
              )}
            </div>
          )
        )}
      </section>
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
          <div
            className="bc-table-wrap max-h-96"
            tabIndex={0}
            role="region"
            aria-label="Custos de compra por anúncio"
          >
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
      <section className="dre-lines" aria-label="Vendas e custos">
        <div className="dre-heading">
          <h2>Vendas e custos</h2>
          <p>Pedidos criados em {period(month)} e já entregues.</p>
        </div>
        <table>
          <thead>
            <tr>
              <th scope="col">Conta</th>
              <th scope="col" className="dre-origin">
                Origem
              </th>
              <th scope="col">Valor</th>
            </tr>
          </thead>
          <tbody>
            {statement.rows.slice(0, -2).map((row) => {
              const freight = row.label === "Logística própria Flex / Turbo"
              const source =
                freight && preview
                  ? "Transportadora · repasse a confirmar"
                  : row.label === "Impostos" && row.source === "Alíquota configurada"
                    ? "Estimativa sobre as vendas entregues"
                    : row.source
              const amount = freight && preview ? -preview.logistics : row.value
              return (
                <tr key={row.label}>
                  <th scope="row">
                    {freight ? "Entrega própria" : row.label}
                    <small>{source}</small>
                  </th>
                  <td className="dre-origin">{source}</td>
                  <td>
                    {amount == null ? (
                      <span className="dre-warning">A conferir</span>
                    ) : (
                      money(amount)
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">
                {preview ? "Resultado parcial das vendas" : "Resultado das vendas"}
              </th>
              <td className="dre-origin">Receita menos custos</td>
              <td data-negative={(result.profit ?? 0) < 0}>
                {result.profit == null ? "Em apuração" : money(result.profit)}
              </td>
            </tr>
            {reviewed && !draft && !!selection.length && (
              <tr>
                <th scope="row">Ajustes do caixa</th>
                <td className="dre-origin">Complementos selecionados</td>
                <td>{money(adjustment)}</td>
              </tr>
            )}
            {(!reviewed || !!draft || !!selection.length) && (
              <tr>
                <th scope="row">
                  {partialOperating == null ? "Resultado gerencial" : "Resultado gerencial parcial"}
                </th>
                <td className="dre-origin">
                  {partialOperating == null
                    ? "Vendas e ajustes do caixa"
                    : "Inclui os ajustes do caixa · frete a confirmar"}
                </td>
                <td data-negative={(displayedOperating ?? 0) < 0}>
                  {cashAction
                    ? "Revisar caixa"
                    : displayedOperating == null
                      ? "Em apuração"
                      : money(displayedOperating)}
                </td>
              </tr>
            )}
          </tfoot>
        </table>
      </section>
      {taxForecast}
      <details id="cash-check" className="dre-disclosure" open={cashAction}>
        <summary className="dre-summary">
          <Wallet size={18} aria-hidden />
          <span>Conciliação com o caixa</span>
          <small data-action={cashAction}>{reviewStatus}</small>
          <ChevronDown size={16} aria-hidden />
        </summary>
        <div className="dre-content">
          <div className="dre-cash-totals">
            {[
              { name: "Entradas", value: cash.income },
              { name: "Saídas", value: cash.expense },
              { name: "Saldo do período", value: cash.result },
            ].map((r) => (
              <div key={r.name}>
                <span>{r.name}</span>
                <strong className="block">{currency(r.value)}</strong>
              </div>
            ))}
            <Link href={"/financeiro?tab=cash&month=" + month}>
              Conferir caixa <ChevronRight size={15} aria-hidden />
            </Link>
          </div>
          <p className="dre-hint">
            O caixa considera quando o dinheiro entrou ou saiu. Só os ajustes confirmados aqui
            entram na DRE.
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
                      Marque só o que ainda falta no resultado. Exclua aportes, retiradas, repasses
                      e despesas já registradas. Se nada se aplica, confirme sem marcar.
                    </p>
                  </div>
                  {audit.groups.map((c) => (
                    <label className="dre-cash-option" key={c.id}>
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
                      A seleção ou o caixa mudou durante a edição. Descarte o rascunho para conferir
                      a versão atual.
                    </p>
                  )}
                  {!conflict && !audit.needsReview && (
                    <div className="bc-alert">
                      <div className="bc-row bc-between">
                        <span>Ajuste dos complementos</span>
                        <strong>{money(adjustment)}</strong>
                      </div>
                      {estimate != null && (
                        <div className="bc-row bc-between">
                          <span>
                            {reviewed && !draft
                              ? "Resultado gerencial"
                              : "Prévia do resultado gerencial"}
                          </span>
                          <strong>{money(estimate)}</strong>
                        </div>
                      )}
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
                    {draft && (
                      <span className="bc-subtle">Salve ou descarte antes de exportar.</span>
                    )}
                  </div>
                </>
              ) : (
                <p className="dre-hint">Nenhum ajuste adicional disponível para este mês.</p>
              )}
              {notice && (
                <p role="status" className="bc-subtle">
                  {notice}
                </p>
              )}
            </>
          )}
        </div>
      </details>
      {additionalCosts && (
        <details className="dre-disclosure">
          <summary className="dre-summary">
            <SlidersHorizontal size={18} aria-hidden />
            <span>Outras despesas e Ads</span>
            <small data-action={other?.value == null}>
              {other?.value == null
                ? statement.conflicts.includes("Outras despesas / Ads")
                  ? "Revisar valores"
                  : "Informar total"
                : money(other.value)}
            </small>
            <ChevronDown size={16} aria-hidden />
          </summary>
          <div className="dre-content">{additionalCosts}</div>
        </details>
      )}
      {closure && (
        <MonthReview
          organizationId={organizationId}
          summary={summary}
          statement={statement}
          draft={!!draft}
          cash={cash}
          closure={closure}
          guide={guide ?? null}
        />
      )}
    </div>
  )
}
