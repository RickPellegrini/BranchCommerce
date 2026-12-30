export const fileKinds = {
  invoice: "Notas fiscais",
  evidence: "Evidências",
  proof: "Comprovantes",
  personalReceipt: "Comprovantes de reembolso",
  label: "Etiquetas e instruções",
  boleto: "Boletos",
  statement: "Extratos empresariais",
}
export type FileKind = keyof typeof fileKinds
export const maxOpsBytes = 4 * 1024 * 1024
export function opsMetadata(headers: Headers) {
  const name = decodeURIComponent(headers.get("x-file-name") ?? "").trim()
  const kind = headers.get("x-file-kind") ?? ""
  const organizationId = headers.get("x-file-org") ?? ""
  if (
    !Object.hasOwn(fileKinds, kind) ||
    !name ||
    name.length > 180 ||
    /[\p{Cc}\p{Cf}\\/]/u.test(name) ||
    !organizationId ||
    organizationId.length > 128
  )
    return null
  return { name, kind: kind as FileKind, organizationId }
}
export function fileMime(bytes: Uint8Array, name: string, kind: FileKind) {
  if (!bytes.length || bytes.length > maxOpsBytes) return null
  const starts = (...prefix: number[]) => prefix.every((n, i) => bytes[i] === n)
  if (/\.pdf$/i.test(name) && starts(37, 80, 68, 70, 45)) return "application/pdf"
  if (/\.png$/i.test(name) && starts(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png"
  if (/\.jpe?g$/i.test(name) && starts(255, 216, 255)) return "image/jpeg"
  if (
    /\.webp$/i.test(name) &&
    starts(82, 73, 70, 70) &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  )
    return "image/webp"
  if (kind === "statement" && /\.csv$/i.test(name) && !bytes.includes(0)) return "text/csv"
  return null
}
