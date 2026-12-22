import {
  Ban,
  CheckCircle2,
  CircleHelp,
  Clock,
  Crown,
  Gem,
  Layers,
  MapPin,
  PackageCheck,
  Truck,
  Users,
  XCircle,
  Zap,
} from "lucide-react"
import type { CatalogCompetition } from "@/lib/mercadolivre/catalog-competition"

export function LogisticsBadge({ type }: { type?: string | null }) {
  const labels = {
    fulfillment: ["FULL", "Mercado Envios Full", "logistics-full", Zap],
    self_service: ["Flex", "Mercado Envios Flex", "logistics-flex", Zap],
    cross_docking: ["Coleta", "Mercado Envios Coleta", "logistics-collect", Truck],
    xd_drop_off: ["Agência", "Mercado Envios Places", "logistics-agency", MapPin],
    drop_off: ["Postagem", "Mercado Envios Drop Off", "logistics-agency", PackageCheck],
    turbo: ["Turbo", "Mercado Envios Turbo", "logistics-flex", Zap],
    custom: ["Próprio", "Envio personalizado", "neutral", Truck],
    default: ["Padrão", "Envio padrão", "neutral", Truck],
  } as const
  const entry = type ? labels[type as keyof typeof labels] : null
  if (!entry)
    return (
      <span className="bc-chip neutral" title={type ?? undefined}>
        <CircleHelp size={13} /> Logística não identificada
      </span>
    )
  const [label, description, tone, Icon] = entry
  return (
    <span className={`bc-chip ${tone}`} aria-label={description} title={description}>
      <Icon size={14} fill={type === "fulfillment" ? "currentColor" : "none"} />
      <span>{label}</span>
    </span>
  )
}

export const competitionStates = [
  { key: "winning", label: "Ganhando", tone: "positive", icon: Crown },
  { key: "sharing_first_place", label: "Dividindo", tone: "caution", icon: Users },
  { key: "competing", label: "Perdendo", tone: "negative", icon: XCircle },
  { key: "listed", label: "Sem disputa", tone: "neutral", icon: Ban },
  { key: "unknown", label: "Não verificado", tone: "neutral", icon: CircleHelp },
] as const

export function CompetitionBadge({ competition }: { competition?: CatalogCompetition | null }) {
  const entry = competitionStates.find((x) => x.key === competition?.status) ?? competitionStates[4]
  return (
    <span className={`bc-chip ${entry.tone}`}>
      <entry.icon size={14} />
      {entry.label}
    </span>
  )
}

export function ListingStatus({ status }: { status?: string | null }) {
  const labels = {
    active: ["Ativo", "positive", CheckCircle2],
    paused: ["Pausado", "caution", Clock],
    closed: ["Encerrado", "neutral", Ban],
    under_review: ["Em revisão", "caution", Clock],
  } as const
  const entry = status ? labels[status as keyof typeof labels] : null
  if (!entry)
    return (
      <span className="bc-chip neutral">
        <CircleHelp size={13} /> Não informado
      </span>
    )
  const [label, tone, Icon] = entry
  return (
    <span className={`bc-chip ${tone}`}>
      <Icon size={13} />
      {label}
    </span>
  )
}
export function ListingType({ type }: { type?: string | null }) {
  if (type === "gold_pro")
    return (
      <span className="bc-chip premium">
        <Gem size={13} /> Premium
      </span>
    )
  if (type === "gold_special")
    return (
      <span className="bc-chip neutral">
        <Layers size={13} /> Clássico
      </span>
    )
  return (
    <span className="bc-chip neutral" title={type ?? undefined}>
      <CircleHelp size={13} /> Modalidade não identificada
    </span>
  )
}

export function ShipmentStatus({ status }: { status?: string | null }) {
  const labels = {
    delivered: ["Entregue", "positive", CheckCircle2],
    shipped: ["Em trânsito", "logistics-flex", Truck],
    ready_to_ship: ["Pronto para envio", "caution", PackageCheck],
    pending: ["Pendente", "caution", Clock],
    handling: ["Em preparação", "caution", PackageCheck],
    not_delivered: ["Não entregue", "negative", XCircle],
    cancelled: ["Cancelado", "negative", Ban],
  } as const
  const entry = status ? labels[status as keyof typeof labels] : null
  if (!entry)
    return (
      <span className="bc-chip neutral" title={status ?? undefined}>
        <CircleHelp size={13} /> Não verificado
      </span>
    )
  const [label, tone, Icon] = entry
  return (
    <span className={`bc-chip ${tone}`}>
      <Icon size={13} />
      {label}
    </span>
  )
}
