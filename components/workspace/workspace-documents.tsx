"use client"
import { useUser } from "@clerk/nextjs"
import { useConvex, useMutation, useQuery, usePaginatedQuery } from "convex/react"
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
import { fileKinds, type FileKind } from "@/lib/administrativo/ops-files"
import { privateFileUrl } from "@/lib/administrativo/private-files"
import { Button, Input, PageHeader, Section } from "./primitives"
type AdministrativeDocument = Omit<BaseDocument, "category"> & { category: string }
const folderTones = ["amber", "green", "purple", "teal", "rose"] as const

function useOpsFolder(organizationId: Id<"organizations">, kind: FileKind, enabled: boolean) {
  const result = usePaginatedQuery(api.ops.archive, enabled ? { organizationId, kind } : "skip", {
    initialNumItems: 60,
  })
  return { kind, enabled, ...result }
}

function folderKey(name: string) {
  return name.trim().normalize("NFKC").toLocaleLowerCase("pt-BR")
}

const folderSets = [
  {
    title: "Empresa",
    names: ["Sociedade", "CCMEI", "Certificados", "Contratos", "Compliance", "Políticas"],
  },
  {
    title: "Financeiro",
    names: ["Financeiro", fileKinds.proof, fileKinds.boleto, fileKinds.statement],
  },
  {
    title: "Operação",
    names: ["Fornecedores", fileKinds.invoice, fileKinds.evidence, fileKinds.label],
  },
]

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
    registered = useQuery(
      api.administrativeDocuments.listDocuments,
      userId ? { userId, organizationId, status: "active" } : "skip",
    ) as AdministrativeDocument[] | undefined
  const current = useQuery(api.organizations.getCurrent, {})
  const organization = current?.organization._id === organizationId ? current.organization : null
  const manual = [
    ...ADMIN_DOCUMENT_CATEGORIES.filter(
      (name) => !organization?.hiddenDefaultDocumentFolders?.includes(name),
    ),
    ...(organization?.customDocumentFolders ?? []),
  ]
  const role = organization ? current?.membership?.role : undefined
  const manager = role === "owner" || role === "admin"
  const permitted = !!userId && (manager || role === "finance")
  const archives = [
    useOpsFolder(organizationId, "invoice", permitted),
    useOpsFolder(organizationId, "evidence", permitted),
    useOpsFolder(organizationId, "proof", permitted),
    useOpsFolder(organizationId, "label", permitted && manager),
    useOpsFolder(organizationId, "boleto", permitted),
    useOpsFolder(organizationId, "statement", permitted),
  ].filter((a) => a.enabled)
  const names = new Map(manual.map((name) => [folderKey(name), name]))
  const resolveName = (name: string) => names.get(folderKey(name)) ?? name
  const automated = archives.map(({ kind }) => resolveName(fileKinds[kind]))
  const folders = [...new Set([...manual, ...automated])]
  const tones = new Map(folders.map((name, i) => [name, folderTones[i % folderTones.length]]))
  const groups = folderSets.map((group) => ({
    ...group,
    names: group.names.map(resolveName).filter((name) => folders.includes(name)),
  }))
  const grouped = new Set(groups.flatMap((g) => g.names))
  groups.push({ title: "Outras pastas", names: folders.filter((name) => !grouped.has(name)) })
  const docs =
    registered &&
    [
      ...registered,
      ...archives.flatMap(({ kind, results }) =>
        results.map((f) => ({
          _id: f.id,
          source: "operations" as const,
          category: resolveName(fileKinds[kind]),
          title: f.name,
          fileName: f.name,
          description: "Arquivo da operação",
          createdAt: f.at ?? 0,
          fileSize: f.size,
        })),
      ),
    ].sort((a, b) => b.createdAt - a.createdAt)
  const partial = archives.some((a) => a.status !== "Exhausted")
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
  const inFolder = (kind: FileKind) => filter === "all" || resolveName(fileKinds[kind]) === filter
  const pending = archives.some(
    (a) => inFolder(a.kind) && (a.status === "LoadingFirstPage" || a.status === "LoadingMore"),
  )
  const more = archives.filter((a) => inFolder(a.kind) && a.status === "CanLoadMore")
  const operationOnly = filter !== "all" && !manual.includes(filter)
  const filtered = docs?.filter(
    (d) =>
      (filter === "all" || d.category === filter) &&
      `${d.title} ${d.fileName} ${d.category} ${d.description ?? ""}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  )
  const openingPrints =
    filter === resolveName(fileKinds.evidence) && manager
      ? (archives.find((a) => a.kind === "evidence")?.results ?? [])
      : []
  const [validated, setValidated] = useState(false)
  async function correctScreens(commit: boolean) {
    setBusy(true)
    try {
      const files = await Promise.all(
        openingPrints.map(async (f) => {
          const response = await fetch(privateFileUrl("operations", organizationId, f.id), {
            cache: "no-store",
          })
          if (!response.ok) throw Error("Confira o arquivo.")
          const bytes = await response.arrayBuffer()
          const hash = await crypto.subtle.digest("SHA-256", bytes)
          const sha256 = Array.from(new Uint8Array(hash), (n) =>
            n.toString(16).padStart(2, "0"),
          ).join("")
          return { id: f.id, name: f.name, size: bytes.byteLength, sha256 }
        }),
      )
      const n = await client.action(api.supply.correctMyOpeningFiles, {
        organizationId,
        files,
        commit,
      })
      setValidated(!commit)
      setFeedback(
        commit
          ? n + " capturas excluídas."
          : n + " capturas conferidas. Os saldos e as fotos serão preservados.",
      )
    } catch {
      setValidated(false)
      setFeedback("Não foi possível conferir as capturas. Confira o histórico.")
    } finally {
      setBusy(false)
    }
  }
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
    setCategory(d?.category ?? (manual.includes(filter) ? filter : (manual[0] ?? "Outros")))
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
          operationOnly
            ? "Arquivos vinculados automaticamente aos registros da operação."
            : filter !== "all"
              ? "Documentos desta pasta."
              : "Documentos da empresa, do financeiro e da operação."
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
            {!operationOnly && (
              <Button onClick={() => open()}>
                <Upload size={16} /> Enviar documento
              </Button>
            )}
          </div>
        }
      />
      {openingPrints.length === 5 &&
        openingPrints
          .map((x) => x.size)
          .sort((a, b) => a - b)
          .join(",") === "6176,6532,15986,15986,15986" && (
          <Button disabled={busy} onClick={() => void correctScreens(validated)}>
            {validated ? "Excluir as 5 capturas de abertura" : "Conferir capturas de abertura"}
          </Button>
        )}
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
          title="Pastas"
          icon={<Folder size={17} />}
          description={
            docs
              ? `${docs.length} arquivos${partial ? " carregados" : ""} · ${formatDocumentFileSize(docs.reduce((sum, d) => sum + d.fileSize, 0))}`
              : "Consultando arquivos…"
          }
        >
          <div className="bc-doc-groups">
            {groups
              .filter((g) => g.names.length)
              .map((group) => (
                <div key={group.title}>
                  <h3>{group.title}</h3>
                  <div className="bc-doc-grid">
                    {group.names.map((name) => {
                      const source = archives.find((a) => resolveName(fileKinds[a.kind]) === name)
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
                            <span className={`bc-folder-icon tone-${tones.get(name)}`}>
                              <Folder size={25} />
                            </span>
                            <div className="min-w-0 flex-1">
                              <strong className="block truncate text-sm">{name}</strong>
                              <span className="bc-subtle">
                                {files && source?.status !== "LoadingFirstPage"
                                  ? `${files.length}${source && source.status !== "Exhausted" ? "+" : ""} ${files.length === 1 ? "arquivo" : "arquivos"}`
                                  : "Carregando…"}
                              </span>
                            </div>
                            <ChevronRight size={16} className="shrink-0 text-muted-foreground" />
                          </button>
                          {!["Outros", "Comprovantes", ...automated].includes(name) && (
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
                </div>
              ))}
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
                  {manual.map((c) => (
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
        {!docs || (pending && !filtered?.length) ? (
          <p>Carregando documentos…</p>
        ) : !filtered?.length ? (
          <div className="bc-empty">
            <FileText size={32} />
            <strong>Nenhum documento encontrado</strong>
            <p>
              {operationOnly
                ? "Os anexos aparecem aqui quando forem registrados na operação."
                : "Envie um arquivo ou altere os filtros."}
            </p>
          </div>
        ) : (
          <div className="bc-table-wrap">
            <table className="bc-table">
              <thead>
                <tr>
                  <th>Documento</th>
                  <th scope="col" className="w-16 text-center">
                    Pasta
                  </th>
                  <th>Categoria</th>
                  <th>Tamanho</th>
                  <th>Data</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => (
                  <tr key={d._id}>
                    <td className="min-w-36 [overflow-wrap:anywhere]">
                      <strong>{d.title}</strong>
                      <div className="bc-subtle">
                        {d.source === "operations" ? "Anexo da operação" : d.fileName}
                      </div>
                    </td>
                    <td className="text-center">
                      {tones.has(d.category) ? (
                        <span
                          role="img"
                          title={d.category}
                          aria-label={`Pasta ${d.category}`}
                          className={`tone-${tones.get(d.category)} mx-auto grid size-8 place-items-center rounded-lg bg-[var(--tint)] text-[color:var(--tone)]`}
                        >
                          <Folder size={18} aria-hidden="true" />
                        </span>
                      ) : (
                        <span className="bc-subtle">{d.category ? "—" : "Sem pasta"}</span>
                      )}
                    </td>
                    <td className="min-w-28 [overflow-wrap:anywhere]">{d.category || "—"}</td>
                    <td>{formatDocumentFileSize(d.fileSize)}</td>
                    <td>{formatDocumentDate(d.createdAt)}</td>
                    <td>
                      <div className="bc-row">
                        {d.source === "operations" ? (
                          <Button size="sm" variant="outline" asChild>
                            <a
                              download={d.fileName}
                              href={privateFileUrl("operations", organizationId, d._id)}
                            >
                              <FileText size={14} /> Baixar
                            </a>
                          </Button>
                        ) : (
                          <Button size="sm" variant="outline" onClick={() => void download(d)}>
                            <FileText size={14} /> Baixar
                          </Button>
                        )}
                        {d.source !== "operations" && d.source !== "payment_proof" && (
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
        {(pending || more.length > 0) && (
          <div className="bc-row mt-4">
            <span className="bc-subtle">
              {pending
                ? "Buscando anexos…"
                : "Há mais anexos da operação. A busca considera os arquivos carregados."}
            </span>
            {!!more.length && (
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => more.forEach((a) => a.loadMore(60))}
              >
                Carregar mais
              </Button>
            )}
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
