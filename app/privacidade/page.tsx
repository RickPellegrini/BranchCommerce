import Link from "next/link"

export const metadata = {
  title: "Política de privacidade",
  description: "Política de privacidade do Branch Commerce e da extensão Branch Hunter.",
}

export default function PrivacyPage() {
  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-5 py-10 sm:px-8 sm:py-16">
      <article className="space-y-8 text-sm leading-7 text-muted-foreground">
        <header className="space-y-3 border-b pb-8">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            Branch Commerce
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
            Política de privacidade
          </h1>
          <p>Atualizada em 28 de dezembro de 2026.</p>
          <a href="#branch-hunter" className="inline-flex font-semibold text-primary underline">
            Ver como a extensão Branch Hunter usa seus dados
          </a>
        </header>

        <section>
          <h2 className="mb-2 text-lg font-semibold text-foreground">1. Informações coletadas</h2>
          <p>
            Podemos tratar dados de identificação e autenticação, informações financeiras e de
            estoque inseridas pelo usuário, documentos e anexos enviados, dados de produtos e
            pedidos, configurações de alertas, registros técnicos e informações recebidas das
            integrações autorizadas com Mercado Livre e Mercado Pago.
          </p>
          <p>
            Para orientar os primeiros passos e prestar suporte, registramos o plano escolhido, a
            experiência informada, o progresso da empresa, o primeiro uso e o último acesso do
            responsável. Na mentoria, a equipe também recebe o objetivo, a preferência de data e o
            orçamento que o aluno optar por informar. Os guias já apresentados ficam registrados
            neste navegador.
          </p>
        </section>

        <section>
          <h2 className="mb-2 text-lg font-semibold text-foreground">2. Como usamos os dados</h2>
          <p>
            Usamos os dados para autenticar usuários, operar os recursos contratados, sincronizar
            vendas e estoque, produzir relatórios, proteger a plataforma, prestar suporte e cumprir
            obrigações legais. Documentos enviados para análise automatizada podem ser processados
            por provedores de inteligência artificial somente para executar a função solicitada.
          </p>
        </section>

        <section>
          <h2 className="mb-2 text-lg font-semibold text-foreground">3. Fornecedores</h2>
          <p>
            Utilizamos prestadores essenciais, incluindo Clerk para autenticação, Convex para banco
            de dados e armazenamento, Resend para e-mails de cadastro, pagamento, primeiros passos e
            mentoria quando configurado, infraestrutura de hospedagem e, quando ativados pelo
            usuário, Mercado Livre, Mercado Pago, Telegram e serviços de inteligência artificial.
            Cada fornecedor trata dados conforme sua própria política e as instruções do Branch
            Commerce.
          </p>
        </section>

        <section>
          <h2 className="mb-2 text-lg font-semibold text-foreground">4. Retenção e segurança</h2>
          <p>
            Mantemos os dados enquanto a conta estiver ativa ou pelo período necessário para as
            finalidades descritas. Aplicamos controles de acesso, criptografia em trânsito e outras
            medidas razoáveis de segurança. Nenhum sistema é totalmente imune a incidentes, mas
            atuamos para reduzir riscos e responder a ocorrências.
          </p>
        </section>

        <section>
          <h2 className="mb-2 text-lg font-semibold text-foreground">5. Seus direitos</h2>
          <p>
            Você pode solicitar acesso, correção, portabilidade ou exclusão de dados, além de
            revogar consentimentos aplicáveis. Para excluir a conta, use a página pública de
            solicitação. A conclusão ocorre normalmente em até 30 dias, salvo retenção exigida por
            lei, prevenção a fraudes ou exercício regular de direitos.
          </p>
          <Link
            href="/excluir-conta"
            className="mt-3 inline-flex font-semibold text-primary underline"
          >
            Solicitar exclusão da conta
          </Link>
        </section>

        <section>
          <h2 className="mb-2 text-lg font-semibold text-foreground">6. Atualizações e contato</h2>
          <p>
            Esta política pode ser atualizada para refletir mudanças no produto ou na legislação.
            Para dúvidas de privacidade, utilize a área Conta e privacidade dentro da plataforma.
          </p>
        </section>

        <section id="assinaturas">
          <h2 className="mb-2 text-lg font-semibold text-foreground">
            Pagamentos de planos e mentoria
          </h2>
          <p>
            A Branch Commerce vende os planos e a mentoria. Ao iniciar a contratação, compartilhamos
            com o Mercado Pago o e-mail da conta, uma referência da compra, a descrição e o valor. O
            pagamento ocorre no ambiente do Mercado Pago. A Branch recebe identificadores, datas,
            valores e situação das cobranças para conciliação, suporte e controle de acesso. Não
            recebemos o número completo do cartão nem seu código de segurança. O proprietário pode
            cancelar a renovação em Minha assinatura. A mentoria é uma compra única e não inicia uma
            mensalidade ao terminar.
          </p>
        </section>

        <section
          id="branch-hunter"
          aria-labelledby="titulo-branch-hunter"
          className="scroll-mt-6 space-y-5 border-t pt-8"
        >
          <h2 id="titulo-branch-hunter" className="text-lg font-semibold text-foreground">
            7. Extensão Branch Hunter para Chrome
          </h2>
          <p>
            A Branch Hunter ajuda você a analisar anúncios do Mercado Livre. Na busca, lê os links
            dos resultados para distinguir anúncios de catálogo e tradicionais. Ao abrir um produto,
            a extensão lê o endereço e o conteúdo da página e inicia a simulação de custos e lucro.
          </p>
          <p>
            Para usar as ferramentas em anúncios reais, entre na Branch Commerce e selecione uma
            empresa com acesso ao Hunter. A extensão confirma o plano e o perfil na abertura, ao
            voltar para a aba e periodicamente durante o uso. Na verificação de acesso, nenhum dado
            do produto é enviado.
          </p>
          <p>
            A demonstração acessível pelo ícone da extensão usa produtos, preços e vendedores
            fictícios. Os cálculos e os filtros desse exemplo funcionam no navegador, sem consultar
            sua empresa ou o Mercado Livre.
          </p>
          <div className="space-y-2">
            <h3 className="font-semibold text-foreground">O que sai do navegador</h3>
            <p>
              Para consultar tarifas e frete, a extensão localiza uma única aba aberta da Branch
              Commerce e usa a sessão já iniciada nela, sem ler sua senha. Confere a empresa ativa e
              seu nível de acesso. Envia à Branch Commerce, por HTTPS, o identificador da empresa,
              os códigos do anúncio, produto e variação, título, categoria, condição, medidas, peso,
              opções de envio e o preço de venda, inclusive quando você o altera na simulação.
            </p>
            <p>
              Ao selecionar <strong>Ver concorrentes</strong>, a extensão consulta a página de
              ofertas e envia os códigos dos anúncios à Branch Commerce. A comparação pode exibir
              preços, estoque, entregas, vendas, nomes públicos, identificadores, reputação, cidade
              e estado dos vendedores.
            </p>
            <p>
              A Branch Commerce consulta o Mercado Livre pela integração autorizada da empresa,
              enviando os dados necessários para cada consulta. O Clerk autentica a sessão e o
              Convex fornece os dados da empresa e as configurações de custo aplicáveis. A
              infraestrutura de hospedagem pode registrar dados técnicos das requisições, como
              endereço IP, horário e erros, para operar e proteger o serviço.
            </p>
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold text-foreground">O que fica no seu dispositivo</h3>
            <p>
              A calculadora usa localmente o custo de compra, o imposto e os valores manuais de
              tarifa e frete que você digita. A extensão não envia esses campos junto com a cotação.
            </p>
            <p>
              Ao salvar os padrões da calculadora, o Hunter guarda no navegador o imposto, a
              embalagem e o tipo de anúncio, separados por usuário e empresa. Copiar os custos da
              empresa não altera o cadastro financeiro. Para apagar seus padrões, abra o ícone do
              Hunter e selecione <strong>Editar</strong> e <strong>Restaurar padrões</strong>.
            </p>
            <p>
              O histórico de ofertas fica no navegador, separado por conta, empresa e produto.
              Guarda códigos de anúncios, horários, preços e, quando disponíveis, dados de estoque e
              liderança. A consulta mostra as últimas seis horas e remove registros mais antigos no
              próximo acesso ao histórico. Para apagar as observações de um produto, abra{" "}
              <strong>Ver concorrentes</strong>, selecione <strong>Histórico</strong> e clique em{" "}
              <strong>Apagar histórico deste produto</strong>.
            </p>
            <p>
              O relatório de logística fica disponível na aba por até dez minutos ou até uma nova
              consulta. Se você baixar o relatório, o arquivo com códigos dos anúncios, modalidades
              de envio e detalhes da verificação fica no seu dispositivo até que você o exclua.
            </p>
          </div>
          <div className="space-y-2">
            <h3 className="font-semibold text-foreground">Uso limitado dos dados</h3>
            <p>
              O uso e a transferência de dados pela Branch Hunter seguem a política de dados do
              usuário da Chrome Web Store, inclusive os{" "}
              <a
                href="https://developer.chrome.com/docs/webstore/program-policies/limited-use?hl=pt-br"
                className="font-semibold text-primary underline"
              >
                requisitos de uso limitado
              </a>
              . Usamos esses dados apenas para oferecer, manter, proteger e melhorar a análise de
              anúncios. Não os vendemos nem os usamos para publicidade ou decisões de crédito.
            </p>
          </div>
        </section>
      </article>
    </main>
  )
}
