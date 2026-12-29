import { queryBranch } from "./app-bridge.js"

import { isProfile, readPreferences } from "./preferences.js"
import { createCatalogHistory } from "./catalog-history.js"

const historyStore = createCatalogHistory()
const appOrigin = "https://branchcommercehub.com"
const retry = "Confira se a aba da BranchCommerce está aberta e tente novamente."

async function requestQuote(message) {
  const matches = await chrome.tabs.query({ url: [appOrigin + "/*"] })
  const tabs = matches.filter((tab) => tab.url?.startsWith(appOrigin + "/"))
  if (tabs.length !== 1 || !tabs[0].id) {
    return {
      ok: false,
      error: tabs.length
        ? "Deixe só uma aba da BranchCommerce aberta e tente novamente."
        : "Abra a BranchCommerce, selecione a empresa e tente novamente.",
    }
  }
  const tab = tabs[0]
  if (tab.discarded)
    return { ok: false, error: "Abra a aba suspensa da BranchCommerce e tente novamente." }

  // An already-open tab may have no listener after installing or updating.
  // Execute only on demand in the selected app tab, never in the listing.
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: tab.id, frameIds: [0] },
    world: "ISOLATED",
    func: queryBranch,
    args: [appOrigin, message.type, message.params],
  })
  const result = frame?.result
  if (message.type === "BRANCH_ACCESS" && result?.ok && isProfile(result.hunterProfile)) {
    try {
      return { ...result, preferences: await readPreferences(result.hunterProfile) }
    } catch {
      return { ok: false, error: "Confira os padrões no ícone do Hunter." }
    }
  }
  return result ?? { ok: false, error: retry }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.frameId !== 0 ||
    !message?.params ||
    ![
      "BRANCH_ACCESS",
      "BRANCH_V2_QUOTE",
      "BRANCH_ITEM",
      "BRANCH_CATALOG",
      "BRANCH_CATALOG_FLEX",
      "BRANCH_CATALOG_HISTORY",
    ].includes(message.type)
  )
    return false
  let url
  try {
    url = new URL(sender.url)
  } catch {
    return false
  }
  if (
    url.protocol !== "https:" ||
    !(url.hostname === "mercadolivre.com.br" || url.hostname.endsWith(".mercadolivre.com.br"))
  )
    return false
  if (message.type === "BRANCH_CATALOG_HISTORY") {
    historyStore
      .access(message.params, sender)
      .then(respond, () => respond({ ok: false, error: "Histórico local indisponível." }))
    return true
  }
  requestQuote(message).then(
    (result) => {
      if (message.type !== "BRANCH_CATALOG") return respond(result)
      try {
        respond(historyStore.issue(result, message.params, sender))
      } catch {
        // History cannot block access to live catalog data.
        const response = { ...result }
        delete response.historyScope
        respond(response)
      }
    },
    () => respond({ ok: false, error: retry }),
  )
  return true
})
