"use client"
import type { ReactNode } from "react"
import type { Id } from "@/convex/_generated/dataModel"
import { privateFileUrl } from "@/lib/administrativo/private-files"
import { fileMime, maxOpsBytes, type FileKind } from "@/lib/administrativo/ops-files"
export async function uploadOpsFile(
  organizationId: Id<"organizations">,
  file: File,
  kind: FileKind,
) {
  if (!file.size || file.size > maxOpsBytes) throw new Error("Use um arquivo de até 4 MB.")
  if (!fileMime(new Uint8Array(await file.arrayBuffer()), file.name, kind))
    throw new Error("Confira o arquivo. Use PDF, PNG, JPEG ou WebP.")
  const res = await fetch("/api/files", {
    method: "POST",
    body: file,
    headers: {
      "x-file-name": encodeURIComponent(file.name),
      "x-file-kind": kind,
      "x-file-org": organizationId,
    },
    cache: "no-store",
    redirect: "error",
  })
  if (!res.ok) throw new Error("Não foi possível enviar o anexo. Confira o formato e seu acesso.")
  const data = await res.json()
  if (typeof data.id !== "string") throw new Error("O servidor não confirmou o anexo.")
  return data.id as Id<"opsFiles">
}
export function OpsFileLink({
  organizationId,
  id,
  children,
}: {
  organizationId: Id<"organizations">
  id: Id<"opsFiles">
  children?: ReactNode
}) {
  return (
    <a className="underline" href={privateFileUrl("operations", organizationId, id)} download>
      {children ?? "Baixar arquivo"}
    </a>
  )
}
