import { ChevronDown, Receipt } from "lucide-react"
import { Section } from "@/components/workspace/primitives"

export const planNames = {
  hunter: "Branch Hunter",
  gestao: "Branch Gestão",
  mentoria: "Mentoria Seller Growth",
}
export type Plan = keyof typeof planNames

const statuses = new Map([
  ["internal", "Empresa interna"],
  ["disabled", "Cobrança desativada"],
  ["none", "Sem plano"],
  ["pending", "Pagamento pendente"],
  ["active", "Ativo"],
  ["late", "Em atraso"],
  ["cancelled", "Cancelado"],
  ["review", "Em análise"],
  ["granted", "Acesso concedido"],
  ["expired", "Encerrado"],
  ["scheduled", "Início pendente"],
  ["approved", "Aprovado"],
  ["rejected", "Recusado"],
  ["refunded", "Estornado"],
  ["charged_back", "Contestado"],
])

export function Status({ value, startsAt }: { value: string; startsAt?: number | null }) {
  const color = ["active", "granted", "approved"].includes(value)
    ? "good"
    : ["late", "charged_back", "rejected"].includes(value)
      ? "bad"
      : ["scheduled", "pending", "review"].includes(value)
        ? "warn"
        : ""
  return (
    <span className={`bc-tag ${color}`}>
      {value === "scheduled" && startsAt ? "Agendado" : (statuses.get(value) ?? "A confirmar")}
    </span>
  )
}

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
export const money = (cents: number) => currency.format(cents / 100)

const dateFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" })
export const day = (at: number) => dateFormat.format(at)

type Payment = { paymentId: string; amountCents: number; at: number; status: string; name?: string }

export function PaymentHistory({
  payments,
  admin = false,
}: {
  payments: Payment[]
  admin?: boolean
}) {
  if (!payments.length) return null
  if (!admin)
    return (
      <details className="bc-panel bc-plan-fold bc-plan-payments">
        <summary>
          <Receipt size={17} aria-hidden />
          Histórico de pagamentos
          <ChevronDown size={17} aria-hidden />
        </summary>
        <ul className="bc-table">
          {payments.map((p) => (
            <li key={p.paymentId}>
              <span>
                <strong>{day(p.at)}</strong>
                <small>Pagamento {p.paymentId}</small>
              </span>
              <Status value={p.status} />
              <strong className="bc-receipt-price">{money(p.amountCents)}</strong>
            </li>
          ))}
        </ul>
      </details>
    )
  return (
    <Section title="Pagamentos recentes" icon={<Receipt size={17} />}>
      <div className="bc-table-wrap">
        <table className="bc-table">
          <thead>
            <tr>
              <th>Data</th>
              <th>Empresa</th>
              <th>Pagamento</th>
              <th>Situação</th>
              <th className="text-right">Valor</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.paymentId}>
                <td>{day(p.at)}</td>
                <td>{p.name}</td>
                <td>{p.paymentId}</td>
                <td>
                  <Status value={p.status} />
                </td>
                <td className="text-right whitespace-nowrap tabular-nums">
                  {money(p.amountCents)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
