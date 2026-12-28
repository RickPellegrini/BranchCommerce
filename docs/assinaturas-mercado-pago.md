# Assinaturas da Branch com Mercado Pago

A cobrança começa desligada. O código do serviço de assinaturas roda no Convex. Cada contrato identifica a empresa e o ambiente. O recebimento das lojas, a sincronização do Mercado Livre e as despesas em cartões da empresa usam fluxos separados.

| Produto       | Valor cobrado pela Branch                                | Acesso                                                                                      |
| ------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Hunter        | R$ 19,90 por mês                                         | Extensão e conexão necessária ao Mercado Livre                                              |
| Gestão        | R$ 59,90 por mês                                         | Hunter e painel, respeitando o perfil de cada pessoa                                        |
| Seller Growth | R$ 750 em uma compra, até 3 parcelas conforme o checkout | Hunter e Gestão por 3 meses a partir do início agendado pelo administrador após a aprovação |

O administrador da plataforma pode conceder acesso com prazo e justificativa, revogar uma concessão e criar cupons percentuais para a mentoria. As concessões não alteram a renovação contratada. As receitas recorrentes do painel excluem mentorias e cortesias. O painel sinaliza quando exibe apenas parte da base. O histórico da empresa mostra os últimos 50 pagamentos.

## 1. Preparar a homologação

1. Use uma implantação de desenvolvimento do Convex, um preview da aplicação e um ambiente de teste do Clerk. Confirme que o preview usa o Convex isolado e que o token do Clerk entrega e-mail e verificação. Cadastre empresas fictícias distintas e anote seus IDs no Convex. Evite vincular lojas e contas financeiras reais.
2. Em [Suas integrações](https://www.mercadopago.com.br/developers/panel/app), crie duas contas de teste do Brasil, uma vendedora e uma compradora. Entre como **vendedor de teste**, crie uma aplicação para a Branch e use as credenciais de produção **dessa conta de teste**. Não reutilize a aplicação da loja nem as credenciais da conta que recebe vendas reais.
3. No painel dessa aplicação, abra Webhooks. Cadastre a URL HTTP pública do Convex de teste com o caminho `/billing/mercadopago`. Exemplo fictício — `https://nome-do-deployment.convex.site/billing/mercadopago`. Selecione **Pagamentos** e **Planos e assinaturas**. Salve a assinatura secreta diretamente no Convex.
4. Configure as variáveis na tabela. Mantenha o valor de `APP_URL` compatível com as integrações existentes. Em teste, use o domínio HTTPS do preview sem caminho. Configure o modo piloto por último.
5. Publique o backend de teste primeiro e gere o preview com a opção pública habilitada. Confirme o acesso ao preview com uma conta de teste. Use o e-mail do comprador de teste no cadastro que inicia a assinatura. Quando o Clerk não puder entregar e-mails a endereços de teste do provedor, configure a identidade sintética apenas no Clerk de desenvolvimento.

| Local  | Variável                             | Valor na homologação                                                             |
| ------ | ------------------------------------ | -------------------------------------------------------------------------------- |
| Convex | `MP_BILLING_ENV`                     | `test`                                                                           |
| Convex | `MP_BILLING_ACCESS_TOKEN`            | Access Token da aplicação do vendedor de teste                                   |
| Convex | `MP_BILLING_COLLECTOR_ID`            | ID numérico do vendedor de teste, diferente do ID da aplicação                   |
| Convex | `MP_BILLING_WEBHOOK_SECRET`          | Assinatura secreta do webhook dessa aplicação                                    |
| Convex | `APP_URL`                            | Origem HTTPS do painel desse ambiente                                            |
| Convex | `BRANCH_ORGANIZATION_ID`             | ID da empresa interna desse ambiente, que fica isenta                            |
| Convex | `BRANCH_BILLING_ORG_IDS`             | IDs das empresas participantes separados por vírgulas                            |
| Convex | `BRANCH_BILLING_MODE`                | `pilot` para as empresas selecionadas. O padrão `off` preserva o acesso anterior |
| Vercel | `NEXT_PUBLIC_BRANCH_BILLING_ENABLED` | `true` no preview. Gerar uma nova build ao alterar                               |

Somente a opção de interface é pública. Nunca coloque tokens ou a assinatura secreta no navegador, em arquivos do repositório ou no chat. O checkout é hospedado pelo Mercado Pago. A integração não precisa do número do cartão.

## 2. Conferir os resultados

- [ ] Abrir `/assinatura` como proprietário da empresa de teste. Verificar que outro perfil não consegue contratar, cancelar ou ver o extrato.
- [ ] Pagar Hunter como comprador de teste. A autorização do cartão e a tela de retorno não liberam o acesso. Aguardar o primeiro pagamento real do ciclo no ambiente de teste. Conferir que o painel permanece bloqueado.
- [ ] Contratar Gestão na segunda empresa. Testar troca de empresa e de perfil. Conferir os bloqueios por API direta e na extensão baixada do preview, mantendo somente uma aba da Branch aberta.
- [ ] Em outra empresa de teste, validar o valor final da mentoria, o cupom, as opções de Pix e parcelamento. Só anunciar 3 × R$ 250 sem juros depois de conferir o custo e o total exibidos no checkout com a configuração comercial da conta recebedora.
- [ ] Após o pagamento, definir o começo da mentoria em `/admin/assinaturas`. Conferir o término em três meses de calendário, sem cobrança automática. O acesso futuro exige uma contratação separada.
- [ ] Verificar recusa, repetição de notificações, contestação, estorno e cancelamento. Ao cancelar a mensalidade, o período pago permanece válido e uma nova contratação aguarda seu término. Ao estornar uma cobrança, apenas a cobertura correspondente é retirada.
- [ ] Confirmar recebimento dos eventos no painel da aplicação. O webhook confere a assinatura e agenda consultas autenticadas ao provedor. A conciliação ocorre a cada 6 horas. Conferir `billingContracts`, `billingPayments` e `billingEvents` por referência da compra, sem expor identificadores aos clientes de outra empresa.
- [ ] Cancelar todas as assinaturas de teste no Mercado Pago. Descartar a base e as identidades isoladas após registrar os resultados.

## 3. Liberar gradualmente

A aprovação da integração requer evidência do checkout e do webhook externos. Depois, configurar uma aplicação separada no Mercado Pago da Branch para cobranças reais. Usar o domínio de produção em `APP_URL`, o webhook da implantação de produção, segredos próprios e `MP_BILLING_ENV=live`. Conferir o ID da Branch antes de habilitar o piloto.

Executar as verificações do repositório. O fluxo manual de publicação prepara o painel, aplica o servidor e promove a aplicação. Habilitar primeiro `pilot` para IDs validados. Preservar clientes com acordos vigentes por meio das concessões antes de selecionar `enforced`, que aplica os planos a todas as empresas externas. Se o serviço precisar ser interrompido, usar `off` para suspender novas contratações e restaurar o acesso anterior. Essa opção não cancela contratos no Mercado Pago. Manter webhook e reconciliação em funcionamento e tratar cada assinatura existente com o titular.

### Chrome Web Store

Gerar o pacote com `node scripts/pack-branch-hunter-store.mjs`. A versão 0.9.31 exige acesso autorizado nos anúncios e na busca. A demonstração embarcada continua usando dados fictícios. Versões antigas instaladas podem conservar funções locais. Consultas remotas dependem da autorização do servidor.

Antes de enviar à loja, revisar a descrição, identificar a Branch como vendedora, explicitar a exigência de conta e plano, informar renovação, cancelamento e política de reembolso. Fornecer instruções de teste e acesso temporário para a análise da loja, sem acesso aos dados da empresa interna. A aprovação da loja é separada da publicação do painel.

### Tratamento de exceções

Se a criação do checkout perder a resposta, a reconciliação busca uma correspondência única no Mercado Pago. Se não puder confirmar o vínculo, manter a compra em análise. Uma segunda aprovação no mesmo ciclo ou uma aprovação tardia de um contrato anterior exige conferência humana. Antes de qualquer ajuste, conferir os IDs e o extrato do recebedor. O painel de cobrança não executa estornos bancários. Um reembolso autorizado deve ser realizado no Mercado Pago e acompanhado pela conciliação.

## Referências oficiais

- [Testes de assinaturas](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/integration-test/payment-approval)
- [Webhooks e notificações](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/subscription-notifications)
- [Criação de assinatura pela API](https://www.mercadopago.com.br/developers/pt/reference/online-payments/subscriptions/create-preapproval/post)
- [Pagamentos na Chrome Web Store](https://developer.chrome.com/docs/webstore/program-policies/accepting-payment)
