"use client"
import Link from "next/link"
import { useUser } from "@clerk/nextjs"

import type { FunctionReturnType } from "convex/server"
import { prices } from "@/lib/billing/terms"
import { planIntent } from "@/components/onboarding/intent"
import { useAction, useQuery, useMutation } from "convex/react"
import { useEffect, useRef, useState } from "react"
import {
  ArrowUpRight,
  Calculator,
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
      "Hunter e Gestão por 3 meses a partir do início combinado",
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
  late: "Não conseguimos confirmar a renovação. Confira a forma de pagamento em Assinaturas no Mercado Pago.",
  expired: "O período de acesso terminou. Escolha um plano para continuar.",
  granted: "A equipe da Branch liberou este acesso temporário.",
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
  const { user, isLoaded } = useUser()
  const verified = user?.primaryEmailAddress?.verification?.status === "verified"
  const data = useQuery(api.billing.mine, { organizationId })
  const checkout = useAction(api.billing.checkout)
  const cancel = useAction(api.billing.cancel)
  const confirm = useAction(api.verifiedIdentity.confirm)
  const trial = useMutation(api.billing.startTrial)
  const [busy, setBusy] = useState<Plan | "cancel" | "trial" | null>(null)
  const [fromLink] = useState(() => planIntent())
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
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
  const { renewing, ready, plan } = data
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
  async function stop() {
    if (busy || !renewing || !ready) return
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
function canChoose(data: SubscriptionData) {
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
  const { status, plan, startsAt, amountCents, renewing, ready, until } = data
  const highlight = selected ?? "gestao"
  const isMentoring = plan === "mentoria"
  const choose = canChoose(data)
  const pendingUrl =
    status === "pending" && ready && verified ? checkoutLink(data.checkoutUrl) : null
  const paidThrough = status === "cancelled" && data.blocked
  const explanation =
    status === "scheduled"
      ? startsAt
        ? "O acesso da mentoria começa na data combinada."
        : "Pagamento aprovado. Combine com a equipe da Branch a data de início dos seus três meses."
      : status === "pending"
        ? "Se já pagou, não repita a compra. Você pode fechar esta página e voltar em Minha assinatura."
        : status === "cancelled"
          ? paidThrough
            ? "A renovação foi cancelada. Você poderá escolher outro plano quando o acesso terminar."
            : "A contratação foi cancelada."
          : status === "active" && isMentoring
            ? "A mentoria termina sem renovação automática. Depois, você pode assinar o Hunter ou o Gestão."
            : status === "active" && renewing
              ? "Para trocar de plano, cancele a renovação. Escolha o próximo plano ao fim do período já pago."
              : messages[status]
  return (
    <div className="bc-billing bc-stack">
      <PageHeader
        title={choose ? "Escolha seu plano" : "Minha assinatura"}
        description={
          choose
            ? `O cadastro de ${name} é gratuito. Escolha o que você quer fazer agora.`
            : `Plano da empresa ${name}. As permissões de cada pessoa continuam valendo.`
        }
      />
      {error && (
        <p role="alert" className="bc-alert error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="bc-alert">
          {notice}
        </p>
      )}
      {status !== "none" && (
        <section className="bc-panel bc-billing-summary bc-stack">
          {status === "active" && plan && (
            <div role="status" className="bc-plan-success">
              <Check size={20} />
              <div>
                <strong>
                  {planNames[plan]} {isMentoring ? "liberada" : "liberado"}
                </strong>
                <p>
                  {plan === "hunter"
                    ? "Abra o Hunter no computador e instale a extensão no Chrome."
                    : isMentoring
                      ? "Confira o roteiro das aulas e combine os próximos passos com a equipe."
                      : "Abra o painel e conecte sua conta de vendedor do Mercado Livre."}
                </p>
              </div>
            </div>
          )}
          {status === "pending" && (
            <p className="bc-plan-success" role="status">
              Aguardando confirmação do Mercado Pago. Esta tela será atualizada automaticamente.
            </p>
          )}
          <div className="bc-row bc-between">
            <div className="bc-row">
              <h2>{plan ? planNames[plan] : "Acesso da empresa"}</h2>
              <Status value={status} startsAt={startsAt} />
            </div>
            {amountCents !== null && status !== "granted" && (
              <div>
                <span className="bc-billing-price">{money(amountCents)}</span>{" "}
                {isMentoring ? "uma vez" : "/ mês"}
              </div>
            )}
          </div>
          <div aria-live="polite">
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
            {explanation && <p className="bc-subtle">{explanation}</p>}
            {isMentoring && pendingUrl && (
              <p className="bc-subtle">O link da mentoria vale por 24 horas a partir da criação.</p>
            )}
          </div>
          {(pendingUrl || renewing || data.hunter) && (
            <div className="bc-row">
              {data.hunter &&
                (practiceOpen ? (
                  <Button onClick={practiceOpen}>
                    {data.gestao ? "Abrir painel" : "Abrir Hunter"}
                  </Button>
                ) : (
                  <Button asChild>
                    <Link href={data.gestao ? "/dashboard" : "/branch-hunter"}>
                      {data.gestao ? "Abrir painel" : "Abrir Hunter"}
                    </Link>
                  </Button>
                ))}
              {!practiceOpen && pendingUrl && !busy && (
                <Button asChild>
                  <a href={pendingUrl} referrerPolicy="no-referrer">
                    Continuar no Mercado Pago <ArrowUpRight size={16} />
                  </a>
                </Button>
              )}
              {renewing && (
                <Button variant="outline" disabled={!!busy || !ready} onClick={() => void stop()}>
                  {busy === "cancel" ? "Cancelando…" : "Cancelar renovação"}
                </Button>
              )}
            </div>
          )}
        </section>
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
          <div className="bc-billing-grid">
            {plans.map(({ key, price, icon: Icon, benefits }) => (
              <section
                key={key}
                className="bc-panel bc-billing-plan"
                data-highlight={highlight === key}
              >
                <span className="bc-plan-label">
                  {selected === key
                    ? "Sua escolha"
                    : key === "gestao"
                      ? "Gestão da loja"
                      : key === "hunter"
                        ? "Para avaliar produtos"
                        : "Acompanhamento individual"}
                </span>
                <div className="bc-row">
                  <span className="bc-billing-icon">
                    <Icon size={20} />
                  </span>
                  <h2>{planNames[key]}</h2>
                </div>
                <div>
                  <span className="bc-billing-price">{money(price)}</span>
                  {key === "mentoria" ? " uma vez" : " / mês"}
                  <p className="bc-subtle">
                    {key === "mentoria"
                      ? "Até 3 parcelas, conforme o Mercado Pago. Sem renovação automática."
                      : "Renovação mensal automática."}
                  </p>
                </div>
                <ul className="grid gap-2">
                  {benefits.map((text) => (
                    <li key={text}>
                      <Check size={16} aria-hidden />
                      {text}
                    </li>
                  ))}
                </ul>
                <div className="mt-auto grid gap-3">
                  {key === "mentoria" && (
                    <label className="bc-field">
                      {practiceOpen
                        ? "Cupom de exemplo (use TESTE10)"
                        : "Cupom da mentoria (opcional)"}
                      <Input
                        autoComplete="off"
                        disabled={!!busy || !ready}
                        maxLength={32}
                        value={coupon}
                        onChange={(e) => setCoupon(e.target.value)}
                      />
                    </label>
                  )}
                  <Button
                    disabled={!!busy || !ready || !verified}
                    variant={key === highlight ? "default" : "outline"}
                    onClick={() => void start(key)}
                  >
                    {busy === key
                      ? "Abrindo Mercado Pago…"
                      : key === "mentoria"
                        ? "Comprar mentoria"
                        : key === "hunter"
                          ? "Assinar Hunter"
                          : "Assinar Gestão"}{" "}
                    <ArrowUpRight size={16} />
                  </Button>
                </div>
              </section>
            ))}
          </div>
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
          <details className="bc-panel bc-plan-examples">
            <summary>Comparar recursos e ver as telas</summary>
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
          <div className="bc-row">
            <ShieldCheck aria-hidden size={18} />
            <strong>Pagamento no Mercado Pago</strong>
          </div>
          <p>
            Nas mensalidades, use o mesmo e-mail da sua conta Branch no Mercado Pago. Confira o
            valor antes de confirmar. O acesso depende da aprovação do pagamento.
          </p>
        </>
      )}
      {isMentoring && (status === "scheduled" || status === "active") && children}
      <PaymentHistory payments={data.payments} />
    </div>
  )
}
