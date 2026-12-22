"use client"
import { useEffect, useState } from "react"
import { Store, Link2, RefreshCw, Unlink, CircleCheck, CircleAlert } from "lucide-react"
import type { Id } from "@/convex/_generated/dataModel"
import { Button, Section } from "./primitives"
type Account = {
  organizationId: string
  configured: boolean
  connected: boolean
  verified?: boolean
  nickname?: string | null
  sellerId?: string
}
export function IntegrationCard({
  organizationId,
  managers,
}: {
  organizationId: Id<"organizations">
  managers: boolean
}) {
  const [data, setData] = useState<Account | null>(null)
  const [error, setError] = useState("")
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/ml/workspace-account?organizationId=${encodeURIComponent(organizationId)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (r) => {
        const j = await r.json()
        if (!r.ok || !j.ok || j.data.organizationId !== organizationId)
          throw Error(j.error ?? "Não foi possível consultar.")
        return j.data as Account
      })
      .then(setData)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message)
      })
    return () => controller.abort()
  }, [organizationId, version])
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    if (p.has("ml_error"))
      setError(
        (
          {
            configuracao_oauth: "Integração OAuth pendente de configuração.",
            empresa_alterada:
              "A empresa ativa mudou. Selecione a empresa correta e tente novamente.",
            usar_url_integracao: "Acesse pelo domínio principal da plataforma para conectar.",
            state_invalido: "Sessão de autorização expirada. Tente novamente.",
            falha_callback: "O Mercado Livre não concluiu a autorização.",
          } as Record<string, string>
        )[p.get("ml_error") ?? ""] ?? "Autorização não concluída.",
      )
  }, [])
  function refresh() {
    setError("")
    setData(null)
    setVersion((v) => v + 1)
  }
  async function disconnect() {
    if (
      !window.confirm(
        "Desconectar o Mercado Livre desta empresa? Os pedidos antigos não serão apagados.",
      )
    )
      return
    setBusy(true)
    try {
      const r = await fetch(
        `/api/ml/disconnect?organizationId=${encodeURIComponent(organizationId)}`,
        { method: "POST" },
      )
      const j = await r.json()
      if (!r.ok || !j.ok) throw Error(j.error ?? "Erro ao desconectar.")
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível desconectar.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section title="Mercado Livre" description="Conecte a conta de vendedor desta empresa.">
      <div className="bc-row bc-between">
        <div className="bc-row">
          <div className="grid size-12 place-items-center rounded-xl bg-amber-100 text-amber-800">
            <Store size={25} />
          </div>
          <div>
            <strong>
              {data?.verified ? (data.nickname ?? "Conta autorizada") : "Conta de vendedor"}
            </strong>
            <div className="bc-subtle">
              {data?.verified && data.sellerId
                ? "ID " + data.sellerId
                : data?.connected
                  ? "Vínculo salvo; validação pendente."
                  : "Autorize pelo site oficial."}
            </div>
          </div>
        </div>
        <span className={`bc-tag ${data?.verified ? "good" : "warn"}`}>
          {data?.verified ? <CircleCheck size={14} /> : <CircleAlert size={14} />}
          {!data
            ? error
              ? "Falha na verificação"
              : "Verificando"
            : data.verified
              ? "Conectado"
              : data.connected
                ? "Reconectar"
                : data.configured
                  ? "Desconectado"
                  : "Configuração pendente"}
        </span>
      </div>
      {data && !data.configured && (
        <p className="bc-alert mt-4">
          A integração deste ambiente ainda precisa ser habilitada pelo administrador da plataforma.
          Não é necessário cadastrar chaves por empresa.
        </p>
      )}
      {error && (
        <p role="alert" className="bc-alert error mt-4">
          {error}
        </p>
      )}
      <div className="bc-row mt-4">
        {managers && (
          <>
            <Button asChild={!!data?.configured} disabled={!data?.configured}>
              {data?.configured ? (
                <a href={`/api/ml/connect?organizationId=${encodeURIComponent(organizationId)}`}>
                  <Link2 size={16} />
                  {data.connected ? "Reconectar" : "Conectar Mercado Livre"}
                </a>
              ) : (
                <>
                  <Link2 size={16} /> Conectar Mercado Livre
                </>
              )}
            </Button>
            {data?.connected && (
              <Button variant="outline" disabled={busy} onClick={() => void disconnect()}>
                <Unlink size={15} /> Desconectar
              </Button>
            )}
          </>
        )}
        <Button variant="outline" onClick={refresh}>
          <RefreshCw size={15} /> Atualizar
        </Button>
      </div>
    </Section>
  )
}
