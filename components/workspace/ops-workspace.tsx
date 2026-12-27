"use client"

import { useState, type FormEvent } from "react"
import { useQuery, useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import Link from "next/link"
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  BellRing,
  Check,
  ChevronDown,
  ClipboardCheck,
  FileText,
  History,
  Inbox,
  PackageSearch,
  Search,
  X,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { brDate } from "@/lib/finance/payment-calendar"
import { fileKinds, type FileKind } from "@/lib/administrativo/ops-files"
import { Button, Input, Section, PageHeader } from "./primitives"
import { OpsFileLink, uploadOpsFile } from "./ops-files"
import { formatReais, useBusinessDay } from "./payable-notice"
import { useFullRead } from "./use-full-read"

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
function attention(data: Queue) {
  return data.rows.filter((r) =>
    data.isManager
      ? r.status === "open"
      : r.status === "approved" ||
        r.status === "returned" ||
        r.kind === "discrepancy" ||
        r.kind === "followup",
  ).length
}
export function OpsBell({ organizationId }: Props) {
  const data = useQuery(api.ops.queue, { organizationId })
  const count = data ? attention(data) : 0
  return (
    <Link
      href="/pendencias"
      className="ops-bell"
      aria-label={count + " pendências para revisar"}
      title="Pendências"
    >
      <Bell size={18} />
      {count > 0 && <span>{count > 99 ? "99+" : count}</span>}
    </Link>
  )
}

export function OpsOverview({ organizationId }: Props) {
  const data = useQuery(api.ops.queue, { organizationId })
  const { data: alerts, failed } = useFullRead("alerts", organizationId)
  if (!data) return null
  const count = attention(data)
  const a = alerts?.[0]
  return (
    <div className="ops-overview">
      <Link href="/pendencias">
        <ClipboardCheck size={21} />
        <div>
          <strong>
            {count === 0
              ? "Fila em dia"
              : count === 1
                ? "1 pendência para revisar"
                : count + " pendências para revisar"}
          </strong>
          <p>{data.rows.find((r) => r.status === "open")?.title ?? "Abrir fila e histórico"}</p>
        </div>
        <ArrowRight size={17} />
      </Link>
      {failed && (
        <Link href="/reposicao">
          <AlertTriangle size={21} />
          <div>
            <strong>Reposição</strong>
            <p role="status">Sugestões indisponíveis no momento.</p>
          </div>
        </Link>
      )}
      {a && alerts && (
        <Link href="/reposicao">
          <PackageSearch size={21} />
          <div>
            <strong>{a.kind === "purchase" ? "Reposição sugerida" : "Enviar ao Full"}</strong>
            <p>
              {a.sku} · {a.quantity} un.{" "}
              {alerts.length > 1 ? " · Ver mais " + (alerts.length - 1) : ""}
            </p>
          </div>
          <ArrowRight size={17} />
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
  const options = pending(item) ? ["approve", "return", "reject"] : ["resolve", "request", "assign"]
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    if (!choice || busy) return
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
          ...(choice === "assign"
            ? { assignee: String(form.get("person")), dueDate: String(form.get("dueDate")) }
            : {}),
        })
      }
      done(
        choice === "approve"
          ? "Aprovação registrada. A execução continua no módulo de origem."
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
              item.kind === "reimbursement"
                ? "/reembolsos"
                : item.kind === "followup" &&
                    item.area === "finance" &&
                    item.title.startsWith("Conferir compra")
                  ? "/compras"
                  : links[item.area]
            }
          >
            Abrir origem <ArrowRight size={14} />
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
                {busy ? "Salvando…" : "Confirmar e avançar"}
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
  const today = useBusinessDay()
  const [history, past] = useState(false)
  const data = useQuery(api.ops.queue, { organizationId, ...(history ? { history: true } : {}) })
  const [area, filterArea] = useState("")
  const [status, filterStatus] = useState("")
  const [person, filterPerson] = useState("")
  const [term, search] = useState("")
  const [selected, select] = useState("")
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
  if (!prefs) return null
  return (
    <Section title="Avisos da operação" icon={<BellRing size={16} />}>
      <form
        className="ops-copy"
        key={JSON.stringify(prefs)}
        onSubmit={async (e) => {
          e.preventDefault()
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
          }
        }}
      >
        <label>
          <input type="checkbox" name="review" defaultChecked={prefs.reviewAdjustments} /> Enviar
          ajustes de estoque para conferência após a contagem
        </label>
        <fieldset>
          <legend>Avisar antes do vencimento</legend>
          <div className="bc-row">
            {[7, 6, 5, 4, 3, 2, 1].map((n) => (
              <label key={n}>
                <input
                  name="days"
                  type="checkbox"
                  defaultChecked={prefs.alertDays.includes(n)}
                  value={n}
                />{" "}
                {n} {n === 1 ? "dia" : "dias"}
              </label>
            ))}
          </div>
          <p className="bc-subtle">Contas vencidas e de hoje sempre aparecem.</p>
        </fieldset>
        <div className="bc-row">
          <Button size="sm">Salvar avisos</Button>
          <span role="status">{msg}</span>
        </div>
      </form>
    </Section>
  )
}
export function OpsArchive({ organizationId }: Props) {
  const [kind, setKind] = useState<FileKind>("invoice")
  const [term, search] = useState("")
  const [stack, push] = useState<string[]>([])
  const result = useQuery(api.ops.archive, {
    organizationId,
    kind,
    paginationOpts: { numItems: 60, cursor: stack.at(-1) ?? null },
  })
  const rows = result?.page
  return (
    <div className="bc-stack">
      <PageHeader
        title="Arquivo da operação"
        description="Documentos vinculados às compras, recebimentos, pagamentos e conferências."
      />
      <Section title="Documentos" icon={<FileText size={18} />}>
        <div className="ops-filters">
          <label>
            Pasta
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as FileKind)
                push([])
                search("")
              }}
            >
              {Object.entries(fileKinds).map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Buscar nesta página
            <Input
              value={term}
              onChange={(e) => search(e.target.value)}
              placeholder="Nome do arquivo"
            />
          </label>
        </div>
        {!rows ? (
          <p>Buscando arquivos…</p>
        ) : rows.length === 0 ? (
          <p>Nenhum documento nesta pasta.</p>
        ) : (
          rows
            .filter((f) => f.name.toLowerCase().includes(term.toLowerCase()))
            .map((f) => (
              <div key={f.id} className="ops-file">
                <FileText size={17} />
                <OpsFileLink organizationId={organizationId} id={f.id}>
                  {f.name}
                </OpsFileLink>
                <span>
                  {Math.ceil(f.size / 1024)} KB · {stamp.format(f.at)}
                </span>
              </div>
            ))
        )}
        <div className="bc-row">
          <Button
            variant="outline"
            size="sm"
            disabled={!stack.length}
            onClick={() => push(stack.slice(0, -1))}
          >
            Anterior
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!result || result.isDone}
            onClick={() => {
              const last = result?.continueCursor
              if (last) push([...stack, last])
            }}
          >
            Próxima
          </Button>
        </div>
      </Section>
    </div>
  )
}
