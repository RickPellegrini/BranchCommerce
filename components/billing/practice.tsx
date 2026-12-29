"use client"

import Link from "next/link"
import { useQuery } from "convex/react"
import { useState, useContext, useRef } from "react"
import {
  ArrowLeft,
  ArrowRight,
  BadgeDollarSign,
  Settings,
  Download,
  ChevronDown,
  FlaskConical,
  Mail,
  Play,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import { isTeamMail, mailCopy, type MailKind } from "@/convex/onboardingMailCopy"
import { PracticeSignup } from "@/components/workspace/workspace-settings"
import { AccessProgress } from "@/components/onboarding/access-progress"
import { JourneyPanel } from "@/components/onboarding/journey"
import { sidebarExplanation } from "@/components/onboarding/sidebar-guide"
import { sidebarItems, moduleId } from "@/components/workspace/sidebar-items"
import { Button } from "@/components/workspace/primitives"
import { day, money, planNames, type Plan } from "./shared"
import { SubscriptionPanel } from "./subscription"
import { initialPractice, paidPractice, practiceStep, type PracticeState } from "./practice-model"
import { PracticeMemory } from "./practice-memory"
import "./practice.css"

export function PracticeGate() {
  const allowed = useQuery(api.platformOrganizations.canPractice, {})
  if (allowed === undefined) return <p role="status">Verificando a conta da plataforma…</p>
  if (!allowed) return <p role="alert">Simulador restrito ao titular da plataforma.</p>
  return <Practice />
}

const options = { hunter: "Hunter", gestao: "Gestão", mentoria: "Mentoria" } as const
const plans = Object.keys(options) as Plan[]

export function Practice() {
  const [baseTime] = useState(() => Date.now())
  const local = useState(() => initialPractice("hunter", baseTime))
  const [s, setState] = useContext(PracticeMemory) ?? local
  const [expanded, setExpanded] = useState(false)
  const [discard, setDiscard] = useState<Plan | null>(null)
  const content = useRef<HTMLDivElement>(null)
  const reveal = (selector?: string) =>
    window.requestAnimationFrame?.(() => {
      const target = selector
        ? content.current?.querySelector<HTMLElement>(selector)
        : content.current
      if (!target) return
      // Avoid moving an already visible customer screen behind the toolbar.
      if (!selector && target.getBoundingClientRect().top >= 0) return
      target.scrollIntoView?.({ block: selector ? "nearest" : "start" })
    })
  const [coupon, setCoupon] = useState("")
  const [preview, setPreview] = useState("")
  const [run, setRun] = useState(0)
  const b = s.billing
  const plan = b.selected ?? "hunter"
  const pending = b.status === "pending" || b.status === "review"
  const started = s.screen !== "signup"
  const waitingForTeam = b.status === "scheduled" && !b.startsAt && s.journey.requestedDate
  type Action = Parameters<typeof practiceStep>[1]
  function send(action: Action) {
    setState((previous) => practiceStep(previous, action))
    setDiscard(null)
    setExpanded(false)
    if (action.type !== "update") {
      setPreview("")
      reveal()
    } else if (action.change.requestedDate) {
      reveal(".pc-next")
    }
  }
  function restart(key: Plan, paid = false) {
    setRun((n) => n + 1)
    setState(paid ? paidPractice(key, baseTime) : initialPractice(key, baseTime))
    setPreview("")
    setCoupon("")
    setDiscard(null)
    setExpanded(false)
    if (paid) reveal()
  }
  function selectPlan(key: Plan) {
    if (started) {
      setDiscard(key === plan ? null : key)
      setExpanded(false)
      return
    }
    // Keep the form mounted so switching the highlighted plan preserves typed drafts.
    setState((previous) => ({ ...previous, billing: { ...previous.billing, selected: key } }))
  }
  function simulate(id: string) {
    if (id === "connect") {
      send({ type: "update", change: { step: "connect", action: "done" } })
    }
    setPreview(id)
    setExpanded(false)
    setDiscard(null)
    reveal(".pc-result")
  }
  const access = b.gestao
    ? "Hunter + Gestão"
    : b.hunter
      ? "Hunter"
      : b.status === "scheduled"
        ? "Aguardando início"
        : "Sem acesso"
  const panel = (
    <JourneyPanel
      key={plan + run}
      data={s.journey}
      at={s.now}
      placement="settings"
      practice={simulate}
      onChange={async (change) => {
        setPreview("")
        send({ type: "update", change })
      }}
    />
  )
  type Command = Exclude<Action, { type: "update" | "order" | "created" }>["type"]
  const controls = (items: [Command, string][]) => (
    <div className="bc-row">
      {items.map(([type, label], i) => (
        <Button
          key={type}
          size="sm"
          variant={i === 0 ? "default" : "outline"}
          onClick={() => send({ type })}
        >
          {label}
        </Button>
      ))}
    </div>
  )
  return (
    <div className="bc-onboarding bc-practice">
      <header className="pc-toolbar">
        <div className="pc-frame">
          <div className="pc-title">
            <h1 className="pc-badge">
              <FlaskConical size={17} />
              Simulação interna
            </h1>
            <p>Sem cobranças ou envios</p>
          </div>
          <div className="pc-tabs" role="group" aria-label="Plano da simulação">
            {plans.map((key) => (
              <button key={key} aria-pressed={key === plan} onClick={() => selectPlan(key)}>
                {options[key]}
              </button>
            ))}
          </div>
          <div className="pc-tools">
            {!started ? (
              <>
                <Button variant="outline" size="sm" onClick={() => restart(plan)}>
                  <RotateCcw size={15} />
                  Reiniciar
                </Button>
                <Button size="sm" onClick={() => restart(plan, true)}>
                  <Play size={15} />
                  Entrar como pago
                </Button>
              </>
            ) : (
              <>
                <p role="status">Acesso simulado · {access}</p>
                <Button
                  variant="outline"
                  size="sm"
                  aria-expanded={expanded}
                  aria-controls="pc-secondary"
                  onClick={() => {
                    setDiscard(null)
                    setExpanded((previous) => !previous)
                  }}
                >
                  <SlidersHorizontal size={14} />
                  Controles do teste
                  <ChevronDown size={14} />
                </Button>
              </>
            )}
          </div>
          <Link href="/admin/assinaturas" prefetch={false}>
            <ArrowLeft size={15} />
            Sair do simulador
          </Link>
        </div>
      </header>
      <div className="bc-content pc-frame" ref={content}>
        {!started ? (
          <PracticeSignup
            key={run}
            selected={plan}
            initialName={s.company.name}
            onCreated={(company) => send({ type: "created", company })}
          />
        ) : (
          <div className="bc-stack" key={run}>
            {discard && (
              <section className="pc-line pc-console" aria-label="Confirmar reinício">
                <p role="alert">Recomeçar com {options[discard]} apaga o progresso deste teste.</p>
                <div className="bc-row">
                  <Button size="sm" onClick={() => setDiscard(null)}>
                    Manter teste
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => restart(discard)}>
                    Descartar e recomeçar
                  </Button>
                </div>
              </section>
            )}
            <section
              id="pc-secondary"
              hidden={!expanded}
              className="pc-console"
              aria-label="Controles da simulação"
            >
              <div className="pc-line">
                <strong>
                  {s.company.name} · {planNames[plan]}
                </strong>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setDiscard(plan)
                    setExpanded(false)
                  }}
                >
                  <RotateCcw size={15} />
                  Reiniciar
                </Button>
              </div>
              <p>Use dados fictícios. Recarregar a página apaga o teste.</p>
              {b.hunter && (
                <div className="pc-conditions">
                  {b.renewing &&
                    controls([
                      ["renew", "Simular renovação"],
                      ["late", "Simular atraso"],
                    ])}
                  {controls([
                    ["expire", "Avançar até o fim"],
                    ["refund", "Simular estorno"],
                  ])}
                </div>
              )}
              <MailPreview state={s} />
            </section>
            {(pending ||
              b.status === "late" ||
              waitingForTeam ||
              (b.status === "scheduled" && b.startsAt != null)) && (
              <section className="pc-line pc-next" aria-label="Próxima ação da simulação">
                {pending ? (
                  <>
                    <p>
                      Compra de <strong>{money(b.amountCents ?? 0)}</strong> · Simule a resposta do
                      Mercado Pago
                    </p>
                    {controls([
                      ["approve", "Aprovar pagamento"],
                      ["reject", "Recusar pagamento"],
                      ...(b.status === "pending"
                        ? [["review", "Colocar em análise"] as ["review", string]]
                        : []),
                    ])}
                  </>
                ) : b.status === "late" ? (
                  controls([["approve", "Simular regularização"]])
                ) : waitingForTeam ? (
                  <>
                    <p>
                      Data solicitada · {s.journey.requestedDate.split("-").reverse().join("/")}
                    </p>
                    {controls([["schedule", "Confirmar data como equipe"]])}
                  </>
                ) : (
                  <>
                    <p>Início simulado em {b.startsAt && day(b.startsAt)}</p>
                    {controls([["begin", "Avançar até a primeira aula"]])}
                  </>
                )}
              </section>
            )}
            {preview && (
              <StepPreview
                id={preview}
                plan={plan}
                close={() => setPreview("")}
                complete={() => {
                  send({ type: "update", change: { step: preview, action: "done" } })
                  setPreview("")
                }}
              />
            )}
            {s.screen === "journey" ? (
              <>
                <AccessProgress stage="start" />
                <div className="pc-line pc-heading">
                  <h2>{b.gestao ? "Início" : "Branch Hunter"}</h2>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => send({ type: "subscription" })}
                  >
                    Minha assinatura
                  </Button>
                </div>
                {panel}
                <details className="pc-example bc-panel">
                  <summary>Ver exemplo de {b.gestao ? "painel" : "calculadora"}</summary>
                  <img
                    src={b.gestao ? "/onboarding/gestao.png" : "/onboarding/hunter.png"}
                    alt="Exemplo da ferramenta com dados ilustrativos"
                    width={b.gestao ? 936 : 490}
                    height={b.gestao ? 670 : 704}
                  />
                </details>
              </>
            ) : (
              <SubscriptionPanel
                name={s.company.name}
                data={b}
                selected={plan}
                verified
                isLoaded
                busy={null}
                notice={s.note}
                coupon={coupon}
                setCoupon={setCoupon}
                start={(key) => send({ type: "order", plan: key, coupon })}
                stop={() => send({ type: "cancel" })}
                evaluate={() => {}}
                practiceOpen={() => send({ type: "open" })}
              >
                {panel}
              </SubscriptionPanel>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function MailPreview({ state }: { state: PracticeState }) {
  const { billing: b } = state
  const kinds: MailKind[] = ["welcome"]
  if (b.status === "pending") kinds.push("checkout")
  if (b.status === "late" || b.payments[0]?.status === "rejected") kinds.push("rejected")
  if (b.payments.some((p) => p.status === "approved")) kinds.push("approved", "newSale")
  if (b.status === "cancelled") kinds.push("cancelled")
  if (b.status === "active" && b.renewing && b.payments.length > 1) kinds.push("renewed")
  if (state.journey.requestedDate) kinds.push("meeting")
  if (b.plan === "mentoria" && b.startsAt && b.payments[0]?.status === "approved") {
    kinds.push("scheduled")
    if (b.status === "active") kinds.push("ending", "adminEnding")
    if (b.status === "expired") kinds.push("ended")
  }
  if (b.hunter) kinds.push("incomplete")
  return (
    <details className="pc-mail">
      <summary>
        <Mail size={15} /> Ver exemplos de e-mails ({kinds.length})
      </summary>
      <p>Modelos para este cenário. Nenhuma mensagem será enviada.</p>
      {kinds.map((kind) => {
        const copy = mailCopy({
          kind,
          company: state.company.name,
          plan: b.plan ?? undefined,
          amountCents: b.amountCents ?? undefined,
          startsAt: b.startsAt ?? undefined,
          until: b.until ?? undefined,
          requestedDate: state.journey.requestedDate,
        })
        return (
          <details key={kind}>
            <summary>
              {isTeamMail(kind) ? "Equipe" : "Cliente"} · {copy.subject}
            </summary>
            <p>{copy.text}</p>
          </details>
        )
      })}
    </details>
  )
}

function StepPreview({
  id,
  close,
  complete,
  plan,
}: {
  id: string
  close: () => void
  complete: () => void
  plan: Plan
}) {
  const messages: Record<string, string> = {
    connect: "Conta de vendedor de exemplo conectada. A etapa foi concluída.",
    extension: "O cliente receberia o arquivo da extensão aqui. Neste teste, simule a instalação.",
    materials:
      "O aluno recebe a planilha de fornecedores e as indicações de parceiros quando a mentoria começa.",
    contact:
      "O aluno abriria uma conversa no WhatsApp da Branch para combinar os próximos passos. Nenhuma mensagem saiu deste teste.",
    sync: "O cliente veria os anúncios e pedidos da loja após a sincronização.",
    costs:
      plan === "hunter"
        ? "O cliente informaria os custos na calculadora."
        : "O cliente preencheria o custo de cada produto nos anúncios.",
    simulation: "O cliente compararia a margem e o lucro do anúncio na extensão.",
    tax: "O cliente configuraria a embalagem e a alíquota da empresa.",
    stock: "O cliente compararia o depósito com o saldo no Full.",
    finance: "O cliente cadastraria um cartão e conferiria a próxima fatura.",
    setup: "O aluno revisaria a conexão e os custos com a equipe da Branch.",
  }
  const detail = id === "tour" ? <MenuPreview /> : <p>{messages[id]}</p>
  return (
    <section role="status" className="bc-panel pc-result">
      <div className="pc-line">
        <h3>{id === "tour" ? "Tour do menu lateral" : "Ação simulada"}</h3>
        <Button size="sm" variant="ghost" onClick={close} aria-label="Fechar exemplo">
          <X size={17} />
        </Button>
      </div>
      {detail}
      {id !== "connect" && (
        <Button size="sm" onClick={complete}>
          Concluir etapa no teste
        </Button>
      )}
    </section>
  )
}

// Use the same labels and explanations as the live menu. No link in this
// preview can open the account or connect a store on behalf of the tester.
const exampleModules = [
  ...sidebarItems.map((item) => ({ ...item, id: moduleId(item) })),
  { id: "billing", name: "Minha assinatura", icon: BadgeDollarSign, group: "Conta" },
  { id: "settings", name: "Configurações", icon: Settings, group: "Conta" },
  { id: "download", name: "Baixar extensão", icon: Download, group: "Conta" },
]
function MenuPreview() {
  const [index, select] = useState(0)
  const step = exampleModules[index]
  const items = useRef<HTMLDivElement>(null)
  function go(to: number) {
    select(to)
    const list = items.current
    const item = list?.children[to]
    if (list && item instanceof HTMLElement) {
      list.scrollTop = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2
    }
  }
  return (
    <div className="pc-menu-demo">
      <div className="pc-menu-items" ref={items} role="group" aria-label="Módulos de exemplo">
        {exampleModules.map(({ id, name, icon: Icon }, i) => (
          <button type="button" key={id} aria-pressed={index === i} onClick={() => go(i)}>
            <Icon size={16} aria-hidden />
            {name}
          </button>
        ))}
      </div>
      <div className="pc-menu-step">
        <div aria-live="polite">
          <span>
            {step.group} · {index + 1} de {exampleModules.length}
          </span>
          <h4>{step.name}</h4>
          <p>{sidebarExplanation(step.id)}</p>
        </div>
        <div className="bc-row">
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={index === 0}
            onClick={() => go(index - 1)}
          >
            <ArrowLeft size={15} aria-hidden />
            Voltar
          </Button>
          <Button
            size="sm"
            type="button"
            disabled={index === exampleModules.length - 1}
            onClick={() => go(index + 1)}
          >
            Avançar
            <ArrowRight size={15} aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  )
}
