# Branch Hunter 0.4.5

Baixe e extraia o ZIP. Em `chrome://extensions`, ative o modo do desenvolvedor e carregue a pasta `branch-hunter` sem compactação. Se já usa a extensão, substitua os arquivos na pasta instalada e clique em **Recarregar**. Recarregue o anúncio. A extensão consulta a aba da BranchCommerce mesmo que ela já estivesse aberta antes da atualização.

Mantenha uma única aba da BranchCommerce aberta com a empresa correta. A extensão usa a permissão de execução de scripts para consultar a empresa nessa aba, sem enviar os dados de acesso ao anúncio. No Mercado Livre, a calculadora aparece abaixo do preço. O atalho da extensão leva até ela.

- **Clássico e Premium** mostram a tarifa total em reais. O percentual aparece quando informado. A tarifa fixa já está incluída no total.
- **Payout** é o preço menos a tarifa e o frete líquido simulados. O valor aparece mesmo sem preencher o custo de compra.
- **Lucro líquido estimado** desconta do payout o custo informado e o imposto sobre o preço de venda. Inclua no custo do produto os gastos por unidade que quiser considerar.
- Selecione **Frete grátis** para usar a cotação de frete do vendedor ou **Frete personalizado** para informar o custo final. O cálculo considera apenas o valor da opção selecionada.
- **Margem** usa o preço de venda como base. **ROI** usa o custo do produto e fica em branco quando esse custo é zero.

Confira o preço na tela, especialmente em anúncios com desconto condicionado ao pagamento. A cotação usa a oferta aberta. Se os dados da oferta não estiverem disponíveis, a calculadora tenta obter as tarifas por categoria e preço. Quando a categoria é sugerida pelo Mercado Livre a partir do título, o valor aparece como referência. Se faltar o frete, selecione **Frete personalizado** e informe o custo final para calcular o payout e o lucro. O traço indica dado indisponível. A simulação não altera anúncios nem registros financeiros.

O frete grátis é um benefício para o comprador. O custo mostrado é a cotação estimada do vendedor. Se não houver cotação, a tabela pode ser usada como referência após confirmar as condições e informar o peso faturável, caso ele não esteja disponível. Confira as exceções na tabela do Mercado Livre.
