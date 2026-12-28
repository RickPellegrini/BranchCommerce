"use client"
import Link from "next/link"
import { useUser } from "@clerk/nextjs"

import { useAction, useQuery } from "convex/react"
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
    price: 1990,
    benefits: [
      "Calculadora na página do Mercado Livre",
      "Análise de preços e custos",
      "Comparação de ofertas do catálogo",
    ],
  },
  {
    key: "gestao",
    icon: ChartNoAxesCombined,
    price: 5990,
    benefits: [
      "Tudo do Hunter",
      "Painel de vendas e resultados",
      "Estoque, compras e financeiro por perfil",
    ],
  },
  {
    key: "mentoria",
    icon: GraduationCap,
    price: 75000,
    benefits: [
      "Hunter e Gestão por 3 meses a partir do início combinado",
      "Encontros individuais e suporte pelo WhatsApp",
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
}: {
  organizationId: Id<"organizations">
  name: string
}) {
  const { user } = useUser()
  const verified = user?.primaryEmailAddress?.verification?.status === "verified"
  const data = useQuery(api.billing.mine, { organizationId })
  const checkout = useAction(api.billing.checkout)
  const cancel = useAction(api.billing.cancel)
  const [busy, setBusy] = useState<Plan | "cancel" | null>(null)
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
  const { status, plan, startsAt, amountCents, renewing, ready, until } = data
  const isMentoring = plan === "mentoria"
  const choose = !data.blocked && !renewing && ["none", "expired", "cancelled"].includes(status)
  const pendingUrl =
    status === "pending" && ready && verified ? checkoutLink(data.checkoutUrl) : null
  const paidThrough = status === "cancelled" && data.blocked
  const explanation =
    status === "scheduled"
      ? startsAt
        ? "O acesso da mentoria começa na data combinada."
        : "Pagamento aprovado. Combine com a equipe da Branch a data de início dos seus três meses."
      : status === "pending"
        ? "A confirmação vem do Mercado Pago. Se você já pagou, aguarde a atualização desta página."
        : status === "cancelled"
          ? paidThrough
            ? "A renovação foi cancelada. Você poderá escolher outro plano quando o acesso terminar."
            : "A contratação foi cancelada."
          : status === "active" && isMentoring
            ? "A mentoria termina sem renovação automática. Depois, você pode assinar o Hunter ou o Gestão."
            : status === "active" && renewing
              ? "Para trocar de plano, cancele a renovação. Escolha o próximo plano ao fim do período já pago."
              : messages[status]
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
    <div className="bc-billing bc-stack">
      <PageHeader
        title="Minha assinatura"
        description={`Plano da empresa ${name}. As permissões de cada pessoa continuam valendo.`}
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
              {data.hunter && (
                <Button asChild>
                  <Link href={data.gestao ? "/dashboard" : "/branch-hunter"}>
                    {data.gestao ? "Abrir painel" : "Abrir Hunter"}
                  </Link>
                </Button>
              )}
              {pendingUrl && !busy && (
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
      {!verified && (choose || status === "pending") && (
        <p role="alert" className="bc-alert">
          Verifique o e-mail principal da sua conta Branch antes de contratar.
        </p>
      )}
      {choose && (
        <>
          <div className="bc-billing-grid">
            {plans.map(({ key, price, icon: Icon, benefits }) => (
              <section key={key} className="bc-panel bc-billing-plan">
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
                      Cupom da mentoria (opcional)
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
                    variant={key === "gestao" ? "default" : "outline"}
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
      <PaymentHistory payments={data.payments} />
    </div>
  )
}
