import { Check } from "lucide-react"
import "./access-progress.css"

const stages = [
  ["signup", "Cadastro"],
  ["plan", "Plano"],
  ["payment", "Pagamento"],
  ["start", "Primeiro uso"],
] as const

export function AccessProgress({ stage }: { stage: (typeof stages)[number][0] }) {
  const current = stages.findIndex(([id]) => id === stage)
  return (
    <ol className="bc-access-progress" aria-label="Etapas do primeiro acesso">
      {stages.map(([id, label], index) => (
        <li key={id} aria-current={stage === id ? "step" : undefined} data-done={index < current}>
          {index < current && <Check aria-hidden size={13} strokeWidth={2.6} />}
          {label}
          {index < current && <span className="sr-only"> · etapa concluída</span>}
        </li>
      ))}
    </ol>
  )
}
