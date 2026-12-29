import type { platformAccount } from "@/convex/platformAccountHelpers"

type Account = Awaited<ReturnType<typeof platformAccount>>
export const paymentLabels = {
  approved: "Pago",
  scheduled: "Pago · início pendente",
  pending: "Pendente",
  review: "A confirmar",
  late: "Em atraso",
  refunded: "Estornado",
  charged_back: "Contestado",
  rejected: "Recusado",
  none: "Sem cobrança",
  expired: "Sem período vigente",
  internal: "Isenta",
  disabled: "Desativada",
  granted: "Cortesia",
} satisfies Record<Account["paymentStatus"], string>

export const renewalLabels = {
  authorized: "Ativa",
  paused: "Pausada",
  pending: "Pendente",
  cancelled: "Cancelada",
  none: "Não se aplica",
} satisfies Record<Account["renewalStatus"], string>

export function PaymentBadge({ value }: { value: Account["paymentStatus"] }) {
  const tone =
    value === "approved" || value === "scheduled"
      ? "good"
      : ["late", "charged_back", "rejected"].includes(value)
        ? "bad"
        : ["review", "pending", "refunded"].includes(value)
          ? "warn"
          : ""
  return <span className={"bc-tag " + tone}>{paymentLabels[value]}</span>
}
