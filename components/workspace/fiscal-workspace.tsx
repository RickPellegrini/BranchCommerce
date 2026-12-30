"use client"

import { useEffect, useEffectEvent, useRef, useState } from "react"
import { useAction, usePaginatedQuery, useQuery } from "convex/react"
import { ConvexError } from "convex/values"
import {
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleX,
  FileArchive,
  FileCheck2,
  FileDown,
  FileText,
  FileUp,
  FileX2,
  Link2,
  Search,
  SearchCheck,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { FiscalPreview, FiscalRow, FiscalSummary } from "@/lib/fiscal/types"
import { xmlPreviewTotals } from "@/lib/fiscal/xml-preview"
import { brDate, businessDay } from "@/lib/finance/payment-calendar"
import { formatReais } from "./payable-notice"
import { Button, Input, PageHeader } from "./primitives"
import { Faturador } from "./fiscal-faturador"
import { FiscalSyncPanel } from "./fiscal-sync-panel"
import "./fiscal.css"

type FiscalProps = { organizationId: Id<"organizations">; canImport: boolean }
type SelectedOrder = { id: string; amountCents?: number }
type Batch = {
  bytes: ArrayBuffer
  preview: FiscalPreview
  orderId?: string
  totals?: ReturnType<typeof xmlPreviewTotals>
}
const quantity = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 })
const money = (cents: number) => formatReais(cents / 100)
const cnpj = (value: string) => value.replace(/^(..)(...)(...)(....)(..)$/, "$1.$2.$3/$4-$5")
const cleanCnpj = (value: string) => value.replace(/[.\s/-]/g, "").toUpperCase()
const folded = (value: string) =>
  value.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/\p{M}/gu, "")
const counts = (p: FiscalPreview) =>
  [
    p.newInvoices + (p.newInvoices === 1 ? " nota nova" : " notas novas"),
    p.newCancellations + (p.newCancellations === 1 ? " cancelamento novo" : " cancelamentos novos"),
    p.duplicates + (p.duplicates === 1 ? " repetido" : " repetidos"),
  ].join(" · ")

function XmlSummary({ totals, sale }: { totals: NonNullable<Batch["totals"]>; sale?: number }) {
  const amounts: [string, number][] = [
    ["Produtos", totals.products],
    ["Desconto", totals.discount],
    ["Frete na nota", totals.freight],
  ]
  if (totals.remaining) amounts.push(["Outros ajustes", totals.remaining])
  const difference = sale != null ? totals.total - sale : undefined
  return (
    <section aria-label="Valores do XML">
      <div className="nf-preview">
        {sale != null && (
          <div>
            <small>Pedido no Mercado Livre</small>
            <b>{money(sale)}</b>
          </div>
        )}
        {amounts.map(([label, amount]) => (
          <div key={label}>
            <small>{label}</small>
            <b>{money(amount)}</b>
          </div>
        ))}
        <div>
          <small>Total da NF-e</small>
          <strong>{money(totals.total)}</strong>
        </div>
      </div>
      {difference !== undefined && difference !== 0 && (
        <p className="bc-alert">
          A nota tem {money(Math.abs(difference))} a {difference < 0 ? "menos" : "mais"} que o
          pedido. Confira os valores antes de importar.
        </p>
      )}
    </section>
  )
}

function ImportPanel({
  organizationId,
  issuer,
  initialOrder,
  onClose,
}: {
  organizationId: FiscalProps["organizationId"]
  issuer?: string
  initialOrder?: SelectedOrder
  onClose: (success?: string) => void
}) {
  const upload = useAction(api.fiscalImport.upload)
  const picker = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const [order, setOrder] = useState(initialOrder?.id ?? "")
  const [searching, setSearching] = useState(false)
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [batch, setBatch] = useState<Batch>()
  const [typed, setTyped] = useState("")
  const preview = batch?.preview
  const confirmedIssuer = issuer ?? cleanCnpj(typed)
  const canConfirm =
    preview &&
    preview.issuer === confirmedIssuer &&
    (preview.newInvoices > 0 || preview.newCancellations > 0)

  const fetchSelected = useEffectEvent((orderId: string) => void processBatch({ orderId }))
  useEffect(() => {
    if (!initialOrder) return
    const start = setTimeout(() => fetchSelected(initialOrder.id), 0)
    return () => clearTimeout(start)
  }, [initialOrder])

  async function processBatch(file?: File | { orderId: string }) {
    if (lock.current || (!file && (!batch || !canConfirm))) return
    lock.current = true
    setBusy(true)
    setError("")
    try {
      if (file) {
        setBatch(undefined)
        setTyped("")
        let bytes: ArrayBuffer
        let orderId: string | undefined
        if ("orderId" in file) {
          orderId = file.orderId
          if (!/^[1-9]\d{0,23}$/.test(orderId)) {
            setError("Confira o número do pedido do Mercado Livre.")
            return
          }
          setSearching(true)
          const controller = new AbortController()
          request.current = controller
          const response = await fetch("/api/fiscal/buscar", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            redirect: "error",
            signal: controller.signal,
            body: JSON.stringify({ organizationId, orderId }),
          })
          if (
            !response.ok ||
            !response.headers.get("content-type")?.startsWith("application/octet-stream")
          ) {
            const body = await response.json()
            if (typeof body?.message !== "string" || !body.message) throw new Error()
            setError(body.message)
            return
          }
          bytes = await response.arrayBuffer()
          if (controller.signal.aborted) return
          if (!bytes.byteLength || bytes.byteLength > 300 * 1024) {
            setError("O XML retornado está vazio ou excede o limite de 300 KB.")
            return
          }
        } else {
          if (!file.size || file.size > 2 * 1024 * 1024 || !/\.(xml|zip)$/i.test(file.name)) {
            setError("Escolha um XML ou ZIP de até 2 MB.")
            return
          }
          bytes = await file.arrayBuffer()
        }
        const result = await upload({ organizationId, bytes })
        setBatch({
          bytes,
          preview: result,
          orderId,
          totals: orderId ? xmlPreviewTotals(bytes, result) : undefined,
        })
      } else if (batch) {
        const result = await upload({
          organizationId,
          bytes: batch.bytes,
          confirmDigest: batch.preview.digest,
          confirmIssuer: confirmedIssuer,
        })
        if (result.confirmed) onClose("Importação concluída. " + counts(result) + ".")
        else {
          setBatch({
            ...batch,
            preview: result,
            totals: batch.orderId ? xmlPreviewTotals(batch.bytes, result) : undefined,
          })
          setError("A prévia mudou. Confira os documentos antes de confirmar.")
        }
      }
    } catch (ex) {
      // The server binds previews to the ledger revision. Require a fresh read after errors.
      setBatch(undefined)
      setTyped("")
      setError(
        ex instanceof ConvexError && typeof ex.data === "string"
          ? ex.data
          : file && "orderId" in file
            ? "Não foi possível buscar a nota no Mercado Livre. Confira a conexão e tente novamente."
            : file
              ? "Não foi possível ler o lote. Confira o arquivo e sua conexão."
              : "A confirmação não chegou. Confira o histórico antes de tentar novamente.",
      )
    } finally {
      lock.current = false
      request.current = null
      setSearching(false)
      setBusy(false)
    }
  }
  return (
    <section className="bc-panel bc-stack nf-import" aria-busy={busy}>
      <div className="bc-row bc-between">
        <h2 className="bc-row">
          <FileArchive size={19} aria-hidden />
          {preview ? "Prévia da importação" : "Importar NF-e de saída"}
        </h2>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onClose()}>
          {preview ? "Descartar prévia" : "Fechar"}
        </Button>
      </div>
      <input
        hidden
        ref={picker}
        type="file"
        accept=".xml,.zip"
        aria-label="Arquivo de NF-e"
        disabled={busy}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ""
          if (file) void processBatch(file)
        }}
      />
      {preview ? (
        <>
          <div className="nf-preview" role="status">
            {batch.orderId && (
              <div>
                <small>Referência no Mercado Livre</small>
                <b>{batch.orderId}</b>
              </div>
            )}
            <div>
              <small>CNPJ do emitente</small>
              <b>{cnpj(preview.issuer)}</b>
            </div>
            <div>
              <small>Documentos no lote</small>
              <b>{counts(preview)}</b>
            </div>
            <div>
              <small>Variação nas notas ativas</small>
              <strong>{money(preview.activeDeltaCents)}</strong>
            </div>
          </div>
          {batch.totals && (
            <XmlSummary
              totals={batch.totals}
              sale={batch.orderId === initialOrder?.id ? initialOrder?.amountCents : undefined}
            />
          )}
          <details className="nf-batch">
            <summary>
              Conferir {preview.rows.length}{" "}
              {preview.rows.length === 1 ? "documento" : "documentos"}
            </summary>
            <ul>
              {preview.rows.map((r, i) => (
                <li key={i}>
                  <span>
                    <b>
                      {r.kind === "cancel" ? "Cancelamento" : "NF-e"} nº {r.number}
                    </b>
                    <small>
                      Série {r.series} · {brDate(r.date)}
                    </small>
                  </span>
                  <span className={r.duplicate ? "nf-muted" : "nf-new"}>
                    {r.duplicate ? "Repetido" : "Novo"}
                  </span>
                  <b>{r.kind === "invoice" ? money(r.amountCents) : "—"}</b>
                </li>
              ))}
            </ul>
          </details>
          {preview.newInvoices + preview.newCancellations === 0 ? (
            <p className="bc-alert">O histórico já contém todos os documentos deste lote.</p>
          ) : issuer && issuer !== preview.issuer ? (
            <p className="bc-alert error" role="alert">
              O emitente é diferente do CNPJ cadastrado. Confira a empresa selecionada.
            </p>
          ) : (
            !issuer && (
              <label className="bc-field">
                Digite o CNPJ para vincular o emitente a esta empresa
                <Input
                  autoComplete="off"
                  maxLength={18}
                  value={typed}
                  placeholder="00.000.000/0000-00"
                  onChange={(e) => setTyped(e.target.value)}
                  disabled={busy}
                />
                {cleanCnpj(typed).length >= 14 && !canConfirm && (
                  <small role="alert">O CNPJ deve ser igual ao da prévia.</small>
                )}
              </label>
            )
          )}
        </>
      ) : (
        <p>
          Escolha um XML ou um ZIP de até 2 MB com no máximo 100 XMLs de notas e cancelamentos.
          Confira a prévia antes de salvar.
        </p>
      )}
      <div className="bc-row">
        {preview && preview.newInvoices + preview.newCancellations > 0 && (
          <Button onClick={() => void processBatch()} disabled={busy || !canConfirm}>
            <FileCheck2 size={17} aria-hidden />
            {busy ? "Salvando…" : "Confirmar importação"}
          </Button>
        )}
        <Button
          variant={preview ? "outline" : "default"}
          disabled={busy}
          onClick={() => picker.current?.click()}
        >
          <FileUp size={17} aria-hidden />
          {preview ? "Trocar arquivo" : busy && !searching ? "Lendo arquivo…" : "Escolher arquivo"}
        </Button>
        <small>A importação preserva o estoque e os lançamentos financeiros.</small>
      </div>
      {!preview && (
        <details className="nf-batch nf-market" open={initialOrder ? true : undefined}>
          <summary>Buscar no Mercado Livre</summary>
          <form
            className="bc-row"
            onSubmit={(e) => {
              e.preventDefault()
              void processBatch({ orderId: order.trim() })
            }}
          >
            <Input
              type="text"
              inputMode="numeric"
              required
              autoComplete="off"
              aria-label="Número do pedido do Mercado Livre"
              placeholder="Pedido ou pacote"
              value={order}
              onChange={(e) => setOrder(e.target.value)}
              disabled={busy}
            />
            <Button type="submit" variant="outline" disabled={busy || !order.trim()}>
              <Search size={16} aria-hidden />
              {searching ? "Buscando…" : "Ver prévia"}
            </Button>
            <small>Busca uma nota já emitida pelo Faturador.</small>
          </form>
        </details>
      )}
      {error && (
        <p role="alert" className="bc-alert error">
          {error}
        </p>
      )}
    </section>
  )
}

function ExportPanel({
  organizationId,
  onClose,
}: {
  organizationId: FiscalProps["organizationId"]
  onClose: () => void
}) {
  const [month, setMonth] = useState(() => businessDay().slice(0, 7))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  async function exportMonth() {
    if (!month || request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError("")
    try {
      const response = await fetch(
        "/api/fiscal/exportar?" + new URLSearchParams({ organizationId, month }),
        {
          signal: controller.signal,
          cache: "no-store",
          redirect: "error",
        },
      )
      if (!response.ok) {
        const body = await response.json()
        if (typeof body?.message !== "string" || !body.message) throw new Error()
        setError(body.message)
        return
      }
      const zip = await response.blob()
      if (controller.signal.aborted) return
      if (!zip.size || !["application/zip", "application/octet-stream"].includes(zip.type))
        throw new Error()
      const url = URL.createObjectURL(zip)
      try {
        const link = document.createElement("a")
        link.href = url
        link.download = "notas-fiscais-" + month + ".zip"
        link.click()
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch {
      if (!controller.signal.aborted)
        setError("Não foi possível baixar os XMLs. Confira o período e tente novamente.")
    } finally {
      request.current = null
      setBusy(false)
    }
  }
  return (
    <section className="bc-panel bc-stack nf-import" aria-busy={busy}>
      <div className="bc-row bc-between">
        <h2 className="bc-row">
          <FileArchive size={19} aria-hidden />
          Exportação mensal
        </h2>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Fechar
        </Button>
      </div>
      <p>
        O ZIP reúne as notas emitidas no mês e seus cancelamentos. Inclui também os cancelamentos
        registrados no período para notas de meses anteriores.
      </p>
      <div className="bc-row">
        <Input
          type="month"
          aria-label="Mês para exportar"
          value={month}
          disabled={busy}
          onChange={(e) => {
            setError("")
            setMonth(e.target.value)
          }}
        />
        <Button disabled={!month || busy} onClick={exportMonth}>
          <FileDown size={17} aria-hidden />
          {busy ? "Preparando…" : "Baixar ZIP"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="bc-alert error">
          {error}
        </p>
      )}
    </section>
  )
}

function Totals({ summary: s }: { summary: FiscalSummary }) {
  return (
    <div className="nf-totals">
      <div className="nf-green">
        <FileCheck2 aria-hidden />
        <small>
          {s.active} {s.active === 1 ? "nota ativa" : "notas ativas"}
        </small>
        <strong>{money(s.activeCents)}</strong>
      </div>
      <div className="nf-gold">
        <FileX2 aria-hidden />
        <small>Canceladas</small>
        <strong>{s.canceled}</strong>
      </div>
      <div className="nf-blue">
        <Link2 aria-hidden />
        <small>Ativas vinculadas ao ML</small>
        <strong>
          {s.matched} de {s.active}
        </strong>
      </div>
    </div>
  )
}

function CheckOrder({
  organizationId,
  invoiceId,
  reference,
}: {
  organizationId: FiscalProps["organizationId"]
  invoiceId: FiscalRow["_id"]
  reference: string
}) {
  const [lookupId, setLookupId] = useState("")
  const needsOrder = !/^[1-9]\d{0,23}$/.test(reference)
  const ready = !needsOrder || /^[1-9]\d{0,23}$/.test(lookupId)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ message: string; matched: boolean }>()
  async function check() {
    if (busy || !ready) return
    setBusy(true)
    setResult(undefined)
    try {
      const response = await fetch("/api/fiscal/consulta", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        redirect: "error",
        body: JSON.stringify({
          organizationId,
          invoiceId,
          lookupId: needsOrder ? lookupId : undefined,
        }),
      })
      const data = await response.json()
      if (typeof data?.message !== "string" || !data.message) throw new Error()
      setResult({ message: data.message, matched: response.ok && data.matched === true })
    } catch {
      setResult({
        message: "Não foi possível consultar o Mercado Livre. Tente novamente.",
        matched: false,
      })
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {needsOrder && (
        <label className="bc-field">
          Pedido do Mercado Livre
          <Input
            type="text"
            inputMode="numeric"
            maxLength={24}
            disabled={busy}
            value={lookupId}
            placeholder="Número completo"
            onChange={(event) => {
              setLookupId(event.target.value.trim())
              setResult(undefined)
            }}
          />
        </label>
      )}
      <Button size="sm" variant="outline" disabled={busy || !ready} onClick={check}>
        <SearchCheck size={16} aria-hidden />
        {busy ? "Consultando…" : "Conferir no Mercado Livre"}
      </Button>
      {result && (
        <p role="status" className={result.matched ? "nf-result nf-green" : "nf-result nf-gold"}>
          {result.matched ? (
            <CircleCheck size={16} aria-hidden />
          ) : (
            <CircleAlert size={16} aria-hidden />
          )}
          {result.message}
        </p>
      )}
    </>
  )
}

function Invoice({ organizationId, canImport, row }: { row: FiscalRow } & FiscalProps) {
  const xml = (kind: "invoice" | "cancel") =>
    "/api/fiscal/xml?" + new URLSearchParams({ organizationId, invoiceId: row._id, kind })
  const first = row.items[0]
  return (
    <details className="nf-entry">
      <summary className="nf-columns">
        <span className="nf-number">
          Nº {row.number}
          <small>Série {row.series}</small>
        </span>
        <span className="nf-item">
          <b>{first?.name || first?.sku || "Sem descrição"}</b>
          <small>
            {first && quantity.format(Number(first.qty)) + " un."}
            {row.items.length > 1 &&
              " · +" + (row.items.length - 1) + (row.items.length === 2 ? " item" : " itens")}
            {row.orderId && " · Pedido ML " + row.orderId}
            {!row.orderId && !row.canceledAt && (
              <span className="nf-sync-warning"> · Sem vínculo no ML</span>
            )}
          </small>
        </span>
        <time dateTime={row.date}>{brDate(row.date)}</time>
        {row.canceledAt ? (
          <span className="nf-chip nf-gold">
            <CircleX size={14} aria-hidden />
            Cancelada
          </span>
        ) : (
          <span className="nf-chip nf-green">
            <CircleCheck size={14} aria-hidden />
            Ativa
          </span>
        )}
        <strong className="nf-amount">{money(row.amountCents)}</strong>
        <ChevronDown className="nf-arrow" size={18} aria-hidden />
      </summary>
      <div className="nf-detail">
        <ul aria-label="Itens da nota">
          {row.items.map((item, i) => (
            <li key={i}>
              <span>
                {item.name}
                <small>SKU {item.sku || "não informado"}</small>
              </span>
              <b>{quantity.format(Number(item.qty))} un.</b>
            </li>
          ))}
        </ul>
        <dl>
          <div>
            <dt>Aplicativo indicado no XML</dt>
            <dd>{row.software || "Não informado"}</dd>
          </div>
          {row.canceledAt && (
            <div>
              <dt>Cancelamento registrado no XML</dt>
              <dd>{brDate(row.canceledAt)}</dd>
            </div>
          )}
          <div>
            <dt>Referência de compra no XML</dt>
            <dd>{row.reference || "Não informada"}</dd>
          </div>
          <div>
            <dt>Venda no Mercado Livre</dt>
            <dd>
              {row.orderId
                ? "Pedido " +
                  row.orderId +
                  (row.source === "faturador"
                    ? " · Faturador"
                    : row.source === "envio"
                      ? " · Envio"
                      : "")
                : "Sem vínculo confirmado"}
            </dd>
          </div>
        </dl>
        <div className="bc-row nf-actions">
          <Button asChild size="sm" variant="outline">
            <a href={xml("invoice")} download>
              <FileDown size={16} aria-hidden />
              XML da NF-e
            </a>
          </Button>
          {row.canceledAt && (
            <Button asChild size="sm" variant="outline">
              <a href={xml("cancel")} download>
                <FileDown size={16} aria-hidden />
                XML do cancelamento
              </a>
            </Button>
          )}
          {canImport && !row.canceledAt && !row.orderId && (
            <CheckOrder
              organizationId={organizationId}
              invoiceId={row._id}
              reference={row.reference}
            />
          )}
        </div>
      </div>
    </details>
  )
}

function OrderHistory({
  organizationId,
  canImport,
  orderId,
  onClose,
}: FiscalProps & { orderId: string; onClose: () => void }) {
  const result = useQuery(api.fiscal.orderHistory, { organizationId, orderId })
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [orderId])
  const active = result?.rows.filter((row) => !row.canceledAt) ?? []
  return (
    <section className="bc-panel bc-stack" aria-label="Histórico do pedido">
      <div className="bc-row bc-between">
        <h2 ref={heading} tabIndex={-1}>
          Notas do pedido #{orderId}
        </h2>
        <Button size="sm" variant="outline" onClick={onClose}>
          Fechar consulta
        </Button>
      </div>
      <small>
        Busca no histórico da empresa por vínculo ou referência exata no XML. Uma referência sozinha
        não confirma o vínculo.
      </small>
      {!result ? (
        <p role="status">Buscando notas…</p>
      ) : !result.rows.length ? (
        <p role="status">
          Nenhuma nota encontrada com este número. Confira também a referência do pacote.
        </p>
      ) : (
        <>
          {active.length > 1 && (
            <p role="alert" className="bc-alert">
              Possível duplicidade. Há {active.length} notas ativas com esse número de pedido ou
              referência. Confira a série, os itens e os cancelamentos antes de vincular.
            </p>
          )}
          <div>
            {result.rows.map((row) => (
              <Invoice
                key={row._id}
                organizationId={organizationId}
                canImport={canImport}
                row={row}
              />
            ))}
          </div>
          {result.more && (
            <small>Mostrando as 10 primeiras notas. Confira as demais no histórico de saída.</small>
          )}
        </>
      )}
    </section>
  )
}

function History({ organizationId, canImport, summary }: FiscalProps & { summary: FiscalSummary }) {
  const [filter, setFilter] = useState("all")
  const [lookup, setLookup] = useState("")
  const { results, status, loadMore } = usePaginatedQuery(
    api.fiscal.list,
    { organizationId, unmatched: filter === "pending" },
    { initialNumItems: 40 },
  )
  const [search, setSearch] = useState("")
  const [month, setMonth] = useState("")
  const query = folded(search.trim())
  const rows = results.filter((r: FiscalRow) => {
    if (
      (filter === "active" && r.canceledAt) ||
      (filter === "canceled" && !r.canceledAt) ||
      (filter === "pending" && (r.canceledAt || r.orderId))
    )
      return false
    if (month && !r.date.startsWith(month)) return false
    return (
      !query ||
      [
        r.number.padStart(6, "0"),
        r.reference,
        r.orderId,
        ...r.items.flatMap((item) => [item.name, item.sku]),
      ].some((field) => field && folded(field).includes(query))
    )
  })
  if (status === "LoadingFirstPage") return <p role="status">Carregando documentos…</p>
  if (!results.length && !summary.total)
    return (
      <div className="bc-panel bc-empty">
        <FileText size={30} aria-hidden />
        <strong>O histórico ainda está vazio</strong>
        <p>
          {canImport
            ? "Use Importar XML para trazer as notas de saída e seus cancelamentos."
            : "As notas aparecerão aqui depois que um administrador importar os XMLs."}
        </p>
      </div>
    )
  const more = status === "CanLoadMore" || status === "LoadingMore"
  return (
    <section className="bc-panel bc-stack">
      <div className="bc-row bc-between">
        <h2>Histórico de saída</h2>
        {summary.issuer && <small>CNPJ {cnpj(summary.issuer)}</small>}
      </div>
      <div className="nf-toolbar">
        <label className="bc-search-field">
          <Search size={16} aria-hidden />
          <Input
            type="search"
            placeholder="Nota, produto, SKU ou pedido"
            aria-label="Buscar nota, produto, SKU ou pedido"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <Input
          type="month"
          aria-label="Mês de emissão"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        />
        <select
          aria-label="Situação das notas"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="all">Todas as notas</option>
          <option value="active">Ativas</option>
          <option value="canceled">Canceladas</option>
          <option value="pending">
            Ativas sem vínculo no ML ({summary.active - summary.matched})
          </option>
        </select>
        {/^[1-9]\d{0,23}$/.test(query) && (
          <Button variant="outline" size="sm" onClick={() => setLookup(query)}>
            Consultar pedido ou pacote
          </Button>
        )}
        {(search || month || filter !== "all") && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch("")
              setLookup("")
              setMonth("")
              setFilter("all")
            }}
          >
            Limpar filtros
          </Button>
        )}
      </div>
      <div>
        {lookup && lookup === query && (
          <OrderHistory
            organizationId={organizationId}
            canImport={canImport}
            orderId={lookup}
            onClose={() => setLookup("")}
          />
        )}
        <div className="nf-columns nf-head" aria-hidden>
          <span>Nota fiscal</span>
          <span>Produto</span>
          <span>Emissão</span>
          <span>Situação</span>
          <span className="nf-amount">Valor</span>
        </div>
        {rows.map((row: FiscalRow) => (
          <Invoice key={row._id} organizationId={organizationId} canImport={canImport} row={row} />
        ))}
        {!rows.length && (
          <p className="bc-empty" role="status">
            {more
              ? "Nenhum resultado nas notas carregadas."
              : "Nenhum resultado para os filtros atuais."}
          </p>
        )}
      </div>
      <div className="bc-row bc-between">
        <small aria-live="polite">
          {rows.length} de {summary.total} {summary.total === 1 ? "nota" : "notas"} ·{" "}
          {more
            ? "Filtros aplicados às " + results.length + " notas carregadas."
            : "Situação conforme os XMLs importados."}
        </small>
        {more && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => loadMore(40)}
            disabled={status === "LoadingMore"}
          >
            {status === "LoadingMore" ? "Carregando…" : "Carregar mais notas"}
          </Button>
        )}
      </div>
    </section>
  )
}

function FiscalContent(props: FiscalProps) {
  const summary = useQuery(api.fiscal.summary, { organizationId: props.organizationId })
  const [panel, setPanel] = useState<"import" | "export">()
  const [inspect, setInspect] = useState("")
  const [initialOrder, setInitialOrder] = useState<SelectedOrder>()
  const [notice, setNotice] = useState("")
  return (
    <section className="bc-fiscal bc-stack">
      <PageHeader
        title="Notas fiscais"
        description={
          props.canImport
            ? "Confira as vendas e guarde os XMLs de saída. A emissão assistida depende da liberação do pedido."
            : "Consulte as notas de saída e os cancelamentos importados."
        }
        action={
          !panel && (
            <div className="bc-row">
              {!!summary?.total && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setNotice("")
                    setPanel("export")
                  }}
                >
                  <FileDown size={17} aria-hidden />
                  Exportar mês
                </Button>
              )}
              {props.canImport && (
                <Button
                  disabled={!summary}
                  onClick={() => {
                    setNotice("")
                    setInitialOrder(undefined)
                    setPanel("import")
                  }}
                >
                  <FileUp size={17} aria-hidden />
                  Importar XML
                </Button>
              )}
            </div>
          )
        }
      />
      {summary ? (
        <>
          {props.canImport && !panel && (
            <FiscalSyncPanel
              organizationId={props.organizationId}
              onInspect={setInspect}
              onImport={(id) => {
                setInitialOrder(id ? { id } : undefined)
                setNotice("")
                setPanel("import")
              }}
            />
          )}
          {props.canImport && !panel && inspect && (
            <OrderHistory {...props} orderId={inspect} onClose={() => setInspect("")} />
          )}
          {props.canImport && !panel && (
            <Faturador
              organizationId={props.organizationId}
              issuer={summary.issuer}
              onImport={(orderId, amountCents) => {
                setInitialOrder({ id: orderId, amountCents })
                setNotice("")
                setPanel("import")
              }}
            />
          )}
          {panel === "export" && (
            <ExportPanel
              organizationId={props.organizationId}
              onClose={() => setPanel(undefined)}
            />
          )}
          {props.canImport && panel === "import" && (
            <ImportPanel
              organizationId={props.organizationId}
              issuer={summary.issuer}
              initialOrder={initialOrder}
              onClose={(message) => {
                setNotice(message || "")
                setPanel(undefined)
              }}
            />
          )}
          {notice && (
            <p className="bc-row bc-alert" role="status">
              <CircleCheck size={17} aria-hidden />
              {notice}
            </p>
          )}
          {summary.total > 0 && <Totals summary={summary} />}
          <History {...props} summary={summary} />
        </>
      ) : (
        <p role="status">Consultando notas fiscais…</p>
      )}
    </section>
  )
}

export function FiscalWorkspace(props: FiscalProps) {
  // A selected file and its preview must never follow the user into another company.
  return <FiscalContent key={props.organizationId + String(props.canImport)} {...props} />
}
