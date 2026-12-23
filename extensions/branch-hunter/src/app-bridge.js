// Runs only on the trusted BranchCommerce origin. Never forwards a session token.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (
    sender.id !== chrome.runtime.id ||
    !["BRANCH_V2_QUOTE", "BRANCH_ITEM"].includes(message?.type)
  )
    return false
  ;(async () => {
    try {
      const contextResponse = await fetch("/api/workspace/context", {
        credentials: "same-origin",
        cache: "no-store",
      })
      const context = await contextResponse.json()
      if (!contextResponse.ok || !context.ok)
        throw new Error("Entre no BranchCommerce e selecione a empresa.")
      if (
        message.params?.organizationId &&
        context.data.organizationId !== message.params.organizationId
      )
        throw new Error("Empresa alterada. Recarregue o anúncio.")
      const item = message.type === "BRANCH_ITEM"
      const allowed = item
        ? ["id", "catalog"]
        : [
            "item_id",
            "price",
            "category_id",
            "listing_type_id",
            "logistic_type",
            "shipping_mode",
            "billable_weight",
            "dimensions",
            "condition",
            "free_shipping",
          ]
      const params = new URLSearchParams({ organizationId: context.data.organizationId })
      for (const key of allowed) {
        const value = message.params?.[key]
        if (value !== undefined && value !== "") params.set(key, String(value))
      }
      const response = await fetch(
        (item ? "/api/ml/calculator-item?" : "/api/ml/quote?") + params,
        {
          credentials: "same-origin",
          cache: "no-store",
        },
      )
      const result = await response.json()
      if (!response.ok || !result.ok || result.data.organizationId !== context.data.organizationId)
        throw new Error(result.error || "Tarifa indisponível.")
      respond({ ok: true, ...result.data, fee: result.data.saleFee, company: context.data.name })
    } catch (error) {
      respond({
        ok: false,
        error: error instanceof Error ? error.message : "Falha ao consultar tarifa.",
      })
    }
  })()
  return true
})
