// Local to this isolated content script. No DOM snapshots, seller data, price,
// destination, URLs or untrusted error text are retained or exported.
;(() => {
  const accessSources = {
    product: "Ficha do produto",
    offers: "Lista de ofertas",
    "first-page": "Primeira página de ofertas",
    bulk: "Detalhes dos anúncios",
    competition: "Concorrência",
    profiles: "Perfis dos vendedores",
  }
  const modes = {
    fulfillment: "FULL",
    self_service: "Flex",
    cross_docking: "Coleta",
    xd_drop_off: "Agência",
    drop_off: "Postagem",
    custom: "Próprio",
    turbo: "Turbo",
    me1: "ME1",
    me2: "ME2",
    no_flex: "Sem Flex",
  }
  const messages = {
    up_no_source: "Consulta de serviços sem oferta validada pela API para obter o User Product",
    up_available:
      "Flex listado para o produto do vendedor. A ativação no anúncio requer confirmação separada",
    up_not_listed: "Serviços do produto sem confirmação de Flex",
    up_invalid: "Resposta de serviços incompatível com o produto do vendedor",
    up_auth: "Autorização recusada ao consultar serviços do produto (401)",
    up_denied: "Acesso negado aos serviços do produto (403)",
    up_rate_limited: "Limite de consultas de serviços do produto atingido (429)",
    up_unavailable: "Serviços do produto indisponíveis",
    up_timeout: "Tempo esgotado na consulta de serviços do produto",
    up_skipped: "Consulta de serviços interrompida ou fora do limite",
    up_missing_up: "A resposta da API não trouxe o identificador de User Product",
    up_invalid_up: "Identificador de User Product em formato inesperado na API",
    up_conflict_up: "Os identificadores do produto ou do vendedor divergem na API",
    inline_up_blank: "Campo de User Product vazio na página",
    inline_up_format: "Campo de User Product fora do formato esperado na página",
    inline_up_conflict: "Mais de um identificador de User Product válido na página",
    inline_up_mixed: "Identificador válido junto de outro valor vazio ou inválido na página",
    inline_probe_run: "Simulação local sem quantidade da raiz executada",
    flex_request: "Solicitada a situação do Flex para este anúncio",
    flex_active: "Flex ativo na consulta do anúncio",
    flex_inactive: "Flex inativo na consulta do anúncio",
    flex_not_found: "O ML não localizou a informação de Flex (404)",
    flex_denied: "O ML negou a consulta de Flex (403)",
    flex_auth: "O ML não autorizou a consulta de Flex (401)",
    flex_rate_limited: "Limite de consultas de Flex atingido (429)",
    flex_invalid: "Resposta de Flex sem confirmação válida",
    flex_timeout: "Tempo esgotado na consulta de Flex",
    flex_unavailable: "Consulta de Flex indisponível",
    flex_skipped: "Consulta de Flex interrompida antes deste anúncio",
    flex_failed: "Não foi possível validar o lote de respostas de Flex",
    flex_pause: "Consultas de Flex pausadas após falhas. A leitura das fichas continua.",
    flex_reused: "Situação do Flex reaproveitada nesta aba por até 15 minutos",
    page_current: "Oferta validada na página aberta",
    page_request: "Leitura iniciada",
    page_read: "Página recebida",
    page_match: "Oferta conferida",
    page_signal: "Envio identificado",
    page_no_signal: "Sem modalidade explícita",
    inline_seen: "Evento adicional encontrado para este anúncio",
    inline_invalid: "Evento adicional ilegível, duplicado ou acima do limite de leitura",
    inline_match: "Evento adicional compatível com a oferta e o vendedor",
    inline_flex: "Flex declarado no evento adicional da oferta conferida",
    inline_rejected: "Evento adicional descartado por divergência ou dados insuficientes",
    inline_type_hint: "Antes da validação, o tipo de logística do evento contém self_service",
    inline_tag_hint: "Antes da validação, as tags de envio do evento incluem self_service_in",
    inline_option_hint: "Antes da validação, uma opção de entrega do evento contém self_service",
    inline_no_hint: "Sem sinal explícito de Flex nos tipos, tags de envio e opções lidos no evento",
    inline_same_type: "O evento repete o tipo de logística já encontrado na ficha",
    inline_flag_hint: "Há um indicador booleano de Flex ativo no evento, insuficiente para o selo",
    inline_negative_hint: "O evento também contém um indicador de Flex inativo ou não habilitado",
    inline_rejected_hint: "Indício de Flex em evento descartado, sem confirmação",
    inline_owner_unknown: "Falta uma referência independente do vendedor para conferir o evento",
    inline_owner_missing: "Evento sem identificador do vendedor",
    inline_owner_mismatch: "Identificação de vendedor divergente ou inválida no evento",
    inline_up_invalid: "Identificador de User Product divergente ou inválido no evento ou na ficha",
    inline_quantity: "Filtro de quantidade acionado pelo campo quantity na raiz do evento",
    inline_root_only:
      "Simulação local sem o campo quantity da raiz aceitaria Flex. Nenhum selo foi alterado",
    inline_item_quantity: "Filtro de quantidade acionado por item_quantity no evento",
    inline_shipping_quantity: "Filtro de quantidade acionado pelo bloco shipping do evento",
    inline_promise_quantity: "Quantidade diferente de um na promessa de entrega do evento",
    primary_quantity: "Campo quantity diferente de um na raiz da ficha principal",
    primary_item_quantity: "Campo item_quantity diferente de um na ficha principal",
    primary_shipping_quantity: "Quantidade diferente de um no bloco shipping da ficha principal",
    primary_promise_quantity:
      "Quantidade diferente de um na promessa de entrega da ficha principal",
    inline_item_inactive: "O estado do anúncio no evento difere de ativo",
    inline_incomplete: "Evento isolado sem confirmação do catálogo ou do preço",
    inline_price: "A combinação do evento com a ficha falhou na conferência de preço",
    inline_context: "A combinação falhou na conferência do anúncio, variação ou disponibilidade",
    inline_format: "Formato de tags de envio incompatível ao combinar o evento com a ficha",
    inline_service_conflict:
      "Conflito de modalidade, modo de envio ou quantidade ao combinar o evento com a ficha",
    inline_flex_conflict: "Confirmações incompatíveis de Flex ao combinar o evento com a ficha",
    selected_user_product: "A oferta contém um identificador de User Product",
    selected_absent: "Página sem bloco de dados da oferta selecionada",
    selected_format: "Bloco da oferta selecionada ilegível ou duplicado",
    selected_mismatch: "Dados da oferta selecionada não correspondem à linha conferida",
    selected_seller: "Vendedor da ficha diferente do anúncio conferido",
    selected_price: "Preço da ficha ausente entre os totais da oferta",
    selected_no_record: "Ficha sem registro individual do anúncio",
    selected_no_flex: "A ficha só informa que o Flex está inativo",
    selected_unknown: "Tipo de logística da ficha não reconhecido",
    selected_empty: "Ficha do anúncio sem indicação de modalidade",
    selected_flex_conflict: "Confirmações de Flex incompatíveis na mesma oferta",
    selected_conflict: "Dados de envio incompatíveis na oferta selecionada",
    selected_ok: "Modalidade declarada na ficha do anúncio conferido",
    tags_flex: "A ficha inclui a tag de Flex ativo",
    tags_inactive: "A ficha inclui uma tag de Flex inativo",
    tags_absent: "A ficha não trouxe o campo de tags de envio",
    tags_empty: "A ficha trouxe a lista de tags de envio vazia",
    tags_other: "A ficha trouxe tags de envio sem informar o estado do Flex",
    promise_absent: "Ficha sem bloco de opções de entrega",
    promise_flex_seen: "Há um campo explícito de Flex na lista de entrega no endereço",
    promise_flex: "Flex explícito entre as opções de entrega no endereço",
    promise_flex_blocked: "Flex encontrado na lista de entrega, mas sem validação para a oferta",
    promise_other: "Lista de entrega com modalidade declarada e sem indicação de Flex",
    promise_no_type: "Lista de entrega sem modalidade declarada",
    promise_empty: "Lista vazia de opções de entrega no endereço",
    promise_options_absent: "Bloco de entrega sem lista de opções para o endereço",
    promise_options_format: "Lista de opções de entrega em formato incompatível",
    promise_options_large: "Lista acima de 64 opções, leitura parcial sem confirmação",
    promise_format: "Dados de entrega em formato incompatível",
    promise_cart: "Não foi possível excluir a entrega do carrinho",
    promise_upsell: "Não foi possível excluir uma condição promocional de entrega",
    promise_country: "País da entrega incompatível",
    promise_site: "Site da entrega incompatível",
    promise_item: "Anúncio divergente na entrega",
    promise_catalog: "Catálogo divergente na entrega",
    promise_seller: "Vendedor da entrega não confere",
    promise_variant: "Variação não confirmada na entrega",
    promise_currency: "Moeda de entrega incompatível",
    promise_mode: "Modo de entrega incompatível com Flex",
    promise_quantity: "Não foi possível confirmar uma unidade em todos os campos de quantidade",
    promise_unavailable: "Entrega com disponibilidade ou ativação não confirmada",
    promise_origin: "A origem da entrega não confere com a oferta",
    promise_origin_multiple: "Mais de uma origem para a entrega",
    promise_origin_format: "Origens da entrega em formato incompatível",
    promise_conflict: "Flex na entrega descartado por divergência com a ficha",
    quantity_flex_ignored: "Restrição de Flex para o lote não aplicada à unidade",
    page_conflict: "Modalidades conflitantes",
    page_destination: "Destino diferente",
    page_box: "Caixa de compra ausente ou ambígua",
    page_price: "Preço integral não confirmado",
    page_price_section: "Bloco do preço ausente ou ambíguo",
    page_price_missing: "Nenhum preço integral legível",
    page_price_different: "Preço integral diferente do valor na lista",
    page_primary: "Preço principal conferido",
    page_alternate: "Preço em outros meios conferido",
    page_plan: "Valor total antes das parcelas conferido",
    page_identity: "Identidade do anúncio e da loja conferida",
    page_profile: "Perfil vinculado pelo cartão do vendedor",
    page_profile_name: "Endereço do perfil inválido ou diferente do nome exibido",
    page_profile_missing: "Perfil sem vínculo seguro com a oferta",
    page_buy: "Compra indisponível",
    page_store_link: "Link da loja ausente ou ambíguo",
    page_store: "Outra loja",
    page_variant: "Variação diferente ou ambígua",
    page_seller: "Vendedor divergente ou inválido",
    page_item_missing: "Sem identificador de anúncio",
    page_item: "Anúncio diferente ou ambíguo",
    page_parse: "Falha na leitura da oferta",
    page_unavailable: "Página individual indisponível para esta consulta",
    page_skip: "Oferta fora dos critérios da leitura individual",
    page_reused: "Ficha recente reaproveitada nesta aba",
    page_known: "Já conferida ou com sinal",
    page_cap: "Limite de páginas individuais",
    page_cooldown: "Intervalo entre consultas",
    page_hidden: "Aba inativa",
    page_cancel: "Consulta cancelada",
    page_limit: "Tempo total atingido",
    page_size_single: "Página acima do limite individual de 4 MB",
    page_size_total: "Limite de 120 MB para a consulta atingido",
    page_denied: "Consulta suspensa pelo marketplace",
    page_challenge: "Verificação exigida pelo marketplace",
    page_redirect: "Redirecionamento",
    page_missing: "Página não encontrada",
    page_response: "Resposta sem HTML válido",
    page_timeout: "Tempo da página esgotado",
    page_network: "Falha de conexão",
    json_absent: "Sem registro público de oferta no formato reconhecido",
    json_other: "Há blocos JSON fora dos formatos de oferta reconhecidos",
    model_limit: "Modelo de ofertas excedeu o limite de leitura",
    model_format: "Modelo de ofertas com formato incompatível",
    model_empty: "Modelo sem logística vinculada ao catálogo e vendedor",
    model_rows: "Registros de envio no modelo público de ofertas",
    conditional_service: "Frase condicional ou negativa ignorada",
    api_items_denied: "A API recusou todos os detalhes de anúncios solicitados",
    api_items_partial: "A API recusou parte dos detalhes de anúncios solicitados",
    json_format: "Formato JSON incompatível",
    json_limit: "Limite de leitura JSON",
    json_paged: "Lista JSON paginada",
    json_missing: "Sem registro JSON correspondente",
    json_id: "Identificador JSON divergente",
    json_catalog: "Outro catálogo no JSON",
    json_price: "Preço ou moeda divergente no JSON",
    json_seller: "Vendedor JSON inválido ou divergente",
    json_wait_seller: "JSON aguarda confirmação do vendedor",
    json_variant: "Variação no JSON",
    json_inactive: "Registro JSON inativo",
    json_no_signal: "JSON sem modalidade",
    json_conflict: "Registros JSON incompatíveis",
    json_ok: "JSON validado",
    ld_absent: "Sem JSON-LD",
    ld_format: "JSON-LD inválido ou grande demais",
    ld_missing: "Sem oferta JSON-LD correspondente",
    ld_group: "Grupo de ofertas no JSON-LD",
    ld_no_details: "Sem detalhes de envio nas ofertas do JSON-LD",
    ld_unlinked: "Detalhes de envio no JSON-LD sem vínculo seguro com o anúncio",
    ld_invalid: "JSON-LD indisponível, inválido ou contraditório",
    ld_seller: "Outro vendedor no JSON-LD",
    ld_wait: "JSON-LD aguarda confirmação do vendedor",
    ld_price: "Preço diferente no JSON-LD",
    ld_empty: "JSON-LD sem serviço explícito",
    ld_ok: "JSON-LD validado",
    dom_none: "Sem selo visível de envio",
    dom_ok: "Selo de envio",
    listing_seller: "Vendedor identificado",
    listing_unknown: "Sem ID do vendedor na lista",
    listing_invalid: "Identificação ou preço da linha inválido",
    listing_conflict: "Linhas incompatíveis para o mesmo anúncio",
    listing_skip: "Variação, filtro ou disponibilidade incompatível",
    listing_none: "Lista sem linhas utilizáveis",
    no_link: "Sem link compatível para a página individual",
    no_base: "Lista sem referência segura para a comparação",
    no_permission: "Leitura individual não habilitada",
    no_variant: "Consulta com variação",
    api_restricted: "Lista de concorrentes restrita na API",
    api_error: "Resposta indisponível ou inconsistente",
    api_missing: "Sem registro válido na resposta recebida",
    api_ok: "Registro aceito da API",
    api_mismatch: "Preço ou vendedor da página diverge da API",
    api_duplicate: "Registro duplicado ou inválido",
    page_rechecked: "Vendedor confirmado depois na página individual",
    source_conflict: "Fontes divergentes",
    candidate_ok: "Sinal complementar considerado",
    candidate_skip: "Loja, vendedor, preço ou entrega incompatível",
    candidate_reset:
      "Dados da comparação de quantidades descartados. Consultas individuais independentes.",
    batch_variant: "Variação divergente na página de quantidade",
    batch_destination: "Destino divergente na página de quantidade",
    page_more: "Há link público para outra página de ofertas",
    page_added: "Outros anúncios validados na página seguinte",
    page_end: "Sem link público compatível para continuar",
    page_mismatch: "Outra página não confirmou a mesma variação, quantidade ou destino",
    page_repeat: "Página sem novos anúncios ou com dados divergentes",
    page_bound: "Limite da consulta de páginas atingido",
    candidate_error: "Não foi possível concluir a consulta complementar",
    no_section: "Bloco de envio não localizado",
    delivery_only: "Há previsão de entrega sem selo de envio",
    unrecognized: "Atributo de logística fora dos tipos reconhecidos",
    flex_blocked: "Flex da página descartado após negativa da API",
    main_signal: "Serviço da oferta principal",
    invalid_context: "A consulta mudou ou falhou",
    pending_ok: "Sinal reavaliado após confirmar o vendedor",
    paired_seller: "Mesma oferta e vendedor confirmados em JSON e JSON-LD",
  }
  const sources = ["lista", "api", "aberta", "individual", "quantidades", "combinacao", "flex"]
  const validId = (value) => typeof value === "string" && /^MLB[1-9]\d{0,17}$/.test(value)
  const modeNames = (codes) => [
    ...new Set(
      codes
        .filter((code) => typeof code === "string" && Object.hasOwn(modes, code))
        .map((code) => modes[code]),
    ),
  ]
  function describe(signal) {
    if (!signal) return []
    if (Array.isArray(signal)) return modeNames(signal)
    const names = modeNames([
      signal.logistics,
      signal.me2 === true ? "me2" : null,
      signal.flexConflict
        ? null
        : signal.flexActive === true
          ? "self_service"
          : signal.flexActive === false
            ? "no_flex"
            : null,
    ])
    if (signal.flexConflict) names.push("Flex divergente")
    return names
  }

  const origins = new Set([
    "Ficha recente nesta aba (até 15 min)",
    "API de anúncios",
    "Flex por anúncio",
    "Página da oferta",
    "Dados da página aberta",
    "Página individual do anúncio",
    "Página da oferta durante a conferência de estoque",
  ])
  const lifetime = 600000
  let last, timer, expires, purge
  function clear() {
    clearTimeout(timer)
    purge?.()
    purge = null
    last = null
  }
  function start(product, signal) {
    clear()
    const entries = new Map()
    const general = new Map()
    const refusals = new Map()
    function access(issues) {
      if (last !== snapshot || !Array.isArray(issues)) return
      for (const issue of issues.slice(0, 18)) {
        const { source, status, policy } = issue || {}
        if (
          typeof source !== "string" ||
          !Object.hasOwn(accessSources, source) ||
          ![401, 403, 429].includes(status)
        )
          continue
        const key = source + "/" + status
        const blocked = status === 403 && (policy === true || refusals.get(key)?.politica === true)
        refusals.set(key, {
          etapa: accessSources[source],
          http: status,
          ...(blocked ? { politica: true } : {}),
        })
      }
    }
    const pending = new Set()
    const started = Date.now()
    let catalog = validId(product) ? product : null
    let truncated = false,
      interrupted = false,
      failed = false,
      ended = started
    function row(id) {
      if (!validId(id)) return null
      if (!entries.has(id)) {
        if (entries.size >= 500) {
          truncated = true
          return null
        }
        entries.set(id, { events: new Map(), individual: new Set(), labels: null })
      }
      return entries.get(id)
    }
    function event(source) {
      if (!sources.includes(source)) return () => {}
      return (id, code, data) => {
        if (last !== snapshot || typeof code !== "string" || !Object.hasOwn(messages, code)) return
        const log = id === null ? general : row(id)?.events
        if (!log) return
        if (!log.has(source)) log.set(source, new Set())
        const details = describe(data)
        const message = messages[code] + (details.length ? " · " + details.join(", ") : "")
        const events = log.get(source)
        if (events.size < 48) {
          events.add(message)
          if (id !== null && source === "individual") entries.get(id).individual.add(code)
        } else if (!events.has(message)) truncated = true
      }
    }
    const events = Object.fromEntries(sources.map((k) => [k, event(k)]))
    function update(all) {
      if (last !== snapshot) return
      for (const entry of entries.values()) entry.labels = null
      for (const item of all) {
        const e = row(item.itemId)
        if (!e) continue
        e.labels = modeNames(item.modes)
        e.flex = item.flexConflict
          ? "divergente"
          : item.flexActive === true || e.labels.includes(modes.self_service)
            ? "ativo"
            : item.flexActive === false
              ? "inativo"
              : "não confirmado"
        e.origins = {}
        for (const label of e.labels) {
          const source =
            label === modes.self_service || label === modes.no_flex
              ? item.flexSource
              : item.modeSource
          if (origins.has(source)) e.origins[label] = source
        }
      }
    }
    function task(name, active) {
      if (active) pending.add(name)
      else pending.delete(name)
      if (!interrupted) ended = Date.now()
    }
    const pack = (map) => Object.fromEntries([...map].map(([name, items]) => [name, [...items]]))
    function snapshot() {
      const anuncios = [...entries].map(([anuncio, entry]) => ({
        anuncio,
        naTabela: entry.labels !== null,
        etiquetas: entry.labels?.slice() || [],
        situacaoFlex: entry.labels ? entry.flex : null,
        origemDasEtiquetas: entry.labels ? { ...entry.origins } : {},
        fontes: pack(entry.events),
      }))
      const shown = anuncios.filter((r) => r.naTabela)
      const count = (...codes) =>
        shown.filter(({ anuncio }) =>
          codes.some((code) => entries.get(anuncio).individual.has(code)),
        ).length
      const services = (...codes) =>
        shown.filter((r) => codes.some((code) => r.fontes.api?.includes(messages["up_" + code])))
          .length
      const specific = shown.filter((r) =>
        r.etiquetas.some((k) => k !== modes.no_flex && k !== modes.me2),
      ).length
      return {
        versao: chrome.runtime.getManifest().version_name || chrome.runtime.getManifest().version,
        catalogo: catalog,
        estado: failed
          ? "falhou"
          : interrupted
            ? "interrompida"
            : pending.size
              ? "em andamento"
              : "finalizada",
        duracaoMs: Math.max(0, (pending.size ? Date.now() : ended) - started),
        limitado: truncated,
        resumo: {
          naTabela: shown.length,
          comModalidadeEspecifica: specific,
          apenasGenericaOuSemFlex: shown.filter((r) => r.etiquetas.length).length - specific,
          semEtiqueta: shown.filter((r) => !r.etiquetas.length).length,
        },
        servicosDoProduto: {
          anunciosComFlexNoProduto: services("available"),
          anunciosSemFlexListado: services("not_listed"),
          semIdentificadorNaApi: services("missing_up"),
          identificadorInvalidoOuDivergente: services("invalid_up", "conflict_up"),
          acessoNegado: services("denied"),
          naoConsultadosPorLimiteOuInterrupcao: services("skipped"),
          consultaInconclusiva: services(
            "invalid",
            "unavailable",
            "timeout",
            "auth",
            "rate_limited",
          ),
        },
        consultaFlex: {
          ativos: shown.filter((r) => r.situacaoFlex === "ativo").length,
          inativos: shown.filter((r) => r.situacaoFlex === "inativo").length,
          divergentes: shown.filter((r) => r.situacaoFlex === "divergente").length,
          semConfirmacao: shown.filter((r) => r.situacaoFlex === "não confirmado").length,
          respostasAtivas: shown.filter((r) => r.fontes.flex?.includes(messages.flex_active))
            .length,
          respostasInativas: shown.filter((r) => r.fontes.flex?.includes(messages.flex_inactive))
            .length,
          naoEncontradas: shown.filter((r) => r.fontes.flex?.includes(messages.flex_not_found))
            .length,
          acessoNegado: shown.filter((r) => r.fontes.flex?.includes(messages.flex_denied)).length,
        },
        leituraIndividual: {
          solicitadas: count("page_request"),
          reaproveitadas: count("page_reused"),
          foraPorLimiteDeConsultas: count("page_cap"),
          tempoEsgotado: general.get("individual")?.has(messages.page_limit) ?? false,
          recebidas: count("page_read"),
          identidadeConferida: count("page_identity"),
          ofertaConferida: count("page_match"),
          precoAlternativoConferido: count("page_alternate", "page_plan"),
          precoNaoConfirmado: count("page_price"),
          semModalidadeExplicita: count("page_no_signal"),
          fichasComModalidade: count("selected_ok"),
          fichasComEventoAdicional: count("inline_seen"),
          fichasComEventoValidado: count("inline_match"),
          fichasComIndicioDeFlexAntesDaValidacao: count(
            "inline_type_hint",
            "inline_tag_hint",
            "inline_option_hint",
          ),
          fichasComIndicioDeFlexEmEventoDescartado: count("inline_rejected_hint"),
          fichasComEventoSemIndicioExplicito: count("inline_no_hint"),
          fichasComFiltroDeQuantidadeNoEvento: count(
            "inline_quantity",
            "inline_item_quantity",
            "inline_shipping_quantity",
          ),
          simulacoesSemQuantidadeRaizExecutadas: count("inline_probe_run"),
          fichasComFlexNaSimulacaoSemQuantidadeRaiz: count("inline_root_only"),
          fichasComPerfilIncompativel: count("page_profile_name"),
          fichasComFlexNoEvento: count("inline_flex"),
          fichasComEventoDescartado: count("inline_rejected", "inline_invalid"),
          fichasComUserProduct: count("selected_user_product"),
          fichasComCampoVazio: count("inline_up_blank"),
          fichasComUserProductForaDoFormato: count("inline_up_format"),
          fichasComUserProductsDivergentes: count("inline_up_conflict"),
          fichasComUserProductMisturado: count("inline_up_mixed"),
          fichasComFlexNasOpcoes: count("promise_flex_seen"),
          fichasComFlexValidadoNasOpcoes: count("promise_flex"),
          fichasComFlexDescartadoNasOpcoes: count("promise_flex_blocked"),
          fichasSemModalidade: count("selected_empty", "selected_no_flex"),
          fichasComTipoDesconhecido: count("selected_unknown"),
          fichasSemRegistro: count("selected_absent", "selected_no_record"),
          fichasIlegiveis: count("selected_format"),
          fichasDivergentes: count(
            "selected_flex_conflict",
            "selected_mismatch",
            "selected_price",
            "selected_seller",
            "selected_conflict",
          ),
          paginaGrandeDemais: count("page_size_single"),
          limiteTotalAtingido: general.get("individual")?.has(messages.page_size_total) ?? false,
        },
        ...(refusals.size
          ? { recusasDaApi: Array.from(refusals.values(), (row) => ({ ...row })) }
          : {}),
        geral: pack(general),
        anuncios,
      }
    }
    last = snapshot
    expires = started + lifetime
    purge = () => {
      entries.clear()
      general.clear()
      refusals.clear()
      pending.clear()
    }
    timer = setTimeout(clear, lifetime)
    signal.addEventListener(
      "abort",
      () => {
        if (pending.size) {
          interrupted = true
          ended = Date.now()
          pending.clear()
        }
      },
      { once: true },
    )
    return {
      ...events,
      access,
      update,
      task,
      product(value) {
        if (validId(value)) catalog = value
      },
      fail() {
        failed = true
      },
    }
  }
  globalThis.BranchShippingReport = { start, clear }
  globalThis.addEventListener?.("pagehide", clear)
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (
      msg?.type !== "BRANCH_LOGISTICS_REPORT" ||
      !chrome.runtime.id ||
      sender?.id !== chrome.runtime.id ||
      sender.url !== chrome.runtime.getURL("popup/popup.html")
    )
      return false
    if (last && Date.now() >= expires) clear()
    respond(last ? { ok: true, report: last() } : { ok: false })
    return false
  })
})()
