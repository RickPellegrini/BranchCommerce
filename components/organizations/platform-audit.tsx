"use client"

import { useRef, useState } from "react"
import { usePaginatedQuery } from "convex/react"
import { ChevronDown, History, Search, ShieldCheck, Users } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { Button } from "@/components/workspace/primitives"
import { normalize } from "./directory-model"
import "./platform-audit.css"

const pageSize = 15
const timeZone = "America/Sao_Paulo"
const date = new Intl.DateTimeFormat("pt-BR", { timeZone, dateStyle: "long" })
const clock = new Intl.DateTimeFormat("pt-BR", { timeZone, timeStyle: "short" })

export function PlatformAudit() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.platformConsole.audit,
    {},
    { initialNumItems: pageSize },
  )
  const searchBox = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState("")
  const [actor, setActor] = useState("")
  const term = normalize(query)
  const filtered = Boolean(actor || term)
  const groups = new Map<string, typeof results>()
  let count = 0
  for (const entry of results) {
    if (actor && entry.actor !== actor) continue
    if (
      term &&
      ![entry.name, entry.action, entry.reason].some(
        (value) => value && normalize(value).includes(term),
      )
    )
      continue
    const day = date.format(entry.at)
    const group = groups.get(day)
    if (group) group.push(entry)
    else groups.set(day, [entry])
    count++
  }

  const loading = status === "LoadingFirstPage"
  const more = status !== "Exhausted"
  return (
    <div className="sa-list sa-audit">
      <div className="sa-tools">
        <div className="sa-fields">
          <label>
            <Search size={16} aria-hidden />
            <input
              ref={searchBox}
              type="search"
              aria-label="Buscar empresa, ação ou motivo"
              placeholder="Empresa, ação ou motivo"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <select
            value={actor}
            aria-label="Origem"
            onChange={(event) => setActor(event.target.value)}
          >
            <option value="">Todas as origens</option>
            <option>Super Admin</option>
            <option>Equipe</option>
          </select>
          {filtered && (
            <button
              className="sa-link"
              type="button"
              onClick={() => {
                setActor("")
                setQuery("")
                searchBox.current?.focus()
              }}
            >
              Limpar filtros
            </button>
          )}
        </div>
        <span role="status">
          {loading
            ? "Carregando histórico…"
            : filtered
              ? `${count} de ${results.length} ${results.length === 1 ? "registro" : "registros"}`
              : `${count} ${count === 1 ? "registro" : "registros"}`}
          {!loading && more && (results.length === 1 ? " carregado" : " carregados")}
        </span>
      </div>
      {Array.from(groups, ([day, entries]) => (
        <section key={day}>
          <h2>{day}</h2>
          <ol>
            {entries.map((entry) => {
              const Source = entry.actor === "Equipe" ? Users : ShieldCheck
              return (
                <li key={entry.id}>
                  <span className="sa-audit-icon">
                    <Source size={17} aria-hidden />
                  </span>
                  <div>
                    <strong>{entry.action}</strong>
                    <p>
                      {entry.name} · {entry.actor}
                    </p>
                    {entry.reason && (
                      <p className="sa-audit-reason">
                        <b>Motivo</b> {entry.reason}
                      </p>
                    )}
                  </div>
                  <time dateTime={new Date(entry.at).toISOString()}>{clock.format(entry.at)}</time>
                </li>
              )
            })}
          </ol>
        </section>
      ))}
      {!count && !loading && (
        <div className="sa-audit-empty">
          <History size={23} aria-hidden />
          <p>
            {filtered
              ? "Nenhum registro corresponde aos filtros."
              : "O histórico ainda não tem registros."}
          </p>
          {filtered && more && <p>Carregue registros anteriores para continuar a busca.</p>}
        </div>
      )}
      {!loading && more && (
        <div className="sa-audit-more">
          <Button
            type="button"
            variant="outline"
            disabled={status !== "CanLoadMore"}
            onClick={() => loadMore(pageSize)}
          >
            <ChevronDown size={16} aria-hidden />
            {status === "CanLoadMore" ? "Ver mais registros" : "Carregando…"}
          </Button>
        </div>
      )}
    </div>
  )
}
