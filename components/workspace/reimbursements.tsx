"use client"

import { useRef, useState, type FormEvent } from "react"
import { Check, Copy, Paperclip, ReceiptText, Send } from "lucide-react"
import { useMutation, usePaginatedQuery } from "convex/react"
import { ConvexError } from "convex/values"
import type { FunctionReturnType } from "convex/server"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { parseCents } from "@/lib/finance/cards"
import { brDate } from "@/lib/finance/payment-calendar"
import { expenseCategories, reimbursementMessage } from "@/lib/finance/reimbursements"
import { formatReais, useBusinessDay } from "./payable-notice"
import { OpsFileLink, uploadOpsFile } from "./ops-files"
import { Button, Input } from "./primitives"
import styles from "./reimbursements.module.css"

type Org = Id<"organizations">
type Claim = FunctionReturnType<typeof api.reimbursements.mine>["page"][number]
const statuses = {
  open: "Em análise",
  approved: "Aprovado · a pagar",
  paid: "Reembolsado",
  partial: "Pago em parte",
  returned: "Ajuste solicitado",
  rejected: "Recusado",
  closed: "Encerrado",
}

function CopyMessage({ id }: { id: Claim["id"] }) {
  const [copy, setCopy] = useState("")
  async function copyLink() {
    const text = reimbursementMessage(window.location.origin, id)
    try {
      await navigator.clipboard.writeText(text)
      setCopy("ok")
    } catch {
      setCopy(text)
    }
  }
  return (
    <div className={styles.copy}>
      <Button variant="outline" type="button" onClick={copyLink}>
        {copy === "ok" ? <Check size={16} /> : <Copy size={16} />}
        {copy === "ok" ? "Mensagem copiada" : "Copiar mensagem para o gestor"}
      </Button>
      {copy && copy !== "ok" && (
        <label>
          Selecione e copie a mensagem
          <textarea readOnly rows={4} value={copy} onFocus={(e) => e.target.select()} />
        </label>
      )}
    </div>
  )
}

function ExpenseForm({
  organizationId,
  edit,
  cancel,
  success,
}: {
  organizationId: Org
  edit: Claim | null
  cancel: () => void
  success: (id: Claim["id"]) => void
}) {
  const save = useMutation(api.reimbursements.submit)
  const today = useBusinessDay()
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const token = useRef("")
  const upload = useRef<{ file: File; id: Id<"opsFiles"> } | null>(null)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError("")
    const form = e.currentTarget
    const fields = new FormData(form)
    const value = (key: string) => String(fields.get(key) ?? "").trim()
    try {
      const amountCents = parseCents(value("amount"))
      if (amountCents <= 0) throw Error("Informe um valor maior que zero.")
      if (!value("description")) throw Error("Explique o motivo da despesa.")
      token.current ||= crypto.randomUUID()
      const file = form.querySelector<HTMLInputElement>('input[type="file"]')?.files?.[0]
      if (file && file !== upload.current?.file)
        upload.current = { file, id: await uploadOpsFile(organizationId, file, "personalReceipt") }
      const id = await save({
        organizationId,
        requestId: token.current,
        category: value("category"),
        date: value("date"),
        description: value("description"),
        amountCents,
        personalPayment: fields.has("personalPayment"),
        receipt: file ? upload.current?.id : undefined,
        revision: edit ? { id: edit.id, version: edit.version } : undefined,
      })
      success(id)
    } catch (cause) {
      setError(
        cause instanceof ConvexError && typeof cause.data === "string"
          ? cause.data
          : cause instanceof Error && !cause.message.includes("[CONVEX")
            ? cause.message
            : "Não foi possível confirmar o pedido. Confira a lista antes de reenviar.",
      )
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <form
      aria-label="Registrar despesa"
      onSubmit={submit}
      onChange={() => {
        token.current = ""
        setError("")
      }}
      className="cc-panel"
    >
      <h2>{edit ? "Corrigir pedido" : "Nova despesa"}</h2>
      {edit?.reason && <p>{edit.reason}</p>}
      <fieldset disabled={busy}>
        <label className={styles.wide}>
          Categoria
          <select name="category" defaultValue={edit?.category ?? ""} required>
            <option disabled value="">
              Selecione a categoria
            </option>
            {expenseCategories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Valor (R$)
          <Input
            required
            name="amount"
            inputMode="decimal"
            placeholder="0,00"
            maxLength={18}
            defaultValue={edit ? (edit.amountCents / 100).toFixed(2).replace(".", ",") : ""}
          />
        </label>
        <label>
          Data do pagamento
          <Input
            required
            type="date"
            name="date"
            min="2000-01-01"
            max={today}
            defaultValue={edit?.date ?? today}
          />
        </label>
        <label className={styles.wide}>
          Descrição e motivo
          <textarea
            name="description"
            rows={3}
            maxLength={400}
            required
            defaultValue={edit?.description ?? ""}
            placeholder="Ex. Táxi para entregar as amostras ao cliente"
          />
        </label>
        <label className={styles.wide}>
          <span className={styles.heading}>
            <Paperclip size={15} aria-hidden />
            {edit?.receipt ? "Substituir comprovante (opcional)" : "Comprovante (opcional)"}
          </span>
          <input name="file" type="file" accept=".png,.jpeg,.jpg,.webp,.pdf" />
          <small>PDF, PNG, JPEG ou WebP até 4 MB. Oculte dados bancários.</small>
        </label>
        <label className={styles.wide}>
          <input required type="checkbox" name="personalPayment" />
          Paguei do meu bolso e ainda não recebi reembolso por esta despesa.
        </label>
        <Button type="submit" className={styles.wide}>
          <Send size={16} aria-hidden />
          {busy ? "Enviando…" : edit ? "Reenviar para aprovação" : "Enviar para aprovação"}
        </Button>
      </fieldset>
      {error && (
        <p role="alert" className="bc-alert">
          {error}
        </p>
      )}
      {edit && (
        <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
          Cancelar correção
        </Button>
      )}
      <small>
        O pedido entra nas pendências da administração. Outra pessoa precisa aprovar antes do
        pagamento.
      </small>
    </form>
  )
}

export function Reimbursements({ organizationId }: { organizationId: Org }) {
  const page = usePaginatedQuery(
    api.reimbursements.mine,
    { organizationId },
    { initialNumItems: 12 },
  )
  const [edit, setEdit] = useState<Claim | null>(null)
  const [sent, setSent] = useState<Claim["id"] | null>(null)
  const editor = useRef<HTMLDivElement>(null)
  const current = page.results.find((r) => r.id === sent)
  function showForm(claim: Claim | null) {
    setSent(null)
    setEdit(claim)
    editor.current?.scrollIntoView?.({ block: "start" })
  }
  return (
    <div className={styles.layout}>
      {page.results.length > 0 && !sent && (
        <a className={styles.skip} href="#meus-pedidos">
          <ReceiptText size={17} aria-hidden /> Ver meus pedidos
        </a>
      )}
      <div ref={editor} className={styles.editor}>
        {sent ? (
          <div className={"cc-panel " + styles.confirmation} role="status">
            <h2>
              <Check size={20} /> Pedido enviado
            </h2>
            <p>
              Pedido nº {sent.slice(-8)}. A administração pode abrir a solicitação em Pendências.
            </p>
            {(!current || current.status === "open") && (
              <>
                <CopyMessage id={sent} />
                <small>
                  A mensagem inclui somente um link de acesso restrito. Você decide com quem
                  compartilhar.
                </small>
              </>
            )}
            <Button type="button" onClick={() => showForm(null)}>
              Registrar outra despesa
            </Button>
          </div>
        ) : (
          <ExpenseForm
            key={edit?.id ?? "create"}
            organizationId={organizationId}
            edit={edit}
            cancel={() => showForm(null)}
            success={(id) => {
              setSent(id)
              setEdit(null)
              editor.current?.scrollIntoView?.({ block: "start" })
            }}
          />
        )}
      </div>
      <section id="meus-pedidos" aria-label="Meus pedidos" className={"cc-panel " + styles.history}>
        <h2 className={styles.heading}>
          <ReceiptText size={19} aria-hidden /> Meus pedidos
        </h2>
        {page.status === "LoadingFirstPage" ? (
          <p role="status">Buscando pedidos…</p>
        ) : (
          !page.results.length &&
          page.status === "Exhausted" && (
            <p>
              Nenhum pedido enviado. Acompanhe aqui a aprovação, eventuais correções e o pagamento.
            </p>
          )
        )}
        {page.results.map((r) => (
          <article className={styles.item} key={r.id}>
            <div className={styles.row}>
              <strong>{formatReais(r.amountCents / 100)}</strong>
              <span className={styles.status} data-state={r.status}>
                {statuses[r.status]}
              </span>
            </div>
            <b>
              {r.category ?? "Cartão pessoal"}
              {r.date && " · " + brDate(r.date)}
            </b>
            <p>{r.description}</p>
            <small>
              Nº {r.id.slice(-8)}
              {r.paidOn && " · Reembolsado em " + brDate(r.paidOn)}
            </small>
            {r.status === "partial" && (
              <small>Recebido até agora · {formatReais((r.paidCents ?? 0) / 100)}</small>
            )}
            {r.reason && <p>Retorno da administração · {r.reason}</p>}
            {r.receipt && (
              <OpsFileLink organizationId={organizationId} id={r.receipt}>
                Ver comprovante
              </OpsFileLink>
            )}
            {r.status === "open" && sent !== r.id && <CopyMessage id={r.id} />}
            {r.status === "returned" &&
              (r.category ? (
                <Button variant="outline" onClick={() => showForm(r)}>
                  Corrigir pedido
                </Button>
              ) : (
                <small>Abra a fatura do cartão pessoal para corrigir o pedido.</small>
              ))}
          </article>
        ))}
        {page.status === "CanLoadMore" && (
          <Button variant="outline" onClick={() => page.loadMore(12)}>
            Ver pedidos anteriores
          </Button>
        )}
        {page.status === "LoadingMore" && <p role="status">Carregando pedidos anteriores…</p>}
      </section>
    </div>
  )
}
