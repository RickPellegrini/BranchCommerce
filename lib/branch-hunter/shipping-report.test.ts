import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { afterEach, expect, it, vi } from "vitest"

const code = readFileSync("extensions/branch-hunter/src/shipping-report.js", "utf8")
const getURL = (value: string) => "chrome-extension://test/" + value
const sender = { id: "test", url: getURL("popup/popup.html") }
const product = "MLB68773047"
const sample = {
  itemId: "MLB12",
  modes: ["fulfillment", "self_service"],
  modeSource: "API de anúncios",
  flexSource: "Página individual do anúncio",
}
function setup() {
  vi.useFakeTimers()
  const listeners = vi.fn()
  const onPage = vi.fn()
  const api = runInNewContext(code + "\n;BranchShippingReport", {
    chrome: {
      runtime: {
        id: sender.id,
        getURL,
        getManifest: () => ({ version: "0.9.13" }),
        onMessage: { addListener: listeners },
      },
    },
    Date,
    setTimeout,
    clearTimeout,
    addEventListener: onPage,
  })
  function read(from = sender, type = "BRANCH_LOGISTICS_REPORT") {
    const send = vi.fn()
    listeners.mock.calls[0][0]({ type }, from, send)
    return send.mock.calls[0]?.[0]
  }
  const controller = new AbortController()
  const report = api.start(product, controller.signal)
  return { read, api, controller, report, leave: () => onPage.mock.calls[0][1]() }
}
afterEach(() => vi.useRealTimers())

it("ignora sugestões antigas por prazo e registra a Coleta confirmada", () => {
  const { read, report } = setup()
  report.update([{ itemId: "MLB12", modes: [], suggestedAgency: true }])
  const initial = read().report
  expect(initial.anuncios[0]).toMatchObject({
    etiquetas: [],
    origemDasEtiquetas: {},
  })
  expect(initial.anuncios[0]).not.toHaveProperty("sugestaoPorPrazo")
  expect(initial.resumo).toMatchObject({ semEtiqueta: 1, comModalidadeEspecifica: 0 })
  report.update([{ itemId: "MLB12", modes: ["cross_docking"], modeSource: "API de anúncios" }])
  const latest = read().report
  expect(latest.anuncios[0].etiquetas).toEqual(["Coleta"])
  expect(latest.anuncios[0]).not.toHaveProperty("sugestaoPorPrazo")
  expect(latest.resumo.comModalidadeEspecifica).toBe(1)
})

it("registra apenas a ficha da consulta atual e a origem do sinal", () => {
  const { read, report } = setup()
  const source = "Página individual do anúncio"
  report.individual("MLB12", "page_request")
  report.update([{ ...sample, modeSource: source, flexSource: source }])
  const data = read().report
  expect(data.leituraIndividual).toMatchObject({ solicitadas: 1 })
  expect(data.leituraIndividual).not.toHaveProperty("reaproveitadas")
  expect(data.anuncios[0].origemDasEtiquetas).toMatchObject({ Flex: source })
})

it("separa o teto de consultas de uma interrupção por tempo ou volume de dados", () => {
  const { read, report } = setup()
  report.update([sample, { itemId: "MLB13", modes: [] }, { itemId: "MLB14", modes: [] }])
  report.individual("MLB12", "page_request")
  report.individual("MLB13", "page_cap")
  report.individual("MLB13", "page_cap")
  report.individual("MLB15", "page_cap")
  expect(read().report.leituraIndividual).toMatchObject({
    solicitadas: 1,
    foraPorLimiteDeConsultas: 1,
    tempoEsgotado: false,
    limiteTotalAtingido: false,
  })
  report.individual(null, "page_limit")
  expect(read().report.leituraIndividual).toMatchObject({
    solicitadas: 1,
    foraPorLimiteDeConsultas: 1,
    tempoEsgotado: true,
    limiteTotalAtingido: false,
  })
})

it("separa o corte do relatório dos limites de página e conta apenas anúncios da tabela", () => {
  const { read, report } = setup()
  report.update([sample, ...["MLB13", "MLB14", "MLB15"].map((itemId) => ({ itemId, modes: [] }))])
  for (const id of ["MLB13", "MLB14", "MLB15", "MLB16"]) report.individual(id, "page_request")
  for (const code of [
    "page_read",
    "page_identity",
    "page_profile",
    "page_alternate",
    "page_match",
    "page_no_signal",
    "page_no_signal",
  ]) {
    report.individual("MLB13", code)
  }
  report.individual("MLB14", "page_size_single")
  report.individual("MLB15", "page_size_total")
  report.individual(null, "page_size_total")
  report.individual("MLB16", "page_price")
  expect(read().report).toMatchObject({
    limitado: false,
    estado: "finalizada",
    leituraIndividual: {
      solicitadas: 3,
      recebidas: 1,
      identidadeConferida: 1,
      ofertaConferida: 1,
      precoAlternativoConferido: 1,
      precoNaoConfirmado: 0,
      semModalidadeExplicita: 1,
      paginaGrandeDemais: 1,
      limiteTotalAtingido: true,
    },
  })
  expect(read().report.anuncios[1].fontes.individual).toContain("Preço em outros meios conferido")
  expect(read().report.anuncios[2].fontes.individual[1]).toMatch(/4 MB/)
  expect(read().report.geral.individual[0]).toMatch(/120 MB/)
})

it("distingue oferta sem registro de serviço declarado no detalhe e não exporta o bloco original", () => {
  const { read, report } = setup()
  report.update([
    sample,
    ...["MLB13", "MLB14", "MLB15", "MLB16", "MLB17"].map((itemId) => ({ itemId, modes: [] })),
  ])
  report.individual("MLB12", "selected_ok", ["cross_docking", "self_service", "segredo"])
  report.individual("MLB13", "selected_seller")
  report.individual("MLB14", "selected_no_record")
  report.individual("MLB15", "selected_unknown")
  report.individual("MLB16", "selected_format")
  report.individual("MLB17", "selected_empty")
  report.individual("MLB18", "selected_ok", ["fulfillment"])
  const result = read().report
  expect(result.leituraIndividual).toMatchObject({
    fichasComModalidade: 1,
    fichasSemModalidade: 1,
    fichasComTipoDesconhecido: 1,
    fichasSemRegistro: 1,
    fichasIlegiveis: 1,
    fichasDivergentes: 1,
  })
  expect(result.anuncios[0].fontes.individual[0]).toContain("Coleta, Flex")
  expect(JSON.stringify(result)).not.toContain("segredo")
})
it("entrega somente ao popup da extensão, com os sinais permitidos e sem conteúdo de página", () => {
  const { read, report } = setup()
  const privateData = "SENTINELA https://example.org/path?cep=foo"
  report.api("MLB12", "api_ok", { logistics: "fulfillment", price: 492, sellerId: privateData })
  report.lista("MLB12", "dom_ok", ["self_service", privateData])
  report.lista("MLB12", privateData)
  report.lista(privateData, "dom_ok")
  report.individual("MLB12", "page_price")
  report.update([
    {
      ...sample,
      title: privateData,
      modeSource: privateData,
      store: privateData,
      modes: [...sample.modes, privateData],
    },
  ])
  const result = read()
  expect(JSON.stringify(result)).not.toMatch(/SENTINELA|https:|492|sellerId|cep=/)
  expect(result.report.anuncios).toEqual([
    {
      anuncio: "MLB12",
      naTabela: true,
      etiquetas: ["FULL", "Flex"],
      situacaoFlex: "ativo",
      origemDasEtiquetas: { Flex: "Página individual do anúncio" },
      fontes: {
        api: ["Registro aceito da API · FULL"],
        lista: ["Selo de envio · Flex"],
        individual: ["Preço integral não confirmado"],
      },
    },
  ])
  expect(read({ ...sender, id: "other" })).toBeUndefined()
  expect(read({ ...sender, url: getURL("other.html") })).toBeUndefined()
  expect(read(sender, "BRANCH_OPEN_CALCULATOR")).toBeUndefined()
})
it("distingue resultados parciais e interrompidos e descarta a consulta anterior", () => {
  const { read, report, api, controller, leave } = setup()
  report.task("catalogo", true)
  expect(read().report.estado).toBe("em andamento")
  controller.abort()
  expect(read().report.estado).toBe("interrompida")
  const next = api.start("MLB13", new AbortController().signal)
  report.api("MLB12", "api_ok")
  next.task("catalogo", true)
  next.task("catalogo", false)
  expect(read().report).toMatchObject({ catalogo: "MLB13", estado: "finalizada", anuncios: [] })
  leave()
  expect(read()).toEqual({ ok: false })
})
it("expira em dez minutos mesmo depois de uma aba suspensa", () => {
  const { read, report } = setup()
  report.update([sample])
  vi.setSystemTime(Date.now() + 600001)
  expect(read()).toEqual({ ok: false })
})
it("conta ME2 e negativa de Flex separadamente das modalidades específicas", () => {
  const { read, report } = setup()
  report.update([
    sample,
    { itemId: "MLB13", modes: ["no_flex"] },
    { itemId: "MLB14", modes: ["me2"] },
    { itemId: "MLB15", modes: [] },
  ])
  for (let i = 0; i < 100; i++) report.quantidades("MLB13", "dom_none")
  expect(read().report.resumo).toEqual({
    naTabela: 4,
    comModalidadeEspecifica: 1,
    apenasGenericaOuSemFlex: 2,
    semEtiqueta: 1,
  })
  expect(read().report.anuncios[1].fontes.quantidades).toHaveLength(1)
  for (let i = 100; i < 700; i++) report.lista("MLB" + i, "dom_none")
  expect(read().report.limitado).toBe(true)
  expect(read().report.anuncios).toHaveLength(500)
})
it("lista recusas por etapa e status sem mensagens, códigos desconhecidos ou credenciais", () => {
  const { read, report } = setup()
  report.access([
    { source: "bulk", status: 403, body: "secreto" },
    { source: "offers", status: 429, policy: true },
    { source: "profiles", status: 401 },
    { source: "bulk", status: 403, policy: true },
    { source: "bulk", status: 403 },
    { source: "secreto", status: 403 },
    { source: "__proto__", status: 403 },
    { source: "offers", status: 500 },
  ])
  expect(read().report.recusasDaApi).toEqual([
    { etapa: "Detalhes dos anúncios", http: 403, politica: true },
    { etapa: "Lista de ofertas", http: 429 },
    { etapa: "Perfis dos vendedores", http: 401 },
  ])
  expect(JSON.stringify(read())).not.toMatch(/secreto|__proto__/)
})

it("distingue Flex inativo de ausente e divergente, mesmo com Agência confirmada", () => {
  const { read, report } = setup()
  report.update(
    [
      {},
      { flexActive: false },
      { flexConflict: true, flexActive: false },
      { flexActive: true },
    ].map((attributes, i) => ({
      ...attributes,
      itemId: "MLB2" + i,
      modes: i === 3 ? ["xd_drop_off", "self_service"] : ["xd_drop_off"],
    })),
  )
  report.individual("MLB22", "candidate_ok", { flexConflict: true, flexActive: false })
  report.individual("MLB23", "promise_flex")
  const entries = read().report.anuncios
  expect(entries.map((entry: { situacaoFlex: string }) => entry.situacaoFlex)).toEqual([
    "não confirmado",
    "inativo",
    "divergente",
    "ativo",
  ])
  expect(entries[2].fontes.individual[0]).toContain("Flex divergente")
  expect(entries[3].fontes.individual[0]).toContain("Flex explícito")
})

it("distingue a presença de Flex nas opções do resultado validado por anúncio", () => {
  const { read, report } = setup()
  report.update([
    sample,
    { itemId: "MLB13", modes: ["xd_drop_off"] },
    { itemId: "MLB14", modes: ["cross_docking"] },
  ])
  for (const id of ["MLB12", "MLB13", "MLB15"]) report.individual(id, "promise_flex_seen")
  report.individual("MLB12", "promise_flex")
  report.individual("MLB13", "promise_flex_seen")
  report.individual("MLB13", "promise_cart", { destination: "privado", price: "privado" })
  report.individual("MLB13", "promise_quantity")
  report.individual("MLB13", "promise_flex_blocked")
  report.individual("MLB14", "promise_options_absent")
  const result = read().report
  expect(result.leituraIndividual).toMatchObject({
    fichasComFlexNasOpcoes: 2,
    fichasComFlexValidadoNasOpcoes: 1,
    fichasComFlexDescartadoNasOpcoes: 1,
  })
  expect(result.anuncios[1].situacaoFlex).toBe("não confirmado")
  expect(result.anuncios[1].fontes.individual).toHaveLength(4)
  expect(result.anuncios[2].fontes.individual[0]).toContain("sem lista")
  expect(JSON.stringify(result)).not.toContain("privado")
})

it("separa a resposta do Flex da modalidade principal sem tratar o 404 como inatividade", () => {
  const { read, report } = setup()
  report.flex("MLB12", "flex_active")
  report.flex("MLB13", "flex_not_found")
  report.flex("MLB14", "flex_inactive")
  report.flex("MLB15", "flex_denied")
  report.flex("MLB15", "token ou CEP de teste")
  report.update([
    { ...sample, flexSource: "Flex por anúncio" },
    { itemId: "MLB13", modes: ["cross_docking"] },
    { itemId: "MLB14", modes: ["xd_drop_off"], flexActive: false },
    { itemId: "MLB15", modes: [] },
  ])
  const result = read().report
  expect(result.consultaFlex).toEqual({
    ativos: 1,
    inativos: 1,
    divergentes: 0,
    semConfirmacao: 2,
    respostasAtivas: 1,
    respostasInativas: 1,
    naoEncontradas: 1,
    acessoNegado: 1,
  })
  expect(result.anuncios[0].origemDasEtiquetas.Flex).toBe("Flex por anúncio")
  expect(result.anuncios[1].fontes.flex[0]).toContain("404")
  expect(JSON.stringify(result)).not.toContain("token ou CEP")
})

it("conta o evento complementar uma vez por anúncio e mantém a origem separada da API", () => {
  const { read, report } = setup()
  report.update([sample, { itemId: "MLB13", modes: ["xd_drop_off"] }])
  for (const code of [
    "inline_seen",
    "inline_match",
    "inline_flex",
    "inline_flex",
    "selected_user_product",
  ]) {
    report.individual("MLB12", code)
  }
  report.individual("MLB13", "inline_seen")
  report.individual("MLB13", "inline_rejected")
  report.individual("MLB14", "inline_flex")
  const data = read().report
  expect(data.leituraIndividual).toMatchObject({
    fichasComEventoAdicional: 2,
    fichasComEventoValidado: 1,
    fichasComFlexNoEvento: 1,
    fichasComEventoDescartado: 1,
    fichasComUserProduct: 1,
  })
  expect(data.consultaFlex.respostasAtivas).toBe(0)
})

it("separa indício em evento descartado e simulação de um selo de Flex validado", () => {
  const { read, report } = setup()
  report.update([
    { itemId: "MLB12", modes: ["xd_drop_off"] },
    { itemId: "MLB13", modes: [] },
  ])
  for (const id of ["MLB12", "MLB14"])
    for (const code of [
      "inline_seen",
      "inline_type_hint",
      "inline_tag_hint",
      "inline_option_hint",
      "inline_quantity",
      "inline_root_only",
      "inline_rejected_hint",
      "inline_rejected",
    ]) {
      report.individual(id, code, { buyer: "NAO_EXPORTAR", price: 12345 })
    }
  report.individual("MLB13", "page_profile_name")
  report.individual("MLB13", "page_profile_missing")
  const output = read().report
  expect(output.leituraIndividual).toMatchObject({
    fichasComIndicioDeFlexAntesDaValidacao: 1,
    fichasComIndicioDeFlexEmEventoDescartado: 1,
    fichasComEventoSemIndicioExplicito: 0,
    fichasComFlexNaSimulacaoSemQuantidadeRaiz: 1,
    fichasComFiltroDeQuantidadeNoEvento: 1,
    fichasComPerfilIncompativel: 1,
    fichasComFlexNoEvento: 0,
  })
  expect(output.anuncios[0].etiquetas).toEqual(["Agência"])
  expect(output.consultaFlex.ativos).toBe(0)
  expect(output.consultaFlex.semConfirmacao).toBe(2)
  expect(JSON.stringify(output)).not.toMatch(/NAO_EXPORTAR|12345/)
})

it("distingue disponibilidade por produto, negação e ausência de UP da ativação no anúncio", () => {
  const { report, read } = setup()
  const statuses = [
    "available",
    "denied",
    "missing_up",
    "auth",
    "not_listed",
    "conflict_up",
    "skipped",
  ]
  report.update(statuses.map((_, i) => ({ itemId: "MLB" + (i + 10), modes: ["xd_drop_off"] })))
  statuses.forEach((service, i) => report.api("MLB" + (i + 10), "up_" + service))
  report.api("MLB10", "up_MLBU123")
  const data = read().report
  expect(data.servicosDoProduto).toEqual({
    anunciosComFlexNoProduto: 1,
    anunciosSemFlexListado: 1,
    semIdentificadorNaApi: 1,
    identificadorInvalidoOuDivergente: 1,
    acessoNegado: 1,
    naoConsultadosPorLimiteOuInterrupcao: 1,
    consultaInconclusiva: 1,
  })
  expect(data.consultaFlex).toMatchObject({ ativos: 0, inativos: 0, semConfirmacao: 7 })
  expect(JSON.stringify(data)).not.toContain("MLBU123")
})
