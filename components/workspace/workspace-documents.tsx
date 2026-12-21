"use client"
import { useUser } from "@clerk/nextjs"
import { useConvex, useMutation, useQuery } from "convex/react"
import Link from "next/link"
import { FileText, Upload, Folder, ChevronRight, ArrowLeft } from "lucide-react"
import { useState, type FormEvent } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  ADMIN_DOCUMENT_CATEGORIES,
  adminDocumentCategoryToSlug,
  ADMIN_DOCUMENT_ACCEPT_ATTR,
  MAX_ADMIN_DOCUMENT_BYTES,
  isAcceptedAdminDocument,
  formatDocumentDate,
  formatDocumentFileSize,
  type AdminDocumentCategory,
} from "@/lib/administrativo/documents"
import type { AdministrativeDocument } from "@/components/administrativo/types"
import { Button, Input, PageHeader, Section } from "./primitives"
export function WorkspaceDocuments({
  organizationId,
  initialCategory,
}: {
  organizationId: Id<"organizations">
  initialCategory?: AdminDocumentCategory
}) {
  const { user } = useUser(),
    userId = user?.id
  const client = useConvex(),
    docs = useQuery(
      api.administrativeDocuments.listDocuments,
      userId ? { userId, organizationId, status: "active" } : "skip",
    ) as AdministrativeDocument[] | undefined
  const upload = useMutation(api.administrativeDocuments.generateUploadUrl),
    register = useMutation(api.administrativeDocuments.registerDocument),
    update = useMutation(api.administrativeDocuments.updateDocumentMetadata),
    archive = useMutation(api.administrativeDocuments.archiveDocument)
  const [filter, setFilter] = useState<AdminDocumentCategory | "all">(initialCategory ?? "all"),
    [search, setSearch] = useState(""),
    [editing, setEditing] = useState<AdministrativeDocument | null>(null),
    [show, setShow] = useState(false),
    [file, setFile] = useState<File | null>(null),
    [title, setTitle] = useState(""),
    [description, setDescription] = useState(""),
    [category, setCategory] = useState<AdminDocumentCategory>("Contratos"),
    [tags, setTags] = useState(""),
    [busy, setBusy] = useState(false),
    [feedback, setFeedback] = useState("")
  const filtered = docs?.filter(
    (d) =>
      (filter === "all" || d.category === filter) &&
      `${d.title} ${d.fileName} ${d.description ?? ""}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  )
  function reset() {
    setEditing(null)
    setShow(false)
    setFile(null)
    setTitle("")
    setDescription("")
    setTags("")
  }
  function open(d?: AdministrativeDocument) {
    setShow(true)
    setEditing(d ?? null)
    setTitle(d?.title ?? "")
    setDescription(d?.description ?? "")
    setCategory(d?.category ?? (filter === "all" ? "Contratos" : filter))
    setTags(d?.tags?.join(", ") ?? "")
  }
  async function save(e: FormEvent) {
    e.preventDefault()
    if (!userId) return
    setBusy(true)
    setFeedback("")
    try {
      const payload = {
        userId,
        organizationId,
        title,
        description: description || undefined,
        category,
        tags: tags
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
      }
      if (editing)
        await update({ ...payload, documentId: editing._id as Id<"administrativeDocuments"> })
      else {
        if (!file || file.size > MAX_ADMIN_DOCUMENT_BYTES || !isAcceptedAdminDocument(file))
          throw Error("Selecione um arquivo válido de até 10 MB.")
        const url = await upload({ userId, organizationId })
        const r = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": file.type || "application/octet-stream" },
          body: file,
        })
        if (!r.ok) throw Error("Falha no envio.")
        const { storageId } = await r.json()
        if (!storageId) throw Error("Arquivo não registrado.")
        await register({
          ...payload,
          fileName: file.name,
          fileType: file.type || "application/octet-stream",
          fileSize: file.size,
          storageId: storageId as Id<"_storage">,
          uploadedBy: user?.primaryEmailAddress?.emailAddress ?? userId,
        })
      }
      reset()
      setFeedback("Documento salvo.")
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : "Não foi possível salvar.")
    } finally {
      setBusy(false)
    }
  }
  async function download(d: AdministrativeDocument) {
    if (!userId) return
    try {
      const url =
        d.source === "payment_proof" && d.attachmentId
          ? await client.query(api.finance.getAttachmentUrl, {
              userId,
              attachmentId: d.attachmentId,
            })
          : await client.query(api.administrativeDocuments.getDocumentUrl, {
              userId,
              organizationId,
              documentId: d._id as Id<"administrativeDocuments">,
            })
      if (!url) throw Error("Documento indisponível.")
      const a = document.createElement("a")
      a.href = url
      a.download = d.fileName
      a.target = "_blank"
      a.rel = "noopener noreferrer"
      a.click()
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : "Não foi possível abrir.")
    }
  }
  return (
    <div className="bc-stack">
      <PageHeader
        title={initialCategory ?? "Administrativo"}
        description={
          initialCategory
            ? "Documentos desta pasta."
            : "Organize os documentos privados da empresa por pasta."
        }
        action={
          <Button onClick={() => open()}>
            <Upload size={16} /> Enviar documento
          </Button>
        }
      />
      {initialCategory ? (
        <Link href="/administrativo" className="bc-button bc-button-outline self-start">
          <ArrowLeft size={16} /> Todas as pastas
        </Link>
      ) : (
        <Section
          title="Pastas de documentos"
          description={
            docs
              ? `${docs.length} arquivos · ${formatDocumentFileSize(docs.reduce((sum, d) => sum + d.fileSize, 0))}`
              : "Consultando arquivos…"
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {ADMIN_DOCUMENT_CATEGORIES.map((name) => {
              const files = docs?.filter((d) => d.category === name)
              return (
                <Link
                  key={name}
                  href={`/administrativo/${adminDocumentCategoryToSlug(name)}`}
                  className="group flex items-center gap-3 rounded-xl border bg-background p-4 transition-colors hover:border-primary hover:bg-muted/50"
                >
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                    <Folder size={25} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <strong className="block truncate text-sm">{name}</strong>
                    <span className="bc-subtle">
                      {files
                        ? `${files.length} ${files.length === 1 ? "arquivo" : "arquivos"}`
                        : "Carregando…"}
                    </span>
                  </div>
                  <ChevronRight size={16} className="shrink-0 text-muted-foreground" />
                </Link>
              )
            })}
          </div>
        </Section>
      )}
      {show && (
        <Section title={editing ? "Editar documento" : "Novo documento"}>
          <form className="bc-stack" onSubmit={save}>
            <div className="bc-grid bc-grid-two">
              <label className="bc-field">
                Título
                <Input required value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label className="bc-field">
                Categoria
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as AdminDocumentCategory)}
                >
                  {ADMIN_DOCUMENT_CATEGORIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="bc-field">
                Descrição
                <Input value={description} onChange={(e) => setDescription(e.target.value)} />
              </label>
              <label className="bc-field">
                Tags
                <Input
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="Separadas por vírgula"
                />
              </label>
              {!editing && (
                <label className="bc-field">
                  Arquivo
                  <Input
                    required
                    type="file"
                    accept={ADMIN_DOCUMENT_ACCEPT_ATTR}
                    onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  />
                </label>
              )}
            </div>
            <div className="bc-row">
              <Button disabled={busy}>Salvar</Button>
              <Button type="button" variant="outline" onClick={reset}>
                Cancelar
              </Button>
            </div>
          </form>
        </Section>
      )}
      <Section title={initialCategory ? `Arquivos · ${initialCategory}` : "Todos os arquivos"}>
        <div className="bc-row mb-4">
          <Input
            placeholder="Buscar documentos"
            aria-label="Buscar documentos"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {!initialCategory && (
            <select
              aria-label="Categoria"
              value={filter}
              onChange={(e) => setFilter(e.target.value as AdminDocumentCategory | "all")}
            >
              <option value="all">Todas as categorias</option>
              {ADMIN_DOCUMENT_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
        </div>
        {!docs ? (
          <p>Carregando documentos…</p>
        ) : !filtered?.length ? (
          <div className="bc-empty">
            <FileText size={32} />
            <strong>Nenhum documento encontrado</strong>
            <p>Envie um arquivo ou altere os filtros.</p>
          </div>
        ) : (
          <div className="bc-table-wrap">
            <table className="bc-table">
              <thead>
                <tr>
                  <th>Documento</th>
                  <th>Categoria</th>
                  <th>Tamanho</th>
                  <th>Data</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => (
                  <tr key={d._id}>
                    <td>
                      <strong>{d.title}</strong>
                      <div className="bc-subtle">{d.fileName}</div>
                    </td>
                    <td>{d.category}</td>
                    <td>{formatDocumentFileSize(d.fileSize)}</td>
                    <td>{formatDocumentDate(d.createdAt)}</td>
                    <td>
                      <div className="bc-row">
                        <Button size="sm" variant="outline" onClick={() => void download(d)}>
                          Abrir
                        </Button>
                        {d.source !== "payment_proof" && (
                          <>
                            <Button size="sm" variant="outline" onClick={() => open(d)}>
                              Editar
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                if (userId && window.confirm("Arquivar este documento?"))
                                  void archive({
                                    userId,
                                    organizationId,
                                    documentId: d._id as Id<"administrativeDocuments">,
                                  })
                                    .then(() => setFeedback("Documento arquivado."))
                                    .catch(() => setFeedback("Não foi possível arquivar."))
                              }}
                            >
                              Arquivar
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      {feedback && (
        <p role="status" className="bc-alert">
          {feedback}
        </p>
      )}
    </div>
  )
}
