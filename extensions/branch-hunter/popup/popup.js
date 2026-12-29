import {
  initial,
  isProfile,
  readPreferences,
  savePreferences,
  validAmount,
} from "../src/preferences.js"

const $ = (id) => document.getElementById(id)
const origin = new URL($("privacy").href).origin
const hunter = "/branch-hunter"
const roles = {
  owner: "Proprietário",
  admin: "Administrador",
  finance: "Financeiro",
  stock: "Estoque",
  purchasing: "Compras",
  operator: "Operador",
  viewer: "Leitor",
}
const listings = { auto: "Do anúncio", gold_special: "Clássico", gold_pro: "Premium" }
const decimal = (value) => String(value).replace(".", ",")
const money = (value) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
$("version").textContent = "v" + chrome.runtime.getManifest().version

// Chrome serializes this function into the isolated world of the selected Branch tab.
async function readAccount(expectedOrigin) {
  if (location.origin !== expectedOrigin) return { state: "error" }
  const response = await fetch("/api/workspace/context?hunter=popup", {
    credentials: "same-origin",
    mode: "same-origin",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  })
  if (response.redirected || [401, 404].includes(response.status)) return { state: "login" }
  if (response.status === 403) return { state: "company" }
  if (!response.ok) return { state: "error" }
  const { ok, data } = await response.json()
  if (ok !== true || !data?.organizationId || !data.name) return { state: "error" }
  if (data.access?.hunter !== true) return { state: "restricted", owner: data.role === "owner" }
  const { name, role, access, hunterProfile, defaults } = data
  return { state: "connected", name, role, gestao: access.gestao === true, hunterProfile, defaults }
}

async function appTabs() {
  const tabs = await chrome.tabs.query({ url: [origin + "/*"] })
  return tabs.filter((tab) => tab.id && tab.url?.startsWith(origin + "/"))
}

async function account() {
  const tabs = await appTabs()
  if (!tabs.length) return { state: "login" }
  if (tabs.length > 1) return { state: "multiple" }
  if (tabs[0].discarded) return { state: "sleep" }
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: tabs[0].id, frameIds: [0] },
    world: "ISOLATED",
    func: readAccount,
    args: [origin],
  })
  return frame?.result ?? { state: "error" }
}

async function productTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (tab?.id && tab.url && globalThis.BranchHunterPageUtils.productType(new URL(tab.url)))
    return tab
}

function notice(text = "", warn = false) {
  $("status").classList.toggle("warn", warn)
  $("status").textContent = text
}

function view(page) {
  for (const id of ["home", "editor", "options"]) $(id).hidden = id !== page
  $("refresh").hidden = page !== "home"
  $("logisticsStatus").textContent = ""
  notice()
}

async function visitApp(path = "") {
  try {
    const tabs = await appTabs()
    const [tab] = tabs
    if (!tab) {
      await chrome.tabs.create({ url: origin + (path || hunter) })
    } else {
      if (tabs.length > 1 && path)
        return notice("Deixe uma única aba da Branch e atualize a conexão.", true)
      const signingIn = path === hunter && /^\/sign-(in|up)(\/|$)/.test(new URL(tab.url).pathname)
      const opts = path && !signingIn && tab.url !== origin + path ? { url: origin + path } : {}
      await chrome.tabs.update(tab.id, { active: true, ...opts })
      if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true })
    }
    window.close()
  } catch {
    notice("Abra a Branch e atualize a conexão.", true)
  }
}

async function openCalculator() {
  try {
    const tab = await productTab()
    if (!tab) return refresh()
    const result = await chrome.tabs.sendMessage(
      tab.id,
      { type: "BRANCH_OPEN_CALCULATOR" },
      { frameId: 0 },
    )
    if (!result?.ok) throw new Error()
    window.close()
  } catch {
    notice("Recarregue o anúncio e tente de novo.", true)
  }
}
async function visitMarket() {
  try {
    await chrome.tabs.create({ url: "https://www.mercadolivre.com.br/" })
    window.close()
  } catch {
    notice("Abra um anúncio no Mercado Livre para calcular.", true)
  }
}

function hero(badge, title, detail, label, fn, icon = "arrow") {
  $("badge").textContent = badge
  $("badge").classList.toggle("connected", !!user)
  $("company").textContent = title
  $("company").title = title
  $("detail").textContent = detail
  $("actionText").textContent = label
  $("actionIcon").setAttribute("href", "#" + icon)
  $("open").hidden = false
  $("open").onclick = fn
}

function showGate(result) {
  const focusApp = () => visitApp()
  if (result.state === "login") {
    $("intro").hidden = false
    return hero(
      "Conta Branch",
      "Entre para calcular",
      "Entre na sua empresa e mantenha uma única aba da Branch aberta.",
      "Entrar na Branch",
      () => visitApp(hunter),
    )
  }
  if (result.state === "company")
    return hero(
      "Conta Branch",
      "Selecione a empresa",
      "Escolha na Branch a empresa que vai usar na calculadora.",
      "Escolher empresa",
      () => visitApp("/dashboard"),
    )
  if (result.state === "multiple")
    return hero(
      "Mais de uma aba",
      "Qual empresa usar?",
      "Deixe aberta só a aba da Branch com a empresa desejada. Depois, atualize a conexão.",
      "Ver abas da Branch",
      focusApp,
    )
  if (result.state === "sleep")
    return hero(
      "Conexão pausada",
      "Reative a aba da Branch",
      "Volte à aba da sua empresa e abra o Hunter de novo.",
      "Abrir Branch",
      focusApp,
    )
  if (result.state === "restricted")
    return result.owner
      ? hero(
          "Acesso restrito",
          "Hunter não liberado",
          "Confira se a assinatura desta empresa inclui a calculadora.",
          "Ver assinatura",
          () => visitApp("/assinatura"),
        )
      : hero(
          "Acesso restrito",
          "Hunter não liberado",
          "Peça ao responsável pela empresa para conferir seu perfil e o plano.",
          "Abrir Branch",
          focusApp,
        )
  hero(
    "Sem conexão",
    "Não foi possível conectar",
    "Confira sua internet e a aba da Branch.",
    "Tentar novamente",
    refresh,
    "reload",
  )
}

let user = null
let values = initial
let saving = false
function showValues() {
  $("taxValue").textContent = decimal(values.taxRate) + "%"
  $("packValue").textContent = money(values.packaging)
  $("listingValue").textContent = listings[values.listing]
  $("reset").hidden = values === initial
  $("review").hidden =
    values !== initial || !Object.values(companyValues()).some((value) => value > 0)
}

async function refresh() {
  if ($("refresh").disabled || saving) return
  $("refresh").disabled = true
  user = null
  values = initial
  view("home")
  for (const id of ["open", "branch", "summary", "intro", "costs", "flex", "edit"])
    $(id).hidden = true
  $("tryDemo").hidden = false
  $("tools").disabled = true
  $("badge").textContent = "Conectando"
  $("badge").classList.remove("connected")
  $("company").textContent = "Verificando sua conta…"
  $("company").title = ""
  $("detail").textContent = ""
  try {
    const next = await account()
    if (next.state !== "connected") return showGate(next)
    const product = await productTab()
    const manager = next.role === "owner" || next.role === "admin"
    user = next
    $("costs").hidden = !(manager && user.gestao)
    if (manager && validAmount(user.defaults?.flexCost, 1e8)) {
      $("flex").hidden = false
      $("flex").textContent = "Custo Flex/Turbo da empresa · " + money(user.defaults.flexCost)
    }
    $("tryDemo").hidden = true
    $("branch").hidden = false
    const role = roles[user.role] ?? "Membro"
    hero(
      "Conectado",
      user.name,
      role + (user.gestao ? " · Gestão + Hunter" : " · Hunter"),
      product ? "Abrir calculadora" : "Abrir Mercado Livre",
      product ? openCalculator : visitMarket,
      product ? "calc" : "external",
    )
    if (!isProfile(user.hunterProfile))
      return notice("Atualize a aba da Branch para carregar seus padrões.", true)
    try {
      values = (await readPreferences(user.hunterProfile)) ?? initial
    } catch {
      return notice("Não foi possível ler seus padrões neste navegador. Atualize a conexão.", true)
    }
    showValues()
    $("summary").hidden = $("edit").hidden = false
  } catch {
    showGate({ state: "error" })
  } finally {
    $("refresh").disabled = $("tools").disabled = false
  }
}

function companyValues() {
  if (!user?.gestao || !["owner", "admin"].includes(user.role)) return {}
  const { taxRate, packaging } = user.defaults ?? {}
  return {
    taxRate: validAmount(taxRate, 100) ? taxRate : undefined,
    packaging: validAmount(packaging, 999999.99) ? packaging : undefined,
  }
}
function fill({ taxRate, packaging, listing }) {
  if (taxRate !== undefined) $("taxInput").value = decimal(taxRate)
  if (packaging !== undefined) $("packInput").value = decimal(packaging.toFixed(2))
  if (listing) $("listingInput").value = listing
}
function edit(preview) {
  view("editor")
  $("scope").textContent = user.name
  $("copy").hidden = !Object.values(companyValues()).some((value) => value !== undefined)
  fill(values)
  if (preview) {
    fill(companyValues())
    $("copy").hidden = true
    notice("Confira os valores da empresa e salve para aplicar.")
  }
  $("taxInput").focus()
}
$("edit").onclick = () => edit(false)
$("review").onclick = () => edit(true)
$("copy").onclick = () => {
  const company = companyValues()
  fill(company)
  const copied = [
    company.taxRate !== undefined && "imposto",
    company.packaging !== undefined && "embalagem",
  ].filter(Boolean)
  notice("Valores da empresa · " + copied.join(" e ") + ". Salve para aplicar.")
}
function amount(id, max) {
  const text = $(id).value.trim()
  const value = Number(text.replace(",", "."))
  if (/^\d+(?:[.,]\d{1,2})?$/.test(text) && validAmount(value, max)) return value
  $(id).focus()
  notice(
    id === "taxInput"
      ? "Informe um imposto de 0 a 100%, com até duas casas decimais."
      : "Informe a embalagem de R$ 0 a R$ 999.999,99, com até duas casas decimais.",
    true,
  )
}

async function persist(next) {
  if (saving) return
  saving = true
  const controls = document.querySelectorAll("#editor button, #editor input, #editor select")
  for (const field of controls) field.disabled = true
  notice("Conferindo sua conta…")
  try {
    const active = await account()
    if (
      active.state !== "connected" ||
      !isProfile(active.hunterProfile) ||
      active.hunterProfile !== user?.hunterProfile
    ) {
      saving = false
      await refresh()
      notice("A conexão mudou. Nenhum padrão foi alterado.", true)
      return
    }
    await savePreferences(active.hunterProfile, next)
    values = next ?? initial
    showValues()
    view("home")
    $("edit").focus()
    notice(next ? "Padrões salvos neste navegador." : "Padrões restaurados.")
    try {
      const tab = await productTab()
      if (tab)
        await chrome.tabs.sendMessage(
          tab.id,
          { type: "BRANCH_PREFERENCES_CHANGED" },
          { frameId: 0 },
        )
    } catch {
      // A reloaded extension may not have a listener yet. The next load reads the saved values.
    }
  } catch {
    notice("Não foi possível salvar. Confira a conexão e tente de novo.", true)
  } finally {
    saving = false
    for (const field of controls) field.disabled = false
  }
}
$("form").onsubmit = (event) => {
  event.preventDefault()
  const taxRate = amount("taxInput", 100)
  if (taxRate === undefined) return
  const packaging = amount("packInput", 999999.99)
  if (packaging !== undefined)
    void persist({ taxRate, packaging, listing: $("listingInput").value })
}
$("reset").onclick = () => persist(null)
$("refresh").onclick = refresh
$("branch").onclick = () => visitApp()
$("tools").onclick = () => {
  view("options")
  $("options").querySelector(".back").focus()
}
$("costs").onclick = () => visitApp("/organizacoes?aba=custos")
$("privacy").onclick = (event) => {
  event.preventDefault()
  void visitApp("/privacidade#branch-hunter")
}
for (const button of document.querySelectorAll(".back")) {
  button.onclick = () => {
    const trigger = $("editor").hidden ? "tools" : "edit"
    view("home")
    $(trigger).focus()
  }
}
void refresh()

const download = document.getElementById("exportLogistics")
download.addEventListener("click", async () => {
  const status = document.getElementById("logisticsStatus")
  download.disabled = true
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    const result = await chrome.tabs.sendMessage(
      tab.id,
      { type: "BRANCH_LOGISTICS_REPORT" },
      { frameId: 0 },
    )
    if (!result?.ok || !result.report) {
      status.textContent = "Abra Ver concorrentes nesta aba e espere a conferência terminar."
      return
    }
    const report = result.report
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = "branch-logistica-" + (report.catalogo || "consulta") + ".json"
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
    status.textContent =
      report.estado === "em andamento"
        ? "Relatório parcial. Para obter o resultado final, baixe de novo quando os indicadores pararem."
        : "Download solicitado. O relatório indica a origem dos dados por anúncio."
  } catch {
    status.textContent = "Recarregue o anúncio no Mercado Livre e abra Ver concorrentes."
  } finally {
    download.disabled = false
  }
})
