"use client"
import { CashOutlook } from "./cash-outlook"
import { HelpHint } from "./help-hint"
import { CalendarDays, ChevronDown } from "lucide-react"
import { useMutation, usePaginatedQuery, useQuery } from "convex/react"
import { financeTitles, type FinanceTab } from "@/lib/tenant/navigation"
import { useRef, useState, type FormEvent } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button } from "./primitives"
import { Input } from "./primitives"
import { useSearchParams } from "next/navigation"
import { WorkspacePayables } from "./workspace-payables"
import { WorkspaceRevenue } from "./workspace-revenue"

const monthName = new Intl.DateTimeFormat("pt-BR", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
})

export function money(value: number | null | undefined) {
  return value == null
    ? "Indisponível"
    : value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
}
function today() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date())
}
export function WorkspaceFinance({
  organizationId,
  home,
  canConfigure,
  tab = "summary",
}: {
  organizationId: Id<"organizations">
  home: boolean
  canConfigure: boolean
  tab?: FinanceTab
}) {
  const params = useSearchParams()
  const due = params.get("due") === "1"
  const currentMonth = today().slice(0, 7)
  const requestedMonth =
    !home && (tab === "dre" || tab === "summary" || tab === "cash") ? params.get("month") : null
  const maxMonth = tab === "cash" ? "2099-12" : currentMonth
  const [selectedMonth, setMonth] = useState(
    requestedMonth && /^20\d{2}-(0[1-9]|1[0-2])$/.test(requestedMonth) && requestedMonth <= maxMonth
      ? requestedMonth
      : currentMonth,
  )
  const month = selectedMonth > maxMonth ? maxMonth : selectedMonth
  const [year, mm] = month.split("-").map(Number)
  const endDate = `${month}-${new Date(year, mm, 0).getDate()}`
  const data = useQuery(
    api.finance.getWorkspaceSummary,
    home || tab !== "cash"
      ? "skip"
      : {
          organizationId,
          startDate: `${month}-01`,
          endDate,
        },
  )
  const [showCredit, setShowCredit] = useState(false)
  const canViewCredit = !!data && (!data.complete || !!data.pendingCredit?.count)
  const pendingCreditOnly = showCredit && canViewCredit
  const history = usePaginatedQuery(
    api.finance.listWorkspaceTransactions,
    home || tab !== "cash"
      ? "skip"
      : { organizationId, startDate: `${month}-01`, endDate, pendingCreditOnly },
    { initialNumItems: 25 },
  )
  const visibleTransactions = history.results
  const addCategory = useMutation(api.finance.addCategory)
  const addTransaction = useMutation(api.finance.addTransaction)
  const [kind, setKind] = useState<"income" | "expense">("expense")
  const [category, setCategory] = useState("")
  const [categoryName, setCategoryName] = useState("")
  const [description, setDescription] = useState("")
  const [amount, setAmount] = useState("")
  const [date, setDate] = useState(today())
  const [taxPeriod, setTaxPeriod] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState("")
  const submitting = useRef(false)
  const intent = useRef<{ key: string; id: string } | null>(null)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setFeedback("")
    try {
      let categoryId = category as Id<"categories">
      if (!categoryId && categoryName.trim())
        categoryId = await addCategory({ organizationId, kind, name: categoryName.trim() })
      if (!categoryId) throw new Error("Escolha ou crie uma categoria.")
      const key = JSON.stringify([
        organizationId,
        kind,
        Number(amount),
        date,
        description.trim(),
        categoryId,
        taxPeriod,
      ])
      if (!intent.current || key !== intent.current.key)
        intent.current = { key, id: crypto.randomUUID() }
      await addTransaction({
        requestId: intent.current.id,
        organizationId,
        kind,
        amount: Number(amount),
        date,
        description,
        categoryId,
        origin: "Manual",
        ...(kind === "expense" && taxPeriod !== null && { taxPeriod }),
      })
      intent.current = null
      setDescription("")
      setTaxPeriod(null)
      setAmount("")
      setCategoryName("")
      setMonth(date.slice(0, 7))
      setShowCredit(false)
      setFeedback("Lançamento registrado.")
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Não foi possível registrar.")
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  if (home)
    return (
      <WorkspaceRevenue
        organizationId={organizationId}
        month={month}
        home
        canConfigure={canConfigure}
        onMonthChange={setMonth}
      />
    )
  if (tab === "summary")
    return (
      <div className="rv-page">
        <h1>{financeTitles[tab]}</h1>
        <WorkspaceRevenue
          organizationId={organizationId}
          month={month}
          home={false}
          canConfigure={canConfigure}
          onMonthChange={setMonth}
          showFreightFilter={requestedMonth === month && params.get("frete") === "conferir"}
        />
      </div>
    )
  if (tab === "payables") {
    return (
      <WorkspacePayables
        key={due ? "due" : (params.get("month") ?? "month")}
        organizationId={organizationId}
        due={due}
      />
    )
  }
  return (
    <div className={tab === "dre" ? "grid min-w-0 gap-5" : "space-y-7"}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="bc-help-title">
            <h1 className="text-3xl font-semibold tracking-tight">{financeTitles[tab]}</h1>
            {tab === "cash" && (
              <HelpHint label="Controle de caixa">
                As movimentações do caixa ficam separadas do faturamento do Mercado Livre para
                evitar duplicidade.
              </HelpHint>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {tab === "cash"
              ? "Registre as entradas e saídas da empresa e confira o saldo do período."
              : "Resultado do mês com base nos pedidos entregues."}
          </p>
        </div>
        <div className={tab === "dre" ? "hr-controls" : undefined}>
          <label
            className={tab === "cash" ? "grid gap-1 text-xs text-muted-foreground" : undefined}
          >
            {tab === "dre" ? (
              <>
                <CalendarDays size={16} aria-hidden />
                {monthName.format(new Date(month + "-01T00:00:00Z")).replace(" de ", " ")}
                <ChevronDown size={15} aria-hidden />
              </>
            ) : (
              "Período"
            )}
            <Input
              aria-label="Período"
              type="month"
              min="2000-01"
              max={maxMonth}
              value={month}
              onChange={(e) => {
                if (e.target.value && e.target.validity.valid) {
                  setShowCredit(false)
                  setMonth(e.target.value)
                }
              }}
            />
          </label>
        </div>
      </header>
      {tab === "dre" && (
        <WorkspaceRevenue
          key={`${organizationId}:${month}:${tab}`}
          organizationId={organizationId}
          month={month}
          home={home}
          canConfigure={canConfigure}
          dre={tab === "dre"}
          showListingCosts={requestedMonth === month && params.get("custos") === "1"}
          showDas={requestedMonth === month && params.get("das") === "1"}
        />
      )}
      {tab === "cash" && (
        <>
          <CashOutlook organizationId={organizationId} />
          {!data ? (
            <p>Carregando movimentações…</p>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                {[
                  ["Entradas registradas", data.income],
                  ["Despesas registradas", data.expense],
                  ["Resultado registrado", data.result],
                ].map(([name, value], index) => (
                  <section
                    key={String(name)}
                    className={`bc-kpi tone-${["green", "rose", "teal"][index]}`}
                  >
                    <p className="text-sm text-muted-foreground">{name}</p>
                    <p
                      className={`mt-3 text-2xl font-semibold tabular-nums ${name === "Resultado registrado" && typeof value === "number" && value >= 0 ? "text-emerald-700" : ""}`}
                    >
                      {money(value as number | null)}
                    </p>
                  </section>
                ))}
              </div>
              {!data.complete && (
                <p role="status" className="rounded-lg border p-3 text-sm">
                  O período tem mais movimentações do que o resumo suporta. Os totais não foram
                  estimados.
                </p>
              )}
              {data.hasPaidCredit && (
                <p role="status" className="bc-alert">
                  O caixa já inclui parcelas de cartão pagas. Se também registrou a fatura, confira
                  se incluiu a mesma despesa duas vezes.
                </p>
              )}
              <div className="rounded-2xl border bg-card p-5">
                <h2 className="font-semibold">Entradas e saídas registradas</h2>
                <div className="mt-5 space-y-4">
                  {data.complete &&
                    [
                      ["Entradas", data.income, "bg-emerald-600"],
                      ["Despesas", data.expense, "bg-rose-500"],
                    ].map(([label, value, color]) => {
                      const max = Math.max(data.income ?? 0, data.expense ?? 0)
                      return (
                        <div key={String(label)}>
                          <div className="flex justify-between text-sm">
                            <span>{label}</span>
                            <span>{money(value as number | null)}</span>
                          </div>
                          <div className="mt-2 h-3 overflow-hidden rounded-full bg-muted">
                            <div
                              className={`h-full rounded-full ${color}`}
                              style={{ width: max ? `${(Number(value) / max) * 100}%` : "0%" }}
                            />
                          </div>
                        </div>
                      )
                    })}
                </div>
                <p className="mt-4 text-xs text-muted-foreground">
                  Este resumo utiliza os lançamentos registrados, não representa saldo bancário ou
                  DRE contábil completa. O valor líquido recebido e as tarifas do Mercado Pago não
                  estão incluídos automaticamente.
                </p>
              </div>
              <form onSubmit={submit} className="grid gap-4 rounded-2xl border bg-card p-5">
                <h2 className="font-semibold">Novo lançamento</h2>
                {kind === "expense" && (
                  <p className="text-sm text-muted-foreground">
                    Para quitar uma fatura, use Contas a pagar e selecione as parcelas. Registre
                    aqui somente despesas que ainda não entraram no caixa.
                  </p>
                )}
                <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="grid gap-1 text-sm">
                    Tipo
                    <select
                      className="rounded-lg border bg-background p-2"
                      value={kind}
                      onChange={(e) => {
                        setKind(e.target.value as "income" | "expense")
                        setCategory("")
                        setTaxPeriod(null)
                      }}
                    >
                      <option value="expense">Despesa</option>
                      <option value="income">Receita</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-sm">
                    Descrição
                    <Input
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      required
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Valor (R$)
                    <Input
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Data
                    <Input
                      type="date"
                      min="2000-01-01"
                      max="2099-12-31"
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                      required
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Categoria
                    <select
                      className="rounded-lg border bg-background p-2"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      <option value="">Criar categoria</option>
                      {data.categories
                        .filter((c) => c.kind === kind)
                        .map((c) => (
                          <option value={c._id} key={c._id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  {!category && (
                    <label className="grid gap-1 text-sm">
                      Nova categoria
                      <Input
                        value={categoryName}
                        onChange={(e) => setCategoryName(e.target.value)}
                        required
                      />
                    </label>
                  )}
                  {kind === "expense" && (
                    <div className="col-span-full grid gap-2 text-sm">
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={taxPeriod !== null}
                          onChange={(e) => setTaxPeriod(e.currentTarget.checked ? "" : null)}
                        />
                        Pagamento de imposto já apurado
                      </label>
                      {taxPeriod !== null && (
                        <>
                          <label className="grid max-w-xs gap-1">
                            Competência do imposto
                            <Input
                              type="month"
                              min="2000-01"
                              max={date.slice(0, 7)}
                              required
                              value={taxPeriod}
                              onChange={(e) => setTaxPeriod(e.target.value)}
                            />
                          </label>
                          <p className="bc-subtle">
                            Use a data do pagamento para o caixa e a competência do imposto para a
                            DRE. Se já registrou o DAS em Contas a pagar, pague por lá uma única
                            vez. Confira outros tributos fora do DAS em Outras despesas / Ads do mês
                            de competência.
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </fieldset>
                {data.categoriesTruncated && (
                  <p className="text-sm text-muted-foreground">
                    A lista de categorias está limitada a 200 itens.
                  </p>
                )}
                <div>
                  <Button disabled={busy} type="submit">
                    {busy ? "Registrando…" : "Registrar lançamento"}
                  </Button>
                </div>
                {feedback && (
                  <p role="status" className="text-sm">
                    {feedback}
                  </p>
                )}
              </form>
              <section className="overflow-hidden rounded-2xl border bg-card">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
                  <div>
                    <h2 className="font-semibold">
                      {pendingCreditOnly ? "Parcelas pendentes no cartão" : "Lançamentos recentes"}
                    </h2>
                    {canViewCredit && (
                      <p className="text-sm text-muted-foreground">
                        {data.pendingCredit
                          ? `Crédito pendente no mês · ${money(data.pendingCredit.amount)}. `
                          : ""}
                        Parcelas pendentes ficam fora do caixa e da DRE. Selecione as parcelas ao
                        pagar a fatura em Contas a pagar.
                      </p>
                    )}
                  </div>
                  {canViewCredit && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setShowCredit(!pendingCreditOnly)}
                    >
                      {pendingCreditOnly ? "Voltar ao caixa" : "Ver parcelas pendentes"}
                    </Button>
                  )}
                </div>
                {history.status === "LoadingFirstPage" ? (
                  <p className="p-5">Carregando histórico…</p>
                ) : visibleTransactions.length === 0 ? (
                  <p className="p-8 text-center text-sm text-muted-foreground">
                    {history.status !== "Exhausted"
                      ? "Carregue mais registros para continuar a consulta."
                      : pendingCreditOnly
                        ? "Nenhuma parcela pendente neste período."
                        : "Nenhuma movimentação de caixa neste período."}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="text-muted-foreground">
                        <tr>
                          <th className="px-5 py-3">{pendingCreditOnly ? "Previsão" : "Data"}</th>
                          <th>Descrição</th>
                          <th>Categoria</th>
                          <th className="text-right pr-5">Valor</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleTransactions.map((tx) => (
                          <tr key={tx._id} className="border-t">
                            <td className="px-5 py-3 whitespace-nowrap">
                              {tx.date.split("-").reverse().join("/")}
                            </td>
                            <td>
                              {tx.description}
                              {tx.taxPeriod && (
                                <small className="block text-muted-foreground">
                                  Imposto de {tx.taxPeriod.slice(5)}/{tx.taxPeriod.slice(0, 4)} ·
                                  somente caixa
                                </small>
                              )}
                              {tx.payableId && (
                                <small className="block text-muted-foreground">
                                  Contas a pagar
                                </small>
                              )}
                            </td>
                            <td>
                              {data.categories.find((c) => c._id === tx.categoryId)?.name ?? "—"}
                            </td>
                            <td
                              className={`pr-5 text-right tabular-nums whitespace-nowrap ${tx.kind === "income" ? "text-emerald-700" : ""}`}
                            >
                              {pendingCreditOnly ? "" : tx.kind === "income" ? "+" : "−"}{" "}
                              {money(tx.amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {(history.status === "CanLoadMore" || history.status === "LoadingMore") && (
                  <div className="border-t p-3">
                    <Button
                      variant="outline"
                      disabled={history.status === "LoadingMore"}
                      onClick={() => history.loadMore(25)}
                    >
                      Carregar mais lançamentos
                    </Button>
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  )
}
