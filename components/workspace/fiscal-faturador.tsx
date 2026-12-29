"use client"

import { useEffect, useId, useRef, useState } from "react"
import { CircleAlert, CircleCheck, Clock3, FileSearch, Search, Store } from "lucide-react"
import type { FiscalFinding } from "@/lib/fiscal/faturador"
import { businessDay, brDate } from "@/lib/finance/payment-calendar"
import { formatReais } from "./payable-notice"
import { Button } from "./primitives"

type Props = {
  organizationId: string
  issuer?: string
  onImport: (orderId: string, amountCents?: number) => void
}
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

function orderDate(iso?: string) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return
  return brDate(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : businessDay(new Date(iso)))
}

function OrderPanel({ organizationId, issuer, onImport }: Props) {
  const hint = useId()
  const [id, setId] = useState("")
  const [sales, setSales] = useState<Sale[]>()
  const [result, setResult] = useState<FiscalFinding>()
  const [error, setError] = useState("")
  const [busy, setBusy] = useState<"recent" | "check" | "issue">()
  const [ok, setOk] = useState(false)
  const [expired, setExpired] = useState(false)
  const active = useRef<AbortController | null>(null)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => () => active.current?.abort(), [])
  const orderId = id.trim()
  const byPack = result?.resolvedOrderId !== undefined || result?.packId === orderId
  const packId = byPack ? orderId : result?.packId
  const individualId = byPack ? result?.resolvedOrderId : result?.orderId
  const saleDate = orderDate(result?.saleDate)
  const hasSaleDetails = saleDate || result?.logistics || result?.amountCents != null
  const unknownReference = result?.state === "review" && !packId && !hasSaleDetails && !result.title
  const canIssue =
    !!issuer &&
    !expired &&
    !byPack &&
    result?.orderId === orderId &&
    result.state === "ready" &&
    ["Agência", "Coleta", "Flex"].includes(result.logistics ?? "") &&
    !!result.ticket &&
    /^\d{13}\.[a-f0-9]{64}$/.test(result.ticket) &&
    typeof result.amountCents === "number" &&
    Number.isSafeInteger(result.amountCents) &&
    result.amountCents > 0
  useEffect(() => {
    if (!canIssue || !result?.ticket) return
    const duration = 5 * 60 * 1000
    const remaining = Number(result.ticket.split(".")[0]) + duration - Date.now()
    const timeout = setTimeout(
      () => {
        setExpired(true)
        setOk(false)
      },
      Math.max(0, Math.min(duration, remaining)),
    )
    return () => clearTimeout(timeout)
  }, [canIssue, result?.ticket])
  const found = result?.state === "invoice" || result?.state === "confirmed"
  function change(value: string) {
    setOk(false)
    setExpired(false)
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
      <p className="nf-muted" id={hint}>
        Consulte um pedido ou pacote. No Full, o Mercado Livre emite a nota automaticamente. Fora do
        Full, só o proprietário pode solicitar a emissão pelo número do pedido.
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
                    {[orderDate(sale.date), "Pedido " + sale.orderId].filter(Boolean).join(" · ")}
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
          aria-describedby={hint}
          placeholder="Número do pedido ou pacote"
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
        <small>Digite apenas os números do pedido ou pacote, sem pontos ou espaços.</small>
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
              {expired
                ? "Conferência expirada"
                : byPack && result.state === "ready"
                  ? "Consulta por pacote"
                  : headings[result.state]}
            </strong>
            {result.title && (!canIssue || !result.items?.length) && <b>{result.title}</b>}
            <small>
              {[
                individualId && (unknownReference ? "Referência " : "Pedido ") + individualId,
                packId && "Pacote " + packId,
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
            {hasSaleDetails && (
              <small>
                {[
                  saleDate && "Data do pedido " + saleDate,
                  result.logistics,
                  result.amountCents != null ? "Valor da venda " + money(result.amountCents) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            )}
            {canIssue &&
              result.items?.map(({ itemId, variationId, title, quantity }) => (
                <small key={itemId + ":" + variationId}>
                  <b>
                    {quantity} × {title || itemId}
                  </b>
                  {title && " · " + itemId}
                  {variationId && " · Variação " + variationId}
                </small>
              ))}
            <p>
              {expired
                ? "Confira o pedido novamente para solicitar a emissão."
                : byPack && result.state === "ready"
                  ? "Para solicitar a emissão, consulte pelo número do pedido."
                  : result.message}
            </p>
          </div>
          {found && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onImport(orderId, result.amountCents)}
            >
              <FileSearch size={16} aria-hidden />
              Buscar XML
            </Button>
          )}
          {canIssue && (
            <>
              <small>
                Emitente · {issuer?.replace(/^(..)(...)(...)(....)(..)$/, "$1.$2.$3/$4-$5")} ·
                Conferência válida por 5 minutos
              </small>
              <label>
                <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
                Conferi o emitente, a série e os itens do pedido {orderId}. Nenhum outro sistema
                emitiu ou está emitindo esta nota. Autorizo a emissão real pelo Mercado Livre.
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
