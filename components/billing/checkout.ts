const checkoutHosts = new Set(["www.mercadopago.com.br", "mercadopago.com.br"])

export function checkoutLink(value: string | null) {
  if (!value) return null
  try {
    const url = new URL(value)
    if (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      checkoutHosts.has(url.hostname)
    )
      return url.href
  } catch {
    return null
  }
  return null
}
