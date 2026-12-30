"use client"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { StockTabs } from "./stock-tabs"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import {
  Box,
  CalendarDays,
  ClipboardList,
  ChevronDown,
  Link2,
  FileUp,
  PackageCheck,
  Plus,
  RefreshCw,
  Truck,
  Warehouse,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { localDay } from "@/lib/mercadolivre/full-planning"
import { extractSheet, readSheet } from "@/lib/mercadolivre/full-sheet"
import type { StockMatch } from "@/lib/mercadolivre/stock-links"
import { ProductImage } from "./product-image"
import { OpsFileLink, uploadOpsFile } from "./ops-files"
import { Button, Section, PageHeader } from "./primitives"
import { useStockSyncStale } from "./use-stock-sync-stale"
import { useFullRead } from "./use-full-read"
import { clearBatch, readBatch, validateBatch } from "./stock-batch"
import "./full-workspace.css"

type Model = FunctionReturnType<typeof api.full.dashboard>
type Row = Model["shipments"][number]
type Props = {
  organizationId: Id<"organizations">
  data: Model
  busy: boolean
  run: (action: () => Promise<unknown>, success?: string) => void
}
type Item = { productId: Id<"supplyInventory">; quantity: number }
const stages = {
  draft: "Rascunho",
  approval: "Em aprovação",
  reserved: "Reservado",
  packed: "Separado",
  moving: "Em trânsito",
  closed: "Finalizado",
  canceled: "Cancelado",
}
const stageName = (r: Row) =>
  r.stage === "approval"
    ? r.approval === "approved"
      ? "Reserva autorizada"
      : r.approval === "returned"
        ? "Devolvido"
        : r.approval === "rejected"
          ? "Rejeitado"
          : stages.approval
    : stages[r.stage]
const fmt = (d: string) => d.split("-").reverse().join("/")
const stamp = (t: number) =>
  new Date(t).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  })
const s = (fd: FormData, k: string) => String(fd.get(k) ?? "")
const n = (fd: FormData, k: string) => Number(s(fd, k))
const accept = ".pdf,.jpg,.jpeg,.png,.webp"
const quantity = (r: Row) => r.items.reduce((sum, l) => sum + l.quantity, 0)
const pending = (r: Row, tomorrow: string) =>
  r.issue ||
  r.stage === "approval" ||
  (!["closed", "canceled", "moving"].includes(r.stage) &&
    (!r.label || !r.hasInvoice || !r.inboundId || r.date <= tomorrow))
async function attach(
  fd: FormData,
  o: Props["organizationId"],
  k: "invoice" | "label" | "evidence" | "sheet",
) {
  const file = fd.get(k)
  return file instanceof File &&
    file.size &&
    !(k === "sheet" && !file.name.toLowerCase().endsWith(".pdf"))
    ? uploadOpsFile(o, file, k === "sheet" ? "label" : k)
    : undefined
}
function Files({ row }: { row?: Row }) {
  return (
    <div className="fl-fields">
      {!row?.label && (
        <label>
          Etiquetas oficiais
          <input type="file" name="label" accept={accept} />
        </label>
      )}
      {!row?.hasInvoice && (
        <label>
          Nota de remessa
          <input type="file" name="invoice" accept={accept} />
        </label>
      )}
    </div>
  )
}
function Choices({ data }: { data: Model }) {
  return (
    <>
      <option value="">Selecione um produto</option>
      {data.products.map((p) => (
        <option key={p.productId} value={p.productId}>
          {[p.sku, p.variation, p.name].filter(Boolean).join(" · ")} ({p.available} livres)
        </option>
      ))}
    </>
  )
}
function Draft({
  organizationId: o,
  data,
  row,
  run,
  busy,
  done,
  batch,
}: { row?: Row; done: () => void; batch?: Item[] } & Props) {
  const save = useMutation(api.full.draft)
  const token = useRef("")
  const [items, setItems] = useState<Item[]>(
    row?.items.map(({ productId, quantity }) => ({ productId, quantity })) ?? batch ?? [],
  )
  const changed = batch && !validateBatch(batch, data.products)
  const [inbound, setInbound] = useState(row?.inboundId ?? "")
  const [notice, setNotice] = useState("")
  const [selected, choose] = useState("")
  const [amount, setAmount] = useState(1)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState("")
  async function sheet(f?: File) {
    if (!f) return
    setReading(true)
    try {
      const info = extractSheet(await readSheet(f), data.products)
      if (info.inboundId && !inbound) setInbound(info.inboundId)
      const fresh = info.items.filter((i) => !items.some((row) => row.productId === i.productId))
      setItems((old) => [...old, ...fresh])
      const skipped = info.items.length - fresh.length
      setNotice(
        fresh.length +
          " linhas adicionadas. " +
          skipped +
          " já incluídas. " +
          (info.uncertain.length
            ? "Confira as linhas sem vínculo ou repetidas. " +
              info.uncertain.slice(0, 6).join(" · ")
            : "Confira o número e todas as quantidades. PDF digitalizado ou com fonte não reconhecida exige entrada manual."),
      )
    } catch {
      setNotice("Não foi possível ler a folha. Inclua os produtos manualmente.")
    } finally {
      setReading(false)
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (changed) return
    const fd = new FormData(e.currentTarget)
    run(async () => {
      token.current ||= crypto.randomUUID()
      await save({
        requestId: token.current,
        organizationId: o,
        id: row?._id,
        version: row?.version,
        name: s(fd, "name"),
        date: s(fd, "date"),
        origin: s(fd, "origin"),
        destination: s(fd, "destination"),
        owner: s(fd, "owner"),
        notes: s(fd, "notes"),
        inboundId: inbound,
        boxes: n(fd, "boxes"),
        pallets: n(fd, "pallets"),
        items,
        label: await attach(fd, o, "label"),
        invoice: await attach(fd, o, "invoice"),
        sheet: await attach(fd, o, "sheet"),
      })
      done()
    }, "Rascunho salvo. O estoque ainda está livre.")
  }
  return (
    <Section
      title={row ? "Editar rascunho" : "Criar envio Full"}
      description="Planeje no depósito e confirme a data no Mercado Livre. O rascunho não agenda coleta nem reserva unidades."
    >
      <form onSubmit={submit} className="fl-stack">
        {batch &&
          (changed ? (
            <p role="alert">
              O saldo ou a sugestão mudou.{" "}
              <Link href="/estoque?filtro=transfer">Revise o lote em Estoque</Link> antes de
              continuar.
            </p>
          ) : (
            <p role="status">
              Lote de Estoque · {batch.length} {batch.length === 1 ? "SKU" : "SKUs"} ·{" "}
              {batch.reduce((sum, i) => sum + i.quantity, 0)} un. sugeridas. Confira os itens e as
              quantidades abaixo antes de salvar.
            </p>
          ))}
        <div className="fl-fields">
          <label>
            Nome do envio
            <input
              required
              maxLength={100}
              name="name"
              placeholder="Reposição de janeiro"
              defaultValue={row?.name}
            />
          </label>
          <label>
            Retirada prevista
            <input required type="date" name="date" defaultValue={row?.date} />
          </label>
          <label>
            Responsável
            <input required name="owner" defaultValue={row?.owner} />
          </label>
          <label>
            Origem
            <input required name="origin" defaultValue={row?.origin ?? "Depósito próprio"} />
          </label>
          <label>
            Número oficial do envio
            <input
              name="inbound"
              inputMode="numeric"
              value={inbound}
              onChange={(e) => setInbound(e.target.value)}
            />
          </label>
          <label>
            Centro de distribuição
            <input name="destination" defaultValue={row?.destination} />
          </label>
          <label>
            Caixas
            <input
              name="boxes"
              type="number"
              min={0}
              max={1000000}
              defaultValue={row?.boxes ?? 0}
            />
          </label>
          <label>
            Paletes
            <input
              name="pallets"
              type="number"
              min={0}
              max={1000000}
              defaultValue={row?.pallets ?? 0}
            />
          </label>
        </div>
        <div className="fl-drop">
          <label>
            <span className="bc-row">
              <FileUp size={17} /> Importar folha de instruções
            </span>
            <input
              type="file"
              accept=".pdf,.csv,.txt"
              name="sheet"
              disabled={reading}
              onChange={(e) => void sheet(e.target.files?.[0])}
            />
          </label>
          <p>
            PDF com texto ou planilha CSV em formato SKU, variação e quantidade. A leitura acontece
            neste dispositivo. Só o PDF será anexado.
          </p>
          {notice && <p role="status">{notice}</p>}
        </div>
        <div className="fl-pick">
          <label>
            Produto ou SKU
            <select value={selected} onChange={(e) => choose(e.target.value)}>
              <Choices data={data} />
            </select>
          </label>
          <label>
            Unidades
            <input
              type="number"
              min={1}
              value={amount || ""}
              onChange={(e) => setAmount(Number(e.target.value))}
            />
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={!selected || amount < 1 || reading}
            onClick={() => {
              if (items.some((i) => i.productId === selected))
                return setError("Esse SKU já está na lista. Altere a quantidade abaixo.")
              setError("")
              setItems([...items, { productId: selected as Item["productId"], quantity: amount }])
              choose("")
              setAmount(1)
            }}
          >
            <Plus size={15} /> Adicionar
          </Button>
        </div>
        {error && <p role="alert">{error}</p>}
        {items.map((line, i) => {
          const p = data.products.find((x) => x.productId === line.productId)
          return (
            <div className="fl-pick fl-line" key={line.productId}>
              <div>
                <strong>
                  {p?.sku} {p?.variation}
                </strong>{" "}
                · {p?.name}
                <p className={(p?.available ?? 0) < line.quantity ? "fl-attention" : ""}>
                  {p?.available ?? 0} livres{" "}
                  {(p?.available ?? 0) < line.quantity && "· saldo insuficiente para reservar"}
                </p>
              </div>
              <label>
                Quantidade
                <input
                  type="number"
                  required
                  min={1}
                  max={1000000}
                  value={line.quantity || ""}
                  onChange={(e) =>
                    setItems(
                      items.map((x, j) =>
                        j === i ? { ...x, quantity: Number(e.target.value) } : x,
                      ),
                    )
                  }
                />
              </label>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setItems(items.filter((_, j) => j !== i))}
              >
                Remover
              </Button>
            </div>
          )
        })}
        <Files row={row} />
        <label>
          Observações
          <textarea name="notes" rows={2} maxLength={1000} defaultValue={row?.notes} />
        </label>
        {notice && (
          <label className="bc-row">
            <input required type="checkbox" /> Conferi a folha, o número e os produtos sem vínculo.
          </label>
        )}
        <div className="bc-row">
          <Button disabled={busy || reading || !items.length || changed}>Salvar rascunho</Button>
          <Button type="button" variant="outline" onClick={done}>
            Voltar
          </Button>
        </div>
      </form>
    </Section>
  )
}
function Details({
  organizationId: o,
  row: r,
  data,
  run,
  busy,
  edit,
}: Props & { row: Row; edit: () => void }) {
  const step = useMutation(api.full.step),
    docs = useMutation(api.full.documents)
  const history = useQuery(api.full.history, { organizationId: o, id: r._id })
  const base = { organizationId: o, id: r._id, version: r.version }
  const action = (
    action: "submit" | "reserve" | "returnDraft" | "pack" | "dispatch" | "cancel",
    label: string,
  ) => {
    return (
      <Button
        variant={action === "cancel" ? "outline" : "default"}
        disabled={busy}
        onClick={() => {
          if (
            (action === "dispatch" || action === "cancel") &&
            !window.confirm(
              action === "dispatch"
                ? "Confirma que o transporte já retirou os produtos? Isso baixa o depósito."
                : "Cancelar a remessa e liberar qualquer reserva?",
            )
          )
            return
          run(() => step({ ...base, action }))
        }}
      >
        {label}
      </Button>
    )
  }
  const moving = r.stage === "moving"
  return (
    <div className="fl-stack">
      <p>
        {r.origin} → {r.destination || "CD a preencher"} · {r.owner}
      </p>
      {r.notes && <p>{r.notes}</p>}
      {r.reason && <p className="fl-attention">{r.reason}</p>}
      <div className="bc-row">
        {r.sheet && (
          <OpsFileLink organizationId={o} id={r.sheet}>
            Folha do ML
          </OpsFileLink>
        )}
        {r.label && (
          <OpsFileLink organizationId={o} id={r.label}>
            Etiquetas
          </OpsFileLink>
        )}
        {r.invoice && (
          <OpsFileLink organizationId={o} id={r.invoice}>
            Nota de remessa
          </OpsFileLink>
        )}
        {!data.admin && r.hasInvoice && <span>Nota anexada</span>}
      </div>
      {(!r.hasInvoice || !r.label) && ["approval", "reserved", "packed"].includes(r.stage) && (
        <form
          className="fl-stack"
          onSubmit={(e) => {
            e.preventDefault()
            const fd = new FormData(e.currentTarget)
            run(async () =>
              docs({
                ...base,
                label: await attach(fd, o, "label"),
                invoice: await attach(fd, o, "invoice"),
              }),
            )
          }}
        >
          <Files row={r} />
          <Button disabled={busy} variant="outline">
            Anexar documentos
          </Button>
        </form>
      )}
      {history?.operations.map((op) => (
        <p key={op._id}>
          ML · {op.inventoryId} · {op.kind} · {op.quantity} un. · {stamp(op.observed)}
        </p>
      ))}
      <form
        key={r.version}
        className="fl-stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (!moving) return
          const fd = new FormData(e.currentTarget)
          const checks = r.items.map((line, i) => ({
            productId: line.productId,
            received: n(fd, "available" + i),
            blocked: n(fd, "blocked" + i),
            returned: n(fd, "returned" + i),
          }))
          const final = fd.get("final") === "on"
          if (
            final &&
            !window.confirm(
              "Encerrar a conferência? As faltas serão enviadas à fila de divergências.",
            )
          )
            return
          run(async () =>
            step({
              ...base,
              action: final ? "finish" : "receive",
              checks,
              evidence: await attach(fd, o, "evidence"),
            }),
          )
        }}
      >
        {moving && (
          <p>
            Confira os totais acumulados informados pelo ML. Separe os itens liberados dos
            bloqueados. Inclua retornos só após conferência física.
          </p>
        )}
        {r.items.map((l, i) => {
          const p = data.products.find((x) => x.productId === l.productId)
          const missing = l.quantity - l.received - l.blocked - l.returned
          return (
            <div className="fl-line" key={l.productId}>
              <strong>
                {p?.sku} {p?.variation} · {l.quantity} un.
              </strong>{" "}
              {p?.name}
              {r.stage === "closed" && (
                <p>
                  {l.received} liberadas · {l.blocked} bloqueadas · {l.returned} devolvidas ·{" "}
                  {missing} faltantes
                </p>
              )}
              {moving && (
                <div className="fl-fields">
                  {(
                    [
                      ["available", "Liberadas", l.received],
                      ["blocked", "Bloqueadas", l.blocked],
                      ["returned", "Devolvidas", l.returned],
                    ] as const
                  ).map(([field, title, value]) => (
                    <label key={field}>
                      {title}
                      <input
                        name={field + i}
                        type="number"
                        min={value}
                        required
                        max={l.quantity}
                        defaultValue={value}
                      />
                    </label>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        {moving && (
          <>
            <label>
              Prova do retorno físico, se houver
              <input type="file" name="evidence" accept={accept} />
            </label>
            <label className="bc-row">
              <input name="final" type="checkbox" /> O ML encerrou o recebimento
            </label>
            <Button disabled={busy}>Registrar conferência</Button>
          </>
        )}
      </form>
      <div className="bc-row">
        {r.stage === "draft" && (
          <>
            <Button onClick={edit} variant="outline">
              Editar
            </Button>
            {action("submit", "Solicitar reserva")}
          </>
        )}
        {r.stage === "approval" &&
          r.approval === "approved" &&
          action("reserve", "Confirmar reserva")}
        {r.stage === "approval" &&
          ["returned", "rejected"].includes(r.approval ?? "") &&
          action("returnDraft", "Revisar rascunho")}
        {r.stage === "reserved" && action("pack", "Volumes separados")}
        {r.stage === "packed" && action("dispatch", "Confirmar retirada")}
        {!["moving", "closed", "canceled"].includes(r.stage) && action("cancel", "Cancelar envio")}
      </div>
      <details>
        <summary>Histórico da remessa</summary>
        {history?.events.map((x) => (
          <p key={x._id}>
            {stamp(x.time)} · {x.event}{" "}
            {x.evidence && data.admin && (
              <OpsFileLink organizationId={o} id={x.evidence}>
                Prova
              </OpsFileLink>
            )}
          </p>
        ))}
      </details>
    </div>
  )
}
function Shipments(props: Props) {
  const [tomorrow] = useState(() => localDay(Date.now() + 86400000))
  const { data } = props
  const requested = useSearchParams()?.get("lote") === "estoque"
  const [batch, setBatch] = useState(() =>
    requested ? readBatch(props.organizationId, data.products) : null,
  )
  useEffect(() => {
    if (batch) clearBatch()
  }, [batch])
  const [edit, setEdit] = useState<Row | null | "new">(batch?.length ? "new" : null)
  const [linked] = useState(() =>
    typeof window === "undefined"
      ? ""
      : (new URLSearchParams(window.location.hash.slice(1)).get("envio") ?? ""),
  )
  const [current, setCurrent] = useState(linked)
  const [filter, setFilter] = useState("")
  const [tab, pick] = useState("Em andamento")
  const [canceled, showCanceled] = useState(false)
  const [stage, setStage] = useState("")
  if (edit)
    return (
      <Draft
        {...props}
        row={edit === "new" ? undefined : edit}
        batch={batch?.length ? batch : undefined}
        done={() => {
          setBatch(null)
          setEdit(null)
          pick("Em andamento")
          setFilter("")
          setStage("")
        }}
      />
    )
  const visible = data.shipments.filter(
    (row) =>
      (tab === "Pendências"
        ? pending(row, tomorrow)
        : tab === "Histórico"
          ? row.stage === "closed" || (row.stage === "canceled" && canceled)
          : row.stage !== "closed" && row.stage !== "canceled") &&
      (!stage || row.stage === stage) &&
      [row.name, row.inboundId, row.owner, row.destination]
        .join(" ")
        .toLowerCase()
        .includes(filter.toLowerCase().trim()),
  )
  return (
    <>
      <div className="bc-row bc-between">
        <div>
          <h2>Envios Full</h2>
          <p>Da separação no depósito até a conferência no centro de distribuição.</p>
        </div>
        <Button
          onClick={() => {
            setBatch(null)
            setEdit("new")
          }}
        >
          <Plus size={16} /> Criar envio
        </Button>
      </div>
      {batch?.length === 0 && (
        <p role="alert">
          O lote expirou ou os saldos mudaram.{" "}
          <Link href="/estoque?filtro=transfer">Revisar itens em Estoque</Link>
        </p>
      )}
      <Section title="Remessas" icon={<Truck size={18} />}>
        <div className="fl-stack">
          <div className="bc-row">
            {["Em andamento", "Pendências", "Histórico"].map((t) => (
              <Button
                key={t}
                variant={t === tab ? "default" : "outline"}
                aria-pressed={t === tab}
                onClick={() => {
                  pick(t)
                  setStage("")
                }}
              >
                {t}{" "}
                {t === "Pendências"
                  ? data.shipments.filter((row) => pending(row, tomorrow)).length
                  : ""}
              </Button>
            ))}
          </div>
          <div className="fl-fields">
            <label>
              Busca
              <input
                type="search"
                placeholder="Nome, número, CD ou responsável"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            <label>
              Etapa
              <select value={stage} onChange={(e) => setStage(e.target.value)}>
                <option value="">Todas as etapas</option>
                {Object.entries(stages).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {tab === "Histórico" && (
            <label className="bc-row">
              <input
                type="checkbox"
                checked={canceled}
                onChange={(e) => showCanceled(e.target.checked)}
              />{" "}
              Mostrar envios cancelados
            </label>
          )}
          {!data.sellerId && !data.accountConflict && (
            <p>
              Conecte a conta do Mercado Livre para vincular o número oficial. Você já pode salvar
              rascunhos.
            </p>
          )}
          {!visible.length && (
            <div className="fl-empty">
              <PackageCheck size={26} />
              <strong>
                {data.shipments.length
                  ? "Nenhum envio com estes filtros"
                  : "Crie a primeira remessa"}
              </strong>
              <p>
                {data.shipments.length
                  ? "Altere a busca ou confira outra etapa."
                  : "Escolha os SKUs do depósito ou importe a folha de instruções do ML."}
              </p>
            </div>
          )}
          <div className="fl-cards">
            {[...visible]
              .sort((a, b) => Number(b._id === linked) - Number(a._id === linked))
              .map((row) => {
                const open = row._id === current
                return (
                  <article key={row._id} className="fl-shipment" data-open={open}>
                    <div className="bc-row bc-between">
                      <strong>{row.name}</strong>
                      <span className="fl-badge">{stageName(row)}</span>
                    </div>
                    <p>
                      {row.inboundId ? "Envio ML " + row.inboundId : "Sem número oficial"} ·{" "}
                      {row.destination || row.origin}
                    </p>
                    <div className="bc-row">
                      <span>
                        <CalendarDays size={15} />
                        {fmt(row.date)}
                      </span>
                      <span>
                        <Box size={15} />
                        {quantity(row)} un.
                      </span>
                      <span>
                        <Warehouse size={15} />
                        {row.boxes} cx · {row.pallets} paletes
                      </span>
                    </div>
                    {pending(row, tomorrow) && (
                      <p className="fl-attention">
                        {[
                          row.issue ? "Divergência aberta" : "",
                          !row.hasInvoice ? "Falta nota" : "",
                          !row.label ? "Faltam etiquetas" : "",
                          row.stage === "approval" ? "Confira a aprovação" : "",
                          row.date <= tomorrow && row.stage !== "closed"
                            ? "Confira a retirada"
                            : "",
                          !row.inboundId ? "Falta número oficial" : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    )}
                    <Button
                      variant="outline"
                      aria-expanded={open}
                      onClick={() => setCurrent(open ? "" : row._id)}
                    >
                      {open ? "Fechar detalhes" : "Ver detalhes"}
                    </Button>
                    {open && <Details {...props} row={row} edit={() => setEdit(row)} />}
                  </article>
                )
              })}
          </div>
          {data.more && <p>Exibindo as 100 remessas mais recentes.</p>}
        </div>
      </Section>
    </>
  )
}
function SkuSearch({
  organizationId,
  product,
  sellerId,
  busy,
  run,
}: Pick<Props, "organizationId" | "busy" | "run"> & {
  product: Model["products"][number]
  sellerId: string
}) {
  const [results, setResults] = useState<{ matches: StockMatch[]; complete: boolean }>()
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState(false)
  const [item, setItem] = useState("")
  const path =
    "/api/ml/stock-links?" +
    new URLSearchParams({
      organizationId,
      productId: product.productId,
      sku: product.sku,
      sellerId,
    })
  async function search(mlb = "") {
    setSearching(true)
    setResults(undefined)
    setError(false)
    try {
      const key = mlb.trim().toUpperCase().replace(/^MLB-/, "MLB")
      const response = await fetch(key ? path + "&itemId=" + encodeURIComponent(key) : path, {
        cache: "no-store",
      })
      const body = await response.json()
      if (!response.ok || !body.ok) throw Error()
      setResults(body.data)
    } catch {
      setError(true)
    } finally {
      setSearching(false)
    }
  }
  async function connect({ itemId, variationId }: StockMatch) {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemId, variationId }),
    })
    const body = await response.json()
    if (!response.ok || !body.ok) throw Error(body.error || "Confira o vínculo.")
  }
  return (
    <div className="fl-stack">
      <div className="bc-row">
        <Button type="button" disabled={busy || searching} onClick={() => search()}>
          {searching ? "Buscando…" : "Buscar por SKU"}
        </Button>
        <p>Inclui anúncios pausados. Confira o modelo e a variação antes de vincular.</p>
      </div>
      <details>
        <summary>Conferir um anúncio pelo código MLB</summary>
        <div className="fl-fields fl-inset">
          <label>
            Código do anúncio
            <input
              value={item}
              disabled={searching || busy}
              placeholder="MLB123456789"
              onChange={(e) => {
                setItem(e.target.value)
                setResults(undefined)
                setError(false)
              }}
            />
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={!item.trim() || busy || searching}
            onClick={() => search(item)}
          >
            Conferir MLB
          </Button>
        </div>
      </details>
      {error && <p role="alert">Não foi possível consultar o Mercado Livre. Tente novamente.</p>}
      {results && !results.complete && (
        <p role="status" className="fl-attention">
          Consulta parcial. Alguns anúncios podem não aparecer.
        </p>
      )}
      {results && !results.matches.length && (
        <p role="status">
          Nenhuma correspondência exata para {product.sku} nos anúncios consultados.
        </p>
      )}
      {results?.matches.map((row) => {
        const { itemId, variationId } = row
        const linked = product.links?.some(
          (l) => l.itemId === itemId && l.variationId === variationId,
        )
        const name = itemId + (variationId ? " · Var. " + variationId : "")
        return (
          <div className="bc-row fl-line" key={itemId + ":" + variationId}>
            <div className="bc-product-cell">
              <ProductImage src={row.thumbnail} />
              <div>
                <strong>{row.title}</strong>
                <p>
                  {name} ·{" "}
                  {row.status === "paused"
                    ? "Pausado"
                    : row.status === "active"
                      ? "Ativo"
                      : "Outro estado"}
                </p>
              </div>
            </div>
            {linked ? (
              <span className="fl-badge">Vinculado</span>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  run(
                    () => connect(row),
                    "Anúncio vinculado ao estoque. Saldo e custos preservados.",
                  )
                }
              >
                Vincular {name}
              </Button>
            )}
          </div>
        )
      })}
    </div>
  )
}
function StockPreview({
  organizationId,
  disabled,
}: {
  organizationId: Props["organizationId"]
  disabled: boolean
}) {
  const [state, setState] = useState<{ busy?: boolean; message?: string; error?: string }>({})
  async function preview() {
    if (state.busy || disabled) return
    setState({ busy: true })
    try {
      const response = await fetch(
        "/api/ml/stock-simulation?" + new URLSearchParams({ organizationId }),
        {
          method: "POST",
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(48000),
        },
      )
      const result = await response.json()
      if (!response.ok || !result.ok) {
        setState({ error: result.error || "Não foi possível testar a leitura." })
        return
      }
      const d = result.data
      const description = d.complete
        ? d.checked + " pedidos conferidos nas últimas 24 horas."
        : "Amostra parcial de " + d.checked + " pedidos entre " + d.scanned + " consultados."
      setState({
        message:
          description +
          " Unidades · Despachadas com vínculo local " +
          d.sent +
          " · A reservar " +
          d.reserve +
          " · Full " +
          d.full +
          " · Sem vínculo local " +
          d.unlinked +
          " · Canceladas " +
          d.cancel +
          " · Revisar " +
          d.review +
          ".",
      })
    } catch {
      setState({ error: "Não foi possível testar a leitura. Tente de novo." })
    }
  }
  return (
    <div className="fl-stack">
      <p>
        Confira até 10 pedidos atualizados nas últimas 24 horas pela conexão do app. O teste não
        altera saldos, histórico ou o estado da rotina automática.
      </p>
      <div className="bc-row">
        <Button variant="outline" disabled={disabled || state.busy} onClick={preview}>
          <ClipboardList size={16} />
          {state.busy ? "Conferindo pedidos…" : "Testar leitura de pedidos"}
        </Button>
      </div>
      {state.message && <p role="status">{state.message}</p>}
      {state.error && (
        <p role="alert" className="fl-attention">
          {state.error}
        </p>
      )}
    </div>
  )
}

function OrderReview({
  row,
  organizationId,
  busy,
  run,
  data,
}: Props & { row: Model["reviews"][number] }) {
  const confirmReturn = useMutation(api.fullChanges.physicalReturn)
  const review = useMutation(api.fullChanges.reviewOrder)
  const product = data.products.find((p) => p.productId === row.productId)
  const limit = row.returnLimit && Math.min(row.quantity, row.returnLimit)
  const held = row.state === "reserved"
  const [noRestock, setNoRestock] = useState(false)
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const file = form.get("evidence")
    const taskId = row.taskId
    if (!(file instanceof File) || !taskId) return
    const action = held ? s(form, "action") : limit ? "return" : "keep"
    if (action !== "dispatch" && action !== "release" && action !== "return" && action !== "keep")
      return
    const quantity = noRestock ? 0 : n(form, "quantity")
    const message = {
      dispatch: "Confirmar que saíram " + row.quantity + " un. e descontar do depósito?",
      release: "Liberar a reserva de " + row.quantity + " un. sem dar baixa?",
      keep: "Conferiu que a baixa original está correta? O saldo ficará igual.",
      return: noRestock
        ? "Nenhuma unidade voltará ao saldo disponível. Encerrar a conferência?"
        : "Encerrar esta conferência e devolver ao estoque " + quantity + " un. em boas condições?",
    }[action]
    if (!confirm(message)) return
    run(async () => {
      const args = {
        organizationId,
        id: row._id,
        changed: row.changed,
        taskId,
        proof: await uploadOpsFile(organizationId, file, "evidence"),
      }
      if (action === "return") await confirmReturn({ ...args, quantity, noRestock })
      else await review({ ...args, action })
    }, "Conferência registrada com comprovante.")
  }
  return (
    <article className="fl-shipment">
      <strong>
        Pedido {row.orderId} · {product?.sku ?? row.itemId}
      </strong>
      <p>
        {[product?.name, row.itemId, row.variationId].filter(Boolean).join(" · ")} · {row.quantity}{" "}
        un. {held ? "reservadas" : "despachadas"}
      </p>
      <p className="fl-attention">{row.reason}</p>
      {!!limit && (
        <p>
          Confira todos os volumes antes de encerrar. Registre apenas as unidades que voltaram em
          condições de venda.
        </p>
      )}
      <form className="fl-fields" onSubmit={submit}>
        {held ? (
          <label>
            O que ocorreu com a reserva original?
            <select required name="action" defaultValue="">
              <option value="" disabled>
                Selecione
              </option>
              <option value="release">Não saiu do depósito · liberar reserva</option>
              {row.kind !== "full" && row.kind !== "cancel" && (
                <option value="dispatch">Saiu do depósito · dar baixa de {row.quantity} un.</option>
              )}
            </select>
          </label>
        ) : limit ? (
          <div className="fl-stack">
            <label>
              Unidades devolvidas (até {limit})
              <input
                name="quantity"
                type="number"
                min={1}
                step={1}
                max={limit}
                disabled={noRestock}
                required
              />
            </label>
            <label className="bc-row">
              <input
                type="checkbox"
                checked={noRestock}
                onChange={(e) => setNoRestock(e.target.checked)}
              />
              Encerrar sem reposição
            </label>
          </div>
        ) : (
          <p>Confirme apenas se a baixa original estiver correta. O saldo ficará igual.</p>
        )}
        <label>
          Comprovante da conferência
          <input required type="file" name="evidence" accept={accept} />
        </label>
        <Button disabled={busy}>
          {held ? "Confirmar decisão" : limit ? "Confirmar devolução" : "Manter baixa original"}
        </Button>
      </form>
    </article>
  )
}

function Automation({ organizationId: o, data, busy, run }: Props) {
  const [search, find] = useState("")
  const [selected, setSelected] = useState("")
  const product = data.products.find((p) => p.productId === selected)
  const retry = useMutation(api.full.retry)
  const change = useMutation(api.full.configure),
    link = useMutation(api.full.link),
    unlink = useMutation(api.full.unlink)
  const reconcile = useMutation(api.full.reconcileFull)
  const reportCount = useMutation(api.full.reportFullCount)
  const archiveCount = useMutation(api.full.archiveCountReview)
  const cfg = data.cfg
  const active = cfg?.enabled,
    live = active && cfg?.liveAt
  const stale = useStockSyncStale(
    active ? (cfg.lastSuccessAt ?? cfg.lastSync ?? cfg.updatedAt) : undefined,
  )
  const stateNames = {
    reserved: "Reservado",
    shadow: "Simulação",
    pending: "Conferir",
    sent: "Despachado",
    returned: "Devolvido",
    full: "Full",
    canceled: "Cancelado",
  }
  const kindNames = {
    reserve: "Reservar",
    sent: "Baixar",
    cancel: "Cancelar",
    return: "Conferir retorno",
    review: "Revisar",
    full: "Full",
  }
  if (!data.admin) return <p>Área exclusiva da administração.</p>
  const status = data.accountConflict
    ? "Bloqueada"
    : !data.sellerId
      ? "Sem conexão"
      : live
        ? "Ativa"
        : active
          ? "Em simulação"
          : "Pausada"
  const linkCount = data.products.reduce((n, p) => n + (p.links?.length ?? 0), 0)
  const disputed = data.products.filter((p) => p.needsReview || p.countReview)
  const needsBalanceReview = !!disputed.length
  const blocked =
    !linkCount ||
    linkCount > 500 ||
    needsBalanceReview ||
    !!data.reviews.length ||
    data.accountConflict
  const errors = data.failed.length > 0 || !!cfg?.lastError || !!cfg?.lastWarning || stale
  return (
    <>
      <PageHeader
        title="Estoque"
        description="Vincule seus anúncios e confira a baixa automática de cada venda."
      />
      <StockTabs active="sync" />
      <div className="inventory-sync-note">
        <p>
          O despacho local baixa o saldo do depósito. As vendas Full usam o estoque do Mercado
          Livre.
        </p>
        <Link href="/estoque?filtro=alert">Planejar reposição</Link>
      </div>
      <details className="bc-panel fl-fold" open>
        <summary>
          <span className="bc-section-icon">
            <Link2 size={17} />
          </span>
          Vincular anúncios
          <span className="fl-badge">
            {linkCount === 1 ? "1 vínculo" : linkCount + " vínculos"}
          </span>
          <ChevronDown size={17} />
        </summary>
        <div className="fl-stack">
          {!data.sellerId ? (
            <p>Confira a conta do Mercado Livre em Integrações.</p>
          ) : !data.products.length ? (
            <p>Cadastre um produto no Estoque para vincular anúncios.</p>
          ) : (
            <>
              <label>
                Produto do estoque
                <select
                  disabled={busy}
                  name="product"
                  value={selected}
                  onChange={(e) => setSelected(e.target.value)}
                >
                  <Choices data={data} />
                </select>
              </label>
              {product && data.sellerId && (
                <SkuSearch
                  key={[o, data.sellerId, product.productId, product.sku].join(":")}
                  product={product}
                  organizationId={o}
                  sellerId={data.sellerId}
                  busy={busy}
                  run={run}
                />
              )}

              {product && (
                <details key={product.productId}>
                  <summary>Avançado · Vínculo manual</summary>
                  <p className="fl-inset">
                    Use quando o SKU do anúncio for diferente. Confira os códigos antes de salvar.
                  </p>
                  <form
                    className="fl-fields fl-inset"
                    onSubmit={(e) => {
                      e.preventDefault()
                      const form = e.currentTarget,
                        fd = new FormData(form)
                      run(async () => {
                        await link({
                          organizationId: o,
                          productId: product.productId,
                          itemId: s(fd, "item"),
                          variationId: s(fd, "variation"),
                        })
                        form.reset()
                        setSelected("")
                      }, "Vínculo salvo para validação.")
                    }}
                  >
                    <label>
                      Anúncio
                      <input required name="item" placeholder="MLB123456789" />
                    </label>
                    <label>
                      ID da variação, se houver
                      <input inputMode="numeric" name="variation" />
                    </label>
                    <Button disabled={!data.sellerId || busy} variant="outline">
                      Vincular anúncio
                    </Button>
                  </form>
                </details>
              )}
            </>
          )}
        </div>
      </details>
      <details className="bc-panel fl-fold" open={errors || (!!active && !live && !!blocked)}>
        <summary>
          <span className="bc-section-icon">
            <RefreshCw size={17} />
          </span>
          Baixa automática
          <span className={errors || data.accountConflict ? "fl-badge fl-attention" : "fl-badge"}>
            {status}
            {errors ? " · Conferir" : active && !live && blocked ? " · Revisão pendente" : ""}
          </span>
          <ChevronDown size={17} />
        </summary>
        <div className="fl-stack">
          <div className="bc-row">
            <p>
              {cfg?.lastSync
                ? "Última tentativa em " + stamp(cfg.lastSync)
                : "Aguardando a primeira consulta"}
            </p>
          </div>
          {cfg?.lastSuccessAt && <p>Última sincronização completa em {stamp(cfg.lastSuccessAt)}</p>}
          {stale && (
            <p className="fl-attention" role="alert">
              Sem sincronização completa há pelo menos 30 minutos. Confira a conexão antes de
              alterar o estoque.
            </p>
          )}
          {active && !live && blocked && (
            <div className="fl-attention" role="status">
              <strong>Antes de ativar a baixa automática</strong>
              {(!linkCount || linkCount > 500) && (
                <p>Confira os vínculos dos anúncios com o estoque.</p>
              )}
              {needsBalanceReview && (
                <p>
                  Confira os saldos e vínculos do Full em{" "}
                  {disputed
                    .slice(0, 5)
                    .map((p) => p.sku)
                    .join(", ")}
                  {disputed.length > 5 ? " e outros produtos" : ""}. As sugestões desses produtos
                  ficam suspensas.
                </p>
              )}
              {!!data.reviews.length && <p>Resolva as pendências na seção Conferir pedidos.</p>}
            </div>
          )}
          {cfg?.lastError && <p className="fl-attention">{cfg.lastError}</p>}
          {cfg?.lastWarning && <p className="fl-attention">{cfg.lastWarning}</p>}
          {active && !live && !!cfg.lastError && !!data.sellerId && !data.accountConflict && (
            <StockPreview
              key={o + ":" + data.sellerId + ":" + cfg.lastSync}
              organizationId={o}
              disabled={busy}
            />
          )}
          {data.failed.map((f) => (
            <div className="bc-row" key={f._id}>
              <span className="fl-attention">
                {f.resource} · {f.attempts} tentativas sem sucesso
              </span>
              <Button
                variant="outline"
                disabled={!active || busy}
                onClick={() =>
                  run(() => retry({ organizationId: o, id: f._id }), "Reprocessamento solicitado.")
                }
              >
                Reprocessar
              </Button>
            </div>
          ))}
          <p>
            {live
              ? "A baixa vale para novas vendas do depósito. Ao pausar, as reservas já feitas são mantidas."
              : active
                ? "A simulação mantém o saldo intacto. Confira o histórico e o estoque físico antes de ativar as baixas."
                : "Vincule os anúncios e inicie uma simulação para ver como as vendas afetariam o depósito. A simulação mantém o saldo intacto."}
          </p>
          <div className="bc-row">
            {!active && (
              <Button
                disabled={busy || !data.sellerId}
                onClick={() =>
                  run(() => change({ organizationId: o, mode: "shadow" }), "Simulação solicitada.")
                }
              >
                Iniciar simulação
              </Button>
            )}
            {active && (
              <>
                <Button
                  disabled={busy || !data.sellerId}
                  variant="outline"
                  onClick={() =>
                    run(() => change({ organizationId: o, mode: "refresh" }), "Consulta agendada.")
                  }
                >
                  Sincronizar agora
                </Button>
                {!live && (
                  <Button
                    disabled={
                      busy ||
                      !data.sellerId ||
                      !!blocked ||
                      !cfg.lastSuccessAt ||
                      stale ||
                      !!cfg.lastError ||
                      data.failed.length > 0
                    }
                    onClick={() => {
                      if (
                        confirm(
                          "Conferiu o saldo físico, os vínculos e as simulações? As novas vendas locais passarão a reservar e baixar o estoque automaticamente.",
                        )
                      )
                        run(() => change({ organizationId: o, mode: "live", confirmed: true }))
                    }}
                  >
                    Ativar baixa automática
                  </Button>
                )}
                <Button
                  disabled={busy}
                  variant="outline"
                  onClick={() => {
                    if (confirm("Pausar novas leituras? As reservas em aberto serão preservadas."))
                      run(() => change({ organizationId: o, mode: "pause" }))
                  }}
                >
                  Pausar
                </Button>
              </>
            )}
          </div>
          {!data.sellerId && !data.accountConflict && (
            <p>Conecte o Mercado Livre em Integrações.</p>
          )}
        </div>
      </details>
      <details id="conferencias-full" className="bc-panel fl-fold" open={needsBalanceReview}>
        <summary>
          <span className="bc-section-icon">
            <Warehouse size={17} />
          </span>
          Conferir saldos Full
          <ChevronDown size={17} />
        </summary>
        <p>
          Confira os saldos e os vínculos por inventário. Para reunir produtos no mesmo envio ou
          planejar compras,{" "}
          <Link className="underline" href="/estoque?filtro=alert">
            abra as sugestões em Produtos
          </Link>
          .
        </p>
        <div className="fl-stack">
          <label>
            Buscar produto
            <input
              type="search"
              value={search}
              onChange={(e) => find(e.target.value)}
              placeholder="SKU ou nome"
            />
          </label>
          {!data.products.length && <p>Cadastre os produtos em Estoque para começar.</p>}
          {data.products
            .filter((p) =>
              [p.sku, p.name, p.variation]
                .join(" ")
                .toLowerCase()
                .includes(search.trim().toLowerCase()),
            )
            .map((p) => (
              <article key={p.productId} className="fl-shipment">
                <div className="bc-row bc-between">
                  <strong>
                    {p.sku} {p.variation} · {p.name}
                  </strong>
                  <span className="fl-badge">Meta de {p.days} dias</span>
                </div>
                <div className="bc-row">
                  {[
                    ["Livres", p.available],
                    ["Full", p.full],
                    ["Em trânsito", p.transit],
                    ["A chegar", p.plan?.incoming ?? 0],
                    ["Vendas em 30 dias", p.units ?? "—"],
                    ["Cobertura", p.plan?.coverage != null ? p.plan.coverage + " dias" : "—"],
                  ].map(([label, value]) => (
                    <div className="fl-amount" key={label}>
                      <p>{label}</p>
                      <strong>{value}</strong>
                    </div>
                  ))}
                </div>
                <p>
                  {p.countReview
                    ? "Contagem em conferência · " +
                      p.countReview.reported +
                      " un. informadas. Sugestões suspensas."
                    : p.needsReview
                      ? p.review?.reason || "Confira o saldo do Full antes de repor."
                      : "Consulte os saldos dos anúncios vinculados abaixo."}
                </p>
                {!!p.plan?.unconfirmed && (
                  <p className="fl-attention">{p.plan.unconfirmed} un. sem data ou em atraso.</p>
                )}
                {p.plan?.gap && (
                  <p className="fl-attention">
                    O saldo pode acabar antes da entrega. Tente antecipar o recebimento.
                  </p>
                )}
                {p.plan?.late && <p>Há remessas de fornecedor após o período da meta.</p>}
                <details open={!!p.countReview}>
                  <summary>
                    {p.links?.length === 1 ? "1 anúncio" : (p.links?.length || 0) + " anúncios"} ·
                    conferir estoque Full
                  </summary>
                  {p.links?.map((l) => (
                    <div className="fl-line" key={l._id}>
                      <div className="bc-row">
                        <strong>
                          {l.itemId} {l.variationId}
                        </strong>
                        {l.issue ?? (l.verifiedAt ? "Vinculado" : "Aguardando validação")}
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy || active}
                          onClick={() => {
                            if (confirm("Remover este vínculo?"))
                              run(() => unlink({ organizationId: o, id: l._id }))
                          }}
                        >
                          Desvincular
                        </Button>
                      </div>
                      <p>
                        {l.inventoryId ?? "Sem inventário Full"} · Disponível {l.available ?? "—"} ·
                        Bloqueado {l.unavailable ?? "—"} · Reposição ML {l.suggested ?? "—"}{" "}
                        {l.deadline === "THIS_WEEK"
                          ? "Nesta semana"
                          : l.deadline === "NEXT_WEEK"
                            ? "Na próxima semana"
                            : l.deadline === "NOT_REPLENISHMENT_NEEDED"
                              ? "Sem necessidade de reposição"
                              : ""}
                        {l.checkedAt && " · Consulta em " + stamp(l.checkedAt)}
                      </p>
                    </div>
                  ))}
                  {p.countReview && !p.review?.totals && (
                    <details key={p.countReview._id}>
                      <summary>
                        Conferência pendente · {p.countReview.reported} un. informadas
                      </summary>
                      <p>{p.countReview.note}</p>
                      <p>
                        Sincronize para revisar os dados. Se o anúncio deixou de existir, arquive a
                        conferência com uma justificativa. Os saldos serão mantidos.
                      </p>
                      <form
                        className="fl-fields"
                        onSubmit={(e) => {
                          e.preventDefault()
                          const id = p.countReview?._id
                          const note = s(new FormData(e.currentTarget), "reason")
                          if (!id || !confirm("Arquivar a conferência sem conciliar os saldos?"))
                            return
                          run(
                            () => archiveCount({ organizationId: o, id, note }),
                            "Conferência arquivada. Saldos preservados.",
                          )
                        }}
                      >
                        <label>
                          Motivo do arquivamento
                          <input name="reason" required minLength={4} maxLength={350} />
                        </label>
                        <Button disabled={busy} variant="outline" type="submit">
                          Arquivar conferência
                        </Button>
                      </form>
                    </details>
                  )}
                  {p.review?.totals && (
                    <div className="fl-stack">
                      <p>
                        <strong>Saldo do Full</strong> ·{" "}
                        {p.review.totals.inventories === 1
                          ? "1 inventário"
                          : p.review.totals.inventories + " inventários"}{" "}
                        · Cada inventário conta uma vez.
                      </p>
                      <p>
                        Na empresa · {p.full} disponíveis · {p.blocked} bloqueadas
                        <br />
                        No Mercado Livre · {p.review.totals.available} disponíveis ·{" "}
                        {p.review.totals.unavailable} bloqueadas
                      </p>
                      {p.countReview && (
                        <p className="fl-attention">
                          Em conferência desde {stamp(p.countReview.recordedAt)} ·{" "}
                          {p.countReview.reported} un. informadas. {p.countReview.note}
                        </p>
                      )}
                      <details key={p.countReview?._id ?? "new"}>
                        <summary>
                          {p.countReview ? "Revisar contagem" : "A contagem é diferente?"}
                        </summary>
                        <form
                          className="fl-fields"
                          onSubmit={(e) => {
                            e.preventDefault()
                            const form = new FormData(e.currentTarget)
                            const reported = n(form, "count"),
                              note = s(form, "reason")
                            const totals = p.review?.totals
                            if (!totals) return
                            const close = reported === totals.available
                            if (
                              !confirm(
                                close
                                  ? "Encerrar a conferência com a quantidade informada pelo Mercado Livre? Os saldos serão mantidos."
                                  : `Registrar ${reported} un. para conferência? Os saldos do depósito e do Full serão mantidos.`,
                              )
                            )
                              return
                            run(
                              () =>
                                reportCount({
                                  organizationId: o,
                                  productId: p.productId,
                                  version: p.version,
                                  reported,
                                  note,
                                  officialAvailable: totals.available,
                                  officialUnavailable: totals.unavailable,
                                  previous: p.countReview?._id,
                                }),
                              close
                                ? "Conferência encerrada. Saldos preservados."
                                : "Contagem pendente registrada. Saldos preservados.",
                            )
                          }}
                        >
                          <label>
                            Disponíveis na sua conferência
                            <input
                              name="count"
                              type="number"
                              min={0}
                              max={1000000}
                              step={1}
                              required
                            />
                          </label>
                          <label>
                            Motivo ou origem da contagem
                            <input name="reason" required minLength={4} maxLength={350} />
                          </label>
                          <Button disabled={busy} type="submit" variant="outline">
                            {p.countReview ? "Confirmar revisão" : "Registrar divergência"}
                          </Button>
                          <p>
                            A contagem fica separada dos saldos até a conferência. Para encerrar,
                            confirme a quantidade atual do Mercado Livre.
                          </p>
                        </form>
                      </details>
                      {p.review.canReconcile && !p.countReview && (
                        <div className="bc-row">
                          <Button
                            variant="outline"
                            disabled={busy || !!p.transit}
                            onClick={() => {
                              const totals = p.review?.totals
                              if (!totals || !p.review?.canReconcile) return
                              if (
                                confirm(
                                  `Atualizar o Full de ${p.sku} para ${totals.available} disponíveis e ${totals.unavailable} bloqueadas? O saldo do depósito será mantido.`,
                                )
                              )
                                run(
                                  () =>
                                    reconcile({
                                      organizationId: o,
                                      productId: p.productId,
                                      version: p.version,
                                      available: totals.available,
                                      unavailable: totals.unavailable,
                                    }),
                                  "Saldo Full conciliado. Depósito preservado.",
                                )
                            }}
                          >
                            Conciliar saldo Full
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </details>
              </article>
            ))}
        </div>
      </details>
      {!!data.reviews?.length && (
        <details className="bc-panel fl-fold" open>
          <summary>
            <span className="bc-section-icon">
              <PackageCheck size={17} />
            </span>
            Conferir pedidos
            <span className="fl-badge fl-attention">
              {data.reviews.length}
              {data.moreReviews ? "+" : ""}
            </span>
            <ChevronDown size={17} />
          </summary>
          <div className="fl-stack">
            {data.moreReviews && (
              <p>
                Mostrando as 50 primeiras conferências. As próximas entram à medida que você
                concluir as anteriores.
              </p>
            )}
            {data.reviews.map((row) => (
              <OrderReview
                key={[row._id, row.taskId, row.changed, row.returnLimit].join(":")}
                row={row}
                data={data}
                organizationId={o}
                busy={busy}
                run={run}
              />
            ))}
          </div>
        </details>
      )}
      <details className="bc-panel fl-fold">
        <summary>
          <span className="bc-section-icon">
            <ClipboardList size={17} />
          </span>
          Histórico de vendas e simulações
          <ChevronDown size={17} />
        </summary>
        {data.recent.length > 0 && (
          <p>
            Até 50 itens recentes. Cada linha mostra a última atualização do pedido e da variação.
          </p>
        )}
        {!data.recent.length && <p>Nenhum pedido sincronizado.</p>}
        {data.recent.map((r) => (
          <div key={r._id} className="fl-line">
            <div className="bc-row">
              <strong>Pedido {r.orderId}</strong>
              <span>
                {r.itemId} {r.variationId} · {r.quantity} un.
              </span>
              <span className="fl-badge">
                {r.returnedQuantity === 0 ? "Sem reposição" : stateNames[r.state]}{" "}
                {r.state === "shadow" && " · " + kindNames[r.kind]}
              </span>
              <p>{stamp(r.observed)}</p>
            </div>
            {r.state === "shadow" && r.productId && !r.reason && (
              <p>
                Vínculo atual ·{" "}
                {data.products.find((p) => p.productId === r.productId)?.sku ?? r.itemId}
              </p>
            )}
            {r.reason && <p className="fl-attention">{r.reason}</p>}
            {r.returnedQuantity !== undefined && (
              <p>
                Retorno conferido · {r.returnedQuantity} de {r.quantity} un. repostas
              </p>
            )}
            {r.proof && (
              <OpsFileLink organizationId={o} id={r.proof}>
                Baixar comprovante
              </OpsFileLink>
            )}
          </div>
        ))}
      </details>
    </>
  )
}
export function FullWorkspace(props: {
  organizationId: Props["organizationId"]
  section: "full" | "automation"
}) {
  return <WorkspaceSession key={props.organizationId + props.section} {...props} />
}
function WorkspaceSession({
  organizationId,
  section,
}: {
  organizationId: Props["organizationId"]
  section: "full" | "automation"
}) {
  const { data, failed: unavailable } = useFullRead("dashboard", organizationId)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [failed, setFailed] = useState(false)
  if (unavailable)
    return (
      <div className="bc-alert error" role="alert">
        <p>
          {section === "automation"
            ? "Não foi possível carregar a sincronização de estoque."
            : "Não foi possível carregar os envios e saldos do Full."}
        </p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          Tentar novamente
        </Button>
      </div>
    )
  if (!data)
    return (
      <p role="status">
        {section === "automation"
          ? "Carregando sincronização de estoque…"
          : "Carregando envios e saldos…"}
      </p>
    )
  const run: Props["run"] = async (action, success) => {
    if (busy) return
    setBusy(true)
    setFailed(false)
    setMessage("")
    try {
      await action()
      setMessage(success ?? "Registro atualizado.")
    } catch (error) {
      setFailed(true)
      const raw = error instanceof Error ? error.message : ""
      setMessage(
        raw.split("Uncaught Error: ").pop()?.split("\n")[0].slice(0, 190) ||
          "Não foi possível concluir. Confira os dados e tente de novo.",
      )
    } finally {
      setBusy(false)
    }
  }
  const props = { organizationId, data, busy, run }
  return (
    <div className="bc-stack bc-full">
      {data.accountConflict && (
        <p role="alert" className="bc-alert fl-attention">
          Há vínculos conflitantes com o Mercado Livre. A sincronização fica bloqueada até que a
          administração revise a conexão.
        </p>
      )}
      {message && (
        <div
          role={failed ? "alert" : "status"}
          className={"bc-alert fl-status" + (failed ? " error" : "")}
        >
          {message}
        </div>
      )}
      {section === "full" ? <Shipments {...props} /> : <Automation {...props} />}
    </div>
  )
}
