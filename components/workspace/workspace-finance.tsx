"use client"
import { HelpHint } from "./help-hint"
import { useMutation, usePaginatedQuery, useQuery } from "convex/react"
import { ChartNoAxesCombined, Wallet, FileSpreadsheet, CalendarClock } from "lucide-react"
import { useState, type FormEvent } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button } from "./primitives"
import { Input } from "./primitives"
import { useSearchParams } from "next/navigation"
import { WorkspacePayables } from "./workspace-payables"
import { WorkspaceRevenue } from "./workspace-revenue"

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
}: {
  organizationId: Id<"organizations">
  home: boolean
}) {
  const params = useSearchParams()
  const requested = home ? null : params.get("tab")
  const tab =
    requested === "payables" || requested === "cash" || requested === "dre" ? requested : "summary"
  const due = params.get("due") === "1"
  function setTab(next: typeof tab) {
    const url = new URL(window.location.href)
    url.searchParams.delete("due")
    if (next === "summary") url.searchParams.delete("tab")
    else url.searchParams.set("tab", next)
    window.history.pushState(null, "", url.pathname + url.search)
  }
  const [month, setMonth] = useState(today().slice(0, 7))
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
  const history = usePaginatedQuery(
    api.finance.listWorkspaceTransactions,
    home || tab !== "cash" ? "skip" : { organizationId, startDate: `${month}-01`, endDate },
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
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState("")
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setFeedback("")
    try {
      let categoryId = category as Id<"categories">
      if (!categoryId && categoryName.trim())
        categoryId = await addCategory({ organizationId, kind, name: categoryName.trim() })
      if (!categoryId) throw new Error("Escolha ou crie uma categoria.")
      await addTransaction({
        organizationId,
        kind,
        amount: Number(amount),
        date,
        description,
        categoryId,
        origin: "Manual",
      })
      setDescription("")
      setAmount("")
      setCategoryName("")
      setFeedback("Lançamento registrado.")
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "Não foi possível registrar.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">
            {home ? "Visão geral" : "Financeiro"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {home
              ? "Acompanhe os resultados da sua loja no período."
              : "Acompanhe vendas, despesas, vencimentos e margens."}
          </p>
        </div>
        {tab !== "payables" && (
          <label className="grid gap-1 text-xs text-muted-foreground">
            Período
            <Input
              type="month"
              max={today().slice(0, 7)}
              value={month}
              onChange={(e) => {
                if (e.target.value) setMonth(e.target.value)
              }}
            />
          </label>
        )}
      </div>
      {!home && (
        <div className="bc-tabs bc-finance-tabs">
          <button type="button" aria-pressed={tab === "summary"} onClick={() => setTab("summary")}>
            <ChartNoAxesCombined size={17} /> Resultado e custos
          </button>
          <button
            type="button"
            aria-pressed={tab === "payables"}
            onClick={() => setTab("payables")}
          >
            <CalendarClock size={17} />
            Contas a pagar
          </button>
          <button type="button" aria-pressed={tab === "cash"} onClick={() => setTab("cash")}>
            <Wallet size={17} /> Movimentações de caixa
          </button>
          <button type="button" aria-pressed={tab === "dre"} onClick={() => setTab("dre")}>
            <FileSpreadsheet size={17} /> DRE
          </button>
        </div>
      )}
      {tab === "payables" && (
        <WorkspacePayables key={due ? "due" : "month"} organizationId={organizationId} due={due} />
      )}
      {(home || tab === "summary" || tab === "dre") && (
        <WorkspaceRevenue
          key={`${organizationId}:${month}:${tab}`}
          organizationId={organizationId}
          month={month}
          home={home}
          dre={tab === "dre"}
        />
      )}
      {!home && tab === "cash" && (
        <>
          <div>
            <div className="bc-help-title">
              <h2 className="text-lg font-semibold">Controle de caixa</h2>
              <HelpHint label="Controle de caixa">
                Registra entradas e saídas financeiras nas datas informadas.
              </HelpHint>
            </div>
            <p className="text-sm text-muted-foreground">
              Entradas e despesas registradas no sistema. Não somadas ao faturamento do Mercado
              Livre para evitar duplicidade.
            </p>
          </div>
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
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="grid gap-1 text-sm">
                    Tipo
                    <select
                      className="rounded-lg border bg-background p-2"
                      value={kind}
                      onChange={(e) => {
                        setKind(e.target.value as "income" | "expense")
                        setCategory("")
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
                </div>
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
                <div className="flex items-center justify-between border-b px-5 py-4">
                  <h2 className="font-semibold">Lançamentos recentes</h2>
                </div>
                {history.status === "LoadingFirstPage" ? (
                  <p className="p-5">Carregando histórico…</p>
                ) : visibleTransactions.length === 0 ? (
                  <p className="p-8 text-center text-sm text-muted-foreground">
                    Nenhum lançamento registrado neste período.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="text-muted-foreground">
                        <tr>
                          <th className="px-5 py-3">Data</th>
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
                              {tx.kind === "income" ? "+" : "−"} {money(tx.amount)}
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
