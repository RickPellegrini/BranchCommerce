# Branch Hunter 0.9.1

Extraia o ZIP. Em `chrome://extensions`, ative o modo do desenvolvedor e carregue a pasta `branch-hunter` sem compactação. Para atualizar, substitua os arquivos na pasta já instalada, clique em **Recarregar** na extensão e atualize a página do anúncio. Confira a versão 0.9.1 no cabeçalho da calculadora.

Mantenha uma única aba da BranchCommerce aberta com a empresa correta. A extensão consulta a empresa nessa aba, sem enviar os dados de acesso ao anúncio.

- **Ver concorrentes** atualiza a lista ao abrir o painel. Há uma linha por anúncio e filtros por modalidade principal, estado e vendedor. As informações oficiais têm prioridade. A extensão complementa as linhas com a página de ofertas do mesmo produto quando acessível. O preço da simulação nunca altera a lista. A coroa indica liderança confirmada, inclusive quando compartilhada. O prazo é relativo ao destino selecionado.
- **Estoque** aparece ao lado do preço assim que você abre **Ver concorrentes**. Cada anúncio tem sua própria quantidade, mesmo quando a loja se repete. O estoque confirmado da conta conectada tem prioridade. Para outras ofertas, **≈** indica a quantidade publicada, **≥** indica um mínimo e um intervalo indica a faixa informada. **—** significa que não há confirmação. A disponibilidade para compra pode mudar conforme destino e horário.
- **Vendidos** mostra unidades do anúncio da conta conectada, quando confirmadas. O total junto ao nome se refere à loja inteira.
- **Histórico** mostra observações das últimas seis horas neste navegador, por conta, empresa e produto. Guarda preços e, quando confirmados, estoque e liderança. A extensão registra somente consultas iniciadas por você, limita a 100 produtos e remove dados vencidos na próxima operação. Para apagar os registros de um produto, abra seu histórico e selecione **Apagar histórico deste produto**. O modo anônimo não registra histórico.
- **Frete grátis** indica o benefício para o comprador. A calculadora procura o custo do vendedor para a oferta e a variação. A cotação pode mudar com o preço e o plano.
- Se a cotação não vier, a calculadora pode usar peso faturável, embalagem, medidas parciais ou amostras de produtos comparáveis. O cálculo por medidas usa o maior entre o peso físico e o volumétrico.
- **Frete simulado** identifica uma aproximação. Sem dados suficientes, usamos um peso suposto pelo tipo de produto ou 2 kg por padrão. Confira a origem e o peso logo abaixo do valor. A referência usa as condições de produto novo com envio comum e reputação verde, MercadoLíder ou sem reputação. Categorias especiais e outras modalidades podem ter regras diferentes.
- **Frete personalizado** substitui a estimativa pelo custo informado. Para Flex ou Turbo, confira o custo contratado e eventuais créditos. Sem contrato configurado, a simulação de envio comum pode divergir.
- **Clássico e Premium** exibem a tarifa total. A parcela fixa informada já está incluída. Verifique o preço quando houver desconto condicionado à forma de pagamento.
- **Lucro estimado** desconta os custos informados, a tarifa, o frete e o imposto. Preencha o custo do produto antes de decidir a compra. A margem usa o preço de venda como base. O ROI usa o custo do produto.

Em **Financeiro → Resultado e custos → Validação de fretes**, compare a simulação atual com cobranças de envios individuais já entregues. A calculadora não altera os anúncios nem os registros financeiros.
