"use client"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useUser } from "@clerk/nextjs"

import type { FunctionReturnType } from "convex/server"
import { prices } from "@/lib/billing/terms"
import { AccessProgress } from "@/components/onboarding/access-progress"
import { planIntent } from "@/components/onboarding/intent"
import { useAction, useQuery, useMutation } from "convex/react"
import { useEffect, useRef, useState } from "react"
import {
  ArrowUpRight,
  Calculator,
  ArrowRight,
  CalendarDays,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Clock3,
  ListChecks,
  ReceiptText,
  Settings2,
  TicketPercent,
  ChartNoAxesCombined,
  Check,
  GraduationCap,
  ShieldCheck,
} from "lucide-react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button, Input, PageHeader } from "@/components/workspace/primitives"
import { checkoutLink } from "./checkout"
import { day, money, PaymentHistory, planNames, Status, type Plan } from "./shared"
import "./billing.css"

const plans = [
  {
    key: "hunter",
    icon: Calculator,
    price: prices.hunter,
    benefits: [
      "Calculadora na página do Mercado Livre",
      "Análise de preços e custos",
      "Comparação de ofertas do catálogo",
    ],
  },
  {
    key: "gestao",
    icon: ChartNoAxesCombined,
    price: prices.gestao,
    benefits: [
      "Tudo do Hunter",
      "Painel de vendas e resultados",
      "Estoque, compras e financeiro por perfil",
    ],
  },
  {
    key: "mentoria",
    icon: GraduationCap,
    price: prices.mentoria,
    benefits: [
      "Hunter e Gestão por 3 meses",
      "6 aulas individuais de 50 minutos e suporte pelo WhatsApp",
      "Planilha de fornecedores e indicação de parceiros",
    ],
  },
] as const

const messages: Record<string, string> = {
  internal: "Esta empresa já tem acesso interno. Não é necessário contratar um plano.",
  disabled: "A cobrança ainda não está disponível para esta empresa.",
  review:
    "A equipe precisa conferir este pagamento. Aguarde a análise antes de iniciar outra compra.",
  late: "Confira a forma de pagamento em Assinaturas no Mercado Pago para regularizar o acesso.",
  expired: "O período de acesso terminou. Escolha um plano para continuar.",
  granted: "A equipe da Branch liberou este acesso temporário.",
}

export function useSubscriptionManagement(organizationId: Id<"organizations">, name: string) {
  const data = useQuery(api.billing.mine, { organizationId })
  const cancel = useAction(api.billing.cancel)
  const [busy, setBusy] = useState<Plan | "cancel" | "trial" | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  async function stop() {
    if (busy || !data?.canManage || !data.renewing || !data.ready) return
    const { plan } = data
    if (
      !window.confirm(
        `Cancelar a renovação de ${plan ? planNames[plan] : "seu plano"} para ${name}? O período já pago será mantido.`,
      )
    )
      return
    setBusy("cancel")
    setError("")
    setNotice("")
    try {
      if (!(await cancel({ organizationId }))) throw Error("cancel")
      setNotice("Renovação cancelada. Confira abaixo a situação do plano.")
    } catch {
      setError(
        "Não foi possível confirmar o cancelamento. Verifique sua assinatura no Mercado Pago antes de tentar novamente.",
      )
    } finally {
      setBusy(null)
    }
  }

  return { data, busy, setBusy, error, setError, notice, setNotice, stop }
}

export function Subscription({
  organizationId,
  name,
  children,
}: {
  organizationId: Id<"organizations">
  name: string
  children?: React.ReactNode
}) {
  const { data, busy, setBusy, error, setError, notice, setNotice, stop } =
    useSubscriptionManagement(organizationId, name)
  const { user, isLoaded } = useUser()
  const verified = user?.primaryEmailAddress?.verification?.status === "verified"
  const checkout = useAction(api.billing.checkout)
  const confirm = useAction(api.verifiedIdentity.confirm)
  const trial = useMutation(api.billing.startTrial)
  const fromLink = planIntent(useSearchParams() ?? undefined)
  const [coupon, setCoupon] = useState("")
  const mounted = useRef<Id<"organizations"> | null>(null)
  useEffect(() => {
    mounted.current = organizationId
    return () => {
      mounted.current = null
    }
  }, [organizationId])
  if (!data) return <p role="status">Verificando a assinatura de {name}…</p>
  if (!data.canManage) return <p>Somente o proprietário pode gerenciar o plano da empresa.</p>
  const { ready } = data
  const choose = canChoose(data)
  async function start(key: Plan) {
    if (busy || !choose || !ready || !verified) return
    setError("")
    setNotice("")
    setBusy(key)
    try {
      const code = key === "mentoria" ? coupon.trim().toUpperCase() : ""
      const result = await checkout({
        organizationId,
        plan: key,
        ...(code ? { coupon: code } : {}),
      })
      const url = checkoutLink(result.url)
      if (!url) throw Error("checkout")
      if (mounted.current === organizationId) window.location.assign(url)
    } catch {
      if (mounted.current === organizationId) {
        setBusy(null)
        setError(
          key === "mentoria" && coupon.trim()
            ? "Confira o cupom e o status da compra antes de tentar novamente."
            : "Não foi possível abrir o Mercado Pago. Confira se a compra ficou pendente antes de tentar novamente.",
        )
      }
    }
  }
  async function evaluate() {
    if (!verified || busy || !choose || !data?.trialAvailable) return
    setBusy("trial")
    setError("")
    setNotice("")
    try {
      const confirmed = await confirm({}).catch(() => false)
      if (mounted.current !== organizationId) return
      if (!confirmed) {
        setError(
          "Não foi possível confirmar seu e-mail. Confira o endereço principal da conta Branch e tente novamente.",
        )
        return
      }
      await trial({ organizationId })
    } catch {
      if (mounted.current === organizationId)
        setError("A avaliação não está disponível. Confira o plano da sua empresa.")
    } finally {
      if (mounted.current === organizationId) setBusy(null)
    }
  }
  return (
    <SubscriptionPanel
      {...{
        name,
        data,
        verified,
        isLoaded,
        busy,
        notice,
        error,
        coupon,
        setCoupon,
        start,
        stop,
        evaluate,
        children,
      }}
      selected={fromLink ?? data.selected}
    />
  )
}
export type SubscriptionData = FunctionReturnType<typeof api.billing.mine>
export function canChoose(data: SubscriptionData) {
  return !data.blocked && !data.renewing && ["none", "expired", "cancelled"].includes(data.status)
}

type PanelProps = {
  name: string
  data: SubscriptionData
  selected?: Plan | null
  verified: boolean
  isLoaded?: boolean
  busy: Plan | "cancel" | "trial" | null
  notice?: string
  error?: string
  coupon: string
  setCoupon: (code: string) => void
  start: (key: Plan) => void
  stop: () => void
  evaluate: () => void
  children?: React.ReactNode
  practiceOpen?: () => void
}

type PlanProps = Pick<PanelProps, "verified" | "busy" | "start" | "coupon" | "setCoupon"> & {
  selected?: Plan | null
  ready: boolean
  practice: boolean
}

function PlanCard({
  offer,
  selected,
  ready,
  verified,
  busy,
  practice,
  coupon,
  setCoupon,
  start,
}: PlanProps & { offer: (typeof plans)[number] }) {
  const { key, icon: Icon, price, benefits } = offer
  const primary = selected === key
  const mentoring = key === "mentoria"
  return (
    <section className="bc-panel bc-billing-plan" data-highlight={primary}>
      <div className="bc-plan-copy">
        <span className="bc-plan-label">
          <Icon size={16} aria-hidden />
          {primary
            ? "Sua escolha"
            : key === "gestao"
              ? "Gestão da loja"
              : key === "hunter"
                ? "Para avaliar produtos"
                : "Acompanhamento individual"}
        </span>
        <h2>{planNames[key]}</h2>
        <div>
          <span className="bc-billing-price">{money(price)}</span>{" "}
          {mentoring ? "uma vez" : "por mês"}
          <p className="bc-subtle">
            {mentoring
              ? "Até 3 parcelas, conforme o Mercado Pago."
              : "Renovação mensal automática."}
          </p>
        </div>
        <ul>
          {benefits.map((text) => (
            <li key={text}>
              <Check size={16} aria-hidden />
              {text}
            </li>
          ))}
        </ul>
      </div>
      <div className="bc-plan-buy">
        <p className="bc-plan-hint">
          {mentoring ? (
            <CalendarDays aria-hidden size={17} />
          ) : (
            <ShieldCheck aria-hidden size={17} />
          )}
          {mentoring
            ? "Os 3 meses começam na data combinada com a equipe. A mentoria termina sem renovação automática."
            : "Use o mesmo e-mail da Branch no Mercado Pago. O Hunter funciona no Chrome do computador."}
        </p>
        {mentoring && (
          <details className="bc-plan-fold bc-plan-coupon">
            <summary>
              <TicketPercent size={17} aria-hidden />
              {coupon.trim() ? "Cupom informado" : "Tenho um cupom"}
              <ChevronDown size={16} aria-hidden />
            </summary>
            <label className="bc-field">
              {practice ? "Cupom de exemplo (use TESTE10)" : "Cupom da mentoria (opcional)"}
              <Input
                autoComplete="off"
                disabled={!!busy || !ready}
                maxLength={32}
                value={coupon}
                onChange={(e) => setCoupon(e.target.value)}
              />
            </label>
            <p className="bc-subtle">Confira o valor final antes de confirmar.</p>
          </details>
        )}
        <Button
          disabled={!!busy || !ready || !verified}
          variant={!selected || primary ? "default" : "outline"}
          onClick={() => void start(key)}
        >
          {busy === key
            ? "Abrindo Mercado Pago…"
            : mentoring
              ? "Comprar mentoria"
              : key === "hunter"
                ? "Assinar Hunter"
                : "Assinar Gestão"}{" "}
          <ArrowUpRight size={16} aria-hidden />
        </Button>
        <small>
          {practice
            ? "Pagamento simulado. Nada será cobrado."
            : "Você confirma o pagamento no Mercado Pago."}
        </small>
      </div>
    </section>
  )
}

function PlanChoice(props: PlanProps) {
  const picked = plans.find((plan) => plan.key === props.selected)
  const grid = (items: readonly (typeof plans)[number][]) => (
    <div className="bc-billing-grid">
      {items.map((offer) => (
        <PlanCard key={offer.key} offer={offer} {...props} />
      ))}
    </div>
  )
  return (
    <>
      {grid(picked ? [picked] : plans)}
      <details className="bc-panel bc-plan-fold bc-plan-examples">
        <summary>
          <ListChecks size={18} aria-hidden />
          {picked ? "Comparar planos" : "Comparar recursos e ver as telas"}
          <ChevronDown size={18} aria-hidden />
        </summary>
        {picked && grid(plans.filter((offer) => offer.key !== picked.key))}
        <div className="bc-table-wrap">
          <table className="bc-table">
            <thead>
              <tr>
                <th>Recurso</th>
                <th>Hunter</th>
                <th>Gestão</th>
                <th>Mentoria</th>
              </tr>
            </thead>
            <tbody>
              {[
                ["Calculadora e catálogo", "Sim", "Sim", "3 meses"],
                ["Vendas, estoque e financeiro", "—", "Sim", "3 meses"],
                ["Aulas, grupo individual e materiais", "—", "—", "3 meses"],
                ["Cobrança", "Mensal", "Mensal", "Única"],
              ].map(([feature, ...values]) => (
                <tr key={feature}>
                  <th scope="row">{feature}</th>
                  {values.map((value, i) => (
                    <td key={i}>{value}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="bc-plan-screens">
          <figure>
            <figcaption>Hunter · Simulação em um anúncio</figcaption>
            <a href="/onboarding/hunter.png" target="_blank" rel="noreferrer">
              <img
                src="/onboarding/hunter.png"
                width={980}
                height={1408}
                loading="lazy"
                alt="Ampliar calculadora de exemplo com frete, custos e margem"
              />
            </a>
          </figure>
          <figure>
            <figcaption>Gestão · Resultados e custos</figcaption>
            <a href="/onboarding/gestao.png" target="_blank" rel="noreferrer">
              <img
                src="/onboarding/gestao.png"
                width={1872}
                height={1340}
                loading="lazy"
                alt="Ampliar painel de exemplo com evolução das vendas e despesas"
              />
            </a>
          </figure>
        </div>
        <p className="bc-subtle">
          Telas com dados de exemplo. Selecione a imagem para ampliar. A mentoria inclui as duas
          ferramentas por três meses após o início combinado.
        </p>
      </details>
    </>
  )
}

function firstSteps(data: SubscriptionData) {
  const purchases = data.payments.filter((payment) =>
    ["approved", "refunded", "charged_back"].includes(payment.status),
  )
  if (data.status === "scheduled" || (data.status === "active" && purchases.length === 1))
    return "start"
  if (purchases.length) return null
  if (data.status === "none") return "plan"
  if (
    data.status === "pending" ||
    (data.status === "review" && data.plan) ||
    data.status === "late"
  )
    return "payment"
  if (data.status === "expired" && data.payments[0]?.status === "rejected") return "plan"
  return null
}

// A previous attempt can still lead the payment history while a new checkout is pending.
function showRejection(data: SubscriptionData) {
  return (
    (data.status === "late" || data.status === "expired") && data.payments[0]?.status === "rejected"
  )
}

export function RenewalControl({
  busy,
  ready,
  stop,
}: Pick<PanelProps, "busy" | "stop"> & { ready: boolean }) {
  return (
    <details className="bc-plan-fold bc-plan-manage">
      <summary>
        <Settings2 size={17} aria-hidden />
        Gerenciar renovação
        <ChevronDown size={16} aria-hidden />
      </summary>
      <p className="bc-subtle">
        Ao cancelar a renovação, você mantém o período já pago e pode escolher outro plano quando
        ele terminar.
      </p>
      <Button variant="outline" disabled={!!busy || !ready} onClick={() => void stop()}>
        {busy === "cancel" ? "Cancelando…" : "Cancelar renovação"}
      </Button>
    </details>
  )
}

function PlanSummary({
  data,
  practiceOpen,
  verified,
  busy,
  stop,
  children,
}: Pick<PanelProps, "data" | "practiceOpen" | "verified" | "busy" | "stop" | "children">) {
  const { status, plan, startsAt, amountCents, renewing, ready, until, hunter, gestao } = data
  const isMentoring = plan === "mentoria"
  const paidMentoring = isMentoring && (status === "scheduled" || status === "active")
  const pendingUrl =
    status === "pending" && ready && verified && !practiceOpen
      ? checkoutLink(data.checkoutUrl)
      : null
  const openLabel = gestao ? "Abrir painel" : "Abrir Hunter"
  const open =
    hunter &&
    (practiceOpen ? (
      <Button onClick={practiceOpen}>
        {openLabel}
        <ArrowRight size={16} aria-hidden />
      </Button>
    ) : (
      <Button asChild>
        <Link href={gestao ? "/dashboard" : "/branch-hunter"}>
          {openLabel}
          <ArrowRight size={16} aria-hidden />
        </Link>
      </Button>
    ))
  const facts = (
    <>
      <div className="bc-row bc-between">
        <div className="bc-row">
          <h2>{plan ? planNames[plan] : "Acesso da empresa"}</h2>
          <Status value={status} startsAt={startsAt} />
        </div>
        {amountCents !== null && status !== "granted" && (
          <div>
            <span className="bc-billing-price">{money(amountCents)}</span>{" "}
            {isMentoring ? "uma vez" : "por mês"}
          </div>
        )}
      </div>
      {((startsAt && isMentoring) || until) && (
        <div className="bc-plan-dates">
          {startsAt && isMentoring && (
            <p>
              Início da mentoria em <strong>{day(startsAt)}</strong>
            </p>
          )}
          {until && (
            <p>
              {renewing && status === "active" ? "Próxima renovação em" : "Fim do período em"}{" "}
              <strong>{day(until)}</strong>
            </p>
          )}
        </div>
      )}
    </>
  )
  if (paidMentoring)
    return (
      <>
        <div className="bc-row bc-between">
          <span role="status" className="bc-plan-label bc-plan-paid">
            <CircleCheck size={16} aria-hidden />
            Pagamento aprovado
          </span>
          {open}
        </div>
        {children || (
          <p>
            {startsAt
              ? "O acesso começa na data confirmada."
              : "Combine com a equipe da Branch a data da primeira aula."}
          </p>
        )}
        <details className="bc-panel bc-billing-summary bc-plan-fold">
          <summary>
            <ReceiptText size={18} aria-hidden />
            Resumo da compra
            <ChevronDown size={18} aria-hidden />
          </summary>
          <div className="bc-stack">
            {facts}
            <p className="bc-subtle">
              A mentoria termina sem renovação automática. Depois, você pode assinar o Hunter ou o
              Gestão.
            </p>
          </div>
        </details>
      </>
    )
  const waiting = status === "pending" || status === "review"
  const rejected = showRejection(data)
  const success = status === "active" && plan
  const tone =
    rejected || status === "late" ? "error" : waiting ? "waiting" : success ? "success" : "neutral"
  const headline = rejected
    ? "Último pagamento recusado"
    : status === "late"
      ? "Confira o meio de pagamento"
      : status === "review"
        ? "Aguarde a análise da equipe"
        : status === "pending"
          ? "Aguardando confirmação do Mercado Pago"
          : success
            ? planNames[success] + " liberado"
            : null
  const StateIcon = tone === "error" ? CircleAlert : tone === "waiting" ? Clock3 : CircleCheck
  const description =
    status === "pending"
      ? "Se já pagou, não repita a compra. Esta tela será atualizada automaticamente. Você também pode voltar depois em Minha assinatura."
      : status === "cancelled"
        ? data.blocked
          ? "A renovação foi cancelada. Você poderá escolher outro plano quando o acesso terminar."
          : "A contratação foi cancelada."
        : success
          ? success === "hunter"
            ? "Conecte a loja e instale a extensão no Chrome do computador."
            : "Abra o painel para conferir a conexão da sua loja e seus anúncios."
          : rejected && status === "expired"
            ? "Confira o meio de pagamento e escolha um plano para tentar novamente."
            : messages[status]
  return (
    <section className="bc-panel bc-billing-summary bc-stack" data-tone={tone}>
      {headline && (
        <div role="status" className="bc-plan-message">
          <StateIcon size={21} aria-hidden />
          <div>
            <strong>{headline}</strong>
            <p>{description}</p>
          </div>
        </div>
      )}
      {pendingUrl && !busy && (
        <div className="bc-payment-retry">
          <p>Se você saiu antes de pagar, retome a mesma compra.</p>
          {isMentoring && (
            <p className="bc-subtle">O link da mentoria vale por 24 horas a partir da criação.</p>
          )}
          <Button asChild variant="outline">
            <a href={pendingUrl} referrerPolicy="no-referrer">
              Retomar no Mercado Pago <ArrowUpRight size={16} aria-hidden />
            </a>
          </Button>
        </div>
      )}
      {open && <div className="bc-row">{open}</div>}
      {facts}
      {!headline && description && <p className="bc-subtle">{description}</p>}
      {renewing && <RenewalControl busy={busy} ready={ready} stop={stop} />}
    </section>
  )
}

// This view has no account, payment or database hooks. Its parent owns every action.
export function SubscriptionPanel({
  name,
  data,
  selected,
  verified,
  isLoaded,
  busy,
  notice,
  error,
  coupon,
  setCoupon,
  start,
  stop,
  evaluate,
  children,
  practiceOpen,
}: PanelProps) {
  const { status, ready } = data
  const stage = firstSteps(data)
  const choose = canChoose(data)
  const title = choose
    ? selected
      ? "Confira seu plano"
      : "Escolha seu plano"
    : data.plan === "mentoria" && (status === "scheduled" || status === "active")
      ? planNames.mentoria
      : "Minha assinatura"
  return (
    <div className="bc-billing bc-stack bc-subscription">
      {stage && <AccessProgress stage={stage} />}
      <PageHeader
        title={title}
        description={choose && status === "none" ? `O cadastro de ${name} é gratuito.` : name}
      />
      {error && (
        <p role="alert" className="bc-alert error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={showRejection(data) ? "bc-alert error" : "bc-alert"}>
          {notice}
        </p>
      )}
      {status !== "none" && (
        <PlanSummary
          data={data}
          practiceOpen={practiceOpen}
          verified={verified}
          busy={busy}
          stop={stop}
        >
          {children}
        </PlanSummary>
      )}
      {!ready && !["internal", "disabled"].includes(status) && (
        <p className="bc-alert" role="status">
          A cobrança está indisponível. Para gerenciar uma assinatura existente, acesse Assinaturas
          no Mercado Pago.
        </p>
      )}
      {!verified &&
        (choose || status === "pending") &&
        (isLoaded === false ? (
          <p role="status" className="bc-alert">
            Verificando o e-mail da sua conta…
          </p>
        ) : (
          <p role="alert" className="bc-alert">
            No menu do seu perfil, confira e verifique o e-mail principal da conta Branch para
            continuar.
          </p>
        ))}

      {choose && (
        <>
          <PlanChoice
            selected={selected}
            ready={ready}
            verified={verified}
            busy={busy}
            practice={!!practiceOpen}
            coupon={coupon}
            setCoupon={setCoupon}
            start={start}
          />
          {data.trialAvailable && (
            <section className="bc-panel bc-stack">
              <h2>Experimente o Gestão por 7 dias</h2>
              <p>
                Inclui o Hunter. Sem cartão ou renovação automática. Ao terminar, você poderá
                escolher um plano.
              </p>
              <Button
                disabled={!verified || !!busy}
                variant="outline"
                onClick={() => void evaluate()}
              >
                {busy === "trial" ? "Confirmando a avaliação…" : "Iniciar avaliação gratuita"}
              </Button>
            </section>
          )}
        </>
      )}
      <PaymentHistory payments={data.payments} />
    </div>
  )
}
