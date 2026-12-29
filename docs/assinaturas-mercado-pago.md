# Assinaturas da Branch com Mercado Pago

A cobrança começa desligada. O código do serviço de assinaturas roda no Convex. Cada contrato identifica a empresa e o ambiente. O recebimento das lojas, a sincronização do Mercado Livre e as despesas em cartões da empresa usam fluxos separados.

| Produto       | Valor cobrado pela Branch                                | Acesso                                                                                      |
| ------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Hunter        | R$ 19,90 por mês                                         | Extensão e conexão necessária ao Mercado Livre                                              |
| Gestão        | R$ 59,90 por mês                                         | Hunter e painel, respeitando o perfil de cada pessoa                                        |
| Seller Growth | R$ 750 em uma compra, até 3 parcelas conforme o checkout | Hunter e Gestão por 3 meses a partir do início agendado pelo administrador após a aprovação |

O administrador da plataforma pode conceder acesso com prazo e justificativa, revogar uma concessão e criar cupons percentuais para a mentoria. As concessões não alteram a renovação contratada. As receitas recorrentes do painel excluem mentorias e cortesias. O painel sinaliza quando exibe apenas parte da base. O histórico da empresa mostra os últimos 50 pagamentos.

## 1. Preparar a homologação

O teste de cobrança usa o Convex de desenvolvimento e as contas de teste do Mercado Pago. A interface e o login são validados em separado, com o Next.js local e o Clerk de desenvolvimento. Nenhuma etapa de homologação exige publicação na Vercel.

### Ambiente e credenciais

1. Reserve uma implantação **Development** do Convex exclusiva para a homologação. Confira o nome no painel e o destino da CLI antes de qualquer escrita. Configure o emissor JWT do Clerk de desenvolvimento e publique o backend da branch somente nessa implantação. Mantenha a cobrança em `off` durante a preparação. Preserve as configurações de produção.
2. Em [Suas integrações](https://www.mercadopago.com.br/developers/panel/app), localize as duas contas de teste brasileiras, vendedora e compradora. Entre como **vendedor de teste** e selecione ou crie a aplicação **Branch Assinaturas Teste** com a solução **Assinaturas**. Preserve a aplicação da loja, o redirecionamento OAuth `/api/mp/callback` e as credenciais financeiras existentes. A Branch cria as assinaturas pela API, sem cadastro manual de planos.
3. Confira a identidade do vendedor antes de copiar o **Access Token de produção da conta vendedora de teste**. A opção `MP_BILLING_ENV=test` sozinha não garante que o token pertença a uma conta de teste. Guarde o token e o segredo do webhook diretamente nas variáveis do Convex de desenvolvimento. Mantenha ambos fora do código, do frontend, dos logs e do chat.
4. Em **Webhooks** dessa aplicação, configure `https://<dev>.convex.site/billing/mercadopago` para **Pagamentos** e **Planos e assinaturas**. Substitua `<dev>` pelo nome da implantação dedicada. O Mercado Pago envia um `POST` a esse endereço. Para o retorno do comprador, a Branch acrescenta `/assinatura` a `APP_URL` automaticamente.
5. Prepare uma empresa fictícia por produto e uma interna para testar a isenção. A seção seguinte mostra como criar esses cadastros. Use uma identidade de proprietário distinta para cada um. Anote os IDs, confira as variáveis abaixo e ative `pilot` por último. Deixe lojas e contas financeiras reais desconectadas.

| Variável no Convex de desenvolvimento | Valor na homologação                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------- |
| `CLERK_JWT_ISSUER_DOMAIN`             | Emissor JWT do Clerk de desenvolvimento, com audiência `convex`               |
| `APP_URL`                             | `https://<dev>.convex.site`, origem HTTPS da própria implantação, sem caminho |
| `MP_BILLING_ENV`                      | `test`                                                                        |
| `MP_BILLING_ACCESS_TOKEN`             | Access Token da aplicação do vendedor de teste                                |
| `MP_BILLING_COLLECTOR_ID`             | ID numérico do vendedor de teste, diferente do ID da aplicação                |
| `MP_BILLING_WEBHOOK_SECRET`           | Assinatura secreta de Webhooks da mesma aplicação                             |
| `BRANCH_ORGANIZATION_ID`              | ID da empresa interna fictícia, isenta                                        |
| `BRANCH_BILLING_ORG_IDS`              | IDs das três empresas participantes, separados por vírgulas                   |
| `BRANCH_BILLING_MODE`                 | `off` durante a preparação e `pilot` para testar as empresas selecionadas     |

### Checkout pelo Convex

Para exercitar a cobrança sem depender do login na interface, use `npx convex run --deployment <dev> --identity '<identidade>'` seguido da função e de seus argumentos JSON. Substitua os marcadores antes de executar. Use a identidade simulada somente na implantação dedicada, com `issuer`, `subject` fictício estável, `email` do comprador de teste e `emailVerified` igual a `true`. Mantenha a mesma identidade nas chamadas da respectiva empresa.

1. Para cada empresa ainda sem cadastro, execute `organizations:createOwned` com `name` único. A função devolve o `organizationId` e torna a empresa ativa para o proprietário. Complete a lista do piloto antes de iniciar os checkouts.
2. Consulte `billing:mine` com o `organizationId`. Confirme `canManage` e `ready` iguais a `true` na empresa participante. Confira em `billing:access` se `enforced` está ativo para ela e inativo para a empresa isenta.
3. Execute `billing:checkout` com `organizationId` e `plan` igual a `hunter`, `gestao` ou `mentoria`. Para a mentoria, o campo `coupon` é opcional. Abra a `url` retornada em uma sessão separada, entre como **comprador de teste** e use um meio de pagamento de teste. O checkout é hospedado pelo Mercado Pago.
4. O retorno `GET https://<dev>.convex.site/assinatura` exibe apenas uma mensagem. Ele ignora os parâmetros, não grava pagamentos e não concede acesso. Em caso de `404`, confira o modo `test`, as três credenciais de cobrança e se `APP_URL` coincide com a origem HTTPS em `CONVEX_SITE_URL` da implantação. O webhook assinado e a conciliação acionam consultas autenticadas à API do Mercado Pago. Confira o resultado em `billing:mine` e `billing:access`.
5. Para interromper a renovação de uma mensalidade de teste, execute `billing:cancel` com o `organizationId`. Confirme o cancelamento no provedor e a validade do período já pago.

### Interface local e Clerk

Configure o Next.js local com `NEXT_PUBLIC_CONVEX_URL=https://<dev>.convex.cloud`, `NEXT_PUBLIC_BRANCH_BILLING_ENABLED=true` e as chaves de desenvolvimento do Clerk (`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` e `CLERK_SECRET_KEY`). Mantenha a chave secreta apenas no servidor. Reinicie `npm run dev` após as mudanças. Confirme que o token entregue ao Convex inclui e-mail e verificação. Use usuários de desenvolvimento com os perfis adequados. Uma identidade simulada pela CLI não valida uma sessão do Clerk.

Abra `http://localhost:3000/assinatura` para testar o painel. Se a compra foi iniciada pela CLI, consulte seu estado com a identidade de origem. Evite recriar o checkout para validar a interface. O pacote padrão do Hunter não aceita `localhost`. Teste a lógica de acesso da extensão na suíte automatizada e registre a validação no Chrome com uma origem compatível como etapa separada.

## 2. Conferir os resultados

- [ ] Verificar que apenas o proprietário da empresa ativa consegue contratar, cancelar e ver o extrato. Conferir a troca de empresa e de perfil no painel local e os bloqueios pela API.
- [ ] Pagar Hunter como comprador de teste. A autorização do cartão e a tela de retorno não liberam o acesso. Aguardar a confirmação da primeira cobrança mensal simulada. Conferir que apenas o Hunter foi liberado.
- [ ] Contratar Gestão na segunda empresa. Após a confirmação, verificar o acesso ao Hunter e ao painel, respeitando as permissões de cada perfil.
- [ ] Em outra empresa de teste, validar o valor final da mentoria, o cupom, as opções de Pix e parcelamento. Só anunciar 3 × R$ 250 sem juros depois de conferir o custo e o total exibidos no checkout com a configuração comercial da conta recebedora.
- [ ] Após o pagamento, definir o começo da mentoria como administrador da plataforma em `/admin/assinaturas` ou pela função `billing:schedule` com `organizationId` e `startsAt` em milissegundos. Conferir o término em três meses de calendário, sem cobrança automática. O acesso futuro exige uma contratação separada.
- [ ] Verificar recusa, repetição de notificações, contestação, estorno e cancelamento. Ao cancelar a mensalidade, o período pago permanece válido e uma nova contratação aguarda seu término. Ao estornar uma cobrança, apenas a cobertura correspondente é retirada.
- [ ] Confirmar recebimento dos eventos no painel da aplicação. O webhook confere a assinatura e agenda consultas autenticadas ao provedor. A conciliação ocorre a cada 6 horas. Conferir `billingContracts`, `billingPayments` e `billingEvents` por referência da compra, sem expor identificadores aos clientes de outra empresa.
- [ ] Cancelar as assinaturas de teste no Mercado Pago e confirmar o resultado. Voltar a `off`, desativar o webhook de teste e remover os segredos da implantação dedicada. Após registrar os resultados sem dados sensíveis, descartar somente os dados e identidades criados para a homologação.

## 3. Ativar na aplicação branchcommerce

1. Em **Webhooks → Produção**, preservar `https://branchcommercehub.com/api/mp/notifications`, a assinatura secreta e os eventos existentes. Habilitar **Planos e assinaturas** e **Pagamentos**. Preservar o retorno OAuth `/api/mp/callback`. O Next encaminha os identificadores e cabeçalhos ao Convex para validação. Somente a consulta autenticada no provedor permite alterar um contrato. Pagamentos da loja com outra referência não liberam acesso.
2. No Convex de produção, configurar `APP_URL=https://branchcommercehub.com`, `MP_BILLING_ENV=live`, `MP_BILLING_ACCESS_TOKEN`, `MP_BILLING_WEBHOOK_SECRET` e `MP_BILLING_COLLECTOR_ID` (ID numérico da conta recebedora) da mesma aplicação de produção. Preservar `BRANCH_ORGANIZATION_ID` da empresa interna. Manter credenciais fora dos logs e do frontend.
3. Na Vercel, definir `NEXT_PUBLIC_BRANCH_BILLING_ENABLED=true` para produção antes da build. Executar o fluxo manual da main com a operação **publicar**. Ele prepara o painel, instala o servidor e promove o domínio.
4. Executar a ação interna `billingGateway:readiness` com `{}`. Conferir `liveConfig`, `internalAccount`, `collector` e `subscriptions`. São verificações de leitura. A configuração de notificações no provedor e o recebimento de um evento assinado exigem confirmação separada.
5. Preservar acordos vigentes com concessões, se houver. Definir `BRANCH_BILLING_MODE=enforced` para aplicar os planos a todas as empresas externas. A Branch interna continua isenta. Conferir de novo a ação e o campo `enforced`. A contratação exige confirmação do cliente no Mercado Pago. Na primeira compra, conferir a entrega do evento e o pagamento em `/admin/assinaturas`, inclusive o plano e a empresa. Acompanhar a primeira renovação.
6. Em caso de incidente, usar `off` para suspender contratações e restaurar o acesso anterior. Isso não cancela contratos no Mercado Pago. Manter webhook e conciliação ativos e tratar cada assinatura existente com o titular.

### Chrome Web Store

Gerar o pacote com `node scripts/pack-branch-hunter-store.mjs`. A versão 0.9.32 exige acesso autorizado nos anúncios e na busca. A demonstração embarcada continua usando dados fictícios. Versões antigas instaladas podem conservar funções locais. Consultas remotas dependem da autorização do servidor.

Antes de enviar à loja, revisar a descrição, identificar a Branch como vendedora, explicitar a exigência de conta e plano, informar renovação, cancelamento e política de reembolso. Fornecer instruções de teste e acesso temporário para a análise da loja, sem acesso aos dados da empresa interna. A aprovação da loja é separada da publicação do painel.

### Tratamento de exceções

Se a criação do checkout perder a resposta, a reconciliação busca uma correspondência única no Mercado Pago. Se não puder confirmar o vínculo, manter a compra em análise. Uma segunda aprovação no mesmo ciclo ou uma aprovação tardia de um contrato anterior exige conferência humana. Antes de qualquer ajuste, conferir os IDs e o extrato do recebedor. O painel de cobrança não executa estornos bancários. Um reembolso autorizado deve ser realizado no Mercado Pago e acompanhado pela conciliação.

## Referências oficiais

- [Testes de assinaturas](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/integration-test/payment-approval)
- [Webhooks e notificações](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/subscription-notifications)
- [Criação de assinatura pela API](https://www.mercadopago.com.br/developers/pt/reference/online-payments/subscriptions/create-preapproval/post)
- [Pagamentos na Chrome Web Store](https://developer.chrome.com/docs/webstore/program-policies/accepting-payment)
