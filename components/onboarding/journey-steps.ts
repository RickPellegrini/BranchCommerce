import { routes, settingsHref } from "@/lib/tenant/navigation"
import manifest from "@/extensions/branch-hunter/manifest.json"

export type JourneyPlan = "hunter" | "gestao" | "mentoria"
export type Step = {
  id: string
  title: string
  detail: string
  optional?: boolean
  needsStart?: boolean
  link?: { label: string; href: string; external?: boolean }
}

const marketplace = {
  label: "Abrir Mercado Livre",
  href: "https://www.mercadolivre.com.br/",
  external: true,
}
const extension: Step = {
  id: "extension",
  title: "Instale o Branch Hunter",
  detail:
    "Baixe o ZIP no computador e extraia os arquivos. Abra chrome://extensions no Chrome, ative o modo do desenvolvedor e clique em Carregar sem compactação. Selecione a pasta branch-hunter extraída.",
  link: {
    label: "Baixar extensão",
    href: "/api/branch-hunter/download?v=" + manifest.version,
    external: true,
  },
}
const connect: Step = {
  id: "connect",
  title: "Conecte sua conta de vendedor",
  detail:
    "Confira se você está na conta de vendedor desta loja e autorize a conexão. A etapa termina assim que a Branch reconhecer a conta.",
}
export const journeySteps: Record<JourneyPlan, Step[]> = {
  hunter: [
    extension,
    connect,
    {
      id: "costs",
      title: "Informe o custo e o imposto",
      detail:
        "Deixe uma única aba da Branch aberta com esta empresa selecionada. Em outra aba, abra um produto do Mercado Livre e preencha Custo do produto e Imposto na calculadora.",
      optional: true,
      link: marketplace,
    },
    {
      id: "simulation",
      title: "Faça sua primeira simulação",
      detail:
        "Abra um anúncio com o Hunter instalado. Compare Clássico e Premium, confira o frete e veja como o preço altera o lucro, a margem e o ROI.",
      link: marketplace,
    },
  ],
  gestao: [
    connect,
    {
      id: "sync",
      title: "Confira anúncios e vendas",
      detail:
        "Abra Mercado Livre na Branch e clique em Atualizar. Confira as abas Pedidos e Anúncios da loja conectada.",
      link: { label: "Abrir Mercado Livre na Branch", href: routes.mercadolivre },
    },
    {
      id: "costs",
      title: "Cadastre o custo dos produtos",
      detail:
        "Abra Anúncios e informe quanto você pagou por um produto. Esse valor entra no cálculo do lucro das vendas.",
      optional: true,
      link: { label: "Ver anúncios", href: routes.mercadolivre + "?tab=listings" },
    },
    {
      id: "tax",
      title: "Revise seus custos padrão",
      detail:
        "Em Configurações, abra Custos. Informe o custo da embalagem e a alíquota aplicável ao seu regime tributário. Confira com a contabilidade antes de salvar.",
      optional: true,
      link: { label: "Abrir configurações", href: settingsHref("custos") },
    },
    {
      id: "stock",
      title: "Confira o estoque inicial",
      detail:
        "Compare a quantidade de cada produto no depósito com o saldo da Branch. Confira separadamente as unidades no Full.",
      optional: true,
      link: { label: "Conferir estoque", href: routes.stock },
    },
    {
      id: "finance",
      title: "Organize contas e cartões",
      detail:
        "Em Cartões e faturas, cadastre seu cartão e confira o vencimento. Em Contas a pagar, revise as despesas do mês.",
      optional: true,
      link: { label: "Abrir cartões e faturas", href: routes.cards },
    },
    {
      id: "tour",
      title: "Conheça o menu lateral",
      detail:
        "Percorra os módulos do menu e veja onde conferir pedidos, receber mercadorias e acompanhar as faturas.",
    },
    { ...extension, optional: true },
  ],
  mentoria: [
    {
      id: "meeting",
      title: "Combine o primeiro encontro",
      detail:
        "Sugira um dia nos próximos 180 dias. A equipe confirma a data e combina o horário de Brasília com você.",
    },
    {
      id: "profile",
      title: "Conte sobre o seu negócio",
      detail:
        "Suas respostas ajudam a equipe a preparar o primeiro encontro. Você pode começar mesmo sem uma conta de vendedor.",
    },
    {
      id: "contact",
      title: "Fale com a equipe",
      detail:
        "Entre em contato para combinar o horário e o grupo individual de suporte pelo WhatsApp.",
      optional: true,
    },
    {
      id: "program",
      title: "Conheça as seis aulas",
      detail:
        "São dois encontros individuais de 50 minutos por mês. Em cada aula, você faz a atividade com a equipe.",
    },
    {
      id: "materials",
      title: "Acesse os materiais da mentoria",
      detail:
        "Use o roteiro nas aulas e converse com a equipe sobre indicações de produtos, fornecedores e parceiros.",
      needsStart: true,
    },
    {
      id: "setup",
      title: "Prepare as ferramentas com a equipe",
      detail:
        "No primeiro encontro, abra as configurações da empresa para revisar a conexão com o Mercado Livre e os custos. Na barra lateral, use Baixar extensão para instalar o Hunter.",
      needsStart: true,
      link: { label: "Abrir configurações", href: settingsHref("integracao") },
    },
  ],
}
export const lessons = [
  [
    "Boas-vindas e configuração das contas",
    "Definir objetivos, preparar as contas, conferir o certificado A1 e a disponibilidade do Programa Decola.",
  ],
  [
    "Sua primeira oferta no catálogo",
    "Conferir o produto e a variação, calcular a margem com o Hunter e publicar a oferta.",
  ],
  [
    "Criação e desempenho dos anúncios",
    "Criar um anúncio individual, comparar Clássico e Premium e acompanhar o destaque no catálogo.",
  ],
  [
    "Controle de estoque e envio dos pedidos",
    "Conferir entradas e saídas, preparar envios e planejar a reposição.",
  ],
  [
    "Fornecedores e importação",
    "Comparar pedidos mínimos, negociar prazos e analisar custos e riscos da importação.",
  ],
  [
    "Mercado Ads e plano de crescimento",
    "Revisar o retorno dos anúncios e definir metas para os próximos 90 dias.",
  ],
]
const dateBR = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" })
export function dateLabel(at: number) {
  return dateBR.format(at)
}
export function dateWindow(now: number) {
  const [day, month, year] = dateLabel(now).split("/").map(Number)
  const dayAfter = (days: number) =>
    new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
  return { min: dayAfter(1), max: dayAfter(180) }
}

// ISO calendar days only. Anchor at UTC noon so devices outside Brazil show the same date.
export function dateSuggestions(range: ReturnType<typeof dateWindow>, selected: string) {
  const day = 86400000
  const timestamp = (iso: string) => Date.parse(iso + "T12:00:00Z")
  const lo = timestamp(range.min)
  const hi = timestamp(range.max)
  const at = timestamp(selected)
  const first =
    Number.isFinite(at) && at >= lo && at <= hi
      ? Math.max(lo, Math.min(at - 2 * day, hi - 4 * day))
      : lo
  return Array.from({ length: 5 }, (_, i) => {
    const date = new Date(first + i * day)
    const format = (options: Intl.DateTimeFormatOptions) =>
      date.toLocaleDateString("pt-BR", { timeZone: "UTC", ...options }).replace(/\.$/, "")
    return {
      value: date.toISOString().slice(0, 10),
      label: format({ dateStyle: "full" }),
      weekday: format({ weekday: "short" }),
      day: String(date.getUTCDate()).padStart(2, "0"),
      month: format({ month: "short" }),
    }
  })
}

export function mentorContact(number: string | null) {
  const digits = number?.replace(/[\s()+-]/g, "")
  return digits && /^[1-9]\d{9,14}$/.test(digits)
    ? "https://wa.me/" +
        digits +
        "?text=" +
        encodeURIComponent(
          "Olá! Gostaria de combinar os próximos passos da mentoria Seller Growth.",
        )
    : "mailto:ricardo@branchcommercehub.com?subject=Mentoria%20Seller%20Growth"
}
export function materialLink(value: string | null) {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}
