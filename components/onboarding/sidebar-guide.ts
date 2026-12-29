import type { FinanceTab, WorkspacePage } from "@/lib/tenant/navigation"

// The sidebar owns the order and the role-specific labels. The simulator reuses
// just these explanations without needing links to a live organization.
type Item = WorkspacePage | `finance-${FinanceTab}` | "billing" | "download"
const explanations: Partial<Record<Item, string>> = {
  home: "Comece pela agenda do dia. Abra um aviso para ir direto à tarefa que precisa de atenção.",
  queue:
    "Veja o que precisa de conferência ou aprovação. Abra um item para entender o motivo da pendência e quem deve resolver.",
  mercadolivre:
    "Acompanhe os pedidos, veja os anúncios e compare suas ofertas no catálogo. Se um produto perdeu destaque, comece por aqui.",
  stock:
    "Procure um produto pelo nome ou código. Veja quantas unidades estão livres no depósito e abra o item para comparar com o Full.",
  receipts:
    "Quando a mercadoria chegar, abra a compra e registre o que recebeu. Se vier só uma parte, o restante continua pendente.",
  fiscal:
    "Procure a nota pelo pedido ou número da NF-e. Confira a situação e o mês de emissão para localizar o documento certo.",
  full: "Planeje o envio ao centro de distribuição do Mercado Livre. Confira os produtos, as quantidades e a data agendada antes de despachar.",
  suppliers:
    "Encontre os contatos de quem fornece seus produtos. Pesquise pelo nome ou CNPJ antes de cadastrar um novo fornecedor.",
  purchases:
    "Registre o pedido ao fornecedor com os produtos, custos e previsão de entrega. Acompanhe aqui o que ainda falta chegar.",
  "finance-summary":
    "Compare vendas, tarifas e custos do mês. Se a margem parecer baixa, confira quais produtos ainda estão sem custo.",
  "finance-payables":
    "Veja em um só lugar os boletos, impostos e faturas dos cartões. Confira o vencimento e o saldo em aberto antes de registrar um pagamento.",
  "finance-cash":
    "Confira o dinheiro que entrou e saiu da empresa. Use a data do movimento para comparar os lançamentos com o extrato.",
  cards:
    "Escolha um cartão para conferir a próxima fatura, o vencimento e as parcelas. Registre também as despesas recorrentes do cartão.",
  reimbursements:
    "Acompanhe gastos da empresa pagos pela equipe. Confira os comprovantes e o que falta devolver a cada pessoa.",
  "finance-dre":
    "Veja quanto sobrou depois dos custos e das despesas. Compare o resultado de períodos diferentes para entender o que mudou.",
  administrative:
    "Organize documentos da empresa em pastas. Use a busca para encontrar um contrato, comprovante ou arquivo já enviado.",
  branchhunter:
    "Instale a calculadora no Chrome do computador. Abra um anúncio do Mercado Livre e informe o custo para estimar o lucro e a margem.",
  billing:
    "Confira seu plano, o período de acesso e os pagamentos. Nos planos mensais, você também pode gerenciar a renovação.",
  settings:
    "Personalize a empresa, gerencie a equipe e conecte a loja. Aqui também ficam os custos padrão e os avisos da operação.",
  download:
    "Baixe a extensão Branch Hunter para o Chrome do computador. A calculadora aparece nos anúncios do Mercado Livre.",
}

export function sidebarExplanation(key: string, label?: string): string {
  if (key === "purchases" && label === "Conferir compras")
    return "Confira os valores dos pedidos de compra e os documentos do fornecedor antes de lançar a despesa."
  if (key === "reimbursements" && label === "Meus reembolsos")
    return "Acompanhe as despesas da empresa que você pagou. Revise os comprovantes e veja quanto já recebeu de volta."
  return Object.hasOwn(explanations, key) ? (explanations[key as Item] ?? "") : ""
}

export type TourStep = [selector: string, title: string, body: string, group?: string]

export function sidebarSteps(menu: HTMLElement, guides: readonly { id: string }[]): TourStep[] {
  const allowed = new Set(guides.map(({ id }) => id.replace("finance.", "finance-")))
  if (allowed.has("branchhunter")) allowed.add("download")
  const steps: TourStep[] = []
  for (const link of menu.querySelectorAll<HTMLAnchorElement>("a[data-tour-module]")) {
    const { tourModule: id, tourGroup: group } = link.dataset
    if (!id || !allowed.has(id) || link.closest("[hidden]")) continue
    const label = link.textContent?.trim()
    const explanation = sidebarExplanation(id, label)
    const rect = link.getBoundingClientRect()
    if (
      !explanation ||
      !label ||
      !rect.width ||
      !rect.height ||
      getComputedStyle(link).visibility === "hidden"
    )
      continue
    steps.push([`a[data-tour-module="${id}"]`, label, explanation, group || "Conta e ferramentas"])
  }
  return steps
}
