export const expenseCategories = [
  "Alimentação",
  "Combustível",
  "Estacionamento e pedágio",
  "Frete e entregas",
  "Hospedagem",
  "Materiais e insumos",
  "Serviços",
  "Transporte",
  "Outras despesas",
]

// The URL identifies an approval in the authenticated workspace. Never put
// the expense, claimant, amount, receipt or company in a shared message.
export function reimbursementMessage(origin: string, id: string) {
  const url = new URL("/pendencias", origin)
  url.searchParams.set("reembolso", id)
  return (
    "Olá! Enviei um pedido de reembolso da empresa. Pode conferir e aprovar no Branch Commerce? " +
    url.href
  )
}
