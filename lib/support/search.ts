import { currentGuideId, visibleGuides } from "@/components/onboarding/guide-catalog"
import { topics } from "./topics"

export type HelpItem = {
  guide: string
  module: string
  question: string
  answer: string
  source?: string
  href: string
}
type Entry = HelpItem & { keys: string[]; titleWords: string[]; priority: number }
const ignore = new Set(
  "que quais qual quanto quanta quem como pode posso para porque esta este esse essa essas esses isto isso tem tenho sobre preciso quero gostaria onde vem vindo valor valores saber funciona vejo ver conferir minha minhas meu meus seus seu uma por dos nas nos com nao mais aqui aparece consigo faca fazer faco usar acho achar encontrar mostra mostrar duvida ajuda tela pagina branch favor fica origem dados sistema modulo seria sao pelo pela quando vou ter daqui pra sou pro cada site".split(
    " ",
  ),
)
const aliases: Record<string, string> = {
  nfe: "nota",
  nf: "nota",
  mp: "mercadopago",
  ml: "mercadolivre",
  meli: "mercadolivre",
  faturamento: "receita",
  taxas: "tarifa",
  taxa: "tarifa",
  comissao: "tarifa",
  tarifas: "tarifa",
  pedir: "solicitar",
  solicito: "solicitar",
  peco: "solicitar",
  solicitacao: "solicitar",
  aprovo: "aprovar",
  aprovacao: "aprovar",
  aceitar: "aprovar",
  aprovador: "gestor",
  chefe: "gestor",
  faturas: "fatura",
  cartoes: "cartao",
  notificar: "aviso",
  notificacoes: "aviso",
  notificacao: "aviso",
  alerta: "aviso",
  devolucao: "estorno",
  estornado: "estorno",
  calculam: "calcular",
  calculo: "calcular",
  calcula: "calcular",
  calculada: "calcular",
  calculado: "calcular",
  porcentagem: "percentual",
  entrega: "entregue",
  entregas: "entregue",
  entregues: "entregue",
  pagos: "pago",
  pagas: "pago",
  paga: "pago",
  envios: "envio",
  estoques: "estoque",
  mercadorias: "mercadoria",
  precos: "preco",
  parcelas: "parcela",
  juros: "juros",
  integrar: "conectar",
  conecto: "conectar",
  conexao: "conectar",
  conectado: "conectar",
  paguei: "pagamento",
  abriu: "acesso",
  sincronizo: "sincronizar",
  instale: "instalar",
  cadastre: "registrar",
  mandar: "enviar",
  mandei: "enviar",
  quitar: "pagar",
  lancar: "registrar",
  lanco: "registrar",
  registro: "registrar",
  cadastro: "registrar",
  cadastrar: "registrar",
  criar: "registrar",
  adicionar: "registrar",
  novo: "registrar",
  nova: "registrar",
  insiro: "registrar",
  incluir: "registrar",
  pagto: "pagamento",
  reembolsar: "reembolso",
  boletos: "boleto",
  fretes: "frete",
  convidar: "convite",
  convido: "convite",
  fecho: "fechar",
  fechamento: "fechar",
  conciliar: "conciliacao",
  concilio: "conciliacao",
  bloqueado: "bloqueio",
  pendencias: "pendencia",
  produtos: "produto",
  fornecedores: "fornecedor",
  anuncios: "anuncio",
  compras: "compra",
  recebimentos: "recebimento",
  previsto: "previsao",
  simulacao: "simular",
  simulo: "simular",
  configurar: "configuracao",
  configuro: "configuracao",
  mudar: "alterar",
  mudo: "alterar",
  altero: "alterar",
  editar: "alterar",
  configuracoes: "configuracao",
  extensoes: "extensao",
  baixar: "instalar",
  instalo: "instalar",
  fiscais: "fiscal",
  usuarios: "usuario",
}
const normalize = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\bnf[ -]?e\b/g, "nfe")
    .replace(/\bmercado (livre|pago)\b/g, "mercado$1")
    .replace(
      /\bdas (?=(vendas|notas|contas|faturas|taxas|tarifas|despesas|compras|margens|parcelas|mercadorias|entregas)\b)/g,
      "",
    )
    .replace(/[^a-z0-9]+/g, " ")
    .trim()

function words(text: string) {
  return [
    ...new Set(
      normalize(text)
        .split(" ")
        .filter((w) => (w.length >= 3 || ["ml", "mp", "nf"].includes(w)) && !ignore.has(w))
        .map((w) =>
          Object.hasOwn(aliases, w)
            ? aliases[w]
            : w.length > 4 && w.endsWith("s") && !w.endsWith("is")
              ? w.slice(0, -1)
              : w,
        ),
    ),
  ]
}

// A single insertion, omission, typo or swapped pair is enough for typical
// misspellings. Short identifiers (DAS, SKU, NF) always require exact matches.
function closeWord(a: string, b: string) {
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  if (a.length !== b.length)
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i)
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  )
}
export function helpCatalog(allowed: readonly string[], page: string, tab?: string) {
  const guides = visibleGuides(allowed)
  const byId = new Map(guides.map((g) => [g.id, g]))
  const active = byId.get(currentGuideId(page, tab) ?? "")
  const entries: Entry[] = []
  function add(item: HelpItem, terms: string, priority: number) {
    entries.push({
      ...item,
      keys: words(terms + " " + item.question),
      titleWords: words(item.question),
      priority,
    })
  }
  for (const topic of topics) {
    const guide = byId.get(topic.guide)
    if (!guide || (topic.needs && !byId.has(topic.needs))) continue
    add(
      {
        guide: guide.id,
        module: guide.title,
        question: topic.question,
        answer: topic.answer,
        source: topic.source,
        href: topic.href ?? guide.route,
      },
      topic.terms,
      2,
    )
  }
  for (const guide of guides) {
    const base = { guide: guide.id, module: guide.title, href: guide.route }
    const [question, answer] = guide.faq
    add({ ...base, question, answer }, guide.title, 1)
    for (const [, name, body] of guide.steps) {
      add({ ...base, question: name, answer: body }, guide.title, 0)
    }
  }
  const vocabulary = new Set([...Object.values(aliases), ...entries.flatMap((entry) => entry.keys)])
  const local = entries.filter((e) => e.guide === active?.id)
  const suggestions =
    active?.id === "home"
      ? entries
          .filter(
            (e) =>
              e.priority === 2 && ["finance.summary", "finance.dre", "queue"].includes(e.guide),
          )
          .filter((e, i, list) => list.findIndex((a) => a.guide === e.guide) === i)
      : local
  return {
    entries,
    vocabulary,
    activeId: active?.id,
    title: active?.title,
    suggestions: [...new Set([...suggestions, ...local])].slice(0, 3),
  }
}

const weak = new Set([
  "registrar",
  "calcular",
  "alterar",
  "mes",
  "dia",
  "empresa",
  "pagar",
  "financeiro",
  "consultar",
  "hoje",
])
export function findHelp(
  catalog: ReturnType<typeof helpCatalog>,
  query: string,
  previous?: HelpItem,
): HelpItem[] {
  const text = normalize(query.trim().slice(0, 240))
  if (
    !text ||
    /\b(senha|token|segredo|credenciais|prompt|codigo fonte|chave privada|chave de acesso|api key|banco de dados)\b/.test(
      text,
    )
  )
    return []
  const terms = words(text).slice(0, 18)
  if (!terms.length) {
    if (!/\b(onde|valor|vem|funciona|tela|dados|origem)\b/.test(text)) return []
    const last =
      previous &&
      catalog.entries.find(
        (entry) => entry.question === previous.question && entry.guide === previous.guide,
      )
    return last ? [last] : catalog.suggestions
  }
  const ranked = catalog.entries
    .flatMap((entry) => {
      if (normalize(entry.question) === text) return [{ entry, score: 1000 }]
      let score = 0,
        matches = 0,
        strong = 0
      for (const term of terms) {
        const exact = entry.keys.includes(term)
        if (
          !exact &&
          (catalog.vocabulary.has(term) || !entry.keys.some((key) => closeWord(term, key)))
        )
          continue
        matches++
        if (!weak.has(term)) strong++
        score += (exact ? 1 : 0.72) * (weak.has(term) ? 2 : 6)
        if (entry.titleWords.includes(term)) score += 2
      }
      if (!strong || matches / terms.length < 0.42) return []
      if (
        terms.length === 1 &&
        entry.priority === 2 &&
        (entry.keys[0] === terms[0] || closeWord(terms[0], entry.keys[0]))
      )
        score += 4
      if (terms.includes("receita") && entry.keys[0] === "venda") score += 3
      score +=
        entry.priority +
        (entry.guide === catalog.activeId ? 1.25 : 0) +
        matches / Math.max(1, entry.titleWords.length)
      return [{ entry, score }]
    })
    .sort((a, b) => b.score - a.score)
  return ranked
    .filter((r) => r.score >= ranked[0].score * 0.63)
    .slice(0, 3)
    .map((r) => r.entry)
}
