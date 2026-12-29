"use client"

import Link from "next/link"
import { useQuery } from "convex/react"
import { useState, useContext, useRef, type ReactNode } from "react"
import { ArrowLeft, Check, FlaskConical, Mail, Play, RotateCcw, X } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { isTeamMail, mailCopy, type MailKind } from "@/convex/onboardingMailCopy"
import { PracticeSignup } from "@/components/workspace/workspace-settings"
import { JourneyPanel } from "@/components/onboarding/journey"
import { visibleGuides } from "@/components/onboarding/guide-catalog"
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
const stepNames = ["Cadastro", "Plano", "Pagamento", "Primeiros passos"]

export function Practice() {
  const [baseTime] = useState(() => Date.now())
  const local = useState(() => initialPractice("hunter", baseTime))
  const [s, setState] = useContext(PracticeMemory) ?? local
  const consoleHeader = useRef<HTMLElement>(null)
  const bringIntoView = () =>
    window.requestAnimationFrame?.(() =>
      consoleHeader.current?.scrollIntoView?.({ block: "start" }),
    )
  const [coupon, setCoupon] = useState("")
  const [preview, setPreview] = useState("")
  const [run, setRun] = useState(0)
  const b = s.billing
  const plan = b.selected ?? "hunter"
  const pending = b.status === "pending" || b.status === "review"
  const started = s.screen !== "signup"
  const stage = !started ? 0 : pending ? 2 : b.hunter || b.status === "scheduled" ? 3 : 1
  type Action = Parameters<typeof practiceStep>[1]
  function send(action: Action) {
    setState((previous) => practiceStep(previous, action))
    if (action.type !== "update") setPreview("")
    if (action.type !== "update" || action.change.requestedDate) bringIntoView()
  }
  function restart(key: Plan, paid = false) {
    setRun((n) => n + 1)
    setState(paid ? paidPractice(key, baseTime) : initialPractice(key, baseTime))
    setPreview("")
    setCoupon("")
    if (paid) bringIntoView()
  }
  function simulate(id: string) {
    if (id === "connect") {
      send({ type: "update", change: { step: "connect", action: "done" } })
    }
    setPreview(id)
    bringIntoView()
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
      <div className="pc-toolbar">
        <div className="pc-frame">
          <div className="pc-line">
            <span className="pc-badge">
              <FlaskConical size={17} />
              Simulação interna
            </span>
            <Link href="/admin/assinaturas" prefetch={false}>
              <ArrowLeft size={15} />
              Sair do simulador
            </Link>
          </div>
          <h1>Teste a experiência do cliente</h1>
          <p>Use dados fictícios. Nada é cobrado ou enviado. Recarregar a página apaga o teste.</p>
          <div className="pc-line pc-tools">
            <div className="pc-tabs" role="group" aria-label="Recomeçar com outro plano">
              {plans.map((key) => (
                <button
                  key={key}
                  aria-pressed={key === plan}
                  onClick={() => {
                    if (key !== plan) restart(key)
                  }}
                >
                  {options[key]}
                </button>
              ))}
            </div>
            <div className="bc-row">
              <Button variant="outline" size="sm" onClick={() => restart(plan)}>
                <RotateCcw size={15} />
                Reiniciar
              </Button>
              <Button size="sm" onClick={() => restart(plan, true)}>
                <Play size={15} />
                Entrar como pago
              </Button>
            </div>
          </div>
        </div>
      </div>
      <div className="bc-content pc-frame">
        <ol className="pc-stage">
          {stepNames.map((text, i) => (
            <li key={text} aria-current={stage === i ? "step" : undefined} data-done={i < stage}>
              <span>{i < stage ? <Check size={14} /> : i + 1}</span>
              {text}
            </li>
          ))}
        </ol>
        {!started ? (
          <PracticeSignup
            key={run}
            initialName={s.company.name}
            onCreated={(company) => send({ type: "created", company })}
          />
        ) : (
          <div className="bc-stack" key={run}>
            <section ref={consoleHeader} className="pc-console" aria-label="Controles da simulação">
              <div className="pc-line">
                <div>
                  <strong>
                    {s.company.name} · {planNames[plan]}
                  </strong>
                  <p role="status">Acesso simulado · {access}</p>
                </div>
                {pending ? (
                  controls([
                    ["approve", "Aprovar pagamento"],
                    ["reject", "Recusar pagamento"],
                    ...(b.status === "pending"
                      ? [["review", "Colocar em análise"] as ["review", string]]
                      : []),
                  ])
                ) : b.status === "late" ? (
                  controls([["approve", "Simular regularização"]])
                ) : b.status === "scheduled" ? (
                  b.startsAt ? (
                    controls([["begin", "Avançar até a primeira aula"]])
                  ) : s.journey.requestedDate ? (
                    controls([["schedule", "Confirmar data como equipe"]])
                  ) : (
                    <span>Solicite uma data na etapa 2 abaixo.</span>
                  )
                ) : b.hunter ? (
                  controls(
                    s.screen === "journey"
                      ? [["subscription", "Minha assinatura"]]
                      : [["open", "Ver primeiros passos"]],
                  )
                ) : (
                  <span>Selecione um plano abaixo para testar o pagamento.</span>
                )}
              </div>
              {pending && (
                <p>
                  Compra de <strong>{money(b.amountCents ?? 0)}</strong> · Selecione a resposta do
                  pagamento fictício.
                </p>
              )}
              {b.status === "scheduled" && s.journey.requestedDate && !b.startsAt && (
                <p>Data solicitada · {s.journey.requestedDate.split("-").reverse().join("/")}</p>
              )}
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
                <div className="pc-heading">
                  <h2>{b.gestao ? "Início" : "Branch Hunter"}</h2>
                  <span>
                    {s.company.person} · {day(s.now)}
                  </span>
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
  const guides = visibleGuides([
    "home",
    "finance",
    "stock",
    "mercadolivre",
    "cards",
    "full",
    "receipts",
    "purchases",
    "queue",
  ])
  const home = guides.find((g) => g.id === "home")
  let detail: ReactNode = <p>{messages[id]}</p>
  if (id === "tour")
    detail = (
      <ol>
        {home?.steps.map(([, title, text]) => (
          <li key={title}>
            <strong>{title}</strong> · {text}
          </li>
        ))}
      </ol>
    )
  return (
    <section role="status" className="bc-panel pc-result">
      <div className="pc-line">
        <h3>{id === "tour" ? "Tour do início" : "Ação simulada"}</h3>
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
