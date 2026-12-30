"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { useSearchParams } from "next/navigation"
import { useQuery, useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import Link from "next/link"
import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  History,
  Inbox,
  PackageSearch,
  Search,
  X,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { brDate } from "@/lib/finance/payment-calendar"
import { Button, Input, Section, PageHeader } from "./primitives"
import { OpsFileLink, uploadOpsFile } from "./ops-files"
import { formatReais, useBusinessDay } from "./payable-notice"
import { useFullRead } from "./use-full-read"
import type { OrganizationRole } from "@/convex/tenant"
import { allowedPage, routes } from "@/lib/tenant/navigation"
import { OpsNotifications, reviewRows } from "./ops-notifications"

type Props = { organizationId: Id<"organizations"> }
type Queue = FunctionReturnType<typeof api.ops.queue>
type Row = Queue["rows"][number]
const links = {
  stock: "/estoque",
  full: "/envios-full",
  finance: "/financeiro?tab=payables",
  purchases: "/compras",
}
const areas = { finance: "Financeiro", stock: "Estoque", purchases: "Compras", full: "Envios Full" }
const kinds = {
  payment: "Pagamento",
  reimbursement: "Reembolso",
  adjustment: "Contagem",
  full: "Reserva",
  discrepancy: "Divergência",
  followup: "Acompanhar",
}
const situations = {
  open: "Em aberto",
  returned: "Devolvido",
  approved: "Aprovado",
  closed: "Concluído",
  rejected: "Rejeitado",
}
const actions: Record<string, string> = {
  created: "Registrado",
  approve: "Aprovado",
  reject: "Rejeitado",
  resolve: "Conferido",
  request: "Esclarecimento solicitado",
  return: "Devolvido",
  closed: "Concluído",
  assign: "Atribuído",
  respond: "Respondido",
}
const stamp = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
})
function label(data: Queue, id: string) {
  return (
    data.members.find((m) => m.id === id)?.label ??
    (id === "system:ml" ? "Mercado Livre" : "Equipe")
  )
}
function pending(row: Row) {
  return ["payment", "reimbursement", "full"].includes(row.kind)
}
export function OpsBell({ organizationId, role }: Props & { role: OrganizationRole }) {
  if (!allowedPage(role, "queue")) return null
  return <OpsNotifications organizationId={organizationId} role={role} />
}

export function OpsOverview({ organizationId }: Props) {
  const data = useQuery(api.ops.queue, { organizationId })
  const { data: alerts, failed } = useFullRead("alerts", organizationId)
  if (!data || (!alerts && !failed)) return <p role="status">Buscando pendências…</p>
  const review = reviewRows(data)
  const count = review.length
  const a = alerts?.[0]
  const transfers = alerts?.filter((r) => r.kind === "transfer") ?? []
  const units = transfers.reduce((n, r) => n + r.quantity, 0)
  const purchases = (alerts?.length ?? 0) - transfers.length
  if (!count && !failed && !a) return null
  return (
    <div className="ops-overview">
      {count > 0 && (
        <Link className="ha-item ha-purple" href="/pendencias">
          <span className="ha-icon">
            <ClipboardCheck size={18} aria-hidden />
          </span>
          <span>
            <b>{count === 1 ? "1 pendência para revisar" : count + " pendências para revisar"}</b>
            <small>{review[0]?.title ?? "Abrir fila e histórico"}</small>
          </span>
          <ChevronRight size={16} aria-hidden />
        </Link>
      )}
      {failed && (
        <Link className="ha-item ha-gold" href="/estoque">
          <span className="ha-icon">
            <AlertTriangle size={18} aria-hidden />
          </span>
          <span>
            <b>Reposição</b>
            <small role="status">Sugestões indisponíveis no momento.</small>
          </span>
          <ChevronRight size={16} aria-hidden />
        </Link>
      )}
      {a && alerts && (
        <Link className="ha-item ha-blue" href="/estoque?filtro=alert">
          <span className="ha-icon">
            <PackageSearch size={18} aria-hidden />
          </span>
          <span>
            <b>{units ? "Planejar lote Full" : "Revisar reposição"}</b>
            <small>
              {units
                ? (units === 1
                    ? "1 unidade para juntar ao próximo lote"
                    : units +
                      " un. disponíveis em " +
                      transfers.length +
                      (transfers.length === 1 ? " SKU" : " SKUs")) +
                  (purchases ? " · " + purchases + " para revisar em compras" : "")
                : a.sku +
                  " · " +
                  a.quantity +
                  " un." +
                  (purchases > 1 ? " · Mais " + (purchases - 1) + " sugestões" : "")}
            </small>
          </span>
          <ChevronRight size={16} aria-hidden />
        </Link>
      )}
    </div>
  )
}

function TaskDetails({
  organizationId,
  item,
  data,
  done,
}: { item: Row; data: Queue; done: (message: string) => void } & Props) {
  const decide = useMutation(api.ops.decide)
  const respond = useMutation(api.ops.respond)
  const events = useQuery(api.ops.events, { organizationId, id: item._id })
  const [busy, setBusy] = useState(false)
  const [warning, warn] = useState("")
  const [choice, choose] = useState("")
  const options = pending(item)
    ? ["approve", "return", "reject"]
    : item.stockSync
      ? ["request", "assign"]
      : ["resolve", "request", "assign"]
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    if (!choice || busy || (choice === "approve" && !item.canApprove)) return
    setBusy(true)
    warn("")
    const reason = String(form.get("reason") ?? "").trim()
    const args = { organizationId, id: item._id, version: item.version }
    try {
      if (choice === "respond") {
        const file = form.get("proof")
        const fileId =
          file instanceof File && file.size
            ? await uploadOpsFile(organizationId, file, "evidence")
            : undefined
        await respond({ ...args, message: reason, fileId })
      } else {
        await decide({
          ...args,
          action: choice as "approve" | "return" | "reject" | "resolve" | "request" | "assign",
          reason: reason || undefined,
          ...(item.personalExpense && choice === "approve"
            ? { account: String(form.get("account") ?? "") }
            : {}),
          ...(choice === "assign"
            ? { assignee: String(form.get("person")), dueDate: String(form.get("dueDate")) }
            : {}),
        })
      }
      done(
        choice === "approve"
          ? item.kind === "reimbursement"
            ? "Reembolso aprovado. O financeiro já pode registrar o pagamento."
            : "Aprovação registrada. A execução continua no módulo de origem."
          : "Decisão registrada no histórico.",
      )
    } catch {
      warn("Não foi possível registrar. Confira o motivo, a permissão e a versão da pendência.")
    } finally {
      setBusy(false)
    }
  }
  const canRespond = item.status === "returned" && !pending(item)
  return (
    <div className="ops-detail">
      <div className="ops-copy">
        <p>{item.detail}</p>
        {item.reason && (
          <p>
            <strong>Última observação</strong> · {item.reason}
          </p>
        )}
        <div className="bc-row">
          {item.files?.map((id, i) => (
            <OpsFileLink organizationId={organizationId} key={id} id={id}>
              Anexo {i + 1}
            </OpsFileLink>
          ))}
          <Link
            className="ops-link"
            href={
              item.stockSync
                ? item.stockSync === "count"
                  ? routes.automation + "#conferencias-full"
                  : routes.automation
                : item.kind === "reimbursement"
                  ? item.status === "approved" && item.dueDate
                    ? "/financeiro?tab=payables&month=" + item.dueDate.slice(0, 7)
                    : "/reembolsos"
                  : item.kind === "followup" &&
                      item.area === "finance" &&
                      item.title.startsWith("Conferir compra")
                    ? "/compras"
                    : links[item.area]
            }
          >
            {item.stockSync ? "Conferir na sincronização" : "Abrir origem"} <ArrowRight size={14} />
          </Link>
        </div>
        <details>
          <summary>
            <History size={15} /> Histórico de decisões
          </summary>
          {events?.map((ev) => (
            <p key={ev._id}>
              {stamp.format(ev._creationTime)} · {label(data, ev.actor)} ·{" "}
              {actions[ev.action] ?? ev.action} {ev.reason && " · " + ev.reason}
            </p>
          ))}
        </details>
      </div>
      {((item.status === "open" && data.isManager) || canRespond) && (
        <form onSubmit={submit}>
          <div className="bc-row">
            {(canRespond ? ["respond"] : options).map((a) => (
              <Button
                type="button"
                size="sm"
                variant={choice === a ? "default" : "outline"}
                key={a}
                disabled={busy || (a === "approve" && !item.canApprove)}
                onClick={() => choose(a)}
              >
                {a === "approve" && <Check size={14} />}
                {a === "reject" && <X size={14} />}
                {
                  (
                    {
                      respond: "Responder",
                      approve: "Aprovar",
                      return: "Devolver",
                      reject: "Rejeitar",
                      request: "Pedir revisão",
                      resolve: "Conferir",
                      assign: "Atribuir",
                    } as Record<string, string>
                  )[a]
                }
              </Button>
            ))}
          </div>
          {data.isManager && item.kind === "reimbursement" && !item.canApprove && (
            <p>Outro administrador precisa aprovar este reembolso.</p>
          )}
          {choice && (
            <>
              {choice === "approve" && item.personalExpense && (
                <label>
                  Conta de pagamento da empresa
                  <Input
                    name="account"
                    required
                    maxLength={70}
                    placeholder="Apelido da conta, sem dados bancários"
                  />
                </label>
              )}
              <label>
                {choice === "approve" ? "Observação opcional" : "Motivo ou orientação"}
                <Input name="reason" maxLength={600} required={choice !== "approve"} />
              </label>
              {choice === "assign" && (
                <div className="bc-row">
                  <label>
                    Responsável
                    <select required name="person">
                      <option value="">Selecione</option>
                      {data.members
                        .filter((m) =>
                          [
                            "owner",
                            "admin",
                            item.area === "full"
                              ? "stock"
                              : item.area === "purchases"
                                ? "purchasing"
                                : item.area,
                          ].includes(m.role),
                        )
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Prazo
                    <Input name="dueDate" type="date" required />
                  </label>
                </div>
              )}
              {canRespond && (
                <label>
                  Anexar prova
                  <Input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" name="proof" />
                </label>
              )}
              <Button
                size="sm"
                disabled={busy}
                variant={choice === "reject" ? "destructive" : "default"}
              >
                {busy
                  ? "Salvando…"
                  : item.kind === "reimbursement" && choice === "approve"
                    ? "Confirmar aprovação do reembolso"
                    : "Confirmar e avançar"}
              </Button>
            </>
          )}
          {warning && <p role="alert">{warning}</p>}
        </form>
      )}
    </div>
  )
}
export function TaskQueue({ organizationId }: Props) {
  const claim = useSearchParams().get("reembolso") ?? ""
  return (
    <TaskQueueList
      key={organizationId + "/" + claim}
      organizationId={organizationId}
      claim={claim}
    />
  )
}

function TaskQueueList({ organizationId, claim }: Props & { claim: string }) {
  const today = useBusinessDay()
  const [history, past] = useState(false)
  const data = useQuery(api.ops.queue, { organizationId, ...(history ? { history: true } : {}) })
  const [area, filterArea] = useState("")
  const [status, filterStatus] = useState("")
  const [person, filterPerson] = useState("")
  const [term, search] = useState("")
  const [selection, select] = useState<string>()
  // A notification can only expand a visible reimbursement from the active queue.
  const requested =
    claim && !history
      ? data?.rows.find((r) => r.kind === "reimbursement" && r._id === claim)
      : undefined
  const selected = selection ?? requested?._id ?? ""
  const target = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (requested?._id && selection === undefined) {
      target.current?.focus({ preventScroll: true })
      target.current?.scrollIntoView?.({ block: "center" })
    }
  }, [requested?._id, selection])
  const [due, setDue] = useState("")
  const [msg, notify] = useState("")
  if (!data) return <p role="status">Carregando pendências…</p>
  const rows = data.rows.filter(
    (r) =>
      (!area || r.area === area) &&
      (!person || r.assignee === person || (!r.assignee && r.author === person)) &&
      (!due || (r.dueDate && r.dueDate <= due)) &&
      (!status ||
        r.status === status ||
        (status === "review" && r.status === "open" && !pending(r)) ||
        (status === "approval" && r.status === "open" && pending(r))) &&
      (!term || r.title.toLowerCase().includes(term.toLowerCase())),
  )
  return (
    <div className="bc-stack">
      <PageHeader
        title="Pendências"
        description="Acompanhe decisões, prazos e divergências da empresa ativa."
        action={
          <Button
            variant="outline"
            onClick={() => {
              past(!history)
              filterStatus("")
              select("")
              notify("")
            }}
          >
            <History size={16} />
            {history ? "Voltar à fila" : "Histórico"}
          </Button>
        }
      />
      {!history && (
        <div className="ops-overview">
          {[
            {
              key: "approval",
              title: "Para aprovar",
              icon: ClipboardCheck,
              n: data.rows.filter((r) => r.status === "open" && pending(r)).length,
            },
            {
              key: "review",
              title: "Para conferir",
              icon: AlertTriangle,
              n: data.rows.filter((r) => r.status === "open" && !pending(r)).length,
            },
            {
              key: "approved",
              title: "Liberados",
              icon: Check,
              n: data.rows.filter((r) => r.status === "approved").length,
            },
            {
              key: "returned",
              title: "Devolvidos",
              icon: History,
              n: data.rows.filter((r) => r.status === "returned").length,
            },
          ].map((o) => (
            <button
              type="button"
              key={o.key}
              aria-pressed={status === o.key}
              onClick={() => filterStatus(status === o.key ? "" : o.key)}
            >
              <o.icon size={19} />
              <strong>{o.title}</strong>
              <b>{o.n}</b>
            </button>
          ))}
        </div>
      )}
      <div className="bc-panel">
        <div className="ops-filters">
          <label>
            <span>
              <Search size={14} /> Buscar
            </span>
            <Input
              type="search"
              value={term}
              placeholder="Nome ou SKU"
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <label>
            Área
            <select value={area} onChange={(e) => filterArea(e.target.value)}>
              <option value="">Todas</option>
              {Object.entries(areas).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Situação
            <select value={status} onChange={(e) => filterStatus(e.target.value)}>
              <option value="">Todas</option>
              {Object.entries(situations)
                .filter(([id]) => history === ["closed", "rejected"].includes(id))
                .map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              {!history && (
                <>
                  <option value="approval">Para aprovar</option>
                  <option value="review">Para conferir</option>
                </>
              )}
            </select>
          </label>
          {data.isManager && (
            <label>
              Responsável
              <select value={person} onChange={(e) => filterPerson(e.target.value)}>
                <option value="">Todos</option>
                {data.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Vence até
            <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
        </div>
        {claim && selection === undefined && !requested && !history && (
          <p role="status" className="bc-alert">
            Este reembolso não está na fila disponível. Confira o histórico ou a empresa ativa.
          </p>
        )}
        {msg && (
          <p role="status" className="bc-alert">
            {msg}
          </p>
        )}
        {data.truncated && (
          <p className="bc-subtle">Exibindo as pendências mais recentes de cada situação.</p>
        )}
        {!rows.length && (
          <div className="bc-empty">
            <Inbox size={26} />
            <strong>Nenhuma pendência nesta seleção</strong>
          </div>
        )}
        {rows.map((r, i) => (
          <section className="ops-line" key={r._id}>
            <button
              className="ops-toggle"
              ref={requested?._id === r._id ? target : undefined}
              type="button"
              aria-expanded={selected === r._id}
              onClick={() => select(selected === r._id ? "" : r._id)}
            >
              <div>
                <span className="bc-subtle">
                  {areas[r.area]} · {kinds[r.kind]} · {stamp.format(r._creationTime)}
                </span>
                <strong>{r.title}</strong>
              </div>
              <span>{r.amountCents !== undefined && formatReais(r.amountCents / 100)}</span>
              <span>{label(data, r.assignee ?? r.author)}</span>
              <span className={r.dueDate && r.dueDate <= today ? "bc-value-negative" : ""}>
                {r.dueDate ? brDate(r.dueDate) : "Sem prazo"}
              </span>
              <span
                className={
                  "bc-tag " + (r.status === "approved" || r.status === "closed" ? "good" : "")
                }
              >
                {situations[r.status]}
              </span>
              <ChevronDown size={16} />
            </button>
            {selected === r._id && (
              <TaskDetails
                key={r.version}
                item={r}
                data={data}
                organizationId={organizationId}
                done={(message) => {
                  notify(message)
                  select(rows[i + 1]?._id ?? "")
                }}
              />
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
export function OpsPreferences({ organizationId }: Props) {
  const prefs = useQuery(api.ops.preferences, { organizationId })
  const change = useMutation(api.ops.configure)
  const [msg, set] = useState("")
  const [busy, setBusy] = useState(false)
  if (!prefs) return <p role="status">Carregando avisos…</p>
  return (
    <Section title="Avisos da operação" icon={<BellRing size={16} />}>
      <form
        className="bc-stack sf-preferences"
        onChange={() => set("")}
        key={JSON.stringify(prefs)}
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          setBusy(true)
          set("")
          const form = new FormData(e.currentTarget)
          try {
            await change({
              organizationId,
              reviewAdjustments: form.has("review"),
              alertDays: form.getAll("days").map(Number),
            })
            set("Preferências salvas.")
          } catch {
            set("Confira seu acesso e tente novamente.")
          } finally {
            setBusy(false)
          }
        }}
      >
        <fieldset disabled={busy}>
          <legend>Vencimento de contas</legend>
          <p className="bc-subtle">
            Escolha com quantos dias de antecedência o painel deve avisar.
          </p>
          <div className="sf-days">
            {[7, 6, 5, 4, 3, 2, 1].map((n) => (
              <label key={n}>
                <input
                  name="days"
                  type="checkbox"
                  className="sr-only"
                  defaultChecked={prefs.alertDays.includes(n)}
                  value={n}
                />
                <span>
                  <Check size={15} aria-hidden />
                  {n} {n === 1 ? "dia" : "dias"}
                </span>
              </label>
            ))}
          </div>
          <p className="bc-subtle">Contas vencidas e de hoje sempre aparecem.</p>
        </fieldset>
        <label className="sf-review">
          <span>
            <strong>Conferir ajustes de estoque</strong>
            <span className="bc-subtle">Após a contagem, enviar os ajustes para Pendências.</span>
          </span>
          <input
            type="checkbox"
            name="review"
            role="switch"
            defaultChecked={prefs.reviewAdjustments}
            disabled={busy}
          />
        </label>
        <div className="sf-actions sf-save">
          <Button type="submit" disabled={busy}>
            {busy ? "Salvando…" : "Salvar avisos"}
          </Button>
          {msg && <span role="status">{msg}</span>}
        </div>
      </form>
    </Section>
  )
}
