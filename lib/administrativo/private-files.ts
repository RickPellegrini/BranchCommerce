export type PrivateFileSource = "administrative" | "payment_proof" | "operations"

export function privateFileUrl(source: PrivateFileSource, organizationId: string, id: string) {
  return `/api/files?source=${source}&organizationId=${encodeURIComponent(organizationId)}&id=${encodeURIComponent(id)}`
}

export function readPrivateFileRequest(request: Request) {
  const query = new URL(request.url).searchParams
  const source = query.get("source")
  const organizationId = query.get("organizationId")
  const id = query.get("id")
  if (
    (source !== "administrative" && source !== "payment_proof" && source !== "operations") ||
    !organizationId ||
    !id ||
    organizationId.length > 128 ||
    id.length > 128 ||
    [...query].length !== 3
  )
    return null
  return { source: source as PrivateFileSource, organizationId, id }
}

export const privateHeaders = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
}

export function fileDisposition(name: string) {
  const safeName =
    Array.from(name.replace(/[\p{Cc}\p{Cf}\\/<>:"|?*]/gu, "_").trim())
      .slice(-200)
      .join("") || "arquivo"
  const encoded = encodeURIComponent(safeName).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16),
  )
  return `attachment; filename="arquivo"; filename*=UTF-8''${encoded}`
}
