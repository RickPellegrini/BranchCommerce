# NF-e no Mercado Livre

Em **Notas fiscais**, proprietários e administradores com Gestão podem escolher **Vendas recentes** ou informar o número do pedido ou do pacote. A lista traz até 20 vendas pagas em ordem de data. **Conferir pedido** consulta o vendedor, a venda, o envio e os documentos vinculados. O sistema pode renovar a autorização da conta para concluir a leitura. A conferência não solicita emissão.

Se a API não localizar o pedido (HTTP 404), a consulta procura o número como pacote. Um pacote só leva à prévia quando contém um único pedido do vendedor e os identificadores de pacote e envio do pedido correspondem aos dados do pacote. Confirme o produto, os números e as datas. A data da venda pode ser diferente da data de emissão. O mesmo valor em dois registros não comprova vínculo. A busca por pacote nunca libera a emissão.

## Conferir o histórico

1. Compare o emitente e a série com os do antigo emissor. Revise autorizações, cancelamentos e pedidos com situação desconhecida. Para conferir um lote localmente, execute `npx --no-install jiti scripts/audit-nfe.ts arquivo.zip CNPJ SERIE NUMERO` com os três valores substituídos. A auditoria não envia o arquivo.
2. Em **Importar XML**, revise o CNPJ, os totais, as duplicidades e os eventos antes de confirmar. O histórico associa a empresa ao emitente. Guarde os originais fora do repositório.
3. Se uma nota estiver ausente do lote, procure pelo pedido no Faturador e confira o status e o protocolo no emissor anterior. Em caso de autorização, importe o XML correspondente. Um erro de integração pode ocorrer depois da autorização.
4. Em **Vendas recentes**, selecione a venda e confira o resultado. Em **Nota localizada**, use **Buscar XML** e confira o documento antes de importar. Um documento de outro emissor exige o XML original.

## Primeira emissão assistida

O Full permanece em consulta. Quando não há registro pelo pedido (HTTP 404), a Branch procura também pelo envio Full. Só oferece o XML se a nota de venda estiver vinculada ao vendedor e ao pedido. Notas de transferência e vínculos ambíguos ficam de fora. O piloto cobre um único pedido por vez, com vendedor, emitente, envio, itens, valor e situação compatíveis. Pacotes de várias vendas, informação incompleta, divergências e envios sem indicação de nota pendente permanecem em revisão. Em particular, um envio Flex pode não ter esse indicador.

1. Confira a habilitação do Faturador, certificado, dados fiscais dos produtos, série e numeração com o responsável fiscal. Confira o histórico e as pendências do emissor anterior. Impeça emissão simultânea por outro sistema para a venda selecionada.
2. Escolha uma venda nova, paga, sem nota ou tentativa anterior. A liberação é do lado servidor. Só após essa validação configure `ML_NFE_PILOT_ORDER` na Vercel no formato `<organizationId>:<sellerId>:<CNPJ sem pontuação>:<orderId>` e aplique a configuração na implantação. A variável ausente ou divergente mantém a emissão bloqueada. Nunca inclua credenciais no valor.
3. O proprietário deve conferir a venda no painel, marcar a confirmação e selecionar **Emitir NF-e**. Essa ação solicita uma nota real. A conferência vale cinco minutos. Qualquer mudança exige nova conferência.
4. O servidor reconfere os dados, grava a reserva no Convex antes da chamada e consulta a autorização depois do envio. Confirme a chave, o protocolo e o XML. Remova a liberação após o piloto e reaplique a configuração.

## Se o resultado ficar incerto

Consulte novamente a venda e o Faturador. A reserva persiste mesmo após perda de conexão, atualização da página ou falha ao gravar a resposta. Não apague a reserva nem reenvie o pedido. Compare os registros do emissor e o protocolo com o responsável fiscal antes de decidir como tratar a pendência. A Branch não faz reenvio, cancelamento ou inutilização automática.

## Referências

- [Emissão pelo Faturador](https://developers.mercadolivre.com.br/pt_br/produto-consulta-de-usuarios/api-fiscal-faturamento-de-venda)
- [Consulta de notas e XML](https://developers.mercadolivre.com.br/pt_br/autenticacao-e-autorizacao/obtendo-nota-fiscal)
