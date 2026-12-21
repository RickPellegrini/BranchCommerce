# BranchCommerce v2 — implantação controlada

## Escopo implementado

- Dashboard com navegação enxuta, empresa ativa, cadastro de empresa, convites e papéis de usuário.
- Administrativo: reaproveitamento dos documentos existentes, com autorização explícita por empresa.
- Financeiro: entradas/saídas registradas por mês, categorias, lançamento manual e histórico paginado. Não representa saldo bancário nem DRE completa.
- Mercado Livre: pedidos do seller autorizado, via API oficial e paginação; integração OAuth por empresa. Calculadora consulta `sites/MLB/listing_prices`, sem tabela de tarifas embutida; custos privados e frete são informados explicitamente pelo usuário, não estimados pela plataforma.
- Branch Hunter: extensão sem token compartilhado, consultando a tarifa pelo painel autenticado; rolagem até opiniões e leitura das datas/notas visíveis, com indicação quando não se confirma a ordem por recentes. Avaliações são amostra, não transações confirmadas. Requer aba autenticada no domínio configurado.
- Mobile nativo, navegação de estoque, TI, análise de anúncios/fornecedores, Branch Notify e ZIPs antigos retirados da experiência principal; endpoints legados selecionados retornam 410. Tabelas e registros legados preservados. A loja própria não foi removida.

## Papéis por empresa

- `owner`: integrações, membros, administrativo, financeiro, marketplace; único papel que gerencia owners/admins.
- `admin`: mesmas áreas de operação, sem promover ou remover owners/admins.
- `finance`: financeiro, administrativo, marketplace, calculadora.
- `operator`, `viewer`: marketplace e calculadora, sem dados financeiros, documentos ou gestão de membros.
- `stock`: papel legado preservado para compatibilidade, sem estoque no menu novo.

O backend exige identidade estável autenticada e associação ativa à empresa. IDs ou e-mails fornecidos pelo cliente não definem autorização. O usuário pode participar de várias empresas; a seleção troca o contexto e a interface é recarregada. Convite só aceito com e-mail verificado. Não há envio automático do convite no momento.

## Antes de qualquer implantação

1. Não apagar o projeto Vercel, deployment Convex, banco, Clerk, app Mercado Livre/Mercado Pago ou as variáveis existentes. Não usar `convex deploy` em produção para validar esta branch.
2. Criar backup/exportação segura e conferida do Convex (incluindo arquivos necessários), guardar snapshot de contagem de pedidos, lançamentos, documentos, membros, contas OAuth e relacionamentos por empresa. Verificar restauração em ambiente isolado. Nunca copiar os tokens OAuth de produção para testes com outras empresas.
3. Conferir os registros legados: `organizationId` em cada tabela, `authUserId` no formato do tokenIdentifier emitido pelo JWT atual (issuer + subject), preferências ativas, duplicidades e donos. Corrigir somente por migração auditada após verificar mapeamentos, sem associar dados por e-mail nem recriar a empresa original.
4. A versão existente tem `STORE_SERVER_KEY` (ou `TOKEN_ENCRYPTION_KEY` como fallback) no código do servidor. Confirmar que Vercel e Convex usam o mesmo segredo, nunca em variável pública. Rotacionar a chave previamente exposta na extensão antiga e revogar a versão antiga. Se a chave de criptografia precisar mudar, planejar a recriptografia de tokens antes de rotacioná-la; não redefini-la arbitrariamente.
5. Usar environment de desenvolvimento/preview isolado, com credenciais de teste, verificar claims Clerk `email` e `email_verified`, URLs OAuth registradas, origens da extensão e chaves por ambiente. `v2` não cria deploy automático. Não configurar preview para usar banco/OAuth de produção.
6. Testar com duas empresas e usuários reais separados: login, convites, revogação, anexos, pedidos, tarifas, expiração + renovação de token, troca de empresa inclusive em abas paralelas, extensão em anúncio real, erros e limites das APIs. Comparar as respostas com Mercado Livre/Mercado Pago. Testar conta original e histórico completo em leitura antes de permitir escrita.
7. Revisar integração financeira antiga (relatórios MP, conciliação, saldo, DRE, sincronização histórica), webhooks e renovação concorrente de tokens antes de reativar cron. A migração não destrói lançamentos; a nova tela não substitui todas as funções antigas. Crons de relatórios desativados nesta branch até validação por empresa. A loja pública existente continua dependente da configuração explícita `BRANCH_ORGANIZATION_ID`.
8. Só após validação, merge/deploy coordenado (Convex + Vercel), com janela controlada, monitoramento e plano de rollback. Nenhum backup, migração ou implantação de produção foi executado durante a implementação desta branch.
