chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (
    sender.id !== chrome.runtime.id ||
    !["BRANCH_V2_QUOTE", "BRANCH_ITEM"].includes(message?.type)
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
  ;(async () => {
    try {
      const tabs = await chrome.tabs.query({ url: ["https://branchcommercehub.com/*"] })
      if (tabs.length !== 1 || !tabs[0].id)
        throw new Error(
          "Deixe uma única aba do BranchCommerce aberta, com a empresa correta selecionada.",
        )
      const result = await chrome.tabs.sendMessage(tabs[0].id, {
        type: message.type,
        params: message.params,
      })
      respond(result ?? { ok: false, error: "Atualize a aba do BranchCommerce." })
    } catch (error) {
      respond({
        ok: false,
        error: error instanceof Error ? error.message : "Conexão indisponível.",
      })
    }
  })()
  return true
})
