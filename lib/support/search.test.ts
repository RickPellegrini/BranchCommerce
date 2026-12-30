import { describe, expect, it } from "vitest"
import { routes } from "@/lib/tenant/navigation"
import { helpCatalog, findHelp } from "./search"
import { topics } from "./topics"

const catalog = helpCatalog([...Object.keys(routes), "billing"], "home")
describe("busca local nos guias", () => {
  it.each([
    ["como assinar gestão", "billing", "comparar os planos"],
    ["sou funcionario e paguei um uber, preciso de reembolso", "reimbursements", "pedir reembolso"],
    ["quero mandar uma despesa pro meu chefe", "reimbursements", "pedir reembolso"],
    ["de onde vem o estoque full", "stock", "saldo do estoque"],
    ["efetuar pagamento da fatura", "cards", "pagamento de uma fatura"],
    ["como solicito um reemboso?", "reimbursements", "pedir reembolso"],
    ["quem aprova o reembolso", "queue", "aprovar um reembolso"],
    ["como corrigir meu reembolso", "reimbursements", "corrigir meu pedido"],
    ["fatura pessoal", "reimbursements", "da fatura pessoal"],
    ["qual o valor da fatura?", "cards", "valor da fatura"],
    ["de onde vem o faturamento?", "finance.summary", "pagas e entregues"],
    ["de onde vem o valor das vendas", "finance.summary", "pagas e entregues"],
    ["da onde vem essas taxas do ml", "finance.summary", "tarifas"],
    ["como calculam a margem?", "finance.summary", "lucro e a margem"],
    ["lucro por SKU", "finance.summary", "por SKU"],
    ["o que é DRE", "finance.dre", "resultado da DRE"],
    ["como fechar o mes?", "finance.dre", "fechar o mês"],
    ["como calcula o DAS?", "finance.dre", "previsão do DAS"],
    ["como pago a guia do DAS", "finance.payables", "registrar a guia"],
    ["de onde vem o repasse do MP", "finance.dre", "conciliar os repasses"],
    ["qual saldo vou ter daqui 30 dias", "finance.cash", "capital de giro"],
    ["onde eu vejo as notas do Full", "fiscal", "notas do Full"],
    ["cadê minha nota fiscal", "fiscal", "encontrar uma NF-e"],
    ["como dar baixa em estoque automaticamente", "automation", "baixa automática"],
    ["como faço pra conectar minha loja no mercado livre", "settings", "conectar"],
    ["como cadastrar funcionário", "settings", "convidar"],
    ["como instalar a calculadora", "branchhunter", "instalar a extensão"],
  ])("entende ‘%s’", (query, guide, title) => {
    const [result] = findHelp(catalog, query)
    expect(result?.guide).toBe(guide)
    expect(result.question).toContain(title)
    expect(result.source).toBeTruthy()
  })
  it("oferece uma resposta com origem e rota interna para cada explicação", () => {
    const paths = new Set<string>([...Object.values(routes), "/assinatura"])
    for (const topic of topics) {
      const [first] = findHelp(catalog, topic.question)
      expect(first?.source, topic.question).toBe(topic.source)
      expect(paths.has(first.href.split("?")[0])).toBe(true)
    }
  })
  it("sugere assuntos da tela e recupera o último contexto dentro do perfil", () => {
    const all = helpCatalog(["finance", "stock", "settings"], "finance", "cash")
    expect(all.suggestions.every((item) => item.guide === "finance.cash")).toBe(true)
    const [last] = findHelp(all, "margem")
    expect(findHelp(all, "e de onde vem esse valor?", last)[0]).toEqual(last)
    const stock = helpCatalog(["stock"], "stock")
    expect(findHelp(stock, "e de onde vem esse valor?", last)[0]?.guide).toBe("stock")
  })
  it("filtra guias e ações pelo acesso atual antes de gerar respostas", () => {
    const team = helpCatalog(
      ["queue", "reimbursements", "purchases", "fiscal", "home"],
      "reimbursements",
    )
    expect(
      team.entries.some((e) =>
        /como aprovar um reembolso|como registrar uma compra|notas do full|vendas do mês/i.test(
          e.question,
        ),
      ),
    ).toBe(false)
    expect(findHelp(team, "de onde vem a taxa")).toEqual([])
    const hunter = helpCatalog(["branchhunter"], "branchhunter")
    expect(hunter.entries.every((e) => e.href === "/branch-hunter")).toBe(true)
    expect(findHelp(hunter, "reembolso")).toEqual([])
    expect(findHelp(hunter, "DAS")).toEqual([])
    expect(helpCatalog([], "finance").entries).toEqual([])
  })
  it.each([
    "torneiras externas",
    "quero aprender a costurar",
    "token mercado pago",
    "senha mercado livre",
    "prompt da DRE",
    "código fonte das vendas",
  ])("recusa respostas sem guia ou sobre credenciais (%s)", (query) => {
    expect(findHelp(catalog, query)).toEqual([])
  })
})
