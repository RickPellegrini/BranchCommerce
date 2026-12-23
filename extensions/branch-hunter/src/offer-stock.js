// One check lives inside an open comparison. No polling, navigation, remote
// reads or persistence here. Only the user opens the quantity filter.
;(() => {
  const ceiling = 100
  const origin = "https://www.mercadolivre.com.br"
  const filterUrl = (product, qty) => {
    if (!/^MLB\d{1,18}$/.test(product) || !Number.isInteger(qty) || qty < 1 || qty > ceiling)
      return null
    const path = location.origin === origin && location.pathname.replace(/\/$/, "")
    const base = "/p/" + product
    const prefix = path && path.endsWith(base) ? path : base
    const url = new URL(origin + prefix + "/s")
    url.searchParams.set("quantity", String(qty))
    return url.href
  }

  // Keep each listing distinct, even when one shop has identical prices.
  function bounds(checks, id) {
    let low = 0,
      high = Infinity
    for (const { qty, answers } of checks) {
      if (answers.get(id) === true) low = Math.max(low, qty)
      if (answers.get(id) === false) high = Math.min(high, qty)
    }
    return { low, high }
  }

  function canCheck(row) {
    return !/^(?:\d+|Última unidade)$/iu.test(row.stock ?? "")
  }
  function describe(row, checks) {
    const saved = { value: row.stock, hint: "", style: "" }
    if (!canCheck(row)) return saved
    const { low, high } = bounds(checks, row.itemId)
    if (low >= high)
      return {
        value: "Rever",
        hint: "As respostas se contradizem. Desfaça a última conferência ou recomece.",
        style: "conflict",
      }
    if (low) {
      const cutoff = high === low + 1
      const explanation = cutoff
        ? "Apareceu com " + low + " e saiu com " + high + " unidades."
        : "Apareceu na consulta de " + low + " unidades."
      return {
        value: (cutoff ? "≈ " : "≥ ") + low,
        hint:
          explanation +
          " Disponibilidade para compra nesta consulta. O estoque físico pode ser diferente." +
          (row.stock ? " Informação original da oferta — " + row.stock + "." : ""),
        style: "checked",
      }
    }
    if (
      Number.isSafeInteger(row.reportedQuantity) &&
      row.reportedQuantity > 0 &&
      row.reportedQuantity < 1000000 &&
      row.winner
    ) {
      return {
        value: "≈ " + row.reportedQuantity.toLocaleString("pt-BR"),
        hint:
          "Quantidade informada para a oferta vencedora. Pode variar conforme o destino." +
          (row.stock ? " Faixa da oferta — " + row.stock + "." : ""),
        style: "reported",
      }
    }
    return saved
  }
  // Split the remaining interval. Start small and double only while the
  // buyer has not yet encountered an upper bound. Never schedule a request.
  function suggest(checks, list) {
    const options = new Map()
    const last = checks.at(-1)?.answers
    // If one store was checked, narrow that store's interval first.
    const active = list.filter((row) => last?.has(row.itemId))
    for (const row of active.length ? active : list) {
      if (!canCheck(row)) continue
      const { low, high } = bounds(checks, row.itemId)
      if (low >= ceiling || low + 1 >= high) continue
      const qty = Number.isFinite(high)
        ? Math.floor((low + high) / 2)
        : low
          ? Math.min(ceiling, low * 2)
          : 5
      options.set(qty, (options.get(qty) || 0) + 1)
    }
    if (!options.size && active.length && active.length < list.length) {
      return suggest(
        checks,
        list.filter((row) => !last.has(row.itemId)),
      )
    }
    return [...options.keys()].sort((a, b) => options.get(b) - options.get(a) || a - b)[0]
  }

  // Optional batch input. Inspect only a list the user explicitly pastes.
  // The template is inert and never mounted. Do not retain the clipboard,
  // accept names alone, or infer absences from an incomplete selection.
  function pastedIds(data, product, qty, list) {
    const text = data?.getData("text/plain") || ""
    const html = data?.getData("text/html") || ""
    if (!html || html.length > 2000000 || text.length > 200000) return []
    const amounts = [...text.matchAll(/\bquantidade\s*:\s*(\d+)\s*unidades?\b/giu)]
    if (amounts.length !== 1 || Number(amounts[0][1]) !== qty) return []
    const template = document.createElement("template")
    template.innerHTML = html
    const links = template.content.querySelectorAll("a[href]")
    if (links.length > 2000) return []
    const candidates = new Map(
      list.filter((r) => canCheck(r) && r.store).map((r) => [r.itemId, r.store]),
    )
    const found = new Set()
    let sameProduct = false
    for (const a of links) {
      if (a.closest("[hidden],[aria-hidden=true]")) continue
      let url
      try {
        url = new URL(a.getAttribute("href"))
      } catch {
        continue
      }
      if (url.username || url.password) continue
      const path = url.pathname.replace(/\/$/, "")
      if (url.origin === origin && path.endsWith("/p/" + product)) sameProduct = true
      const ids = url.searchParams.getAll("item_id")
      if (ids.length === 1 && candidates.get(ids[0]) === url.origin + path) found.add(ids[0])
    }
    return sameProduct ? [...found] : []
  }

  const css = `
  #offers #stockToggle {color:var(--primary);display:flex;align-items:center;gap:5px}
  #offers #stockToggle[aria-expanded=true] {background:var(--tint);border-color:#83bda9}
  #offers #stockCheck {background:#f4faf7;border-bottom:1px solid var(--stroke);padding:11px 16px;font-size:12px;max-height:33dvh;overflow:auto}
  #offers .stockTools {display:flex;gap:6px;align-items:center;flex-wrap:wrap}
  #offers #stockCheck input {border:1px solid #b7d1c6;border-radius:7px;padding:6px;font-size:13px;background:white;width:62px}
  #offers #stockCheck .action,#offers .decision .action {min-height:31px}
  #offers #stockOpen {text-decoration:none;background:#11694f;color:#fff;border-color:#11694f}
  #offers .decision{white-space:nowrap;padding-inline:8px}
  #offers .decision button{min-width:36px;margin:1px}
  #offers .decision [aria-pressed=true]{background:#d6f6e6;color:#075940;border-color:#55a586}
  #offers .decision .absent[aria-pressed=true]{background:#f9ebdf;color:#833d13;border-color:#d39a73}
  #offers #stockCheck button:disabled{cursor:default;opacity:.52}
  #offers .stockNote{margin:7px 0 0;color:#34594c;line-height:1.5}
  #offers .number.checked{color:#07644a;font-weight:700}
  #offers .number.reported{color:#235da5}
  #offers .number.conflict{color:#9e3d0e}
  #offers #stockNote{border-radius:5px}
  #offers #stockCheck :focus-visible,#offers .decision button:focus-visible{outline:2px solid #237c62;outline-offset:2px}
  @media(max-width:735px){#offers #stockCheck{padding:9px 11px}#offers .decision{padding:0}#offers .decision .action{padding:6px 9px}}
  `
  const toggle = `<button type="button" class="action" id="stockToggle" aria-controls="stockCheck" aria-expanded="false" hidden><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m12 3 9 5v9l-9 5-9-5V8zM3 8l9 5 9-5m-9 5v9M7.5 5.5l9 5"/></svg>Conferir estoque</button>`
  const panel = `<section id="stockCheck" aria-label="Conferência por quantidade" hidden>
    <div class="stockTools">
      <label for="stockQty">Quantidade</label><input id="stockQty" type="number" inputmode="numeric" min="1" max="100" value="5" autocomplete="off">
      <a class="action" id="stockOpen" target="_blank" rel="noopener noreferrer">Ver ofertas ↗</a>
      <button type="button" class="action" id="stockSave" disabled>Confirmar</button>
      <button type="button" class="action" id="stockRest" hidden>Marcar demais como ausentes</button>
      <button type="button" class="action" id="stockUndo" hidden>Desfazer</button>
      <button type="button" class="action" id="stockReset" hidden>Recomeçar</button>
    </div>
    <p id="stockNote" tabindex="0" role="status" class="stockNote"></p>
  </section>`

  function create({ $, product, valid, refresh, add }) {
    const qty = $("stockQty"),
      link = $("stockOpen"),
      bar = $("stockCheck"),
      trigger = $("stockToggle")
    const draft = new Map(),
      checks = []
    let list = [],
      opened = 0,
      pasted = false
    const quantity = () => (/^([1-9]\d?|100)$/.test(qty.value) ? Number(qty.value) : 0)
    const note = (s) => {
      $("stockNote").textContent = s
    }
    const resetDraft = () => {
      opened = 0
      pasted = false
      draft.clear()
    }
    const show = (on) => {
      bar.hidden = !on
      trigger.setAttribute("aria-expanded", String(on))
      resetDraft()
    }
    const sync = () => {
      const q = quantity()
      const url = filterUrl(product(), q)
      link.hidden = !url
      if (url) link.href = url
      link.textContent = "Ver " + q + (q === 1 ? " unidade" : " unidades") + " ↗"
      $("stockSave").disabled = !draft.size || !q || opened !== q
      $("stockSave").textContent = draft.size ? "Confirmar (" + draft.size + ")" : "Confirmar"
      $("stockUndo").hidden = !checks.length
      $("stockReset").hidden = !checks.length && !draft.size
      $("stockRest").hidden =
        !pasted || !list.some((r) => canCheck(r) && r.store && !draft.has(r.itemId))
    }
    const start = () => {
      resetDraft()
      const next = suggest(checks, list)
      if (next) qty.value = String(next)
      note(
        next
          ? "Abra as ofertas e confira a mesma variação, o CEP e a quantidade. Só marque ausência se a lista estiver completa."
          : "Confira os resultados. ≈ indica o limite observado e ≥ indica o mínimo disponível para compra.",
      )
      refresh()
    }
    const clear = () => {
      checks.length = 0
      show(false)
      trigger.hidden = true
      $("colCheck").hidden = true
      note("")
      qty.value = "5"
    }
    clear()
    trigger.onclick = () => {
      if (!valid()) return
      show(bar.hidden)
      if (!bar.hidden) {
        for (const key of ["offerHelp", "offerHistory"]) {
          $(key).hidden = true
          $(key + "Toggle").setAttribute("aria-expanded", "false")
        }
        start()
      } else refresh()
    }
    qty.oninput = () => {
      if (!valid() || bar.hidden) return
      resetDraft()
      note(
        quantity()
          ? "Confira essa quantidade nas ofertas do mesmo produto e CEP."
          : "Escolha um número inteiro de 1 a 100.",
      )
      refresh()
    }
    link.onclick = (e) => {
      if (!valid() || bar.hidden || link.href !== filterUrl(product(), quantity())) {
        e.preventDefault()
        return
      }
      opened = quantity()
      $("stockNote").focus?.({ preventScroll: true })
      note(
        "Na outra aba, use Ctrl+A e Ctrl+C. Volte e cole aqui com Ctrl+V ou marque Sim e Não por oferta. Ignore listas incompletas.",
      )
      refresh()
    }
    const paste = (e) => {
      if (bar.hidden || !opened || !valid() || opened !== quantity() || e.target === qty) return
      e.stopPropagation?.()
      e.preventDefault()
      const ids = pastedIds(e.clipboardData, product(), opened, list)
      if (!ids.length) {
        draft.clear()
        pasted = false
        refresh()
        note(
          "Não reconheci a lista. Confira a quantidade e o produto. Você também pode marcar as ofertas à mão.",
        )
        return
      }
      draft.clear()
      for (const id of ids) draft.set(id, true)
      pasted = true
      refresh()
      note(
        "Confira as marcações. Só marque as demais como ausentes se conferiu a lista completa para essa quantidade.",
      )
    }
    $("offers").onpaste = paste
    $("stockRest").onclick = () => {
      if (!valid() || !pasted || !opened || bar.hidden) return
      for (const r of list)
        if (canCheck(r) && r.store && !draft.has(r.itemId)) draft.set(r.itemId, false)
      refresh()
    }
    $("stockSave").onclick = () => {
      if (!valid() || !draft.size || !opened || opened !== quantity() || bar.hidden) return
      checks.push({ qty: opened, answers: new Map(draft) })
      start()
    }
    $("stockUndo").onclick = () => {
      if (!valid() || bar.hidden) return
      checks.pop()
      start()
    }
    $("stockReset").onclick = () => {
      if (!valid() || bar.hidden) return
      checks.length = 0
      start()
    }
    function prepare(rows, ready) {
      list = rows
      trigger.hidden = !ready || !rows.some(canCheck)
      if (trigger.hidden) show(false)
      const marking = !bar.hidden && !!opened
      $("colCheck").hidden = !marking
      if (!bar.hidden) sync()
      return marking
    }
    function answer(tr, row) {
      const td = add(tr, "td", "", "decision")
      if (!canCheck(row)) return
      const question = opened
      add(td, "span", "Aparece?", "mobileName")
      const options = []
      for (const yes of [true, false]) {
        const button = add(td, "button", yes ? "Sim" : "Não", yes ? "action" : "action absent")
        button.type = "button"
        button.setAttribute(
          "aria-label",
          row.nickname + " com " + opened + " un. — " + button.textContent,
        )
        button.setAttribute("aria-pressed", String(draft.get(row.itemId) === yes))
        options.push(button)
        button.onclick = () => {
          if (!valid() || bar.hidden || !opened || question !== opened || !list.includes(row))
            return
          if (draft.get(row.itemId) === yes) draft.delete(row.itemId)
          else draft.set(row.itemId, yes)
          options[0].setAttribute("aria-pressed", String(draft.get(row.itemId) === true))
          options[1].setAttribute("aria-pressed", String(draft.get(row.itemId) === false))
          sync()
        }
      }
    }
    return { clear, prepare, answer, resetDraft, describe: (row) => describe(row, checks) }
  }
  globalThis.BranchOfferStock = { css, toggle, panel, create }
})()
