"use client"

import { useEffect, useRef, useState } from "react"
import { CircleAlert, CircleCheck, Clock3, FileSearch, Search, Store } from "lucide-react"
import type { FiscalFinding } from "@/lib/fiscal/faturador"
import { businessDay, brDate } from "@/lib/finance/payment-calendar"
import { formatReais } from "./payable-notice"
import { Button } from "./primitives"

type Props = { organizationId: string; issuer?: string; onImport: (orderId: string) => void }
type Sale = { orderId: string; date: string; title: string; amountCents: number }
const headings = {
  invoice: "Nota localizada",
  external: "Documento externo",
  full: "Emissão pelo Full",
  review: "Revisão necessária",
  ready: "Confirmar emissão",
  confirmed: "NF-e autorizada",
  uncertain: "Aguardando confirmação",
}
const money = (amount: number) => formatReais(amount / 100)
const pattern = /^[1-9]\d{0,23}$/

function OrderPanel({ organizationId, issuer, onImport }: Props) {
  const [id, setId] = useState("")
  const [sales, setSales] = useState<Sale[]>()
  const [result, setResult] = useState<FiscalFinding>()
  const [error, setError] = useState("")
  const [busy, setBusy] = useState<"recent" | "check" | "issue">()
  const [ok, setOk] = useState(false)
  const active = useRef<AbortController | null>(null)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => () => active.current?.abort(), [])
  const orderId = id.trim()
  const canIssue =
    !!issuer &&
    result?.orderId === orderId &&
    result.state === "ready" &&
    !!result.ticket &&
    /^\d{13}\.[a-f0-9]{64}$/.test(result.ticket) &&
    typeof result.amountCents === "number" &&
    result.amountCents > 0
  const found = result?.state === "invoice" || result?.state === "confirmed"
  function change(value: string) {
    setOk(false)
    setId(value)
    setResult(undefined)
    setError("")
    setSales(undefined)
  }
  async function run(action: "recent" | "check" | "issue") {
    if (
      active.current ||
      (action !== "recent" && !pattern.test(orderId)) ||
      (action === "issue" && (!canIssue || !ok))
    )
      return
    if (action === "recent" && sales) {
      setSales(undefined)
      return
    }
    const controller = new AbortController()
    active.current = controller
    setBusy(action)
    change(id)
    const recent = action === "recent"
    try {
      const res = await fetch(
        recent
          ? "/api/fiscal/vendas?organizationId=" + encodeURIComponent(organizationId)
          : "/api/fiscal/faturador",
        {
          cache: "no-store",
          redirect: "error",
          signal: controller.signal,
          ...(recent
            ? {}
            : {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  organizationId,
                  orderId,
                  action,
                  ...(action === "issue" ? { ticket: result?.ticket, confirm: true } : {}),
                }),
              }),
        },
      )
      const body = await res.json()
      if (controller.signal.aborted) return
      if (!res.ok && typeof body?.message === "string") {
        setError(body.message)
        return
      }
      if (!res.ok) throw Error()
      if (recent) {
        if (!Array.isArray(body?.sales)) throw Error()
        setSales(body.sales)
      } else {
        if (
          body?.orderId !== orderId ||
          typeof body.message !== "string" ||
          !Object.hasOwn(headings, body.state) ||
          (action === "issue" && body.state === "ready")
        )
          throw Error()
        setResult(body)
      }
    } catch {
      if (!controller.signal.aborted)
        setError(
          action === "issue"
            ? "O retorno da emissão não chegou. Consulte o pedido novamente sem reenviar a nota."
            : "Não foi possível confirmar os dados. Confira a conexão e tente novamente.",
        )
    } finally {
      active.current = null
      if (!controller.signal.aborted) setBusy(undefined)
    }
  }
  return (
    <section className="bc-panel nf-assist" aria-busy={!!busy}>
      <div className="bc-row bc-between">
        <h2 className="bc-row">
          <Store size={19} aria-hidden />
          Faturador do Mercado Livre
        </h2>
        <Button
          size="sm"
          variant="outline"
          disabled={!!busy}
          aria-expanded={!!sales}
          onClick={() => void run("recent")}
        >
          <Clock3 size={16} aria-hidden />
          {busy === "recent" ? "Buscando vendas…" : "Vendas recentes"}
        </Button>
      </div>
      <p className="nf-muted">
        Consulte uma venda antes de emitir. No Full, o Mercado Livre gera a nota automaticamente.
      </p>
      {sales &&
        (sales.length ? (
          <div className="nf-sales" role="group" aria-label="Vendas pagas recentes">
            {sales.map((sale) => (
              <button
                type="button"
                key={sale.orderId}
                onClick={() => {
                  change(sale.orderId)
                  field.current?.focus()
                }}
              >
                <span>
                  <strong>{sale.title}</strong>
                  <small>
                    {brDate(businessDay(new Date(sale.date)))} · Pedido {sale.orderId}
                  </small>
                </span>
                <b>{money(sale.amountCents)}</b>
              </button>
            ))}
          </div>
        ) : (
          <p role="status">Nenhuma venda paga encontrada na última consulta.</p>
        ))}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void run("check")
        }}
      >
        <input
          className="bc-input"
          ref={field}
          type="text"
          aria-label="Pedido para conferir"
          placeholder="Número do pedido"
          value={id}
          required
          autoComplete="off"
          inputMode="numeric"
          disabled={!!busy}
          onChange={(event) => change(event.target.value)}
        />
        <Button disabled={!!busy || !pattern.test(orderId)} type="submit">
          <Search size={16} aria-hidden />
          {busy === "check" ? "Conferindo…" : "Conferir pedido"}
        </Button>
      </form>
      {id && !pattern.test(orderId) && (
        <small>Use só os números do pedido, sem espaços ou pontos.</small>
      )}
      {error && (
        <p role="alert" className="bc-alert error">
          {error}
        </p>
      )}
      {result && (
        <div
          className={
            "nf-order-feedback " +
            (found ? "nf-green" : result.state === "full" ? "nf-blue" : "nf-gold")
          }
        >
          <div role="status">
            <strong className="bc-row">
              {found ? (
                <CircleCheck size={17} aria-hidden />
              ) : (
                <CircleAlert size={17} aria-hidden />
              )}
              {headings[result.state]}
            </strong>
            {result.title && <b>{result.title}</b>}
            <small>
              {[
                "Pedido " + result.orderId,
                result.logistics,
                result.amountCents != null ? "Venda de " + money(result.amountCents) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
            <p>{result.message}</p>
          </div>
          {found && (
            <Button size="sm" variant="outline" onClick={() => onImport(orderId)}>
              <FileSearch size={16} aria-hidden />
              Buscar XML
            </Button>
          )}
          {canIssue && (
            <>
              <small>
                Emitente · {issuer?.replace(/^(..)(...)(...)(....)(..)$/, "$1.$2.$3/$4-$5")}
              </small>
              <label>
                <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
                Conferi a venda e o emitente. Nenhum outro sistema emitiu ou está emitindo esta
                nota. Autorizo a emissão real pelo Mercado Livre.
              </label>
              <Button disabled={!ok || !!busy} type="button" onClick={() => void run("issue")}>
                Emitir NF-e
              </Button>
            </>
          )}
        </div>
      )}
      {busy === "issue" && (
        <p role="status">Aguardando a resposta do Faturador. Não reenvie a nota.</p>
      )}
    </section>
  )
}
export function Faturador(props: Props) {
  return <OrderPanel {...props} key={props.organizationId + ":" + props.issuer} />
}
