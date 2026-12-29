"use client"
import { Building2, ImagePlus, Trash2 } from "lucide-react"
import { useMutation } from "convex/react"
import { useRef, useState } from "react"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { Button } from "./primitives"
import "./settings-forms.css"

export function CompanyAvatar({
  name,
  logo,
  large = false,
}: {
  name: string
  logo?: string
  large?: boolean
}) {
  return (
    <span className={`bc-company-avatar ${large ? "large" : ""}`}>
      {logo ? (
        // Small uploaded raster is already compressed and validated, no remote optimization needed.
        <img src={logo} alt={`Logo de ${name}`} />
      ) : name ? (
        <span>{name.trim().slice(0, 2).toUpperCase()}</span>
      ) : (
        <Building2 size={18} />
      )}
    </span>
  )
}

export async function compressLogo(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw Error("Use PNG, JPG ou WebP de até 5 MB.")
  const bitmap = await createImageBitmap(file)
  try {
    for (const size of [192, 128, 96]) {
      const canvas = document.createElement("canvas")
      canvas.width = size
      canvas.height = size
      const ctx = canvas.getContext("2d")
      if (!ctx) throw Error("Não foi possível processar a imagem.")
      const factor = Math.min(size / bitmap.width, size / bitmap.height)
      const w = bitmap.width * factor,
        h = bitmap.height * factor
      ctx.drawImage(bitmap, (size - w) / 2, (size - h) / 2, w, h)
      const data = canvas.toDataURL("image/webp", 0.85)
      if (data.length <= 48000) return data
    }
    throw Error("Não foi possível reduzir a imagem. Escolha outra.")
  } finally {
    bitmap.close()
  }
}
export function CompanyLogoSettings({
  organizationId,
  name,
  logo,
  managers,
}: {
  organizationId: Id<"organizations">
  name: string
  logo?: string
  managers: boolean
}) {
  const setLogo = useMutation(api.organizations.setLogo)
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false),
    [feedback, setFeedback] = useState("")
  async function save(file?: File) {
    setBusy(true)
    setFeedback("")
    try {
      await setLogo({ organizationId, logoDataUrl: file ? await compressLogo(file) : null })
      setFeedback(file ? "Logo atualizado." : "Logo removido.")
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : "Não foi possível atualizar o logo.")
    } finally {
      setBusy(false)
      if (ref.current) ref.current.value = ""
    }
  }
  return (
    <div className="sf-brand">
      <div className="sf-identity">
        <CompanyAvatar name={name} logo={logo} large />
        <div>
          <strong>{name}</strong>
          <p className="bc-subtle">
            {managers ? "Até 5 MB · PNG, JPG ou WebP" : "Identidade visual da empresa"}
          </p>
        </div>
      </div>
      {managers && (
        <>
          <input
            ref={ref}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            disabled={busy}
            aria-label="Selecionar logo"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void save(file)
            }}
          />
          <div className="sf-actions">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => ref.current?.click()}
            >
              <ImagePlus size={16} />
              {busy ? "Atualizando…" : logo ? "Trocar logo" : "Enviar logo"}
            </Button>
            {logo && (
              <Button
                type="button"
                variant="ghost"
                className="sf-remove"
                disabled={busy}
                onClick={() => void save()}
              >
                <Trash2 size={16} /> Remover
              </Button>
            )}
          </div>
        </>
      )}
      {feedback && (
        <p role="status" className="bc-alert">
          {feedback}
        </p>
      )}
    </div>
  )
}
