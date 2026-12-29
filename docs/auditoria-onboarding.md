# Auditoria do cadastro e das assinaturas da Branch

Revisão de 28/12/2026. Escopo do cadastro até a ativação e o encerramento dos planos Hunter, Gestão e Mentoria. Foram revisadas as regras do aplicativo e executados testes de regressão com identidades, períodos e pagamentos fictícios.

## Resultado

O link de entrada orienta a escolha do cliente. Alterar a preferência de Hunter para Mentoria não concedeu aulas, materiais ou módulos pagos nos testes. Para comprar, o proprietário confirma uma opção na tela de planos. A empresa ativa, o contrato e os registros do servidor determinam os direitos.

| Etapa             | Regra conferida                                                                                                                                                                                                  | Evidência no repositório                                                                                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cadastro          | Só um nome de plano reconhecido pode ser destacado. Valores inválidos ou repetidos limpam a preferência. O valor na aba expira em uma hora.                                                                      | `features/onboarding/signup.test.ts`                                                                                                                                        |
| Titular e empresa | Uma conta sem e-mail verificado ou de outra empresa não pode contratar pela empresa selecionada. A equipe continua sujeita ao perfil de cada membro.                                                             | `convex/verifiedIdentity.test.ts`, `convex/planSelection.test.ts`                                                                                                           |
| Preço             | A opção clicada determina o contrato. O servidor apura o preço e valida os cupons de mentoria. Um valor divergente não ativa o plano.                                                                            | `convex/billing.test.ts`, `convex/planSelection.test.ts`                                                                                                                    |
| Confirmação       | O processamento verifica a notificação e consulta o provedor. Uma confirmação repetida não soma outro período ou outra cobrança.                                                                                 | `convex/billingNotifications.test.ts`, `convex/billingGateway.test.ts`, `convex/planSelection.test.ts`                                                                      |
| Direitos          | Os testes combinam os sete perfis com acesso bloqueado, Hunter e Gestão. Também cobrem a extensão, módulos do painel, ajuda, consultas de preço e conexão de vendedor.                                           | `features/billing/plan-boundaries.test.ts`                                                                                                                                  |
| Mentoria          | A compra aprovada permite organizar o encontro. O acesso às ferramentas e materiais começa na data combinada. A mentoria termina após três meses, sem renovação automática.                                      | `convex/onboarding.test.ts`, `convex/planSelection.test.ts`                                                                                                                 |
| Simulador         | O servidor exige a identidade do titular verificado. O Convex confere o vínculo da conta antes de mostrar o simulador. O teste não cria empresa, concessão, pagamento, mensagem nem vínculo com o Mercado Livre. | `features/billing/practice-page.test.ts`, `features/billing/practice-ui.test.ts`, `features/billing/practice-model.test.ts`, `features/onboarding/verified-session.test.ts` |

## Ajustes e limites

- A tela e o servidor usam a mesma tabela de preços. O link não informa o preço ao servidor.
- A ausência da configuração do modo de cobrança em produção agora bloqueia o acesso pago das empresas externas. A isenção da empresa interna permanece. Os modos administrativos de preparação e piloto continuam explícitos. Para venda ao público, confira o indicador **Controle de acesso por plano ativo** em Assinaturas da plataforma.
- Os indicadores de integração verificam a configuração disponível. A liquidação bancária, a entrega efetiva de notificações pelo Mercado Pago, o envio do Resend e a instalação da extensão exigem seus respectivos serviços. A auditoria não realizou uma compra real, não enviou mensagens e não simulou notificações contra o ambiente de produção.
- O endereço dos materiais é apresentado a alunos ativos quando configurado. A pasta externa também precisa de controle de acesso próprio. Quem já recebeu um arquivo ou copiou um link aberto pode conservá-lo após o fim da mentoria.
- O teste de navegador em isolamento percorreu as telas em larguras de 320, 390, 768 e 1.440 pixels. A autenticação de um novo usuário, o portal de pagamento e o aplicativo do Mercado Livre ficam fora da simulação.

## Como testar com a própria conta

1. Em **Administração → Assinaturas → Testar onboarding**, selecione Hunter, Gestão ou Mentoria. Clique em **Entrar como pago** para ir direto ao primeiro uso ou siga pelo cadastro com os dados fictícios.
2. No cadastro, confira nome, empresa e experiência. Avance para o plano em destaque e abra **Comparar planos** para ver as alternativas. Para simular um desconto de 10% na Mentoria, abra **Tenho um cupom** e use `TESTE10`.
3. Confira a etapa **Pagamento**. Simule uma análise e depois uma aprovação. Em outro cenário, recuse o pagamento e simule a regularização. Os botões que reproduzem a resposta do Mercado Pago ficam acima da tela do cliente.
4. No **Hunter**, confira a orientação de instalação no celular e no computador. Na **Gestão**, simule a conexão da conta de vendedor, avance até **Ver anúncios** e confira **Ver todas as etapas**. Em **Conheça o menu lateral**, selecione alguns módulos e confira a explicação de cada um. O menu do simulador não abre dados reais.
5. Na **Mentoria**, escolha uma sugestão de data ou informe outra. Antes de enviar, alterne entre **Sugerir data** e **Conte sobre o seu negócio** e confira se a data e o texto continuam preenchidos. Clique em **Solicitar data**, salve as respostas e use **Confirmar data como equipe** e **Avançar até a primeira aula**. Confira o roteiro e os materiais de exemplo.
6. Abra **Controles do teste** para ver exemplos de e-mails e simular os eventos disponíveis para cada plano, como atraso, renovação ou estorno. Para cancelar a renovação de um plano mensal, use **Minha assinatura → Gerenciar renovação**.
7. Para limpar o cenário, use **Controles do teste → Reiniciar → Descartar e recomeçar**. Ao trocar de plano com o teste em andamento, confirme o descarte ou escolha **Manter teste**. Recarregar a página ou sair do simulador também apaga o cenário. A simulação fica apenas na memória da página.

Na primeira venda real, confira empresa, plano, valor e período no painel administrativo e compare com o pagamento recebido. O acompanhamento de e-mails permanece separado.

## Tour e configurações na conta real

- Abra **Tour** na barra lateral ou **Tour do menu** em Configurações. Avance, volte ou escolha um módulo na lista. O destaque acompanha o link no menu, inclusive no celular. Cada perfil encontra só os itens que pode usar.
- Em **Configurações → Minha conta**, confira a empresa ativa e o seu perfil. Em **Equipe**, **Custos** e **Avisos**, os campos em edição ficam preenchidos ao alternar as abas. Salve as mudanças antes de sair da página.
- O proprietário pode abrir **Configurações → Assinatura** para conferir plano, período, pagamentos e renovação. O acesso interno da Branch aparece sem mensalidade. A página **Minha assinatura** continua disponível para clientes que precisam regularizar o pagamento ou têm somente o Hunter.
- Use o simulador para ensaiar cancelamentos. Confirmar o cancelamento da renovação na assinatura real altera a cobrança da empresa.
