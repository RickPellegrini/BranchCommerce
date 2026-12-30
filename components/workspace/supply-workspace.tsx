"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { useSearchParams } from "next/navigation"
import { privateFileUrl } from "@/lib/administrativo/private-files"
import { fileMime } from "@/lib/administrativo/ops-files"
import { usePaginatedQuery, useQuery, useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import {
  Archive,
  ArrowUpRight,
  ChevronDown,
  Settings2,
  Search as SearchIcon,
  ListFilter,
  TriangleAlert,
  CalendarDays,
  Check,
  Download,
  History,
  PackageCheck,
  Plus,
  ShoppingCart,
  Store,
  Trash2,
  Truck,
  X,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { safeListingUrl } from "@/lib/mercadolivre/catalog-competition"
import { mlImageUrl } from "@/lib/mercadolivre/item-images"
import { ProductImage, useProductImages } from "./product-image"
import { Button, Input, PageHeader, Section } from "./primitives"
import { uploadOpsFile, OpsFileLink } from "./ops-files"
import { StockTabs } from "./stock-tabs"
import {
  StockBatch,
  StockProjection,
  StockOutlook,
  stockFree as free,
  stockSignals,
  useStockOutlook,
} from "./stock-outlook"
import "./supply.css"

type Org = Id<"organizations">
type Props = { organizationId: Org; section: "suppliers" | "purchases" | "receipts" | "stock" }
type Inventory = FunctionReturnType<typeof api.supply.inventory>
type Product = Inventory["products"][number]
type Providers = FunctionReturnType<typeof api.supply.suppliers>
type Provider = Providers["rows"][number]
type Orders = { rows: FunctionReturnType<typeof api.supply.orders>["page"]; truncated: boolean }
type Order = Orders["rows"][number]
type Method = NonNullable<Order["method"]>
type FormMode =
  | { kind: "supplier"; provider?: Provider }
  | { kind: "product"; product?: Product }
  | { kind: "count"; product: Product; corrects?: Id<"supplyMovements"> }
  | { kind: "order"; supplierId?: Provider["_id"] }
  | { kind: "receive"; order?: Order }
  | { kind: "price" | "cancel" | "ship"; order: Order }

const titles = {
  suppliers: "Fornecedores",
  purchases: "Compras",
  stock: "Estoque",
  receipts: "Recebimentos",
}
const descriptions = {
  suppliers: "Contatos, condições e histórico de compras por fornecedor.",
  purchases: "Acompanhe entregas, custos e conferências financeiras.",
  stock: "Depósito próprio, movimentações e saldos do Full por SKU.",
  receipts: "Confira cada entrega e anexe uma foto ou o PDF da nota fiscal.",
}
const statuses = {
  ordered: "Compra registrada",
  in_transit: "A caminho",
  partial: "Parcial",
  received: "Recebido",
  closed: "Encerrado",
}
const methods = { unknown: "A conferir", paid: "Já pago", pending: "A pagar", card: "Cartão" }
const day = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" }).format(new Date())
const fmt = (d?: string) => d?.split("-").reverse().join("/") || "Sem previsão"
const real = (v?: number) =>
  v === undefined ? "A conferir" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim()
const opt = (fd: FormData, key: string) => str(fd, key) || undefined
const cents = (s: string) => {
  if (!s) return undefined
  if (!/^\d+([.,]\d{1,2})?$/.test(s))
    throw new Error("Use valores em reais com até duas casas decimais.")
  return Math.round(Number(s.replace(",", ".")) * 100)
}
const decimal = (v?: number) => (v === undefined ? "" : (v / 100).toFixed(2).replace(".", ","))
const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
const sku = (p?: Product) =>
  p ? [p.sku, p.variation, p.name].filter(Boolean).join(" · ") : "Produto indisponível"
const pending = (p: Order) => p.lines.reduce((n, x) => n + x.pending, 0)
const totalReceived = (p: Order) => p.lines.reduce((n, x) => n + x.received + x.damaged, 0)
const needsReview = (o: Order) =>
  o.confirmed === false && (o.status !== "closed" || totalReceived(o) > 0)
function windowFor(d?: string) {
  if (!d) return "Sem data"
  const now = new Date(day()),
    days = (Date.parse(d) - now.getTime()) / 86400000
  const end = 6 - ((now.getUTCDay() + 6) % 7)
  return days < 0
    ? "Atrasado"
    : days === 0
      ? "Hoje"
      : days <= end
        ? "Esta semana"
        : days <= end + 7
          ? "Próxima semana"
          : "Mais tarde"
}
function csv(name: string, rows: (number | string | null | undefined)[][]) {
  const content = rows
    .map((row) =>
      row
        .map((v) => {
          const s = String(v ?? "")
          return '"' + (/^\s*[=+@-]/.test(s) ? "'" : "") + s.replaceAll('"', '""') + '"'
        })
        .join(";"),
    )
    .join("\r\n")
  const a = document.createElement("a")
  a.href = URL.createObjectURL(new Blob(["\ufeff", content], { type: "text/csv;charset=utf-8" }))
  a.download = name + "-" + day() + ".csv"
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function FileInput({
  name,
  label,
  required = false,
}: {
  name: string
  label: string
  required?: boolean
}) {
  return (
    <label>
      {label}
      <input
        type="file"
        name={name}
        required={required}
        accept="image/png,image/webp,image/jpeg,application/pdf"
      />
      <small>Foto ou PDF de até 4 MB</small>
    </label>
  )
}
function Amount({
  label,
  name,
  value,
  required = false,
  onChange,
}: {
  label: string
  name: string
  value?: number
  required?: boolean
  onChange?: (s: string) => void
}) {
  return (
    <label>
      {label} (R$)
      <Input
        required={required}
        name={name}
        defaultValue={decimal(value)}
        inputMode="decimal"
        pattern="[0-9]+([.,][0-9]{1,2})?"
        placeholder="0,00"
        onChange={(e) => onChange?.(e.currentTarget.value)}
      />
    </label>
  )
}

type FormApi = {
  fd: FormData
  requestId: string
  file: (
    name: string,
    kind: "invoice" | "evidence" | "proof" | "boleto",
  ) => Promise<Id<"opsFiles"> | undefined>
}
type Submit = (args: FormApi) => Promise<unknown>
function Editor({
  organizationId,
  title,
  button,
  save,
  onExit,
  children,
}: {
  organizationId: Org
  title: string
  button: string
  save: Submit
  onExit: (message?: string) => void
  children: ReactNode
}) {
  const token = useRef("")
  const uploads = useRef(new Map<string, { input: File; id: Id<"opsFiles"> }>())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  return (
    <Section title={title}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          const fd = new FormData(e.currentTarget)
          setBusy(true)
          setError("")
          token.current ||= crypto.randomUUID()
          try {
            await save({
              fd,
              requestId: token.current,
              file: async (name, kind) => {
                const input = fd.get(name)
                if (!(input instanceof File) || !input.size) return undefined
                const key = kind + name,
                  prev = uploads.current.get(key)
                if (prev?.input === input) return prev.id
                const id = await uploadOpsFile(organizationId, input, kind)
                uploads.current.set(key, { input, id })
                return id
              },
            })
            onExit("Registro salvo.")
          } catch (err) {
            const message =
              err instanceof Error ? err.message.split("Error: ").at(-1)?.split("\n")[0] : ""
            setError(message?.slice(0, 230) || "Confira os campos e tente novamente.")
          } finally {
            setBusy(false)
          }
        }}
      >
        <fieldset disabled={busy}>
          {children}
          {error && <p role="alert">{error}</p>}
          <div className="bc-row">
            <Button type="submit">
              <Check />
              {busy ? "Salvando…" : button}
            </Button>
            <Button type="button" variant="outline" onClick={() => onExit()}>
              Cancelar
            </Button>
          </div>
        </fieldset>
      </form>
    </Section>
  )
}
type EditProps = {
  organizationId: Org
  inventory: Inventory
  suppliers?: Providers
  onExit: (message?: string) => void
}
function ProviderForm({
  organizationId,
  onExit,
  p,
}: {
  organizationId: Org
  onExit: EditProps["onExit"]
  p?: Provider
}) {
  const mutate = useMutation(api.supply.supplier)
  return (
    <Editor
      {...{ organizationId, onExit }}
      title={p ? "Editar fornecedor" : "Novo fornecedor"}
      button="Salvar fornecedor"
      save={({ fd, requestId }) =>
        mutate({
          organizationId,
          requestId,
          id: p?._id,
          name: str(fd, "name"),
          registration: opt(fd, "registration"),
          channel: opt(fd, "channel"),
          contact: opt(fd, "contact"),
          terms: opt(fd, "terms"),
          leadDays: opt(fd, "leadDays") ? Number(opt(fd, "leadDays")) : undefined,
        })
      }
    >
      <div className="sp-fields">
        <label>
          Nome ou razão social
          <Input name="name" maxLength={120} required defaultValue={p?.name} />
        </label>
        <label>
          CNPJ
          <Input name="registration" maxLength={22} defaultValue={p?.registration} />
        </label>
        <label>
          Canal de compra
          <Input
            name="channel"
            defaultValue={p?.channel}
            placeholder="Loja, site ou distribuidor"
          />
        </label>
        <label>
          Contato
          <Input name="contact" defaultValue={p?.contact} />
        </label>
        <label>
          Prazo em dias
          <input type="number" min={0} max={730} name="leadDays" defaultValue={p?.leadDays} />
        </label>
        <label>
          Condições comerciais
          <Input name="terms" defaultValue={p?.terms} />
        </label>
      </div>
    </Editor>
  )
}
function ProductForm({ organizationId, onExit, inventory, p }: EditProps & { p?: Product }) {
  const create = useMutation(api.supply.product),
    edit = useMutation(api.supply.configureProduct)
  const old = useQuery(api.supply.legacy, inventory.admin && !p ? { organizationId } : "skip")
  const [id, setId] = useState("")
  const selected = old?.find((x) => x._id === id)
  const [opening, setOpening] = useState("")
  const [photo, setPhoto] = useState<File>()
  const counted = !p && inventory.admin && (!!selected || !!opening)
  const different = !!selected && !!opening && Number(opening) !== selected.quantity
  return (
    <Editor
      {...{ organizationId, onExit }}
      title={p ? sku(p) : "Cadastrar produto"}
      button={p ? "Salvar configuração" : selected ? "Importar saldo inicial" : "Cadastrar SKU"}
      save={async ({ fd, requestId, file }) => {
        const data = {
          organizationId,
          barcode: opt(fd, "barcode"),
          coverageDays: Number(opt(fd, "days") ?? 60),
          boxSize: opt(fd, "size") ? Number(opt(fd, "size")) : undefined,
          unitCents: cents(str(fd, "cost")),
        }
        if (p) {
          const photoId = await file("photo", "evidence")
          return edit({
            ...data,
            productId: p._id,
            version: p.version,
            ...(photoId
              ? {
                  photoId,
                  confirmPhoto: fd.has("replacePhoto"),
                  photoReference: fd.has("photoReference"),
                }
              : {}),
          })
        }
        if (id && !selected) throw new Error("O cadastro antigo mudou. Confira a origem.")
        return create({
          ...data,
          requestId,
          sku: str(fd, "sku"),
          variation: opt(fd, "variation"),
          name: str(fd, "name"),
          legacyId: selected?._id,
          count: selected?.quantity,
          openingCount: counted ? Number(str(fd, "count")) : undefined,
          fileId: await file("proof", "evidence"),
        })
      }}
    >
      {!p && !!old?.length && (
        <label>
          Origem do saldo
          <select
            value={id}
            onChange={(e) => {
              setId(e.target.value)
              setOpening("")
            }}
          >
            <option value="">Novo SKU</option>
            {old.map((x) => (
              <option key={x._id} value={x._id}>
                {x.sku} · {x.name} · {x.quantity} un. do estoque antigo
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="sp-fields" key={id}>
        {!p && (
          <>
            <label>
              SKU
              <Input
                name="sku"
                readOnly={!!selected}
                defaultValue={selected?.sku}
                required
                maxLength={90}
              />
            </label>
            <label>
              Variação
              <Input name="variation" placeholder="Ex. 127 V" maxLength={80} />
            </label>
            <label>
              Nome
              <Input name="name" required maxLength={160} defaultValue={selected?.name} />
            </label>
          </>
        )}
        <label>
          Código de barras
          <Input name="barcode" defaultValue={p?.barcode} maxLength={90} />
        </label>
        <label>
          Unidades por caixa
          <input type="number" name="size" min="1" defaultValue={p?.boxSize} />
        </label>
        {inventory.admin && (
          <>
            <label>
              Meta em dias
              <input
                type="number"
                name="days"
                min="1"
                max="730"
                defaultValue={p?.coverageDays ?? 60}
                required
              />
            </label>
            {p?.unitCost === undefined && <Amount name="cost" label="Custo unitário inicial" />}
          </>
        )}
        {!p && inventory.admin && (
          <>
            <label>
              Saldo inicial conferido (unidades)
              <input
                type="number"
                name="count"
                value={opening}
                onChange={(e) => setOpening(e.target.value)}
                required={!!selected}
                placeholder={selected ? "Informe a contagem" : "0"}
                min="0"
                max="1000000"
              />
            </label>
            {counted && <FileInput label="Prova da conferência" name="proof" required />}
          </>
        )}
      </div>
      {p && inventory.admin && (
        <div className="sp-photo-fields">
          <label>
            Foto do produto
            <input
              type="file"
              name="photo"
              accept="image/png,image/webp,image/jpeg"
              onChange={(e) => setPhoto(e.target.files?.[0])}
            />
            <small>
              PNG, JPEG ou WebP de até 4 MB. A foto aparece somente no estoque da empresa.
            </small>
          </label>
          {photo && (
            <div key={photo.name + photo.lastModified}>
              <label className="sp-inline-check">
                <input type="checkbox" name="photoReference" /> Foto de referência do catálogo
              </label>
              <label className="sp-inline-check">
                <input type="checkbox" required name="replacePhoto" /> Usar esta foto no estoque
                deste SKU
              </label>
            </div>
          )}
        </div>
      )}
      {different && (
        <label className="sp-inline-check" key={id + ":" + opening + ":" + selected.quantity}>
          <input type="checkbox" required /> Confirmo a contagem de {opening} un. no lugar das{" "}
          {selected.quantity} un. do cadastro antigo.
        </label>
      )}
      {selected ? (
        <p>
          O saldo antigo ficará congelado. A contagem informada será o saldo inicial do depósito.
          Sem valor informado, vamos aproveitar o custo anterior, se disponível. Saldos da loja
          própria e do Full exigem conciliação separada.
        </p>
      ) : (
        !p && (
          <p>
            Registre novas compras em Recebimentos. Para produtos já no depósito, informe a contagem
            com foto ou PDF.
          </p>
        )
      )}
    </Editor>
  )
}
function CountForm({
  organizationId,
  onExit,
  p,
  corrects,
}: EditProps & { p: Product; corrects?: Id<"supplyMovements"> }) {
  const mutate = useMutation(api.supply.count)
  const [boxes, setBoxes] = useState(false)
  const [count, setCount] = useState("")
  const units = Number(count) * (boxes ? (p.boxSize ?? 1) : 1)
  return (
    <Editor
      {...{ organizationId, onExit }}
      title={(corrects ? "Corrigir contagem · " : "Contagem · ") + sku(p)}
      button="Confirmar contagem"
      save={async ({ fd, file, requestId }) => {
        const fileId = await file("proof", "evidence")
        if (!fileId) throw new Error("Anexe a prova da contagem.")
        return mutate({
          organizationId,
          requestId,
          productId: p._id,
          version: p.version,
          boxes,
          count: Number(count),
          reason: str(fd, "reason"),
          fileId,
          corrects,
        })
      }}
    >
      <p>
        Conte apenas as unidades boas no depósito, inclusive as reservadas. Separe as avariadas.
      </p>
      <div className="sp-fields">
        {p.boxSize && (
          <label>
            Unidade de contagem
            <select
              value={boxes ? "box" : "unit"}
              onChange={(e) => {
                setBoxes(e.target.value === "box")
                setCount("")
              }}
            >
              <option value="unit">Unidades</option>
              <option value="box">Caixas de {p.boxSize}</option>
            </select>
          </label>
        )}
        <label>
          Total encontrado
          <input
            type="number"
            min="0"
            required
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
        </label>
        <label>
          Motivo
          <Input name="reason" maxLength={300} required />
        </label>
        <FileInput name="proof" label="Prova da contagem" required />
      </div>
      <strong>
        Saldo anterior de {p.quantity} un.{count !== "" && " → " + units + " un. após salvar"}
      </strong>
      {count !== "" && units < (p.reserved ?? 0) && (
        <p role="alert">A contagem ficou abaixo das reservas. O administrador receberá um aviso.</p>
      )}
      <p>O ajuste entra em vigor agora e ficará registrado no histórico.</p>
    </Editor>
  )
}

function PaymentFields({ organizationId, order }: { organizationId: Org; order?: Order }) {
  const cards = useQuery(api.cards.aliases, { organizationId })
  const [method, setMethod] = useState<Method>(
    order ? (order.method === "unknown" ? "paid" : (order.method ?? "paid")) : "unknown",
  )
  return (
    <>
      <label>
        Situação com o fornecedor
        <select value={method} name="method" onChange={(e) => setMethod(e.target.value as Method)}>
          {(Object.keys(methods) as Method[])
            .filter((v) => !order || v !== "unknown")
            .map((v) => (
              <option key={v} value={v}>
                {methods[v]}
              </option>
            ))}
        </select>
      </label>
      {method === "card" && (
        <>
          <label>
            Cartão
            <select name="cardId" defaultValue={order?.cardId ?? ""} required={!!order}>
              <option value="">
                {cards?.length ? "Escolher cartão" : "Cadastre o cartão no Financeiro"}
              </option>
              {cards?.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.alias}
                </option>
              ))}
            </select>
          </label>
          {order && (
            <label>
              Parcelas
              <input type="number" name="installments" defaultValue={1} min={1} max={60} required />
            </label>
          )}
        </>
      )}
      {method === "pending" && order && (
        <>
          <label>
            Primeiro vencimento
            <input type="date" required name="dueDate" />
          </label>
          <label>
            Parcelas mensais
            <input name="installments" min={1} max={60} type="number" defaultValue={1} required />
          </label>
          <Amount name="paid" label="Entrada já paga" />
        </>
      )}
      <FileInput
        name="commercial"
        label={method === "pending" ? "Boleto opcional" : "Comprovante opcional"}
      />
    </>
  )
}
async function paymentData({ fd, file }: FormApi) {
  const method = str(fd, "method") as Method
  return {
    method,
    cardId: opt(fd, "cardId") as Id<"paymentCards"> | undefined,
    fileId: await file("commercial", method === "pending" ? "boleto" : "proof"),
  }
}
function PriceForm({ organizationId, onExit, inventory, order }: EditProps & { order: Order }) {
  const mutate = useMutation(api.supply.pricePurchase)
  const [prices, setPrices] = useState(order.lines.map((l) => decimal(l.unitCents)))
  const [freight, setFreight] = useState(decimal(order.freightCents))
  const quantity = (line: Order["lines"][number]) =>
    order.status === "closed" ? line.received + line.damaged : line.quantity
  const value = (text: string) => Math.round(Number(text.replace(",", ".")) * 100)
  const total = order.lines.reduce((n, l, i) => n + quantity(l) * value(prices[i]), value(freight))
  return (
    <Editor
      {...{ organizationId, onExit }}
      title={"Conferir compra · " + (order.number || order.channel)}
      button="Validar custo e encaminhar"
      save={async (args) => {
        const { fd, requestId } = args
        return mutate({
          organizationId,
          requestId,
          purchaseId: order._id,
          version: order.version,
          ...(await paymentData(args)),
          prices: order.lines.map((l, i) => ({ lineId: l._id, unitCents: cents(prices[i]) ?? 0 })),
          freightCents: cents(freight) ?? 0,
          paidCents: cents(str(fd, "paid")),
          dueDate: opt(fd, "dueDate"),
          installments: opt(fd, "installments") ? Number(opt(fd, "installments")) : undefined,
        })
      }}
    >
      <p>
        Confira os valores da compra inteira. O frete será rateado pelo valor dos itens. Só unidades
        boas recebidas entram na média.
      </p>
      <div className="sp-links">
        {order.fileId && (
          <OpsFileLink organizationId={organizationId} id={order.fileId}>
            Documento comercial
          </OpsFileLink>
        )}
        {order.invoices.map(
          (inv) =>
            inv.fileId && (
              <OpsFileLink key={inv._id} organizationId={organizationId} id={inv.fileId}>
                NF {inv.number}
              </OpsFileLink>
            ),
        )}
      </div>
      {order.lines.map((l, i) => (
        <div className="sp-fields sp-line" key={l._id}>
          <strong>
            {sku(inventory.products.find((p) => p._id === l.productId))} · {quantity(l)} un.
          </strong>
          <Amount
            name={"unit" + i}
            label="Custo por unidade"
            required={quantity(l) > 0}
            value={l.unitCents}
            onChange={(v) => setPrices(prices.map((x, j) => (i === j ? v : x)))}
          />
          <strong>{real((value(prices[i]) * quantity(l)) / 100)}</strong>
        </div>
      ))}
      <div className="sp-fields">
        <Amount
          label="Frete total da compra"
          name="freight"
          value={order.freightCents}
          onChange={setFreight}
        />
        <PaymentFields organizationId={organizationId} order={order} />
      </div>
      <strong>
        Total da compra · {Number.isFinite(total) ? real(total / 100) : "Revise os valores"}
      </strong>
      <p>
        O Financeiro confere a saída anterior para compras já pagas, agenda parcelas de cartão ou
        recebe uma conta a pagar. Esta confirmação não envia dinheiro.
      </p>
    </Editor>
  )
}
type DraftItem = { id: number; product: string; code?: string }
function ArrivalForm({
  organizationId,
  onExit,
  inventory,
  suppliers,
  mode,
  orders,
}: EditProps & { mode: Extract<FormMode, { kind: "order" | "receive" }>; orders: Orders }) {
  const [supplier, setSupplier] = useState<string>(
    mode.kind === "order" ? (mode.supplierId ?? "") : "",
  )
  const vendor = suppliers?.rows.find((r) => r._id === supplier)
  const [items, setItems] = useState<DraftItem[]>([{ id: 0, product: "" }])
  const sequence = useRef(0)
  const [invoiceId, setInvoiceId] = useState("")
  const receive = mode.kind === "receive",
    order = receive ? mode.order : undefined
  const purchase = useMutation(api.supply.purchase),
    incoming = useMutation(api.supply.receive)
  const save: Submit = async (args) => {
    const { fd, requestId, file } = args
    const data = {
      channel: opt(fd, "channel"),
      supplierId: vendor?._id,
      number: opt(fd, "number"),
      date: str(fd, "date"),
    }
    const productLines = items.map(({ product, id, code }) => ({
      productId: product as Product["_id"],
      quantity: Number(str(fd, "quantity" + id)),
      code: code?.trim() || undefined,
      dueDate: opt(fd, "due" + id),
      unitCents: cents(str(fd, "unit" + id)),
    }))
    if (!receive)
      return purchase({
        organizationId,
        requestId,
        data: {
          ...data,
          ...(await paymentData(args)),
          freightCents: cents(str(fd, "freight")),
          items: productLines,
        },
      })
    const quantities = (id: string | number) => ({
      good: Number(str(fd, "good" + id)),
      damaged: Number(str(fd, "damaged" + id)),
    })
    const lines = order
      ? order.lines
          .filter((l) => l.pending > 0)
          .map((l) => ({ lineId: l._id, ...quantities(l._id) }))
          .filter((l) => l.good + l.damaged > 0)
      : items.map((r) => quantities(r.id))
    if (!lines.length || lines.some((x) => x.good + x.damaged <= 0))
      throw new Error("Preencha as unidades recebidas ou avariadas.")
    return incoming({
      organizationId,
      requestId,
      purchaseId: order?._id,
      version: order?.version,
      direct: order
        ? undefined
        : {
            ...data,
            items: productLines.map((x, i) => ({
              productId: x.productId,
              quantity: lines[i].good + lines[i].damaged,
            })),
          },
      items: lines,
      date: data.date,
      invoiceId: (invoiceId as Id<"supplyInvoices">) || undefined,
      invoiceNumber: opt(fd, "nf"),
      series: opt(fd, "series"),
      invoiceKey: opt(fd, "key"),
      fileId: await file("invoice", "invoice"),
      note: opt(fd, "note"),
      evidence: await file("evidence", "evidence"),
    })
  }
  const possible =
    receive && !order
      ? orders.rows.filter((o) =>
          o.lines.some((l) => l.pending && items.some((x) => x.product === l.productId)),
        )
      : []
  const quantities = (id: number | string, limit?: number) => (
    <>
      <label>
        Boas
        <input name={"good" + id} type="number" min="0" max={limit} required defaultValue="0" />
      </label>
      <label>
        Avariadas
        <input name={"damaged" + id} type="number" min="0" max={limit} required defaultValue="0" />
      </label>
    </>
  )
  return (
    <Editor
      {...{ organizationId, onExit, save }}
      title={
        order
          ? "Conferir entrega · " + (order.number || order.channel)
          : receive
            ? "Recebimento sem pedido"
            : "Registrar compra"
      }
      button={receive ? "Confirmar entrada" : "Salvar compra"}
    >
      <div className="sp-fields">
        {!order && (
          <>
            {!receive && (
              <label>
                Fornecedor
                <select
                  value={supplier}
                  onChange={(e) => {
                    setSupplier(e.target.value)
                    setItems(items.map((x) => ({ ...x, code: "" })))
                  }}
                >
                  <option value="">Informar só o canal</option>
                  {suppliers?.rows.map((v) => (
                    <option key={v._id} value={v._id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Canal ou fornecedor
              <Input
                name="channel"
                maxLength={140}
                required={!vendor}
                placeholder={vendor?.channel || vendor?.name || "Ex. Magalu"}
              />
            </label>
            <label>
              Número do pedido
              <Input name="number" maxLength={90} />
            </label>
          </>
        )}
        <label>
          {receive ? "Data de recebimento" : "Data da compra"}
          <input
            type="date"
            required
            name="date"
            defaultValue={day()}
            min={order?.date}
            max={day()}
          />
        </label>
      </div>
      {order ? (
        <>
          <p>Informe somente o que chegou agora. Deixe zero nas linhas que ainda não chegaram.</p>
          {order.lines
            .filter((l) => l.pending > 0)
            .map((l) => (
              <div key={l._id} className="sp-fields sp-line">
                <div>
                  <strong>{sku(inventory.products.find((p) => p._id === l.productId))}</strong>
                  <small>
                    {l.pending} pendentes · {fmt(l.dueDate)} {l.code}
                  </small>
                </div>
                {quantities(l._id, l.pending)}
              </div>
            ))}
        </>
      ) : (
        <>
          {items.map(({ product, id, code }) => {
            const p = inventory.products.find((x) => x._id === product)
            const matches = suppliers?.codes.filter((c) => c.supplierId === supplier) ?? []
            function patch(next: Partial<DraftItem>) {
              setItems(items.map((x) => (x.id === id ? { ...x, ...next } : x)))
            }
            return (
              <div key={id} className="sp-fields sp-line">
                {vendor && (
                  <label>
                    Código do fornecedor
                    <Input
                      list={"codes" + id}
                      maxLength={80}
                      value={code ?? ""}
                      onChange={(e) => {
                        const code = e.target.value
                        const found = matches.find((x) => x.code === code.trim().toUpperCase())
                        patch({ code, product: found?.productId ?? product })
                      }}
                    />
                    <datalist id={"codes" + id}>
                      {matches.map((c) => (
                        <option key={c.code} value={c.code} />
                      ))}
                    </datalist>
                  </label>
                )}
                <label>
                  Produto
                  <select
                    required
                    value={product}
                    onChange={(e) =>
                      patch({
                        product: e.target.value,
                        code: matches.find((x) => x.productId === e.target.value)?.code ?? "",
                      })
                    }
                  >
                    <option value="">Escolha o SKU</option>
                    {inventory.products.map((x) => (
                      <option key={x._id} value={x._id}>
                        {sku(x)}
                      </option>
                    ))}
                  </select>
                  {p?.boxSize && <small>Uma caixa tem {p.boxSize} unidades</small>}
                </label>
                {receive ? (
                  quantities(id)
                ) : (
                  <>
                    <label>
                      Unidades
                      <input
                        name={"quantity" + id}
                        type="number"
                        min="1"
                        required
                        defaultValue="1"
                      />
                    </label>
                    <Amount name={"unit" + id} label="Preço unitário" />
                    <label>
                      Previsão de chegada
                      <input name={"due" + id} type="date" />
                    </label>
                  </>
                )}
                {items.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setItems(items.filter((x) => x.id !== id))}
                  >
                    <Trash2 />
                    Remover linha
                  </Button>
                )}
              </div>
            )
          })}
          <div>
            <Button
              type="button"
              variant="outline"
              disabled={items.length >= 30}
              onClick={() => setItems([...items, { id: ++sequence.current, product: "" }])}
            >
              <Plus />
              Adicionar item ou outra previsão
            </Button>
          </div>
          {possible.length > 0 && (
            <div className="sp-warning">
              <strong>Há compras pendentes dos mesmos produtos.</strong>
              <p>{possible.map((o) => o.channel + " " + o.number).join(" · ")}</p>
              <label>
                <input type="checkbox" required /> Esta entrega é de outra compra. Quero criar um
                novo registro.
              </label>
            </div>
          )}
        </>
      )}
      {receive ? (
        <>
          <div className="sp-fields">
            {!!order?.invoices.length && (
              <label>
                Documento
                <select value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)}>
                  <option value="">Outra nota fiscal</option>
                  {order.invoices.map((inv) => (
                    <option key={inv._id} value={inv._id}>
                      Continuar NF {inv.number} {inv.series}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!invoiceId && (
              <>
                <label>
                  Número da NF
                  <Input name="nf" required maxLength={60} />
                </label>
                <label>
                  Série
                  <Input name="series" maxLength={20} />
                </label>
                <label>
                  Chave da NF-e, se houver
                  <Input inputMode="numeric" name="key" maxLength={44} pattern="[0-9]{44}" />
                </label>
                <FileInput name="invoice" label="Nota fiscal" required />
              </>
            )}
            <label>
              Divergência, se houver
              <Input name="note" maxLength={300} placeholder="Ex. caixa aberta" />
            </label>
            <FileInput name="evidence" label="Foto ou prova da ocorrência" />
          </div>
          <p>
            As avariadas ficam bloqueadas. A conferência financeira é separada e a nota não quita o
            pedido.
          </p>
        </>
      ) : (
        <>
          <div className="sp-fields">
            <Amount name="freight" label="Frete de compra" />
            <PaymentFields organizationId={organizationId} />
          </div>
          <p>
            A compra fica prevista até o recebimento. O Financeiro validará preços e pagamentos.
          </p>
        </>
      )}
    </Editor>
  )
}
function ProgressForm({
  order,
  organizationId,
  onExit,
  cancel,
}: {
  order: Order
  organizationId: Org
  onExit: EditProps["onExit"]
  cancel: boolean
}) {
  const change = useMutation(api.supply.progress)
  return (
    <Editor
      {...{ organizationId, onExit }}
      title={
        (cancel ? "Encerrar saldo · " : "Marcar como enviado · ") + (order.number || order.channel)
      }
      button="Confirmar"
      save={({ fd, requestId }) => {
        const cancelReason = opt(fd, "reason")
        if (cancel && !cancelReason) throw new Error("Preencha o motivo.")
        return change({
          organizationId,
          requestId,
          purchaseId: order._id,
          version: order.version,
          cancelReason,
        })
      }}
    >
      {cancel ? (
        <>
          <p>
            Remove a previsão de {pending(order)} un. já encomendadas. As entradas anteriores
            continuam registradas. Compras com valor validado geram revisão financeira.
          </p>
          <label>
            Motivo
            <Input required name="reason" maxLength={300} />
          </label>
        </>
      ) : (
        <p>O fornecedor enviou esta compra e ela está a caminho do depósito?</p>
      )}
    </Editor>
  )
}

type Open = (mode: FormMode) => void
function ProductHistory({
  p,
  organizationId,
  open,
  close,
}: {
  p: Product
  organizationId: Org
  open: Open
  close: () => void
}) {
  const moves = useQuery(api.supply.movements, { organizationId, productId: p._id })
  return (
    <Section title={"Histórico · " + sku(p)} icon={<History />}>
      <Button size="sm" variant="outline" onClick={close}>
        <X />
        Fechar
      </Button>
      {!moves && <p role="status">Carregando histórico…</p>}
      {moves?.length === 0 && <p>Nenhuma movimentação registrada.</p>}
      {moves?.map((x) => (
        <article key={x._id} className="sp-line">
          <strong>
            {x.before} → {x.after} un. · {x.reason}
          </strong>
          <small>
            {new Date(x.at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}
            {x.corrects && " · Correção de " + x.corrects}
            {x.author && " · " + x.author}
            {x.costBefore !== undefined && " · Custo anterior de " + real(x.costBefore)}
          </small>
          <div className="sp-links">
            {x.fileId && (
              <OpsFileLink organizationId={organizationId} id={x.fileId}>
                Prova da contagem
              </OpsFileLink>
            )}
            {x.kind === "adjustment" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => open({ kind: "count", product: p, corrects: x._id })}
              >
                Registrar correção
              </Button>
            )}
          </div>
        </article>
      ))}
      {moves?.length === 100 && <small>Mostrando as últimas 100 movimentações.</small>}
    </Section>
  )
}
function Export({ onClick }: { onClick: () => void }) {
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={onClick}
      aria-label="Exportar CSV"
      title="Exportar CSV"
    >
      <Download />
      <span>Exportar CSV</span>
    </Button>
  )
}
function Search({
  value,
  set,
  placeholder,
}: {
  value: string
  set: (s: string) => void
  placeholder: string
}) {
  return (
    <Input
      value={value}
      type="search"
      aria-label={placeholder}
      placeholder={placeholder}
      onChange={(e) => set(e.target.value)}
    />
  )
}
function Stat({
  label,
  value,
  attention = false,
}: {
  label: string
  value: ReactNode
  attention?: boolean
}) {
  return (
    <div className={attention ? "sp-attention" : ""}>
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  )
}

type StockProduct = Product & {
  thumbnail?: string | null
  listings?: {
    itemId: string
    variationId: string
    thumbnail?: string | null
    permalink?: string | null
    issue?: string | null
  }[]
}

function stockPhoto(p: StockProduct) {
  const links = (p.listings ?? []).filter((l) => !l.issue)
  const image = (value?: string | null) =>
    value?.includes("/processing-image/") ? null : mlImageUrl(value)
  // The generic item endpoint cannot distinguish two colors on the same MLB.
  const variation = links.find((l) => l.variationId && image(l.thumbnail))
  const src =
    image(variation?.thumbnail) ??
    image(p.thumbnail) ??
    image(links.find((l) => image(l.thumbnail))?.thumbnail)
  const fallback = src ? undefined : links.find((l) => !l.variationId)?.itemId
  return { src, fallback }
}

function PrivateStockPhoto({
  path,
  reference,
  fallback,
}: {
  path: string
  reference: boolean
  fallback?: string | null
}) {
  const target = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState("")
  useEffect(() => {
    const ctrl = new AbortController()
    let local = ""
    async function load() {
      try {
        const response = await fetch(path, {
          cache: "no-store",
          redirect: "error",
          signal: ctrl.signal,
        })
        if (!response.ok) return
        const bytes = new Uint8Array(await response.arrayBuffer())
        const type = [".jpg", ".png", ".webp"]
          .map((ext) => fileMime(bytes, "produto" + ext, "evidence"))
          .find(Boolean)
        if (!type || ctrl.signal.aborted) return
        local = URL.createObjectURL(new Blob([bytes], { type }))
        setUrl(local)
      } catch {
        /* A missing photo must not hide the product or its quantity. */
      }
    }
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) {
                observer?.disconnect()
                void load()
              }
            },
            { rootMargin: "240px" },
          )
    if (target.current && observer) observer.observe(target.current)
    else void load()
    return () => {
      ctrl.abort()
      observer?.disconnect()
      if (local) URL.revokeObjectURL(local)
    }
  }, [path])
  return (
    <span
      ref={target}
      className="sp-local-photo"
      title={reference ? "Foto de referência" : "Foto do produto"}
    >
      {url ? (
        <span className="bc-product-image">
          <img
            src={url}
            alt={reference ? "Foto de referência" : "Foto do produto"}
            onError={() => setUrl("")}
          />
        </span>
      ) : (
        <ProductImage src={fallback} />
      )}
    </span>
  )
}

function StockListings({ product: p }: { product: StockProduct }) {
  return (
    <div className="sp-listings" role="group" aria-label="Anúncios vinculados no Mercado Livre">
      {p.listings?.map((listing) => {
        const { itemId, variationId, issue } = listing
        const href = !issue && safeListingUrl(listing.permalink)
        const label = itemId + (variationId ? " · Var. " + variationId : "")
        const key = itemId + ":" + variationId
        return href ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer">
            {label} <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        ) : (
          <span key={key} className={issue ? "sp-attention" : undefined}>
            {label}
            {issue ? " · Revisar vínculo" : ""}
          </span>
        )
      })}
    </div>
  )
}

function StockIdentity({
  product: p,
  images,
  organizationId,
}: {
  product: StockProduct
  images: Record<string, string>
  organizationId: Org
}) {
  const { src, fallback } = stockPhoto(p)
  const ml = src ?? (fallback && images[fallback])
  const path =
    p.photoId && (!p.photoReference || !ml)
      ? privateFileUrl("operations", organizationId, p.photoId)
      : null
  return (
    <>
      {path ? (
        <PrivateStockPhoto key={path} path={path} reference={!!p.photoReference} fallback={ml} />
      ) : (
        <ProductImage src={ml} />
      )}
      <span className="sp-stock-name">
        <strong>
          {p.name} {p.variation && <span>{p.variation}</span>}
        </strong>
        <small>SKU {p.sku}</small>
      </span>
    </>
  )
}

type StockFilter = { text: string; status: string }
function StockList({
  organizationId,
  inventory,
  open,
  filters,
  setFilters,
}: {
  organizationId: Org
  inventory: Inventory
  open: Open
  filters: StockFilter
  setFilters: (next: StockFilter) => void
}) {
  const [history, setHistory] = useState("")
  const { text: filter, status } = filters
  const setStatus = (next: string) => setFilters({ ...filters, status: next })
  const {
    alerts,
    failed,
    data,
    today,
    products: projections,
  } = useStockOutlook(organizationId, inventory)
  const products: StockProduct[] = inventory.products
  const byId = new Map(projections?.map((p) => [p.productId, p]))
  const transfer = new Map(
    alerts?.filter((a) => a.kind === "transfer").map((a) => [a.productId, a]),
  )
  const purchase = new Map(
    alerts?.filter((a) => a.kind === "purchase").map((a) => [a.productId, a.quantity]),
  )
  const batches = products.flatMap((product) => {
    const quantity = transfer.get(product._id)?.quantity
    return quantity && free(product) >= quantity && !product.transit ? [{ product, quantity }] : []
  })
  const forecast = inventory.admin && !!data?.available
  const signals = new Map(products.map((p) => [p._id, stockSignals(byId.get(p._id))]))
  const conditions = [
    { key: "free", title: "Livre no depósito", test: (p: Product) => free(p) > 0 },
    { key: "zero", title: "Sem saldo no depósito", test: (p: Product) => free(p) <= 0 },
    { key: "full", title: "Livre no Full", test: (p: Product) => !!p.full },
    { key: "incoming", title: "A receber", test: (p: Product) => !!p.incoming },
    { key: "blocked", title: "Com bloqueio", test: (p: Product) => !!(p.blocked || p.fullBlocked) },
    {
      key: "alert",
      title: "Com sugestão",
      disabled: !alerts,
      test: (p: Product) => transfer.has(p._id) || purchase.has(p._id),
    },
    {
      key: "transfer",
      title: "Para o lote Full",
      disabled: !alerts,
      test: (p: Product) => transfer.has(p._id),
    },
    ...(inventory.admin
      ? [
          {
            key: "purchase",
            title: "Compra estimada",
            disabled: !forecast,
            test: (p: Product) => purchase.has(p._id),
          },
          {
            key: "risk",
            title: "Risco de ruptura",
            disabled: !forecast,
            test: (p: Product) => !!signals.get(p._id)?.risk,
          },
          {
            key: "projected",
            title: "Com histórico",
            disabled: !forecast,
            test: (p: Product) => !!signals.get(p._id)?.projected,
          },
          {
            key: "slow",
            title: "Com saldo e sem vendas",
            disabled: !forecast,
            test: (p: Product) => !!signals.get(p._id)?.slow,
          },
          {
            key: "pending",
            title: "Sem projeção",
            disabled: !forecast,
            test: (p: Product) => !signals.get(p._id)?.projected,
          },
        ]
      : []),
  ]
  const currentFilter = conditions.find((c) => c.key === status && !c.disabled)
  const search = normalize(filter)
    .replace(/mlb-?(?=\d)/g, "mlb")
    .split(/\s+/)
  const matching = products.filter((p) => {
    if (!search[0]) return true
    const text = normalize(
      [sku(p), p.barcode, ...(p.listings ?? []).map((l) => l.itemId + " " + l.variationId)].join(
        " ",
      ),
    )
    return search.every((q) => text.includes(q))
  })
  const rows = currentFilter ? matching.filter(currentFilter.test) : matching
  const images = useProductImages(
    organizationId,
    inventory.admin ? products.map((p) => stockPhoto(p).fallback) : [],
  )
  const balanceFilter = currentFilter?.key ?? ""
  const filtered = !!(balanceFilter || filter)
  const pending = forecast ? products.filter((p) => !signals.get(p._id)?.projected).length : 0
  return (
    <>
      <StockOutlook inventory={inventory} />
      <StockBatch organizationId={organizationId} transfers={batches} />
      <section className="bc-panel sp-inventory" aria-label="Produtos em estoque">
        <div className="sp-tools">
          <div className="sp-stock-search">
            <SearchIcon size={17} aria-hidden="true" />
            <Input
              type="search"
              value={filter}
              onChange={(e) => setFilters({ ...filters, text: e.target.value })}
              aria-label="Buscar produto, SKU ou anúncio"
              placeholder="Produto, SKU ou anúncio"
            />
          </div>
          <div className="sp-stock-filter" title="Filtrar saldos">
            <ListFilter aria-hidden="true" size={19} />
            <select
              aria-label="Filtrar saldos"
              value={balanceFilter}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">Todos os saldos</option>
              {conditions.map(({ key, title, disabled }) => (
                <option key={key} value={key} disabled={disabled}>
                  {title}
                </option>
              ))}
            </select>
          </div>
          <Export
            onClick={() =>
              csv("estoque", [
                [
                  "SKU",
                  "Variação",
                  "Produto",
                  "Código",
                  "Físico bom",
                  "Reservado",
                  "Livre",
                  "Bloqueado",
                  "A receber",
                  "Trânsito Full",
                  "Full disponível",
                  "Full bloqueado",
                  ...(inventory.finance ? ["Custo médio", "Custo pendente"] : []),
                ],
                ...rows.map((p) => [
                  p.sku,
                  p.variation,
                  p.name,
                  p.barcode,
                  p.quantity,
                  p.reserved,
                  free(p),
                  p.blocked,
                  p.incoming,
                  p.transit,
                  p.full,
                  p.fullBlocked,
                  ...(inventory.finance ? [p.unitCost, p.pendingCost ? "Sim" : "Não"] : []),
                ]),
              ])
            }
          />
        </div>
        <div className="sp-controls" data-filtered={filtered}>
          {(
            [
              ["purchase", "Compras", ShoppingCart],
              ["transfer", "Lote Full", Truck],
              ["risk", "Em risco", TriangleAlert],
            ] as const
          ).map(([key, label, Icon]) => {
            const condition = conditions.find((c) => c.key === key && !c.disabled)
            if (!condition) return null
            const count = matching.filter(condition.test).length
            if (!count && balanceFilter !== key) return null
            return (
              <button
                key={key}
                type="button"
                aria-pressed={balanceFilter === key}
                onClick={() => setStatus(balanceFilter === key ? "" : key)}
              >
                <Icon size={15} aria-hidden="true" />
                {label} <b>{count}</b>
              </button>
            )
          })}
          {pending > 0 && (
            <button
              type="button"
              className="sp-pending"
              aria-pressed={balanceFilter === "pending"}
              onClick={() => setStatus(balanceFilter === "pending" ? "" : "pending")}
            >
              Sem projeção <b>{matching.filter((p) => !signals.get(p._id)?.projected).length}</b>
            </button>
          )}
          <small role="status">
            {currentFilter && <span className="sp-current-filter">{currentFilter.title} · </span>}
            {rows.length} {rows.length === 1 ? "SKU" : "SKUs"}
          </small>
          {filtered && (
            <button
              type="button"
              className="sp-clear"
              onClick={() => setFilters({ text: "", status: "" })}
            >
              <X size={14} aria-hidden="true" /> Limpar
            </button>
          )}
        </div>
        {failed ? (
          <p role="status" className="sp-warning">
            Sugestões de reposição indisponíveis no momento. Os saldos continuam disponíveis.
          </p>
        ) : inventory.admin && !data ? (
          <small role="status">Calculando a cobertura por SKU…</small>
        ) : data && !data.available ? (
          <small>
            {data.conflict
              ? "Revise o vínculo da conta do Mercado Livre."
              : "Conecte e sincronize o Mercado Livre para calcular a cobertura."}
          </small>
        ) : null}
        {balanceFilter === "risk" && (
          <small>Menos de 7 dias de cobertura ou risco de faltar antes da próxima entrega.</small>
        )}
        {balanceFilter === "pending" && (
          <small>
            Abra o SKU para conferir o motivo. Verifique os vínculos e as vendas dos últimos 30
            dias.
          </small>
        )}
        {rows.length === 0 ? (
          <p>
            {products.length
              ? "Nenhum SKU neste filtro."
              : "Comece cadastrando um produto ou importando um saldo já conferido."}
          </p>
        ) : (
          <div className="sp-stock-heading" aria-hidden="true">
            <span>Produto / SKU</span>
            <span>Depósito livre</span>
            <span>Full livre</span>
            <span>A receber</span>
            <span>Reposição</span>
          </div>
        )}
        {rows.map((p) => {
          const projection = byId.get(p._id)
          const { projected, risk, slow } = signals.get(p._id)!
          const buy = purchase.get(p._id)
          const move = transfer.get(p._id)
          const days = projection?.plan?.coverage
          return (
            <article key={p._id} className="sp-stock-row">
              <details
                onToggle={(e) => {
                  if (!e.currentTarget.open && history === p._id) setHistory("")
                }}
              >
                <summary>
                  <StockIdentity organizationId={organizationId} product={p} images={images} />
                  <span className="sp-balances">
                    {(
                      [
                        ["Depósito livre", free(p)],
                        ["Full livre", p.full],
                        ["A receber", p.incoming],
                      ] as const
                    ).map(([label, value], i) => (
                      <span
                        key={label}
                        className={"sp-units" + (i === 0 && free(p) <= 0 ? " is-empty" : "")}
                      >
                        <small>{label}</small>
                        <strong>{value?.toLocaleString("pt-BR") ?? "—"}</strong>
                      </span>
                    ))}
                  </span>
                  <span className="sp-replenish">
                    {!!buy && (
                      <span className="sp-buy">Compra · {buy.toLocaleString("pt-BR")} un.</span>
                    )}
                    {move && (
                      <span className="sp-move">
                        Lote Full · {move.quantity.toLocaleString("pt-BR")} un.
                      </span>
                    )}
                    {free(p) < 0 ? (
                      <small className="sp-attention">Conferir reservas</small>
                    ) : forecast && !projected ? (
                      <small>Sem projeção</small>
                    ) : days != null ? (
                      <small className={risk ? "sp-attention" : undefined}>
                        {days === 0
                          ? "Menos de 1 dia"
                          : days === 1
                            ? "1 dia"
                            : days.toLocaleString("pt-BR") + " dias"}{" "}
                        de cobertura{projection?.plan?.gap ? " · Risco" : ""}
                      </small>
                    ) : slow || projected ? (
                      <small>Sem vendas em 30 dias</small>
                    ) : !move ? (
                      <small className="sp-no-plan">{alerts ? "Sem sugestão" : "—"}</small>
                    ) : null}
                  </span>
                  <span className="sp-disclose">
                    <span>Detalhes</span>
                    {(buy || move) && <b>Por quê?</b>}
                    <ChevronDown aria-hidden="true" />
                  </span>
                </summary>
                <div className="sp-more">
                  <StockProjection
                    product={p}
                    p={projection}
                    today={today}
                    finance={inventory.finance}
                    transfer={move?.quantity}
                    suggest={projection?.suggest ?? move?.suggest}
                    forecast={forecast}
                  />
                  <div className="sp-locations">
                    <div>
                      <h3>Depósito</h3>
                      <Stat label="Saldo físico bom" value={p.quantity} />
                      <Stat label="Reservado" value={p.reserved} />
                      <Stat
                        label="Disponível para venda"
                        value={free(p) + " un."}
                        attention={free(p) < 0}
                      />
                      <Stat label="Com avaria" value={p.blocked} attention={!!p.blocked} />
                    </div>
                    <div>
                      <h3>Compras</h3>
                      <Stat label="A receber" value={p.incoming ?? "Conferir"} />
                      <Stat
                        label="Disponível após receber"
                        value={p.incoming === null ? "—" : free(p) + p.incoming}
                      />
                      <Stat label="Meta de estoque" value={String(p.coverageDays) + " dias"} />
                    </div>
                    <div>
                      <h3>Mercado Livre Full</h3>
                      <Stat label="Em trânsito" value={p.transit} />
                      <Stat label="Disponível no Full" value={p.full} />
                      <Stat label="Bloqueado" value={p.fullBlocked} attention={!!p.fullBlocked} />
                    </div>
                  </div>
                  <div className="sp-extra">
                    {inventory.finance && (
                      <small>
                        Custo médio por unidade · {p.pendingCost ? "A conferir" : real(p.unitCost)}
                      </small>
                    )}
                    {p.barcode && <small>Código de barras · {p.barcode}</small>}
                    {p.boxSize && <small>{p.boxSize} unidades por caixa</small>}
                    {p.photoReference && !stockPhoto(p).src && (
                      <small>Foto de referência do catálogo</small>
                    )}
                  </div>
                  {p.listings?.length ? (
                    <StockListings product={p} />
                  ) : (
                    <small>Sem anúncio vinculado</small>
                  )}
                  <div className="sp-links">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-expanded={history === p._id}
                      onClick={() => setHistory(history === p._id ? "" : p._id)}
                    >
                      <History />
                      Histórico
                    </Button>
                    {inventory.admin && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => open({ kind: "product", product: p })}
                      >
                        <Settings2 />
                        Configurar
                      </Button>
                    )}
                    <Button size="sm" onClick={() => open({ kind: "count", product: p })}>
                      Contar estoque
                    </Button>
                  </div>
                  {history === p._id && (
                    <ProductHistory
                      p={p}
                      organizationId={organizationId}
                      open={open}
                      close={() => setHistory("")}
                    />
                  )}
                </div>
              </details>
            </article>
          )
        })}
        {inventory.truncated && <small>Lista parcial com até 500 produtos.</small>}
      </section>
    </>
  )
}
function ProvidersList({
  suppliers,
  orders,
  open,
  pick,
}: {
  suppliers: Providers
  orders: Orders
  open: Open
  pick: (x: string) => void
}) {
  const [filter, setFilter] = useState("")
  const vendors = suppliers.rows.filter((v) =>
    normalize([v.name, v.registration, v.contact, v.channel].join(" ")).includes(normalize(filter)),
  )
  return (
    <Section title="Cadastro e histórico" icon={<Store />}>
      <div className="sp-tools">
        <Search value={filter} set={setFilter} placeholder="Nome, canal, contato ou CNPJ" />
        <Export
          onClick={() =>
            csv("fornecedores", [
              ["Nome", "CNPJ", "Canal", "Contato", "Prazo", "Condições"],
              ...vendors.map((v) => [
                v.name,
                v.registration,
                v.channel,
                v.contact,
                v.leadDays,
                v.terms,
              ]),
            ])
          }
        />
      </div>
      {!vendors.length && (
        <p>
          {filter
            ? "Nenhum fornecedor neste filtro."
            : "Cadastre um fornecedor ou registre uma compra informando apenas o canal."}
        </p>
      )}
      {vendors.map((v) => {
        const history = orders.rows.filter((o) => o.supplierId === v._id)
        const incidents = history.flatMap((o) => o.receipts).filter((r) => r.discrepancy).length
        return (
          <article className="sp-card" key={v._id}>
            <div className="bc-row bc-between">
              <strong>{v.name}</strong>
              <small>{v.registration}</small>
            </div>
            <p>
              {[
                v.channel,
                v.contact,
                v.leadDays !== undefined ? v.leadDays + " dias de prazo" : "",
                v.terms,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <div className="bc-row bc-between">
              <small>
                {history.length} compras · {incidents} entregas com ocorrência
              </small>
              <div className="sp-links">
                <Button variant="outline" size="sm" onClick={() => pick(v._id)}>
                  Ver compras
                </Button>
                {v.editable && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => open({ kind: "supplier", provider: v })}
                  >
                    Editar
                  </Button>
                )}
                <Button size="sm" onClick={() => open({ kind: "order", supplierId: v._id })}>
                  <Plus />
                  Compra
                </Button>
              </div>
            </div>
          </article>
        )
      })}
      {(suppliers.truncated || orders.truncated) && (
        <small>Histórico parcial das compras carregadas. Até 300 fornecedores.</small>
      )}
    </Section>
  )
}
function OrderList({
  inventory,
  orders,
  organizationId,
  suppliers,
  open,
  pick,
  selected,
  section,
}: {
  inventory: Inventory
  orders: Orders
  suppliers?: Providers
  organizationId: Org
  open: Open
  pick: (v: string) => void
  selected: string
  section: Props["section"]
}) {
  const [filter, setFilter] = useState("")
  const [period, setPeriod] = useState("")
  const [linked] = useState(() =>
    section === "receipts" && typeof window !== "undefined"
      ? new URLSearchParams(window.location.hash.slice(1)).get("entrada")
      : null,
  )
  const [state, setState] = useState("")
  const product = (id: string) => inventory.products.find((p) => p._id === id)
  const vendor = (o: Order) =>
    suppliers?.rows.find((v) => v._id === o.supplierId)?.name || o.channel
  const match = (o: Order) =>
    normalize(
      [
        vendor(o),
        o.channel,
        o.number,
        ...o.lines.map((l) =>
          [l.code, sku(product(l.productId)), product(l.productId)?.barcode].join(" "),
        ),
        ...o.invoices.map((i) => i.number),
      ].join(" "),
    ).includes(normalize(filter))
  const rows = orders.rows.filter(
    (o) =>
      (!selected || o.supplierId === selected) &&
      match(o) &&
      (!state ||
        o.status === state ||
        (state === "review" && needsReview(o)) ||
        (state === "waiting" && pending(o) > 0) ||
        (state === "issue" && o.receipts.some((r) => r.discrepancy))) &&
      (!period || o.lines.some((l) => l.pending && windowFor(l.dueDate) === period)),
  )
  if (linked)
    rows.sort(
      (a, b) =>
        Number(b.receipts.some((r) => r._id === linked)) -
        Number(a.receipts.some((r) => r._id === linked)),
    )
  const totals = new Map<string, number>()
  for (const o of rows)
    for (const l of o.lines)
      if (l.pending && (!period || windowFor(l.dueDate) === period))
        totals.set(l.productId, (totals.get(l.productId) ?? 0) + l.pending)
  const canRead = inventory.finance || inventory.purchasing
  return (
    <Section
      title={
        section === "receipts"
          ? "Conferência do depósito"
          : section === "purchases"
            ? "Pedidos de compra"
            : "Minhas compras"
      }
      icon={<ShoppingCart />}
    >
      <div className="sp-tools">
        <Search
          value={filter}
          set={setFilter}
          placeholder="Pedido, NF, fornecedor, SKU ou código"
        />
        {!!suppliers && (
          <select
            value={selected}
            onChange={(e) => pick(e.target.value)}
            aria-label="Filtrar por fornecedor"
          >
            <option value="">Todos os fornecedores</option>
            {suppliers.rows.map((v) => (
              <option key={v._id} value={v._id}>
                {v.name}
              </option>
            ))}
          </select>
        )}
        <select
          value={state}
          onChange={(e) => setState(e.target.value)}
          aria-label="Filtrar por situação"
        >
          <option value="">Todas as situações</option>
          <option value="waiting">Com saldo a receber</option>
          <option value="issue">Com ocorrência</option>
          {canRead && <option value="review">Custo a conferir</option>}
          {Object.entries(statuses).map(([k, x]) => (
            <option key={k} value={k}>
              {x}
            </option>
          ))}
        </select>
        <select
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
          aria-label="Filtrar por previsão"
        >
          <option value="">Todas as previsões</option>
          {["Atrasado", "Hoje", "Esta semana", "Próxima semana", "Mais tarde", "Sem data"].map(
            (d) => (
              <option key={d}>{d}</option>
            ),
          )}
        </select>
        <Export
          onClick={() =>
            csv("compras", [
              [
                "Canal",
                "Pedido",
                "Compra",
                "NF",
                "Situação",
                "SKU",
                "Total",
                "Boas",
                "Avariadas",
                "A receber",
                "Previsão",
                ...(canRead ? ["Preço unitário"] : []),
              ],
              ...rows.flatMap((o) =>
                o.lines.map((l) => [
                  vendor(o),
                  o.number,
                  o.date,
                  o.invoices.map((i) => i.number).join(" "),
                  statuses[o.status],
                  sku(product(l.productId)),
                  l.quantity,
                  l.received,
                  l.damaged,
                  l.pending,
                  l.dueDate,
                  ...(canRead ? [decimal(l.unitCents)] : []),
                ]),
              ),
            ])
          }
        />
      </div>
      {!!totals.size && (
        <details className="sp-summary">
          <summary>
            <CalendarDays /> {Array.from(totals.values()).reduce((n, v) => n + v, 0)} un. a receber
            em {totals.size} SKUs {period && " · " + period}
          </summary>
          {Array.from(totals, ([id, v]) => (
            <p key={id}>
              {sku(product(id))} · {v} un.
            </p>
          ))}
        </details>
      )}
      {!rows.length && (
        <p>
          {orders.rows.length
            ? "Nenhum pedido neste filtro."
            : "Nenhuma compra registrada. O recebimento direto também cria o histórico da compra."}
        </p>
      )}
      {linked &&
        orders.truncated &&
        !orders.rows.some((o) => o.receipts.some((r) => r._id === linked)) && (
          <p role="status">
            A entrada pode estar em uma compra anterior. Carregue mais compras para localizá-la.
          </p>
        )}
      {rows.map((o) => (
        <article className="sp-card" key={o._id}>
          <div className="bc-row bc-between">
            <div>
              <strong>
                {vendor(o)} · {o.number || "Sem número"}
              </strong>
              <small>
                {fmt(o.date)} · {totalReceived(o)} recebidas · {pending(o)} pendentes
              </small>
            </div>
            <div className="sp-links">
              <span className="sp-tag">{statuses[o.status]}</span>
              {canRead && o.confirmed && (
                <strong>
                  {real((o.amountCents ?? 0) / 100)} · {methods[o.method ?? "unknown"]}
                </strong>
              )}
              {needsReview(o) && <span className="sp-attention">Custo a conferir</span>}
            </div>
          </div>
          {o.lines.map((l) => (
            <div key={l._id} className="sp-item">
              <div>
                {sku(product(l.productId))}
                <small>
                  {l.code && l.code + " · "}
                  {l.quantity} pedidas · {l.received} boas · {l.damaged} avariadas{" "}
                  {canRead && l.unitCents !== undefined && " · " + real(l.unitCents / 100) + "/un."}
                </small>
              </div>
              {l.pending > 0 && (
                <span className={windowFor(l.dueDate) === "Atrasado" ? "sp-attention" : ""}>
                  {l.pending} pendentes · {fmt(l.dueDate)}
                  {windowFor(l.dueDate) === "Atrasado" && " · Em atraso"}
                </span>
              )}
            </div>
          ))}
          {o.receipts.map((r) => {
            const nf = o.invoices.find((x) => x._id === r.invoiceId)
            return (
              <details key={r._id} className="sp-summary" open={linked === r._id || undefined}>
                <summary>
                  NF {nf?.number}
                  {nf?.series && "/" + nf.series} · {fmt(r.date)}
                  {r.discrepancy && " · Ocorrência"}
                </summary>
                {r.lines.map((l) => (
                  <p key={l.lineId}>
                    {sku(product(o.lines.find((x) => x._id === l.lineId)?.productId ?? ""))} ·{" "}
                    {l.good} boas, {l.damaged} avariadas
                  </p>
                ))}
                <p>{r.note}</p>
                <div className="sp-links">
                  {nf?.fileId && (
                    <OpsFileLink organizationId={organizationId} id={nf.fileId}>
                      Baixar nota
                    </OpsFileLink>
                  )}
                  {r.evidence && (
                    <OpsFileLink organizationId={organizationId} id={r.evidence}>
                      Baixar prova
                    </OpsFileLink>
                  )}
                </div>
              </details>
            )
          })}
          <div className="sp-links">
            {o.originalFile && (
              <OpsFileLink organizationId={organizationId} id={o.originalFile}>
                Anexo original
              </OpsFileLink>
            )}
            {!!o.paidCents && <small>Entrada de {real(o.paidCents / 100)}</small>}
            {o.fileId && (
              <OpsFileLink organizationId={organizationId} id={o.fileId}>
                Documento financeiro
              </OpsFileLink>
            )}
            {o.editable && o.status === "ordered" && (
              <Button size="sm" variant="outline" onClick={() => open({ kind: "ship", order: o })}>
                <Truck />A caminho
              </Button>
            )}
            {o.editable && pending(o) > 0 && (!o.confirmed || inventory.admin) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => open({ kind: "cancel", order: o })}
              >
                Encerrar pendências
              </Button>
            )}
            {inventory.finance && needsReview(o) && (
              <Button size="sm" variant="outline" onClick={() => open({ kind: "price", order: o })}>
                Conferir custo e pagamento
              </Button>
            )}
            {inventory.stock && pending(o) > 0 && (
              <Button size="sm" onClick={() => open({ kind: "receive", order: o })}>
                <PackageCheck />
                Receber entrega
              </Button>
            )}
          </div>
        </article>
      ))}
      {orders.truncated && (
        <small>Filtros e exportação incluem somente as compras carregadas.</small>
      )}
    </Section>
  )
}

function Screen({ section, organizationId, initialFilter }: Props & { initialFilter: string }) {
  const [active, setActive] = useState<FormMode | null>(null)
  const [filters, setFilters] = useState({ text: "", status: initialFilter })
  const [feedback, setFeedback] = useState("")
  const [tabs, setTabs] = useState(section === "suppliers")
  const [selected, setSelected] = useState("")
  const inventory = useQuery(api.supply.inventory, { organizationId })
  const page = usePaginatedQuery(
    api.supply.orders,
    section === "stock" ? "skip" : { organizationId },
    { initialNumItems: 25 },
  )
  const orders: Orders | undefined =
    section === "stock" || page.status === "LoadingFirstPage"
      ? undefined
      : { rows: page.results, truncated: page.status !== "Exhausted" }
  const showVendors = section !== "stock" && (inventory?.purchasing || inventory?.finance)
  const suppliers = useQuery(api.supply.suppliers, showVendors ? { organizationId } : "skip")
  if (!inventory || (section !== "stock" && !orders) || (showVendors && !suppliers))
    return <p role="status">Carregando operação…</p>
  function open(mode: FormMode) {
    setFeedback("")
    setActive(mode)
    window.scrollTo({ top: 0, behavior: "smooth" })
  }
  function onExit(message?: string) {
    setFeedback(message ?? "")
    setActive(null)
  }
  const props = { organizationId, onExit, inventory, suppliers }
  function pick(v: string) {
    setSelected(v)
    setTabs(false)
  }
  const stock = section === "stock",
    providers = section === "suppliers",
    receipts = section === "receipts"
  const hasProducts = inventory.products.length > 0
  const allowSKU = inventory.purchasing || inventory.stock
  const stale =
    active &&
    (("order" in active &&
      active.order &&
      active.order.version !== orders?.rows.find((o) => o._id === active.order?._id)?.version) ||
      ("product" in active &&
        active.product &&
        active.product.version !==
          inventory.products.find((p) => p._id === active.product?._id)?.version))
  return (
    <div className={"bc-stack sp-root" + (stock ? " sp-stock-page" : "")}>
      <PageHeader
        title={titles[section]}
        description={
          stock && !inventory.truncated && inventory.products.every((p) => p.quantity !== null)
            ? [
                inventory.products.length === 1
                  ? "1 produto"
                  : inventory.products.length + " produtos",
                inventory.products
                  .reduce((n, p) => n + (p.quantity ?? 0), 0)
                  .toLocaleString("pt-BR") + " un. no depósito",
              ].join(" · ")
            : descriptions[section]
        }
        action={
          !active && (
            <div className="sp-links">
              {allowSKU && (
                <Button
                  variant={stock ? "default" : "outline"}
                  onClick={() => open({ kind: "product" })}
                >
                  {stock ? <Plus /> : <Archive />}
                  Novo SKU
                </Button>
              )}
              {providers && inventory.purchasing && (
                <Button variant="outline" onClick={() => open({ kind: "supplier" })}>
                  <Plus />
                  Fornecedor
                </Button>
              )}
              {!stock && !receipts && inventory.purchasing && (
                <Button
                  disabled={!hasProducts}
                  onClick={() =>
                    open({ kind: "order", supplierId: (selected as Provider["_id"]) || undefined })
                  }
                >
                  <Plus />
                  Nova compra
                </Button>
              )}
              {receipts && inventory.stock && (
                <Button disabled={!hasProducts} onClick={() => open({ kind: "receive" })}>
                  <PackageCheck />
                  Receber sem pedido
                </Button>
              )}
            </div>
          )
        }
      />
      {stock && inventory.admin && !active && <StockTabs active="stock" />}
      {!hasProducts && !stock && !active && allowSKU && (
        <p>Cadastre o primeiro SKU antes de lançar compras ou entregas.</p>
      )}
      {feedback && (
        <p className="sp-tag" role="status">
          {feedback}
        </p>
      )}
      {stale && (
        <div className="sp-warning" role="alert">
          Os dados mudaram desde a abertura. Confira os novos saldos e abra o formulário novamente.{" "}
          <Button variant="outline" size="sm" onClick={() => onExit()}>
            Voltar à lista
          </Button>
        </div>
      )}
      {active?.kind === "product" && <ProductForm {...props} p={active.product} />}
      {active?.kind === "supplier" && <ProviderForm {...props} p={active.provider} />}
      {active?.kind === "count" && (
        <CountForm {...props} p={active.product} corrects={active.corrects} />
      )}
      {(active?.kind === "order" || active?.kind === "receive") && orders && (
        <ArrivalForm {...props} mode={active} orders={orders} />
      )}
      {active?.kind === "price" && <PriceForm {...props} order={active.order} />}
      {(active?.kind === "cancel" || active?.kind === "ship") && (
        <ProgressForm {...props} order={active.order} cancel={active.kind === "cancel"} />
      )}
      {!active && providers && (
        <div className="sp-links">
          <Button
            aria-pressed={tabs}
            variant={tabs ? "default" : "outline"}
            onClick={() => setTabs(true)}
          >
            <Store />
            Fornecedores
          </Button>
          <Button
            aria-pressed={!tabs}
            variant={!tabs ? "default" : "outline"}
            onClick={() => pick("")}
          >
            <ShoppingCart />
            Minhas compras
          </Button>
        </div>
      )}
      {!active && stock && inventory.stock && (
        <StockList {...{ organizationId, inventory, open, filters, setFilters }} />
      )}
      {!active &&
        orders &&
        (tabs && suppliers ? (
          <ProvidersList {...{ suppliers, orders, open, pick }} />
        ) : (
          <OrderList
            {...{ inventory, orders, organizationId, suppliers, open, pick, selected, section }}
          />
        ))}
      {!active && orders?.truncated && (
        <Button
          variant="outline"
          disabled={page.status !== "CanLoadMore"}
          onClick={() => page.loadMore(25)}
        >
          Mostrar mais compras
        </Button>
      )}
    </div>
  )
}
export function SupplyWorkspace(props: Props) {
  const params = useSearchParams()
  const initialFilter = props.section === "stock" ? (params?.get("filtro") ?? "") : ""
  return (
    <Screen
      key={props.organizationId + props.section + initialFilter}
      initialFilter={initialFilter}
      {...props}
    />
  )
}
