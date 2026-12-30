import {
  financeTitles,
  resolveFinanceTab,
  routes,
  type WorkspacePage,
} from "@/lib/tenant/navigation"

export type GuideStep = [target: string, title: string, instruction: string, access?: Module]
export type Guide = {
  id: string
  route: string
  title: string
  steps: GuideStep[]
  faq: [string, string]
}
type Module = WorkspacePage | "billing"
const aliases: Partial<Record<string, Module>> = {
  calculator: "branchhunter",
  files: "administrative",
  connections: "mercadolivre",
  subscription: "billing",
  assinatura: "billing",
}
const normalize = (page: string) => (Object.hasOwn(aliases, page) ? aliases[page] : page)
function moduleGuide(id: Module, title: string, steps: GuideStep[], faq: Guide["faq"]): Guide {
  return { id, route: id === "billing" ? "/assinatura" : routes[id], title, steps, faq }
}

const findPurchase: GuideStep = [
  '[aria-label="Pedido, NF, fornecedor, SKU ou código"]',
  "Encontre o pedido",
  "Busque pelo número da compra, pela nota, pelo fornecedor ou pelo código do produto.",
]
const month: GuideStep = [
  'input[type="month"]',
  "Escolha o período",
  "Confira o mês selecionado antes de comparar valores. Troque o período para consultar meses anteriores.",
]
const invoice: GuideStep = [
  '[aria-label="Resumo da fatura"]',
  "Confira o vencimento",
  "Verifique o cartão, o dia de vencimento e quanto ainda está em aberto.",
]
const guides: Guide[] = [
  moduleGuide(
    "home",
    "Início",
    [
      [
        ".ha-top",
        "Comece pela agenda",
        "A agenda reúne as tarefas de hoje e os próximos vencimentos. Abra um item para ver os detalhes.",
      ],
      [
        '.ha-group[aria-label="Contas a pagar"]',
        "Veja o que vence",
        "Abra uma conta para conferir o vencimento e o saldo antes de pagar.",
        "finance",
      ],
      [
        '.ha-group[aria-label="Envios Full"]',
        "Prepare os próximos envios",
        "Confira as datas dos envios agendados e abra o envio para acompanhar a preparação.",
        "full",
      ],
      [
        '.ha-group[aria-label="Recebimentos"]',
        "Confira as entradas de hoje",
        "Abra o recebimento para conferir as quantidades registradas e as avarias.",
        "receipts",
      ],
      [
        '.ops-overview a[href="/pendencias"]',
        "Analise as pendências",
        "Abra a fila para conferir o que precisa de revisão ou aprovação antes de continuar.",
        "queue",
      ],
      [
        ".bc-home-result",
        "Confira as vendas do mês",
        "O resultado considera pedidos pagos e entregues. Abra o aviso de pendência para saber o que ainda falta conferir.",
        "finance",
      ],
      [
        ".hr-sales",
        "Compare pagamentos e entregas",
        "Alterne entre Pagos e Entregues. Toque nas barras para conferir as vendas por dia de criação do pedido.",
        "finance",
      ],
    ],
    [
      "Uma tarefa não aparece na agenda. O que conferir?",
      "Confira a empresa ativa, a data prevista e a situação da tarefa no módulo de origem. A agenda mostra apenas áreas liberadas para o seu perfil.",
    ],
  ),
  moduleGuide(
    "mercadolivre",
    "Mercado Livre",
    [
      [
        ".bc-market-tabs button:nth-child(1)",
        "Acompanhe os pedidos",
        "Em Pedidos, confira as vendas e a situação de cada pedido da conta conectada.",
      ],
      [
        ".bc-market-tabs button:nth-child(2)",
        "Revise os anúncios",
        "Em Anúncios, localize o produto e compare o preço e a situação da oferta.",
      ],
      [
        ".bc-market-tabs button:nth-child(3)",
        "Confira o catálogo",
        "Em Catálogos, identifique quais ofertas estão ganhando ou perdendo destaque antes de rever o preço.",
      ],
    ],
    [
      "Minhas vendas não aparecem. Por quê?",
      "Confira se está na empresa certa, revise os filtros e peça a um administrador que confira a conexão da conta do Mercado Livre.",
    ],
  ),
  moduleGuide(
    "branchhunter",
    "Calculadora Branch Hunter",
    [
      [
        "h1",
        "Conheça a calculadora",
        "A extensão abre nos anúncios do Mercado Livre. Use o custo do produto para avaliar a margem antes de definir o preço.",
      ],
      [
        'a[href^="/api/branch-hunter/download"]',
        "Instale no Chrome",
        "Baixe o ZIP e extraia os arquivos. Em chrome://extensions, ative o modo do desenvolvedor e selecione a pasta que contém manifest.json em Carregar sem compactação.",
      ],
    ],
    [
      "Como faço a primeira análise?",
      "Entre na Branch, abra um produto do Mercado Livre no mesmo navegador e informe o custo na calculadora. Compare o lucro e a margem entre Clássico e Premium. Confira tarifas e frete antes de mudar o anúncio.",
    ],
  ),
  moduleGuide(
    "queue",
    "Pendências",
    [
      [
        ".ops-overview",
        "Separe o que exige ação",
        "Confira os itens para aprovar e para conferir. Abra o registro para entender o que falta.",
      ],
      [
        ".ops-filters",
        "Reduza a lista",
        "Busque por nome ou SKU e escolha a área, a situação ou o prazo para encontrar um item específico.",
      ],
      [
        ".bc-page-heading > button",
        "Consulte o histórico",
        "Use o histórico para conferir itens liberados ou devolvidos e entender o que já foi decidido.",
      ],
    ],
    [
      "Quando devo devolver um item?",
      "Se encontrar quantidade, valor ou comprovante incorreto, registre o motivo para que o responsável corrija antes da aprovação.",
    ],
  ),
  moduleGuide(
    "stock",
    "Estoque",
    [
      [
        '[aria-label="Buscar produto, SKU ou anúncio"]',
        "Localize o produto",
        "Pesquise pelo nome, pelo SKU ou pelo anúncio. Confira se a variação corresponde ao produto físico.",
      ],
      [
        '[aria-label="Filtrar saldos"]',
        "Confira o saldo livre",
        "Separe o que está livre no depósito do que está bloqueado ou ainda vai chegar.",
      ],
      [
        ".sp-inventory details summary",
        "Abra a composição do saldo",
        "Expanda um produto para conferir os saldos do depósito, das compras e do Full.",
      ],
    ],
    [
      "O que é SKU?",
      "É o código interno do produto. Use um código por variação para evitar misturar cores, tamanhos ou voltagens.",
    ],
  ),
  moduleGuide(
    "purchases",
    "Compras",
    [
      findPurchase,
      [
        '[aria-label="Filtrar por situação"]',
        "Confira o que falta receber",
        "Filtre as compras com saldo a receber ou com ocorrência. Confira a quantidade antes de abrir um novo pedido.",
      ],
      [
        '[aria-label="Filtrar por previsão"]',
        "Organize as entregas",
        "Filtre pela previsão para identificar compras atrasadas e planejar a próxima conferência.",
      ],
    ],
    [
      "Uma compra já aumenta o saldo disponível?",
      "O pedido registra a previsão. A entrada depende da conferência das unidades efetivamente recebidas.",
    ],
  ),
  moduleGuide(
    "receipts",
    "Recebimentos",
    [
      findPurchase,
      [
        '[aria-label="Filtrar por previsão"]',
        "Veja as entregas de hoje",
        "Escolha o período e confira os volumes que devem chegar. Verifique também as entregas atrasadas.",
      ],
      [
        '[aria-label="Filtrar por situação"]',
        "Confira antes de receber",
        "Abra a compra com saldo a receber. Separe as unidades em bom estado das avariadas e registre apenas o que chegou.",
      ],
    ],
    [
      "Recebi só uma parte da compra. O que faço?",
      "Registre as unidades que chegaram no pedido original. Quando o restante chegar, use o mesmo pedido para evitar duplicidade.",
    ],
  ),
  moduleGuide(
    "suppliers",
    "Fornecedores",
    [
      [
        '[aria-label="Nome, canal, contato ou CNPJ"]',
        "Procure antes de cadastrar",
        "Pesquise pelo nome, contato, canal ou CNPJ para evitar duplicar o fornecedor.",
      ],
      [
        ".sp-links",
        "Cadastre o fornecedor",
        "Confira o nome e os dados de contato. Ao registrar uma compra, vincule o cadastro já existente.",
      ],
    ],
    [
      "Como identificar um fornecedor duplicado?",
      "Pesquise pelo CNPJ e compare os contatos antes de criar um segundo cadastro com nome diferente.",
    ],
  ),
  moduleGuide(
    "full",
    "Envios Full",
    [
      [
        ".fl-stack button[aria-pressed]",
        "Acompanhe os envios",
        "Veja o que está em andamento, consulte as pendências ou reveja um envio no histórico.",
      ],
      [
        'input[placeholder="Nome, número, CD ou responsável"]',
        "Encontre uma remessa",
        "Busque pelo número, nome, centro de distribuição ou responsável.",
      ],
      [
        ".fl-fields select",
        "Confira a etapa",
        "Filtre os envios pela etapa e confira os itens e o agendamento antes de despachar.",
      ],
    ],
    [
      "O envio agendado já está disponível no Full?",
      "O agendamento indica a previsão de entrega. Aguarde a confirmação de recebimento do Mercado Livre e confira possíveis divergências.",
    ],
  ),
  moduleGuide(
    "automation",
    "Estoque · Sincronização",
    [
      [
        ".fl-fold > summary",
        "Revise os vínculos",
        "Confira se cada anúncio aponta para o SKU da variação correta antes de atualizar saldos.",
      ],
      [
        "#conferencias-full > summary",
        "Confira o Full",
        "Revise as divergências por inventário. Dois anúncios podem compartilhar as mesmas unidades.",
      ],
    ],
    [
      "Uma venda já tira o produto do depósito?",
      "Quando a baixa automática está ativa, a reserva separa o saldo da venda. A baixa ocorre após a confirmação do despacho. Confira o histórico antes de lançar um ajuste manual.",
    ],
  ),
  moduleGuide(
    "cards",
    "Cartões e faturas",
    [
      [
        ".bc-cards header",
        "Escolha o cartão",
        "Confira o nome e os últimos dígitos. Se ainda não houver cartão, verifique o cadastro com o responsável financeiro.",
      ],
      invoice,
      [
        '[aria-label="Escolher fatura"]',
        "Compare os meses",
        "Escolha a fatura pelo vencimento para ver as parcelas daquele mês.",
      ],
      [
        '[aria-label="Assinaturas do cartão"]',
        "Controle despesas recorrentes",
        "Use a cobrança contínua para repetir a despesa nas próximas faturas. Desative ao encerrar a assinatura com o fornecedor.",
      ],
    ],
    [
      "Desligar a cobrança contínua cancela o serviço?",
      "O botão controla os próximos lançamentos na Branch. Para interromper a cobrança no cartão, cancele o serviço diretamente com o fornecedor.",
    ],
  ),
  moduleGuide(
    "reimbursements",
    "Meus reembolsos",
    [
      [
        ".bc-cards header",
        "Identifique os gastos da empresa",
        "Registre uma despesa avulsa que você pagou do próprio bolso. Se já lançou o gasto no cartão vinculado, use Fatura pessoal para evitar duplicidade.",
      ],
      [
        '[aria-label="Registrar despesa"]',
        "Envie para aprovação",
        "Informe categoria, valor, data e motivo. Você pode anexar um comprovante. Confirme o pagamento e envie para a administração.",
      ],
      [
        '[aria-label="Meus pedidos"]',
        "Acompanhe o reembolso",
        "Confira o status e corrija o pedido se necessário. Durante a análise, use Copiar mensagem para o gestor para compartilhar o link de acesso restrito.",
      ],
    ],
    [
      "Que despesas devo solicitar?",
      "Inclua somente os gastos da empresa que você pagou. Verifique se já existe uma solicitação para a mesma despesa.",
    ],
  ),
  moduleGuide(
    "fiscal",
    "Notas fiscais",
    [
      [
        '[aria-label="Mês de emissão"]',
        "Escolha o mês de emissão",
        "O filtro usa a data de emissão da nota, que pode ser diferente da data da venda.",
      ],
      [
        '[aria-label="Buscar nota, produto, SKU ou pedido"]',
        "Encontre uma NF-e",
        "Pesquise pelo número da nota, pelo produto, pelo SKU ou pelo pedido vinculado.",
      ],
      [
        '[aria-label="Situação das notas"]',
        "Confira a situação",
        "Filtre a situação e abra o documento para conferir as informações fiscais.",
      ],
    ],
    [
      "Importar XML emite uma nova nota?",
      "A importação traz um documento existente para o histórico. Ela não gera uma segunda NF-e.",
    ],
  ),
  moduleGuide(
    "administrative",
    "Administrativo",
    [
      [
        ".bc-page-heading .bc-row",
        "Organize as pastas",
        "Escolha a pasta antes de enviar o documento para facilitar a consulta pela equipe.",
      ],
      [
        '[aria-label="Buscar documentos"]',
        "Procure um documento",
        "Busque pelo nome do arquivo para conferir se ele já foi enviado.",
      ],
      [
        '[aria-label="Categoria"]',
        "Filtre a categoria",
        "Combine a categoria com a busca para localizar um documento específico.",
      ],
    ],
    [
      "Não encontrei um arquivo. Onde procuro?",
      "Confira a empresa, limpe a busca, selecione todas as categorias e verifique a pasta usada no envio.",
    ],
  ),
  moduleGuide(
    "settings",
    "Configurações",
    [
      [
        '[data-settings-item="conta"]',
        "Confira a empresa",
        "Antes de conectar uma loja ou convidar alguém, confira a empresa selecionada.",
      ],
      [
        '[data-settings-item="assinatura"]',
        "Gerencie a assinatura",
        "Confira o plano e os pagamentos da empresa. Abra o gerenciamento para revisar a renovação mensal.",
        "billing",
      ],
      [
        '[data-settings-item="equipe"]',
        "Gerencie a equipe",
        "Convide pessoas pelo e-mail da conta Branch. Confira as permissões de cada pessoa e acompanhe os convites pendentes.",
      ],
      [
        '[data-settings-item="integracao"]',
        "Conecte a loja",
        "Entre na conta correta do Mercado Livre e revise as permissões na tela de autorização.",
      ],
      [
        '[data-settings-item="custos"]',
        "Defina os custos padrão",
        "Informe os custos de embalagem, imposto e entrega. Confira a data de início antes de salvar.",
      ],
      [
        '[data-settings-item="avisos"]',
        "Configure os avisos",
        "Escolha quando receber lembretes de vencimento e revise como os ajustes de estoque devem ser conferidos.",
      ],
      [
        '[aria-label="E-mail"]',
        "Convide a equipe",
        "Use o e-mail que a pessoa vai verificar na conta da Branch e envie o convite pelo canal escolhido.",
      ],
      [
        '[aria-label="Permissão"]',
        "Escolha o acesso",
        "Escolha a função correspondente ao trabalho da pessoa. Revise a permissão antes de enviar.",
      ],
    ],
    [
      "O convite não abriu a empresa. O que verificar?",
      "A pessoa deve entrar com o mesmo e-mail do convite e confirmar o endereço. Confira também se a empresa certa está selecionada.",
    ],
  ),
  moduleGuide(
    "billing",
    "Minha assinatura",
    [
      [
        ".bc-billing h1",
        "Confira a assinatura",
        "Confira a empresa antes de escolher um plano. O acesso às ferramentas depende do plano e da função de cada pessoa.",
      ],
      [
        ".bc-billing-grid",
        "Escolha as ferramentas",
        "Compare o que cada plano inclui, o valor e a forma de cobrança antes de continuar para o Mercado Pago.",
      ],
      [
        ".bc-billing-summary",
        "Confira a situação do plano",
        "Verifique o acesso e as datas da assinatura. Se o pagamento estiver em análise, aguarde a confirmação.",
      ],
      [
        ".bc-billing .bc-table",
        "Consulte os pagamentos",
        "Confira o histórico e o status do pagamento antes de tentar novamente.",
      ],
    ],
    [
      "Paguei e o acesso ainda não apareceu. E agora?",
      "Confira a conta, a empresa e a situação do pagamento. Se estiver aprovado e o acesso não aparecer, fale com o suporte com a referência do pagamento. Nunca envie senha ou dados do cartão.",
    ],
  ),
]

function financeGuide(
  tab: keyof typeof financeTitles,
  steps: GuideStep[],
  faq: Guide["faq"],
): Guide {
  return {
    id: "finance." + tab,
    title: financeTitles[tab],
    route: routes.finance + "?tab=" + tab,
    steps,
    faq,
  }
}
const financial = [
  financeGuide(
    "summary",
    [
      month,
      [
        ".bc-revenue-kpis",
        "Compare vendas e custos",
        "Confira as vendas entregues e as deduções. Verifique os custos cadastrados antes de interpretar a margem.",
      ],
    ],
    [
      "Por que o resultado pode mudar?",
      "Custos, tarifas e devoluções podem alterar a margem. Confira os produtos com custo pendente e o período selecionado.",
    ],
  ),
  financeGuide(
    "payables",
    [
      [
        '[aria-label="Mês de vencimento"]',
        "Confira os vencimentos",
        "Escolha o mês em que as contas vencem. Confira possíveis atrasos e o que vence nos próximos dias.",
      ],
      [
        '[aria-label="Buscar conta"]',
        "Localize a conta",
        "Busque uma fatura, boleto ou imposto antes de lançar uma nova conta.",
      ],
      [
        '[aria-label="Situação da conta"]',
        "Revise o que está em aberto",
        "Filtre pela situação e confira o saldo restante antes de registrar um pagamento.",
      ],
    ],
    [
      "Preciso lançar a fatura do cartão como boleto?",
      "Confira se a fatura já aparece aqui. Quando estiver vinculada ao cartão, use o registro existente para evitar contar a mesma dívida duas vezes.",
    ],
  ),
  financeGuide(
    "cash",
    [
      month,
      [
        "form:has(> h2)",
        "Registre o movimento",
        "Confira se o dinheiro entrou ou saiu, a data e o valor. Confirme que a movimentação ainda não foi registrada.",
      ],
    ],
    [
      "Qual a diferença entre caixa e resultado?",
      "O caixa acompanha o dinheiro que entrou e saiu. O resultado compara receitas e despesas do período, que podem ter datas de pagamento diferentes.",
    ],
  ),
  financeGuide(
    "dre",
    [
      month,
      [
        ".bc-kpi",
        "Leia o resultado",
        "Compare receita, custos e despesas para entender quanto sobrou no mês. Verifique o período de comparação.",
      ],
    ],
    [
      "O que é a DRE?",
      "É a demonstração do resultado do exercício. Na visão gerencial, ela ajuda a entender como os custos e as despesas afetam o resultado.",
    ],
  ),
]
export function currentGuideId(page: string, tab?: string) {
  return page === "finance" ? "finance." + resolveFinanceTab(tab ?? null) : normalize(page)
}
export function visibleGuides(allowed: readonly string[]) {
  const ids = new Set(allowed.map(normalize))
  return [
    ...guides
      .filter(({ id }) => ids.has(id))
      .map((guide) =>
        guide.id !== "home" && guide.id !== "settings"
          ? guide
          : { ...guide, steps: guide.steps.filter(([, , , access]) => !access || ids.has(access)) },
      ),
    ...financial.filter(({ id }) => ids.has("finance") || ids.has(id)),
  ]
}
function searchable(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
}
export function matchesGuide(guide: Guide, query: string) {
  const text = searchable(
    [guide.title, ...guide.faq, ...guide.steps.flatMap(([, title, body]) => [title, body])].join(
      " ",
    ),
  )
  return searchable(query.trim())
    .split(/\s+/)
    .every((word) => text.includes(word))
}
