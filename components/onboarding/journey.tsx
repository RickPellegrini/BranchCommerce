"use client"

import { useId, useRef, useState, useSyncExternalStore, type FormEvent } from "react"
import Link from "next/link"
import { useMutation, useQuery } from "convex/react"
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Clock3,
  Monitor,
  Check,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  Download,
  GraduationCap,
  ListChecks,
  LockKeyhole,
  Mail,
  MessageCircle,
  SkipForward,
  Store,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button, Input } from "@/components/workspace/primitives"
import { routes } from "@/lib/tenant/navigation"
import {
  dateLabel,
  dateSuggestions,
  dateWindow,
  journeySteps,
  lessons,
  materialLink,
  mentorContact,
  type JourneyPlan,
  type Step,
} from "./journey-steps"
import "./journey.css"

type Props = {
  organizationId: Id<"organizations">
  placement: "home" | "hunter" | "subscription" | "settings"
}
type Profile = { experience: string; goal: string; budget: string }
export type JourneyData = Profile & {
  plan: JourneyPlan
  name: string
  requestedDate: string
  startsAt: number | null
  until: number | null
  active: boolean
  done: string[]
  skipped: string[]
  collapsed: boolean
  materialUrl: string | null
  whatsapp: string | null
}
export type JourneyChange = {
  step?: string
  action?: "done" | "skip" | "undo"
  collapsed?: boolean
  profile?: Profile
  requestedDate?: string
}
type Save = (change: JourneyChange) => Promise<void>
const planLabel = { hunter: "Branch Hunter", gestao: "Branch Gestão", mentoria: "Seller Growth" }

export function Journey({ organizationId, placement }: Props) {
  const data = useQuery(api.onboarding.mine, { organizationId })
  const update = useMutation(api.onboarding.update)
  if (
    !data ||
    (placement === "subscription" && data.plan !== "mentoria") ||
    (!data.active && data.plan !== "mentoria")
  )
    return null
  return (
    <JourneyPanel
      onChange={async (change) => {
        await update({ organizationId, ...change })
      }}
      key={organizationId + ":" + data.plan}
      organizationId={organizationId}
      data={data}
      placement={placement}
    />
  )
}

type ViewProps = {
  at?: number
  data: JourneyData
  placement: Props["placement"]
  onChange: (change: JourneyChange) => Promise<void>
} & (
  | { organizationId: Props["organizationId"]; practice?: never }
  | { organizationId?: never; practice: (id: string) => void }
)
const phoneQuery = "(max-width: 767px), (pointer: coarse) and (max-width: 1024px)"
function subscribeDevice(notify: () => void) {
  const mq = window.matchMedia?.(phoneQuery)
  mq?.addEventListener?.("change", notify)
  return () => mq?.removeEventListener?.("change", notify)
}
const mobileSnapshot = () => window.matchMedia?.(phoneQuery).matches ?? false
const serverSnapshot = () => false

export function JourneyPanel({
  organizationId,
  placement,
  data,
  onChange,
  practice,
  at,
}: ViewProps) {
  const [selected, select] = useState<string | null>(null)
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [listOpen, setListOpen] = useState(false)
  const listId = useId()
  const detailTitle = useRef<HTMLHeadingElement>(null)
  // Keep unfinished work in this company/plan's component only, never in persistent browser storage.
  const [draft, setDraft] = useState<Profile | null>(null)
  const [preferred, setPreferred] = useState<string | null>(null)
  const mobile = useSyncExternalStore(subscribeDevice, mobileSnapshot, serverSnapshot)
  const catalog = journeySteps[data.plan]
  const steps =
    mobile && data.plan === "hunter" ? [catalog[1], catalog[0], ...catalog.slice(2)] : catalog
  const mentorship = data.plan === "mentoria"
  const done = (s: Step) => (s.id === "meeting" ? !!data.startsAt : data.done.includes(s.id))
  const skipped = (s: Step) => s.optional && data.skipped.includes(s.id) && !done(s)
  const finished = (s: Step) => done(s) || skipped(s)
  const locked = (s: Step) => !!s.needsStart && !data.active
  const count = steps.filter(finished).length
  const complete = count === steps.length
  const percent = Math.round((100 * count) / steps.length)
  const pending = steps.find(
    (s) => !finished(s) && !locked(s) && !(s.id === "meeting" && data.requestedDate),
  )
  const current =
    steps.find((s) => s.id === selected && !locked(s)) ??
    pending ??
    (mentorship
      ? steps.find((s) => s.id === "meeting" && !data.startsAt) ||
        steps.find((s) => s.id === "program")
      : null) ??
    steps[0]
  const extensionOnPhone = mobile && current.id === "extension"
  const showingConnect = current.id === "connect"
  const booking = current.id === "meeting" && !data.startsAt
  const title = booking
    ? "Vamos marcar a primeira aula?"
    : extensionOnPhone
      ? "Continue no computador"
      : current.title
  const summary = complete ? "Tudo pronto" : count + " de " + steps.length + " etapas"
  const expanded = !data.collapsed && (!complete || review)
  function navigate(step: string) {
    setError("")
    setListOpen(false)
    select(step)
    detailTitle.current?.focus()
  }
  async function save(change: JourneyChange) {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await onChange(change)
      if (change.collapsed !== undefined) setReview(complete && !change.collapsed)
      if (change.profile) setDraft(null)
      if (change.requestedDate) setPreferred(null)
      if (change.collapsed === undefined) {
        select(null)
        setListOpen(false)
      }
    } catch {
      setError("Não foi possível salvar. Confira as informações e tente novamente.")
    } finally {
      setBusy(false)
    }
  }
  if (complete && !review && !mentorship && placement === "home") return null
  const contact = mentorContact(data.whatsapp)
  const material = data.active ? materialLink(data.materialUrl) : null
  const requested = data.requestedDate?.split("-").reverse().join("/")
  return (
    <section className="bc-journey" aria-label="Primeiros passos" aria-busy={busy}>
      <div className="journey-head">
        <div className="journey-title">
          <span className="journey-icon">
            {mentorship ? <GraduationCap size={21} /> : <ListChecks size={20} />}
          </span>
          <div>
            <span className="journey-kicker">{planLabel[data.plan]}</span>
            <h2>{mentorship ? "Sua mentoria" : "Primeiros passos"}</h2>
          </div>
        </div>
        <div className="journey-progress">
          <div>
            <span>{summary}</span>
            <strong>{percent}%</strong>
          </div>
          <progress aria-label="Progresso da empresa" value={count} max={steps.length} />
        </div>
        <button
          type="button"
          className="journey-toggle"
          aria-expanded={expanded}
          onClick={() => void save({ collapsed: expanded })}
          disabled={busy}
        >
          {expanded ? (
            <>
              Recolher <ChevronUp size={16} />
            </>
          ) : (
            <>
              {complete ? "Rever guia" : "Continuar"} <ChevronDown size={16} />
            </>
          )}
        </button>
      </div>
      {error && (
        <p role="alert" className="journey-error">
          {error}
        </p>
      )}
      {expanded && (
        <>
          {mentorship && (!booking || requested) && (
            <div className="journey-booking" role="status">
              <CalendarDays size={17} />
              {data.startsAt ? (
                <span>
                  {data.active ? "Mentoria em andamento" : "Início confirmado"} ·{" "}
                  <strong>{dateLabel(data.startsAt)}</strong>
                  {data.until && (
                    <>
                      {" "}
                      · Até <strong>{dateLabel(data.until)}</strong>
                    </>
                  )}
                </span>
              ) : (
                <>
                  <span>
                    {requested ? (
                      <>
                        <strong>{requested}</strong> · Aguardando confirmação da equipe
                      </>
                    ) : (
                      "Sua mentoria começa na data combinada com a equipe."
                    )}
                  </span>
                  {current.id !== "meeting" && (
                    <button type="button" disabled={busy} onClick={() => navigate("meeting")}>
                      {requested ? "Alterar solicitação" : "Sugerir data"}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          <div className="journey-body">
            <div className="journey-detail" data-pane={booking ? "booking" : current.id}>
              <div className="journey-kicker">
                {done(current) ? (
                  <>
                    <CircleCheck size={15} /> Concluída
                  </>
                ) : skipped(current) ? (
                  "Pulada"
                ) : current.optional ? (
                  "Opcional"
                ) : (
                  "Etapa " + (steps.indexOf(current) + 1)
                )}
              </div>
              <h3 tabIndex={-1} ref={detailTitle} aria-live="polite">
                {title}
              </h3>
              {showingConnect && done(current) ? (
                <p>Conta conectada à Branch.</p>
              ) : extensionOnPhone ? (
                <>
                  <p>
                    Entre na Branch com a mesma conta pelo Chrome no computador e abra o Hunter para
                    instalar a extensão.
                  </p>
                  <details className="journey-guide">
                    <summary>
                      <Monitor size={16} /> Como instalar no computador
                    </summary>
                    <p>{current.detail}</p>
                  </details>
                </>
              ) : (
                (current.id !== "meeting" || booking) && <p>{current.detail}</p>
              )}
              {showingConnect && data.plan === "hunter" && mobile && !done(current) && (
                <p className="journey-tip">
                  <Monitor size={17} /> Conecte a loja pelo celular. A instalação do Hunter é pelo
                  Chrome no computador.
                </p>
              )}
              {current.id === "profile" && (
                <ProfileForm data={draft ?? data} setDraft={setDraft} busy={busy} save={save} />
              )}
              {current.id === "meeting" &&
                (data.startsAt ? (
                  <p>
                    A equipe confirmou a data de início. Use o contato da mentoria para combinar o
                    horário.
                  </p>
                ) : (
                  <MeetingForm
                    at={at}
                    key={data.requestedDate}
                    data={data}
                    preferred={preferred}
                    onSelect={setPreferred}
                    busy={busy}
                    save={save}
                  />
                ))}
              {current.id === "program" && <Program />}
              {current.id === "materials" && (
                <>
                  <details className="journey-guide">
                    <summary>Guia para a primeira aula</summary>
                    <ul>
                      <li>
                        Separe seus objetivos, o orçamento inicial e dois produtos que gostaria de
                        pesquisar.
                      </li>
                      <li>Anote preço de compra, frete até você e preço de venda de cada opção.</li>
                      <li>
                        Se já tiver conta de vendedor, deixe o acesso pronto. Não compartilhe senhas
                        ou certificados.
                      </li>
                    </ul>
                  </details>
                  {!material && (
                    <p>Peça a planilha de fornecedores diretamente à equipe no contato abaixo.</p>
                  )}
                </>
              )}
              <div className="journey-actions">
                {practice ? (
                  <>
                    {current.link && (
                      <Button size="sm" onClick={() => practice(current.id)}>
                        {extensionOnPhone ? "Simular instalação" : current.link.label}
                      </Button>
                    )}
                    {current.id === "connect" && !done(current) && (
                      <Button size="sm" onClick={() => practice("connect")}>
                        Conectar Mercado Livre
                      </Button>
                    )}
                    {current.id === "tour" && (
                      <Button size="sm" onClick={() => practice("tour")}>
                        Iniciar tour
                      </Button>
                    )}
                    {current.id === "materials" && (
                      <Button size="sm" onClick={() => practice("materials")}>
                        Abrir materiais de exemplo
                      </Button>
                    )}
                    {mentorship && ["contact", "materials", "meeting"].includes(current.id) && (
                      <Button
                        size="sm"
                        variant={
                          current.id === "contact" || (current.id === "meeting" && data.startsAt)
                            ? "default"
                            : "outline"
                        }
                        onClick={() => practice("contact")}
                      >
                        Simular WhatsApp
                      </Button>
                    )}
                  </>
                ) : (
                  <>
                    {" "}
                    {current.link &&
                      !extensionOnPhone &&
                      (current.link.external ? (
                        <Button asChild size="sm">
                          <a href={current.link.href} target="_blank" rel="noopener noreferrer">
                            {current.id === "extension" ? (
                              <Download size={15} />
                            ) : (
                              <ArrowUpRight size={15} />
                            )}
                            {current.link.label}
                          </a>
                        </Button>
                      ) : (
                        <Button asChild size="sm">
                          <Link href={current.link.href}>
                            {current.link.label}
                            <ArrowRight size={15} />
                          </Link>
                        </Button>
                      ))}
                    {current.id === "connect" && !done(current) && (
                      <Button asChild size="sm">
                        <a
                          href={
                            "/api/ml/connect?organizationId=" + encodeURIComponent(organizationId)
                          }
                        >
                          <Store size={15} />
                          Conectar Mercado Livre
                        </a>
                      </Button>
                    )}
                    {current.id === "tour" &&
                      (placement === "home" ? (
                        <Button
                          size="sm"
                          type="button"
                          onClick={() => window.dispatchEvent(new CustomEvent("branch:start-tour"))}
                        >
                          Iniciar tour
                        </Button>
                      ) : (
                        <Button size="sm" asChild>
                          <Link href={routes.home + "?tour=1"}>Iniciar tour</Link>
                        </Button>
                      ))}
                    {current.id === "materials" && material && (
                      <Button size="sm" asChild>
                        <a href={material} target="_blank" rel="noreferrer">
                          Abrir materiais <ArrowUpRight size={15} />
                        </a>
                      </Button>
                    )}
                    {mentorship && ["contact", "materials", "meeting"].includes(current.id) && (
                      <Button
                        asChild
                        size="sm"
                        variant={
                          current.id === "contact" ||
                          (current.id === "meeting" && data.startsAt) ||
                          (current.id === "materials" && !material)
                            ? "default"
                            : "outline"
                        }
                      >
                        <a href={contact} target="_blank" rel="noreferrer">
                          {contact.startsWith("mailto:") ? (
                            <>
                              <Mail size={15} />
                              Enviar e-mail
                            </>
                          ) : (
                            <>
                              <MessageCircle size={15} />
                              Abrir WhatsApp
                            </>
                          )}
                        </a>
                      </Button>
                    )}
                  </>
                )}
                {!["profile", "meeting", "connect"].includes(current.id) && !done(current) && (
                  <Button
                    size="sm"
                    variant="outline"
                    type="button"
                    disabled={busy}
                    onClick={() => void save({ step: current.id, action: "done" })}
                  >
                    <Check size={15} />
                    {extensionOnPhone ? "Já instalei a extensão" : "Marcar como concluída"}
                  </Button>
                )}
                {current.optional && !finished(current) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void save({ step: current.id, action: "skip" })}
                  >
                    Pular etapa
                  </Button>
                )}
                {skipped(current) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void save({ step: current.id, action: "undo" })}
                  >
                    Retomar etapa
                  </Button>
                )}
              </div>
            </div>
            <button
              type="button"
              className="journey-more"
              aria-expanded={listOpen}
              aria-controls={listId}
              onClick={() => setListOpen(!listOpen)}
            >
              <ListChecks size={17} />
              {listOpen ? "Ocultar etapas" : "Ver todas as etapas"} ({steps.length})
              {draft && current.id !== "profile" && <small>Rascunho</small>}
              {listOpen ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
            </button>
            <div
              id={listId}
              className="journey-tasks"
              role="group"
              aria-label="Etapas"
              hidden={!listOpen}
            >
              {steps.map((step, index) => {
                const active = step.id === current.id
                const state = done(step)
                  ? "done"
                  : skipped(step)
                    ? "skipped"
                    : locked(step)
                      ? "locked"
                      : "todo"
                const Icon =
                  state === "done"
                    ? Check
                    : state === "skipped"
                      ? SkipForward
                      : locked(step)
                        ? LockKeyhole
                        : null
                return (
                  <button
                    type="button"
                    key={step.id}
                    data-state={state}
                    aria-pressed={active}
                    disabled={busy || locked(step)}
                    onClick={() => navigate(step.id)}
                  >
                    <span aria-hidden>{Icon ? <Icon size={13} /> : index + 1}</span>
                    <span>
                      {step.title}
                      {step.id === "profile" && draft ? <small>Rascunho</small> : null}
                      {state === "done" ? (
                        <span className="sr-only"> · Concluída</span>
                      ) : state === "skipped" ? (
                        <small>Pulada</small>
                      ) : locked(step) ? (
                        <small>Após o início</small>
                      ) : step.id === "meeting" && requested ? (
                        <small>Solicitada</small>
                      ) : null}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
function ProfileForm({
  data,
  setDraft,
  busy,
  save,
}: {
  data: Profile
  setDraft: (profile: Profile) => void
  busy: boolean
  save: Save
}) {
  function updateProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!data.goal.trim()) {
      event.currentTarget.querySelector("textarea")?.focus()
      return
    }
    void save({
      profile: {
        experience: data.experience.trim(),
        goal: data.goal.trim(),
        budget: data.budget.trim(),
      },
    })
  }
  function edit(fields: Partial<Profile>) {
    setDraft({ experience: data.experience, goal: data.goal, budget: data.budget, ...fields })
  }
  return (
    <form className="journey-form" onSubmit={updateProfile}>
      <label>
        Experiência com o Mercado Livre
        <Input
          name="experience"
          maxLength={100}
          required
          pattern=".*\S.*"
          value={data.experience}
          onChange={(e) => edit({ experience: e.target.value })}
          disabled={busy}
          placeholder="Ex. Ainda não vendi"
        />
      </label>
      <label>
        O que você gostaria de alcançar?
        <textarea
          name="goal"
          required
          maxLength={500}
          value={data.goal}
          onChange={(e) => {
            e.target.setCustomValidity(e.target.value.trim() ? "" : "Informe seu objetivo.")
            edit({ goal: e.target.value })
          }}
          disabled={busy}
          placeholder="Ex. Publicar minha primeira oferta"
        />
      </label>
      <label>
        Capital inicial (opcional)
        <Input
          name="budget"
          maxLength={80}
          value={data.budget}
          onChange={(e) => edit({ budget: e.target.value })}
          disabled={busy}
          placeholder="Ex. R$ 1.000 para produtos"
        />
      </label>
      <Button size="sm" disabled={busy}>
        {busy ? "Salvando…" : "Salvar respostas"}
      </Button>
      <small>Você pode trocar de etapa nesta página. Salve antes de sair.</small>
    </form>
  )
}
function MeetingForm({
  data,
  busy,
  save,
  at,
  preferred,
  onSelect,
}: {
  at?: number
  data: JourneyData
  busy: boolean
  save: Save
  preferred: string | null
  onSelect: (date: string) => void
}) {
  const [range] = useState(() => dateWindow(at ?? Date.now()))
  const [anchor, setAnchor] = useState(preferred || data.requestedDate)
  const days = dateSuggestions(range, anchor)
  const value =
    preferred ??
    (data.requestedDate >= range.min && data.requestedDate <= range.max
      ? data.requestedDate
      : range.min)
  return (
    <form
      className="journey-form journey-schedule"
      onSubmit={(e) => {
        e.preventDefault()
        if (value === data.requestedDate || value < range.min || value > range.max) return
        void save({ requestedDate: value })
      }}
    >
      <div className="journey-picker">
        <strong>Dia de preferência</strong>
        <label>
          Outra data
          <Input
            type="date"
            name="date"
            aria-label="Data de preferência"
            required
            {...range}
            disabled={busy}
            value={value}
            onChange={(event) => {
              onSelect(event.target.value)
              setAnchor(event.target.value)
            }}
          />
        </label>
      </div>
      <div className="journey-dates" role="group" aria-label="Sugestões de datas">
        {days.map((day) => (
          <button
            key={day.value}
            type="button"
            aria-label={day.label}
            aria-pressed={day.value === value}
            disabled={busy}
            onClick={() => onSelect(day.value)}
          >
            <span>{day.weekday}</span>
            <strong>{day.day}</strong>
            <span>{day.month}</span>
          </button>
        ))}
      </div>
      <Button size="sm" disabled={busy || value === data.requestedDate || !value}>
        <CalendarDays size={16} />
        {busy ? "Salvando…" : data.requestedDate ? "Atualizar solicitação" : "Solicitar data"}
      </Button>
      <p className="journey-tip">
        <Clock3 size={16} /> Os 3 meses de Hunter, Gestão e materiais começam na data de início
        confirmada pela equipe.
      </p>
    </form>
  )
}
function Program() {
  return (
    <ol className="journey-lessons">
      {lessons.map(([title, description], index) => (
        <li key={title}>
          <details>
            <summary>
              <small>
                Mês {Math.floor(index / 2) + 1} · Aula {index + 1}
              </small>
              {title}
            </summary>
            <p>{description}</p>
          </details>
        </li>
      ))}
    </ol>
  )
}
