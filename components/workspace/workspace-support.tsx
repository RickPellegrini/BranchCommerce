"use client"

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  Check,
  Compass,
  Copy,
  MessageCircleQuestion,
  RotateCcw,
  X,
} from "lucide-react"
import { findHelp, helpCatalog, type HelpItem } from "@/lib/support/search"
import "./workspace-support.css"

type Props = { allowed: readonly string[]; page: string; tab?: string }
type Exchange = { id: number; question: string; matches: HelpItem[] }

// Prefer the lower right. Leave buttons, inputs and expandable rows reachable
// on compact screens as the user scrolls or a view changes size.
function positionLauncher(button: HTMLButtonElement | null) {
  if (!button || !document.elementsFromPoint) return
  let frame = 0
  const move = () => {
    frame = 0
    const width = document.documentElement.clientWidth
    const height = window.innerHeight
    if (!width || !height || button.matches(":focus-visible")) return
    const positions = [
      [16, 16],
      [16, 82],
      [width - 66, 16],
      [16, 148],
    ]
    const at =
      positions.find(([right, bottom]) => {
        const x = width - right - 25,
          y = height - bottom - 25
        return (
          y > 44 &&
          [
            [0, 0],
            [-18, 16],
            [18, 16],
            [-18, -16],
            [18, -16],
          ].every(
            ([dx, dy]) =>
              !document
                .elementsFromPoint(x + dx, y + dy)
                .some(
                  (el) =>
                    !button.contains(el) &&
                    el.closest("a,button,input,textarea,select,summary,[role=button]"),
                ),
          )
        )
      }) ?? positions[0]
    button.style.right = at[0] + "px"
    button.style.bottom = "calc(" + at[1] + "px + env(safe-area-inset-bottom, 0px))"
  }
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(move)
  }
  const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null
  const main = button.parentElement?.querySelector("main")
  if (main) observer?.observe(main)
  window.addEventListener("scroll", schedule, { passive: true })
  window.addEventListener("resize", schedule)
  schedule()
  return () => {
    cancelAnimationFrame(frame)
    observer?.disconnect()
    window.removeEventListener("scroll", schedule)
    window.removeEventListener("resize", schedule)
  }
}

function NoAnswer({ question }: { question: string }) {
  const [copy, setCopy] = useState("")
  async function copyQuestion() {
    try {
      await navigator.clipboard.writeText(question)
      setCopy("Copiada")
    } catch {
      setCopy("Selecione a pergunta acima para copiar.")
    }
  }
  return (
    <>
      <p>
        Não encontrei essa resposta nos guias disponíveis. Tente o nome de uma função ou descreva a
        etapa em que parou.
      </p>
      <button className="bc-support-link" type="button" onClick={copyQuestion}>
        {copy === "Copiada" ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}{" "}
        Copiar dúvida
      </button>
      {copy && <p role="status">{copy}</p>}
    </>
  )
}

function SupportPanel({
  allowed,
  page,
  tab,
  history,
  append,
  clear,
  close,
}: Props & {
  history: Exchange[]
  append: (question: string, answers: HelpItem[]) => void
  clear: () => void
  close: () => void
}) {
  const catalog = useMemo(() => helpCatalog(allowed, page, tab), [allowed, page, tab])
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState("")
  const latest = history.at(-1)
  const suggestions =
    latest?.matches.length && latest.matches.length > 1
      ? latest.matches.slice(1)
      : catalog.suggestions.filter((item) => item.question !== latest?.question)
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    const viewport = window.visualViewport
    const fit = () => {
      if (!viewport) return
      node.style.setProperty("--bc-support-height", viewport.height + "px")
      node.style.setProperty(
        "--bc-support-offset",
        Math.max(0, innerHeight - viewport.height - viewport.offsetTop) + "px",
      )
    }
    fit()
    viewport?.addEventListener("resize", fit)
    viewport?.addEventListener("scroll", fit)
    return () => {
      viewport?.removeEventListener("resize", fit)
      viewport?.removeEventListener("scroll", fit)
      node.close()
    }
  }, [])
  useEffect(() => {
    const scroller = log.current
    if (scroller)
      scroller.scrollTop = scroller.querySelector<HTMLElement>("[data-latest=true]")?.offsetTop ?? 0
  }, [latest])
  function ask(question: string, selected?: HelpItem) {
    const value = question.trim()
    if (!value) return
    append(value, selected ? [selected] : findHelp(catalog, value, latest?.matches[0]))
    setQuery("")
    input.current?.focus({ preventScroll: true })
  }
  function tour() {
    dialog.current?.close()
    close()
    window.dispatchEvent(new CustomEvent("branch:start-tour", { detail: { page } }))
  }
  return (
    <dialog
      className="bc-support-chat"
      ref={dialog}
      aria-labelledby={title}
      onCancel={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) close()
      }}
    >
      <div>
        <header>
          <span className="bc-support-mark" aria-hidden>
            b.
          </span>
          <div>
            <h2 id={title}>Ajuda da Branch</h2>
            <small>{catalog.title}</small>
          </div>
          {!!history.length && (
            <button
              type="button"
              aria-label="Limpar conversa"
              title="Limpar conversa"
              onClick={() => {
                clear()
                setQuery("")
                input.current?.focus()
              }}
            >
              <RotateCcw size={17} aria-hidden />
            </button>
          )}
          <button type="button" aria-label="Fechar suporte" onClick={close}>
            <X size={20} aria-hidden />
          </button>
        </header>
        <div className="bc-support-scroll" ref={log}>
          <div role="log" aria-live="polite" aria-label="Conversa de suporte">
            <p className="bc-support-reply">
              Como posso ajudar? Explico as funções e os cálculos da Branch com base nos guias
              disponíveis para você.
            </p>
            {history.map((item) => {
              const answer = item.matches[0]
              return (
                <div className="bc-support-turn" key={item.id} data-latest={item === latest}>
                  <p className="bc-support-asked">{item.question}</p>
                  <div className="bc-support-reply">
                    {answer ? (
                      <>
                        <p>{answer.answer}</p>
                        {answer.source && (
                          <p className="bc-support-source">
                            <BookOpen size={15} aria-hidden />
                            <span>
                              <b>De onde vem</b> {answer.source}
                            </span>
                          </p>
                        )}
                        <Link
                          prefetch={false}
                          href={answer.href}
                          className="bc-support-link"
                          onClick={close}
                        >
                          Abrir {answer.module}
                          <ArrowRight size={15} aria-hidden />
                        </Link>
                      </>
                    ) : (
                      <NoAnswer question={item.question} />
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          <div className="bc-support-picks">
            <b>{latest ? "Outras dúvidas" : "Sugestões desta tela"}</b>
            {suggestions.map((item) => (
              <button
                type="button"
                key={item.guide + item.question}
                onClick={() => ask(item.question, item)}
              >
                {item.question}
                <ArrowRight size={15} aria-hidden />
              </button>
            ))}
            <button type="button" className="bc-support-tour" onClick={tour}>
              <Compass size={16} aria-hidden />
              Ver tour desta tela
            </button>
          </div>
        </div>
        <footer>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              ask(query)
            }}
          >
            <input
              ref={input}
              maxLength={240}
              value={query}
              placeholder="Escreva sua dúvida"
              aria-label="Sua dúvida sobre a Branch"
              autoComplete="off"
              onChange={(event) => setQuery(event.target.value)}
            />
            <button type="submit" disabled={!query.trim()} aria-label="Enviar pergunta">
              <ArrowUp size={19} aria-hidden />
            </button>
          </form>
          <small>Busca local nos guias. Evite dados pessoais e senhas.</small>
        </footer>
      </div>
    </dialog>
  )
}

function Chat(props: Props) {
  const [open, setOpen] = useState(false)
  const [history, setHistory] = useState<Exchange[]>([])
  const trigger = useRef<HTMLButtonElement>(null)
  const sequence = useRef(0)
  useEffect(() => positionLauncher(trigger.current), [])
  const close = () => setOpen(false)
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="bc-support-launch"
        aria-label="Perguntar ao suporte da Branch"
        title="Tire uma dúvida"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <MessageCircleQuestion size={25} aria-hidden />
      </button>
      {open && (
        <SupportPanel
          {...props}
          history={history}
          close={close}
          clear={() => setHistory([])}
          append={(question, matches) => {
            const next = { id: ++sequence.current, question, matches }
            setHistory((previous) => [...previous.slice(-9), next])
          }}
        />
      )}
    </>
  )
}
export function WorkspaceSupport(props: Props) {
  return <Chat key={JSON.stringify([props.allowed, props.page, props.tab])} {...props} />
}
