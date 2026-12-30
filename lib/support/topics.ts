import { settingsHref } from "@/lib/tenant/navigation"

// User-facing explanations only. A topic always belongs to one of the visible guides.
// Extra guide requirements cover actions that only a manager can perform.
export type Topic = {
  guide: string
  question: string
  terms: string
  answer: string
  source: string
  needs?: string
  href?: string
}
const summary = "finance.summary",
  dre = "finance.dre",
  cash = "finance.cash",
  bills = "finance.payables"

export const topics: Topic[] = [
  {
    guide: summary,
    question: "Qual a diferença entre vendas pagas e entregues?",
    terms:
      "vendas pedidos pagos entregues faturamento bruto receita total grafico quando periodo data ml hoje ontem",
    answer:
      "Em Pagas, a Branch soma o valor bruto dos pedidos pagos. Em Entregues, entram só os que também têm entrega confirmada. As duas visões agrupam pelo dia de criação do pedido, no horário de São Paulo. Uma venda de janeiro entregue em fevereiro atualiza janeiro.",
    source: "Pedidos e situação dos envios da conta conectada ao Mercado Livre.",
  },
  {
    guide: summary,
    question: "Como a Branch calcula o lucro e a margem?",
    terms: "lucro margem calcular rentabilidade resultado vendas custo percentual liquidar",
    answer:
      "Do bruto entregue, desconte mercadoria, tarifas, frete, embalagem, entrega própria, impostos e outras despesas. Margem é o lucro dividido pelo bruto, vezes 100. Por exemplo, R$ 20 sobre R$ 100 dá 20%. Confira custos pendentes antes de interpretar a prévia.",
    source: "Vendas entregues, custos cadastrados e despesas do período.",
  },
  {
    guide: summary,
    question: "Onde confiro o lucro por SKU?",
    terms: "sku produto rentabilidade anuncio prejuizo margem item variacao rateio",
    answer:
      "Abra a rentabilidade por SKU e filtre os itens com prejuízo ou custos incompletos. A análise rateia valores compartilhados. Ela exclui Ads e despesas gerais, por isso o total pode diferir do resultado do mês.",
    source:
      "Itens dos pedidos entregues, SKU ou anúncio e variação, custos e valores de cada envio.",
  },
  {
    guide: summary,
    question: "De onde vêm as tarifas do Mercado Livre?",
    terms: "tarifas taxas comissao custo vender venda marketplace ml",
    answer:
      "A Branch multiplica a tarifa unitária de cada item pela quantidade e soma os itens dos pedidos entregues. Em Vendas detalhadas, procure o pedido para conferir. A tarifa do anúncio é uma referência para simular preços.",
    source: "Tarifa de venda informada pelo Mercado Livre em cada item do pedido.",
  },
  {
    guide: summary,
    question: "Como é calculado o frete do vendedor?",
    terms: "frete vendedor comprador custo envio cobrado compartilhado transporte desconto",
    answer:
      "A Branch usa o custo cobrado do vendedor e conta cada envio uma única vez no mês, mesmo quando há mais de um pedido no pacote. A cobrança ao comprador é separada. Se faltar confirmação, confira o envio em Vendas detalhadas.",
    source: "Detalhes de custo do envio no Mercado Livre, identificados pelo vendedor.",
  },
  {
    guide: summary,
    question: "Como conferir o repasse Flex ou Turbo?",
    terms: "flex turbo contrato motoboy entrega propria credito frete logistica repasse",
    answer:
      "Abra Vendas detalhadas, localize o envio e confira o custo contratado e o repasse comprovado. O custo próprio é o contrato menos o repasse, por envio. Sem o crédito confirmado, a prévia pode mostrar o custo antes do repasse.",
    source: "Modalidade de envio do Mercado Livre e valores cadastrados para a entrega.",
  },
  {
    guide: summary,
    question: "Por que aparece custo pendente?",
    terms: "cmv mercadoria compra custo faltando pendente incompleto produto cadastrar vigencia",
    answer:
      "Abra Vendas detalhadas e confira o produto, a variação e a data do pedido. Verifique se há custo válido para essa data ou recebimento a conferir. Um custo ausente fica pendente para evitar que o lucro fique maior do que o real.",
    source: "Histórico de custos do produto e registros de recebimento vinculados à venda.",
  },
  {
    guide: dre,
    question: "De onde vem o resultado da DRE?",
    terms:
      "dre demonstrativo demonstracao resultado exercicio gerencial operacional custos receita calculo",
    answer:
      "A DRE gerencial começa com a receita dos pedidos entregues, desconta os custos das vendas e soma as receitas ou subtrai as despesas selecionadas na conciliação do caixa. Abra as linhas para conferir os componentes do mês.",
    source:
      "Pedidos e envios do Mercado Livre, custos da empresa, impostos e seleção salva do caixa.",
  },
  {
    guide: dre,
    question: "Como conciliar os repasses do Mercado Pago?",
    terms:
      "mercadopago mp conciliacao repasse liberado liquido tarifa diferenca estorno pagamento conferir receber dinheiro chega conta",
    answer:
      "Abra Conciliação com o Mercado Pago e filtre Só para revisar. O esperado é o valor do pedido menos a tarifa de venda e o frete do vendedor. Compare com o líquido informado no pagamento. Reembolsos e vínculos duvidosos exigem revisão. A consulta não lança dinheiro no caixa.",
    source:
      "Pedidos do Mercado Livre e pagamentos identificados na conta conectada do mesmo vendedor.",
  },
  {
    guide: dre,
    question: "Como fechar o mês na DRE?",
    terms: "fechar mes fechamento auditoria bloqueio anterior competencia pendencias",
    answer:
      "Escolha um mês encerrado e abra Auditoria e fechamento. Confira pedidos, entregas, custos, DAS, caixa e repasses. Use Conferir nas pendências e salve as alterações. Com as verificações concluídas, quem tem permissão pode confirmar e fechar o mês.",
    source:
      "O fechamento confere novamente as vendas e os pagamentos e compara os valores com a apuração salva.",
  },
  {
    guide: dre,
    question: "Como é calculada a previsão do DAS?",
    terms: "das imposto simples nacional guia calculo aliquota rbt12 faixa anexo impostos",
    answer:
      "A simulação multiplica a base do mês pela alíquota efetiva. A faixa usa o histórico de faturamento e a abertura do CNPJ. Se faltarem dados, confira se foi usada a taxa cadastrada. A guia registrada substitui a previsão na competência. Confirme o valor oficial no PGDAS-D.",
    source:
      "Histórico preenchido ou importado de vendas pagas e simulação de revenda comum do Anexo I.",
  },
  {
    guide: dre,
    question: "Como incluir despesas do caixa sem duplicar?",
    terms: "conciliar caixa despesas duplicadas repetidas ajustes selecao excluir duplicidade",
    answer:
      "Revise os grupos na conciliação do caixa, selecione apenas os complementos que ainda não entraram nos custos e confirme a seleção. Compras de estoque, parcelas vinculadas e impostos têm tratamento separado. Confira possíveis repetições antes de fechar.",
    source: "Lançamentos classificados por categoria e vínculo com contas, cartões e impostos.",
  },
  {
    guide: dre,
    question: "Onde entram os gastos com Ads?",
    terms: "ads publicidade campanha anuncios patrocinados marketing productads outras despesas",
    answer:
      "Abra Outras despesas e Ads e confira o período. Compare o gasto das campanhas com os valores já lançados antes de informar o total. Se o total mensal divergir da soma diária completa, revise os registros.",
    source: "Consulta de Product Ads e despesas informadas no período.",
  },
  {
    guide: cash,
    question: "Como simular o saldo e o capital de giro?",
    terms:
      "fluxo caixa futuro projecao prever simular capital giro saldo reserva 30 60 90 dias recebiveis",
    answer:
      "Abra Simular saldo e capital de giro. Informe o saldo inicial temporário e escolha o prazo. O saldo projetado soma entradas e desconta saídas. Consulte os repasses para incluir previsões líquidas com data. Sem saldo inicial, confira a variação e a reserva necessária.",
    source:
      "Contas, faturas e previsões cadastradas. Os repasses opcionais vêm de vendas do mês atual e anterior.",
  },
  {
    guide: cash,
    question: "Como lançar uma entrada ou saída no caixa?",
    terms:
      "caixa registrar adicionar criar novo lancamento movimento receita despesa saida entrada saldo",
    answer:
      "Em Novo lançamento, escolha entrada ou despesa, categoria, data e valor. Confira se a movimentação já foi registrada. Para quitar uma dívida cadastrada, use a própria conta. O resultado do caixa é a soma das entradas menos as saídas registradas.",
    source: "Movimentações da empresa por data, incluindo baixas registradas no sistema.",
  },
  {
    guide: bills,
    question: "Como cadastrar um boleto ou uma conta?",
    terms: "boleto registrar novo conta pagar vencimento despesa fixa",
    answer:
      "Em Contas a pagar, selecione Nova conta e informe o tipo, o nome, o valor e o vencimento. Confira antes se a conta já existe. Para faturas de cartão vinculadas, use o registro gerado pelo cartão.",
    source: "Contas cadastradas pela equipe e faturas vinculadas.",
  },
  {
    guide: bills,
    question: "Como pagar uma conta ou boleto?",
    terms: "contas pagar boleto vencido quitar pagamento parcial baixa comprovante liquidar divida",
    answer:
      "Encontre a conta pelo mês de vencimento, confira o saldo em aberto e siga a aprovação indicada. Depois de pagar pelo banco, registre o valor e a data da baixa. Um pagamento parcial reduz o saldo. Evite lançar a saída de novo no caixa.",
    source:
      "Valor da conta menos as baixas já registradas. A Branch registra a operação, sem executar uma transferência bancária.",
  },
  {
    guide: bills,
    question: "Onde vejo o que vence hoje?",
    terms: "agenda vencimentos contas atrasadas lembrete alerta prazo calendario dia",
    answer:
      "Abra a agenda de pagamentos e confira as vencidas, as de hoje e as próximas. As previsões do cartão são indicadas separadamente. Os avisos antecipados seguem os dias escolhidos pela empresa.",
    source: "Contas em aberto, previsões de faturas e preferências de avisos.",
    href: "/financeiro?tab=payables&due=1&agenda=1",
  },
  {
    guide: "cards",
    question: "Como conferir o valor da fatura do cartão?",
    terms:
      "fatura cartao credito parcelas parcelamento saldo fechamento data calcular juros estorno",
    answer:
      "Escolha o cartão e a fatura pelo vencimento. Confira as parcelas daquele ciclo, os encargos e os créditos. A compra parcelada distribui o valor pelos ciclos. Ao pagar uma fatura vinculada, registre a baixa uma vez para evitar duplicidade.",
    source: "Lançamentos do cartão, parcelas, ajustes e pagamentos do ciclo.",
  },
  {
    guide: "reimbursements",
    question: "Como pedir reembolso de uma despesa?",
    terms:
      "reembolso solicitar pedir enviar despesa avulsa gasto pessoal colaborador funcionario dinheiro proprio recibo comprovante paguei",
    answer:
      "Em Nova despesa, informe categoria, valor, data e motivo. Anexe o comprovante se tiver, confirme que usou recursos próprios e selecione Enviar para aprovação. Se o gasto já está numa fatura pessoal enviada, evite solicitá-lo novamente.",
    source: "A solicitação fica em Meus pedidos. O gestor autorizado recebe o aviso no sino.",
  },
  {
    guide: "reimbursements",
    question: "Como acompanhar ou corrigir meu pedido?",
    terms:
      "reembolso acompanhar corrigir devolvido gestor superior chefe status pedido aprovado mensagem",
    answer:
      "Abra Meus pedidos e confira a situação e o motivo da decisão. Se o pedido voltou para correção, ajuste as informações e reenvie. Para lembrar o responsável, use Copiar mensagem para o gestor. Aprovação e pagamento são etapas distintas.",
    source: "Histórico das suas solicitações, decisões e pagamentos registrados pela empresa.",
  },
  {
    guide: "queue",
    needs: "settings",
    question: "Como aprovar um reembolso?",
    terms: "aprovar reembolso autorizar gestor superior revisao despesa avulsa solicitacao",
    answer:
      "No sino, abra Reembolsos para aprovar e selecione o pedido. Confira o valor e os comprovantes. Em despesa avulsa, informe a conta da empresa. Confirme a aprovação ou devolva com o motivo. Outra pessoa autorizada precisa aprovar se você pediu ou vai receber.",
    source: "Fila da empresa ativa. A aprovação libera o pagamento para registro pelo financeiro.",
  },
  {
    guide: "queue",
    question: "Onde encontro minhas notificações?",
    terms: "sino notificacoes avisos fila pendencias tarefas alerta historico",
    answer:
      "Abra o sino no topo da página. Selecione um aviso para ir à origem. Em Pendências, use os filtros de área e situação ou consulte o histórico para conferir decisões.",
    source: "Tarefas, prazos e avisos da empresa ativa liberados para seu perfil.",
  },
  {
    guide: "fiscal",
    question: "Como encontrar uma NF-e pelo pedido?",
    terms: "nfe nota fiscal xml buscar procurar encontrar vincular pacote pedido emissao",
    answer:
      "Selecione o mês de emissão e pesquise pelo número da nota, SKU ou pedido. Confira a situação e o vínculo. A emissão pode ser de um mês diferente da venda. Importar um XML existente não gera outra nota.",
    source: "Arquivo de notas da empresa, com os documentos importados, vínculos e cancelamentos.",
  },
  {
    guide: "fiscal",
    needs: "settings",
    question: "Como conferir as notas do Full?",
    terms: "full nfe notas fiscais xml importar automatico divergencia historico pacote",
    answer:
      "Quando a área Notas do Full estiver disponível, confira a situação da conexão e os pedidos pendentes ou em revisão. Abra a divergência e compare o pedido e o documento antes de solicitar nova busca.",
    source: "Histórico fiscal e pedidos Full da conta do vendedor configurada.",
  },
  {
    guide: "stock",
    question: "De onde vem o saldo do estoque?",
    terms:
      "estoque saldo livre disponivel full deposito fisico bloqueado reservado reposicao produto",
    answer:
      "Procure o produto pelo nome ou SKU e expanda a composição do saldo. Separe as unidades disponíveis das reservadas e bloqueadas. Confira o depósito e o Full separadamente. Uma compra ainda em trânsito não é saldo livre.",
    source:
      "Entradas conferidas, saídas, reservas, ajustes e saldos do Full disponíveis para o produto.",
  },
  {
    guide: "full",
    question: "Como acompanhar um envio Full?",
    terms: "full remessa envio coleta mercado livre reserva despacho transito saldo disponivel",
    answer:
      "Encontre a remessa, confira o centro de distribuição, a data e a etapa. A reserva separa os itens para envio. Após o despacho, acompanhe o recebimento e as divergências antes de tratar as unidades como disponíveis no Full.",
    source: "Remessas, separação no depósito e confirmação de recebimento pelo Mercado Livre.",
  },
  {
    guide: "automation",
    question: "Quando uma venda dá baixa automática no estoque?",
    terms:
      "sincronizar vincular anuncios baixa automatica estoque simulacao reserva descontar venda saldo",
    answer:
      "Confira os vínculos de anúncio e variação com o produto correto. Com a baixa automática ativa, a reserva separa as unidades e o despacho confirma a saída. Em simulação, confira o resultado antes de ativar. Verifique o histórico para evitar uma segunda baixa.",
    source: "Vendas e envios do Mercado Livre vinculados aos produtos do depósito.",
  },
  {
    guide: "receipts",
    question: "Como registrar um recebimento parcial?",
    terms: "receber compra entrada estoque avaria avariada entrega parcial fornecedor conferencia",
    answer:
      "Encontre a compra e registre somente o que chegou. Separe unidades boas e avariadas e confira a divergência. Use o mesmo pedido quando o restante chegar.",
    source: "Itens comprados, notas vinculadas e quantidades conferidas no recebimento.",
  },
  {
    guide: "settings",
    question: "Como conectar o Mercado Livre?",
    terms:
      "integracao conectar vincular loja conta vendedor autorizacao mercado livre ml reconectar sincronizar",
    answer:
      "Confira a empresa ativa. Em Integração, inicie a conexão, entre na conta correta do vendedor e revise as permissões antes de autorizar. Volte à Branch e confira a situação da integração.",
    source: "Autorização da conta do vendedor para a empresa selecionada.",
    href: settingsHref("integracao"),
  },
  {
    guide: "settings",
    question: "Como mudar custos de embalagem e impostos?",
    terms: "configurar custos padrao embalagem imposto aliquota data vigencia entrega flex turbo",
    answer:
      "Abra Custos e informe desde quando os valores são válidos. Confira embalagem por unidade, imposto e custo próprio por envio. Verifique também os valores específicos do produto, que podem prevalecer sobre o padrão.",
    source: "Histórico de custos com data de vigência e configurações do produto.",
    href: settingsHref("custos"),
  },
  {
    guide: "settings",
    question: "Como convidar alguém para a equipe?",
    terms:
      "convidar adicionar usuario colaborador membro equipe acesso permissao perfil funcionario",
    answer:
      "Em Equipe, informe o e-mail que a pessoa usa na Branch, escolha a permissão e envie o convite. A pessoa deve confirmar esse mesmo endereço e selecionar a empresa correta.",
    source: "Convites e permissões da empresa ativa.",
    href: settingsHref("equipe"),
  },
  {
    guide: bills,
    question: "Como registrar a guia do DAS?",
    terms: "das pagar registrar guia mensal lembrete imposto boleto",
    answer:
      "Em Contas a pagar, abra DAS mensal e confira a competência. Se já recebeu o documento, use Registrar guia e preencha os valores. O lembrete avisa sobre a competência anterior. A saída entra no caixa quando você registrar o pagamento.",
    source: "Guia registrada para a competência e baixa da conta na data do pagamento.",
  },
  {
    guide: "cards",
    needs: "finance.payables",
    question: "Como registrar o pagamento de uma fatura?",
    terms: "pagar pagamento quitar efetuar baixar fatura cartao",
    answer:
      "Abra o cartão e escolha a fatura pelo vencimento. Se a empresa paga a fatura e ela está vinculada, use Conferir em Contas a pagar. Registre a baixa após o pagamento ao emissor. Use a conta existente para evitar duplicar a despesa.",
    source: "Fatura do cartão e pagamentos registrados na conta correspondente.",
  },
  {
    guide: "cards",
    question: "Como cadastrar um cartão?",
    terms: "cadastrar novo cartao pessoal misto empresarial titular",
    answer:
      "Use Cadastrar cartão. Informe o apelido, o titular e o tipo de uso. Confira se quem paga é a empresa ou a pessoa titular. Revise fechamento e vencimento para que as próximas parcelas apareçam no ciclo correto.",
    source: "Cadastro do cartão e datas configuradas na empresa.",
  },
  {
    guide: "reimbursements",
    question: "Como solicitar reembolso da fatura pessoal?",
    terms: "cartao fatura pessoal solicitar pedir reembolso comprovante",
    answer:
      "Se há cartão pessoal vinculado, selecione Fatura pessoal. Confira as despesas da empresa no ciclo e use Solicitar reembolso. Anexe a fatura e o comprovante do pagamento ao emissor. Use Despesa avulsa para gastos fora dessa fatura.",
    source: "Lançamentos do ciclo do cartão em seu nome e documentos anexados.",
  },
  {
    guide: "stock",
    question: "Como cadastrar um produto no estoque?",
    terms: "novo sku cadastrar produto estoque criar adicionar variacao",
    answer:
      "Primeiro procure pelo nome, SKU ou anúncio. Se ainda não existe, selecione Novo SKU. Use um código por variação. Para um saldo inicial, confira a quantidade física antes de informar a contagem.",
    source: "Cadastro e contagem inicial do produto no depósito.",
  },
  {
    guide: "stock",
    question: "Como funciona a sugestão de reposição?",
    terms: "repor comprar reposicao cobertura dias estoque sugestao unidades demanda",
    answer:
      "A cobertura estima quantos dias o saldo disponível no depósito e no Full sustenta ao ritmo de vendas de 30 dias. A sugestão de compra desconta também o trânsito e as entradas previstas dentro do prazo. Revise compras atrasadas antes de decidir.",
    source: "Histórico de unidades vendidas, saldos disponíveis e compras com previsão.",
  },
  {
    guide: "purchases",
    needs: "suppliers",
    question: "Como registrar uma compra?",
    terms: "nova compra pedido fornecedor cadastrar produto sku pedido comprar",
    answer:
      "Confira se o SKU existe. Abra Nova compra, escolha o fornecedor ou canal e informe itens, quantidades e previsão. Confira se há pedidos pendentes dos mesmos produtos antes de salvar. A entrada no depósito depende do recebimento.",
    source: "Pedido de compra cadastrado e quantidades recebidas.",
  },
  {
    guide: "mercadolivre",
    question: "Onde acompanho os pedidos do Mercado Livre?",
    terms:
      "pedido vendas status situacao faltam desapareceu aparecem sumiu data horario sincronizar",
    answer:
      "Abra Pedidos e veja o produto, a situação e a data de criação. Confira o horário da consulta acima da lista. Se uma venda não aparece, verifique a empresa ativa e peça à pessoa responsável pela integração que confira a conta conectada.",
    source: "Pedidos da conta do Mercado Livre vinculada à empresa selecionada.",
  },
  {
    guide: "suppliers",
    question: "Como cadastrar um fornecedor?",
    terms: "fornecedor cadastro novo canal contato cnpj telefone condicoes prazo",
    answer:
      "Pesquise pelo nome ou CNPJ. Se ainda não estiver cadastrado, selecione Fornecedor e informe nome ou razão social. Confira o canal, o contato, as condições e o prazo de entrega antes de salvar.",
    source: "Cadastro da empresa e histórico de compras associadas a esse fornecedor.",
  },
  {
    guide: "administrative",
    question: "Como enviar um documento?",
    terms: "documento enviar upload pasta arquivo anexo guardar organizar administrativo",
    answer:
      "Escolha a pasta e use Enviar documento. Selecione o arquivo, confira o nome e a categoria e salve. Para localizar um arquivo existente, use a busca e limpe os filtros.",
    source: "Documentos da empresa e anexos da operação disponíveis ao seu perfil.",
  },
  {
    guide: "settings",
    question: "Como configurar os dias de aviso?",
    terms: "notificacoes aviso dias alertas lembrar contas vencimento configurar lembrete",
    answer:
      "Em Avisos, escolha com quantos dias de antecedência quer os lembretes da empresa e salve. O sino também mostra as contas vencidas e as que vencem hoje.",
    source: "Preferências de avisos e datas de vencimento registradas.",
    href: settingsHref("avisos"),
  },
  {
    guide: "branchhunter",
    question: "Como instalar a extensão Branch Hunter?",
    terms: "hunter branch extensao instalar baixar chrome zip navegador calculadora",
    answer:
      "Baixe a extensão e extraia o ZIP. No Chrome, abra a página de extensões, ative o modo do desenvolvedor e escolha Carregar sem compactação. Selecione a pasta extraída da extensão. Abra um anúncio do Mercado Livre no mesmo navegador.",
    source: "Pacote da extensão disponível na sua conta Branch.",
  },
  {
    guide: "branchhunter",
    question: "Como comparar preços na calculadora?",
    terms: "hunter calculadora preco lucro tarifa frete margem classico premium analisar produto",
    answer:
      "Com a extensão ativa, abra o anúncio e informe o custo do produto. Compare as condições de Clássico e Premium. Confira preço, tarifa e frete antes de interpretar a margem. A simulação não altera o anúncio.",
    source: "Dados disponíveis no anúncio e custos que você informa na calculadora.",
  },
  {
    guide: "billing",
    question: "Como comparar os planos e assinar?",
    terms: "planos preco custa assinar contratar gestao hunter recursos comparar",
    answer:
      "Em Minha assinatura, confira a empresa e os planos disponíveis. Compare os recursos e o preço mostrado antes de escolher. Se já existe uma assinatura, confira a situação e a data de renovação antes de contratar.",
    source: "Opções de plano e situação da assinatura exibidas para a empresa.",
  },
  {
    guide: "billing",
    question: "Onde consulto meu plano e o pagamento?",
    terms:
      "assinatura plano pagamento historico renovacao acesso cobranca status cancelar mercado pago",
    answer:
      "Confira a empresa ativa, o plano e a situação do pagamento. Se estiver em análise, aguarde a confirmação e consulte o histórico antes de tentar pagar novamente. Ao cancelar a renovação, o período já pago é mantido.",
    source: "Assinatura da empresa e confirmação do pagamento pelo Mercado Pago.",
  },
]
