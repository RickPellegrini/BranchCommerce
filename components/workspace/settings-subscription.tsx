"use client"

import Link from "next/link"
import {
  ArrowRight,
  BadgeCheck,
  Calculator,
  ChartNoAxesCombined,
  GraduationCap,
  ShieldCheck,
} from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import type { OrganizationRole } from "@/convex/tenant"
import { day, money, PaymentHistory, planNames, Status } from "@/components/billing/shared"
import {
  canChoose,
  RenewalControl,
  type SubscriptionData,
  useSubscriptionManagement,
} from "@/components/billing/subscription"
import { Button } from "./primitives"
import "./settings-subscription.css"

type Account = { organizationId: Id<"organizations">; name: string }

export function SettingsSubscription({
  organizationId,
  name,
  role,
}: Account & { role: OrganizationRole }) {
  if (role !== "owner") return null
  return <OwnerSubscription key={organizationId} organizationId={organizationId} name={name} />
}

const planIcons = { hunter: Calculator, gestao: ChartNoAxesCombined, mentoria: GraduationCap }

function nextAction(data: SubscriptionData) {
  if (canChoose(data)) return "Ver planos"
  if (["pending", "late", "review"].includes(data.status)) return "Ver situação do pagamento"
  if (data.plan === "mentoria" && ["scheduled", "active"].includes(data.status))
    return "Abrir minha mentoria"
  return null
}

function OwnerSubscription({ organizationId, name }: Account) {
  const { data, busy, error, notice, stop } = useSubscriptionManagement(organizationId, name)
  if (!data)
    return (
      <p className="bc-panel" role="status">
        Consultando a assinatura de {name}…
      </p>
    )
  if (!data.canManage)
    return <p role="status">Somente o proprietário pode gerenciar a assinatura.</p>

  const { status, plan, startsAt, until, amountCents, hunter, gestao, renewing, ready } = data
  const free = status === "internal" || status === "disabled"
  const mentoring = plan === "mentoria"
  const title = free || !plan ? "Acesso da empresa" : planNames[plan]
  const Icon = free ? ShieldCheck : plan ? planIcons[plan] : BadgeCheck
  const action = free ? null : nextAction(data)
  const showPrice = !free && !!plan && status !== "granted" && amountCents !== null
  return (
    <div className="bc-stack bc-billing bc-subscription bc-account-plan">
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
      <section className="bc-panel bc-stack">
        <div className="bc-account-summary">
          <div className="bc-account-product">
            <span>
              <Icon aria-hidden size={22} />
            </span>
            <div>
              <h2>{title}</h2>
              <p>{name}</p>
            </div>
          </div>
          <Status value={status} startsAt={startsAt} />
        </div>
        {free ? (
          <p className="bc-account-info">
            {status === "internal"
              ? "Esta empresa tem acesso ao Hunter e à Gestão sem mensalidade."
              : "A cobrança de planos está desativada para esta empresa."}
          </p>
        ) : (
          <>
            {(showPrice || until || (mentoring && startsAt)) && (
              <dl className="bc-account-facts">
                {showPrice && (
                  <div>
                    <dt>{mentoring ? "Pagamento único" : "Mensalidade"}</dt>
                    <dd>{money(amountCents)}</dd>
                  </div>
                )}
                {mentoring && startsAt && (
                  <div>
                    <dt>Início da mentoria</dt>
                    <dd>{day(startsAt)}</dd>
                  </div>
                )}
                {until && (
                  <div>
                    <dt>
                      {status === "active" && renewing ? "Próxima renovação" : "Fim do período"}
                    </dt>
                    <dd>{day(until)}</dd>
                  </div>
                )}
              </dl>
            )}
            {mentoring && status === "scheduled" && !startsAt && (
              <p>Sugira uma data para começar os três meses de mentoria.</p>
            )}
            {status === "cancelled" && data.blocked && (
              <p>A renovação foi cancelada. Seu acesso continua até o fim do período pago.</p>
            )}
            {status === "pending" && (
              <p>Se já pagou, aguarde a confirmação antes de tentar outra vez.</p>
            )}
            {(hunter || gestao) && (
              <div className="bc-account-info">
                <BadgeCheck size={18} aria-hidden />
                <span>
                  {gestao && hunter
                    ? "Hunter e Gestão liberados"
                    : gestao
                      ? "Gestão liberada"
                      : "Hunter liberado"}
                  {mentoring &&
                    status === "active" &&
                    " durante a mentoria, sem renovação automática"}
                  .
                </span>
              </div>
            )}
            {!ready && (
              <p className="bc-alert" role="status">
                Cobrança indisponível no momento. Para gerenciar uma renovação, acesse Assinaturas
                no Mercado Pago.
              </p>
            )}
            {action && (
              <Button asChild>
                <Link href="/assinatura">
                  {action} <ArrowRight size={17} aria-hidden />
                </Link>
              </Button>
            )}
            {renewing && <RenewalControl busy={busy} ready={ready} stop={stop} />}
          </>
        )}
      </section>
      <PaymentHistory payments={data.payments} />
    </div>
  )
}
