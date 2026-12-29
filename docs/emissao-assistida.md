# NF-e no Mercado Livre

Em **Notas fiscais**, proprietários e administradores com Gestão podem escolher **Vendas recentes** ou informar o número do pedido ou do pacote. A lista traz até 20 vendas pagas em ordem de data. **Conferir pedido** consulta o vendedor, a venda, o envio e os documentos vinculados. O sistema pode renovar a autorização da conta para concluir a leitura. A conferência não solicita emissão.

Se a API não localizar o pedido (HTTP 404), a consulta procura o número como pacote. Um pacote só leva à prévia quando contém um único pedido do vendedor e os identificadores de pacote e envio do pedido correspondem aos dados do pacote. Confirme o produto, os números e as datas. A data da venda pode ser diferente da data de emissão. O mesmo valor em dois registros não comprova vínculo. A busca por pacote nunca libera a emissão.

## Conferir o histórico

1. Compare o emitente e a série com os do antigo emissor. Revise autorizações, cancelamentos e pedidos com situação desconhecida. Para conferir um lote localmente, execute `npx --no-install jiti scripts/audit-nfe.ts arquivo.zip CNPJ SERIE NUMERO` com os três valores substituídos. A auditoria não envia o arquivo.
2. Em **Importar XML**, revise o CNPJ, os totais, as duplicidades e os eventos antes de confirmar. O histórico associa a empresa ao emitente. Guarde os originais fora do repositório.
3. Se uma nota estiver ausente do lote, procure pelo pedido no Faturador e confira o status e o protocolo no emissor anterior. Em caso de autorização, importe o XML correspondente. Um erro de integração pode ocorrer depois da autorização.
4. Em **Vendas recentes**, selecione a venda e confira o resultado. Em **Nota localizada**, use **Buscar XML** e confira o documento antes de importar. Um documento de outro emissor exige o XML original.

## Emissão assistida fora do Full

No Full, o Mercado Livre já emite a NF-e. A Branch consulta e importa as notas dessa modalidade. O botão de emissão fica indisponível para esses pedidos.

Para os demais envios, a solicitação exige a confirmação individual do proprietário da Branch. Cada confirmação vale por cinco minutos para o mesmo pedido, vendedor, emitente, usuário e versão do histórico fiscal.

1. Antes da primeira emissão, confirme no Mercado Livre a adesão ao Faturador, o cadastro PJ, a inscrição estadual, o certificado A1 vigente e os dados fiscais dos anúncios. Valide a série, a numeração e as regras tributárias aplicáveis com o responsável fiscal. Confira as pendências do antigo emissor e interrompa qualquer emissão paralela para o pedido.
2. Em **Notas fiscais → Faturador do Mercado Livre**, informe o número do pedido ou escolha uma venda paga em **Vendas recentes**. Selecione **Conferir pedido**. A consulta pelo número de pacote serve apenas para localizar o pedido e o XML.
3. Em **Confirmar emissão**, confira o CNPJ da empresa, a data, o valor da venda, a modalidade, os produtos, as variações e as quantidades. Confira a série no Faturador. Marque a confirmação e selecione **Emitir NF-e** somente quando quiser solicitar a emissão real.
4. A Branch repete a conferência e reserva a operação no Convex antes de enviar a solicitação ao Mercado Livre. Mudanças no pedido ou na autorização podem exigir nova conferência. A confirmação depende de uma nova consulta ao Faturador com a mesma chave de acesso e vínculo com o pedido.
5. Quando aparecer **NF-e autorizada**, selecione **Buscar XML**, confira a chave e o protocolo e importe o arquivo.

### Quando o botão fica indisponível

- Apenas pedidos pagos em reais, com um único pedido no envio e até oito combinações de anúncio e variação, são elegíveis. A Branch verifica os dados fiscais de cada combinação no Faturador.
- A Agência e a Coleta exigem Mercado Envios 2 com status `ready_to_ship` e substatus `invoice_pending`. O Flex também exige essa indicação explícita. Quando o Mercado Livre omite o indicador, o pedido fica em revisão.
- O CNPJ do perfil fiscal da empresa precisa coincidir com a identificação PJ da conta vendedora retornada por `/users/me`. Se a API omitir ou mascarar esse documento, a Branch bloqueia a emissão.
- Nota vinculada, cancelamento, tentativa anterior, pacote com vários pedidos ou divergências entre vendedor, envio, empresa e documentação exigem revisão. Confira o histórico e o Faturador.

### Controles do servidor

A emissão está restrita ao ambiente `VERCEL_ENV=production` e à organização identificada pelo `BRANCH_ORGANIZATION_ID` do Convex. Apenas o proprietário, com acesso à Gestão e à empresa ativa, pode confirmar. O Convex valida a empresa e a permissão a cada consulta da reserva, gravação e conclusão. Na ausência da identificação da Branch, o sistema bloqueia a emissão.

A variável opcional `ML_NFE_PILOT_ORDER` da Vercel restringe a emissão a um único pedido no formato `<organizationId>:<sellerId>:<CNPJ sem pontuação>:<orderId>`. Se estiver ausente, valem as regras acima para os pedidos elegíveis da Branch. Um valor vazio, divergente ou `*` bloqueia a solicitação. A variável não habilita outra empresa nem libera emissões de Full.

## Se o resultado ficar incerto

Consulte novamente a venda e o Faturador. A reserva persiste mesmo após perda de conexão, atualização da página ou falha ao gravar a resposta. Não apague a reserva nem reenvie o pedido. Compare os registros do emissor e o protocolo com o responsável fiscal antes de decidir como tratar a pendência. A Branch não faz reenvio, cancelamento ou inutilização automática.

## Referências

- [Emissão pelo Faturador](https://developers.mercadolivre.com.br/pt_br/produto-consulta-de-usuarios/api-fiscal-faturamento-de-venda)
- [Consulta de notas e XML](https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao/obtendo-nota-fiscal)
- [Dados fiscais dos anúncios e variações](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-pagamentos/envio-dos-dados-fiscais)
- [Situações de envio para inclusão de nota fiscal](https://developers.mercadolivre.com.br/pt_br/gerenciamento-de-pagamentos/importar-nota-fiscal)

## Notas do Full

Na empresa Branch, o histórico começa automaticamente quando há um perfil fiscal com CNPJ, uma conta válida de vendedor e acesso à Gestão. **Notas fiscais → Notas do Full** mostra vendas vinculadas, fila, novas tentativas e casos para conferência. **Atualizar agora** antecipa a consulta quando a rotina estiver livre. O botão respeita o tempo de espera do Mercado Livre.

- A primeira busca percorre os últimos 12 meses de pedidos disponíveis, em janelas de até 28 dias, dos mais recentes para os mais antigos. A cada 15 minutos a rotina busca alterações, com uma hora de sobreposição. O agendador confere a fila a cada 5 minutos. Uma troca de vendedor ou de CNPJ suspende o uso da fila antiga.
- A rotina só lê pedidos e documentos do vendedor autenticado. Confere a logística Full, o pedido, o envio, a chave da NF-e de venda, o protocolo, o CNPJ e a assinatura do XML. Grava o original e o vínculo na mesma transação. Não cria uma venda, não altera estoque ou caixa e não solicita emissão.
- Uma chave já arquivada pode ganhar um vínculo se o original coincidir e não houver conflito. Divergências, chaves concorrentes ou pacotes com vários pedidos ficam para conferência. A listagem de pendências mostra até dez exemplos por situação.
- Uma venda cancelada não comprova o cancelamento fiscal. Quando o Faturador indica uma NF-e cancelada, importe o XML do evento com o protocolo em **Importar XML**. Até a confirmação do evento, um documento já arquivado pode continuar no total de notas ativas. A próxima verificação do pedido reconhece o evento arquivado.
- O histórico depende do que o Mercado Livre retorna. Para notas fora da janela, vendas omitidas ou XMLs indisponíveis, use **Importar XML** com o arquivo do emissor e confira o vínculo pela chave. Notas de outras modalidades e da Olist permanecem no arquivo.

Para acompanhar a implantação, o operador pode executar `node scripts/check-fiscal-sync.mjs <SHA da main>` no ambiente de compilação de produção da Branch após a publicação das funções. A verificação usa a mesma trava do agendador. Registra somente a fase e contagens agregadas, sem números de pedidos ou dados dos compradores.

Em **Ver pedidos pendentes**, confira o motivo indicado ao lado da venda. **Rever pendências** faz uma nova leitura dos pedidos que estavam em revisão quando a busca começou. A fila avança em lotes e deixa os pedidos já vinculados intactos. O botão permite uma nova revisão a cada cinco minutos.
