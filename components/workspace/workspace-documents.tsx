"use client"
import { useUser } from "@clerk/nextjs"
import { useConvex, useMutation, useQuery } from "convex/react"
import Link from "next/link"
import {
  FileText,
  Upload,
  Folder,
  ChevronRight,
  ArrowLeft,
  FolderPlus,
  Pencil,
  Trash2,
} from "lucide-react"
import { useState, type FormEvent } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  ADMIN_DOCUMENT_CATEGORIES,
  ADMIN_DOCUMENT_ACCEPT_ATTR,
  MAX_ADMIN_DOCUMENT_BYTES,
  isAcceptedAdminDocument,
  formatDocumentDate,
  formatDocumentFileSize,
  type AdminDocumentCategory,
} from "@/lib/administrativo/documents"
import type { AdministrativeDocument as BaseDocument } from "@/components/administrativo/types"
import { Button, Input, PageHeader, Section } from "./primitives"
type AdministrativeDocument = Omit<BaseDocument, "category"> & { category: string }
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
  const current = useQuery(api.organizations.getCurrent, {})
  const customFolders =
    current?.organization._id === organizationId
      ? (current.organization.customDocumentFolders ?? [])
      : []
  const folders = [
    ...ADMIN_DOCUMENT_CATEGORIES.filter(
      (name) => !current?.organization.hiddenDefaultDocumentFolders?.includes(name),
    ),
    ...customFolders,
  ]
  const manageFolder = useMutation(api.administrativeDocuments.manageFolder)
  const [rename, setRename] = useState<string | null>(null)
  const createFolder = useMutation(api.administrativeDocuments.createFolder)
  const [newFolder, setNewFolder] = useState(false)
  const [folderName, setFolderName] = useState("")
  const [folderBusy, setFolderBusy] = useState(false)
  const upload = useMutation(api.administrativeDocuments.generateUploadUrl),
    register = useMutation(api.administrativeDocuments.registerDocument),
    update = useMutation(api.administrativeDocuments.updateDocumentMetadata),
    archive = useMutation(api.administrativeDocuments.archiveDocument)
  const [filter, setFilter] = useState<string>(initialCategory ?? "all"),
    [search, setSearch] = useState(""),
    [editing, setEditing] = useState<AdministrativeDocument | null>(null),
    [show, setShow] = useState(false),
    [file, setFile] = useState<File | null>(null),
    [title, setTitle] = useState(""),
    [description, setDescription] = useState(""),
    [category, setCategory] = useState<string>("Contratos"),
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
    setCategory(d?.category ?? (filter === "all" ? (folders[0] ?? "Outros") : filter))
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
              organizationId,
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
        title={filter !== "all" ? filter : "Administrativo"}
        description={
          initialCategory
            ? "Documentos desta pasta."
            : "Organize os documentos privados da empresa por pasta."
        }
        action={
          <div className="bc-row">
            {!initialCategory && (
              <Button
                variant="outline"
                onClick={() => {
                  setNewFolder((v) => !v)
                  setRename(null)
                  setFolderName("")
                }}
              >
                <FolderPlus size={17} /> Nova pasta
              </Button>
            )}
            <Button onClick={() => open()}>
              <Upload size={16} /> Enviar documento
            </Button>
          </div>
        }
      />
      {(newFolder || rename) && (
        <Section title={rename ? "Renomear pasta" : "Criar pasta"}>
          <form
            className="bc-row"
            onSubmit={async (e) => {
              e.preventDefault()
              setFolderBusy(true)
              setFeedback("")
              try {
                const name = rename
                  ? await manageFolder({ organizationId, name: rename, newName: folderName })
                  : await createFolder({ organizationId, name: folderName })
                setFilter(name)
                setFolderName("")
                setNewFolder(false)
                setRename(null)
                setFeedback("Pasta salva com sucesso.")
              } catch (e) {
                setFeedback(e instanceof Error ? e.message : "Não foi possível criar a pasta.")
              } finally {
                setFolderBusy(false)
              }
            }}
          >
            <Input
              aria-label="Nome da pasta"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              required
              maxLength={60}
              placeholder="Ex.: Notas fiscais"
            />
            <Button disabled={folderBusy || !folderName.trim()}>
              {rename ? "Salvar nome" : "Criar pasta"}
            </Button>
            <Button
              variant="outline"
              type="button"
              onClick={() => {
                setNewFolder(false)
                setRename(null)
                setFolderName("")
              }}
            >
              Cancelar
            </Button>
          </form>
        </Section>
      )}
      {initialCategory ? (
        <Link href="/administrativo" className="bc-button bc-button-outline self-start">
          <ArrowLeft size={16} /> Todas as pastas
        </Link>
      ) : filter !== "all" ? (
        <Button
          variant="outline"
          className="self-start"
          onClick={() => {
            setFilter("all")
            setSearch("")
          }}
        >
          <ArrowLeft size={16} /> Todas as pastas
        </Button>
      ) : (
        <Section
          title="Pastas de documentos"
          icon={<Folder size={17} />}
          description={
            docs
              ? `${docs.length} arquivos · ${formatDocumentFileSize(docs.reduce((sum, d) => sum + d.fileSize, 0))}`
              : "Consultando arquivos…"
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {folders.map((name, index) => {
              const files = docs?.filter((d) => d.category === name)
              return (
                <div key={name} className="bc-folder-tile">
                  <button
                    type="button"
                    onClick={() => {
                      setFilter(name)
                      setSearch("")
                    }}
                    className="bc-folder-card"
                  >
                    <span
                      className={`bc-folder-icon tone-${["amber", "green", "purple", "teal", "rose"][index % 5]}`}
                    >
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
                  </button>
                  {!["Outros", "Comprovantes"].includes(name) && (
                    <div className="bc-folder-actions">
                      <button
                        type="button"
                        title="Renomear pasta"
                        aria-label={`Renomear ${name}`}
                        onClick={() => {
                          setRename(name)
                          setNewFolder(false)
                          setFolderName(name)
                        }}
                      >
                        <Pencil size={15} />
                      </button>
                      <button
                        type="button"
                        title="Excluir pasta"
                        aria-label={`Excluir ${name}`}
                        disabled={folderBusy}
                        onClick={async () => {
                          if (
                            !window.confirm(
                              `Excluir "${name}"? Os arquivos serão preservados na pasta Outros.`,
                            )
                          )
                            return
                          setFolderBusy(true)
                          try {
                            await manageFolder({ organizationId, name })
                            setFeedback("Pasta excluída. Arquivos preservados em Outros.")
                            setFilter("all")
                          } catch (e) {
                            setFeedback(
                              e instanceof Error ? e.message : "Não foi possível excluir.",
                            )
                          } finally {
                            setFolderBusy(false)
                          }
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  )}
                </div>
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
                <select value={category} onChange={(e) => setCategory(e.target.value)}>
                  {folders.map((c) => (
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
      <Section
        icon={<FileText size={17} />}
        title={filter !== "all" ? `Arquivos · ${filter}` : "Todos os arquivos"}
      >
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
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">Todas as categorias</option>
              {folders.map((c) => (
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
                          <FileText size={14} /> Baixar
                        </Button>
                        {d.source !== "payment_proof" && (
                          <>
                            <Button size="sm" variant="outline" onClick={() => open(d)}>
                              <Pencil size={14} /> Editar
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
