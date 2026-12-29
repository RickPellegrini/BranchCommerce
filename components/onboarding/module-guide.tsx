"use client"

import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleHelp,
  Compass,
  PanelLeft,
  ChevronDown,
  Search,
  X,
} from "lucide-react"
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { sidebarSteps, type TourStep } from "./sidebar-guide"

import {
  currentGuideId,
  matchesGuide,
  visibleGuides,
  type Guide,
  type GuideStep,
} from "./guide-catalog"
import "./module-guide.css"

type MenuProps = {
  menuOpen?: boolean
  onMenuChange?: (open: boolean) => void
}
type GuideProps = MenuProps & {
  organizationId: string
  userId: string
  page: string
  allowed: readonly string[]
  financeTab?: string
}

const shownInSession = new Set<string>()
function firstVisit(key: string) {
  if (shownInSession.has(key)) return false
  shownInSession.add(key)
  try {
    if (window.localStorage.getItem(key)) return false
    window.localStorage.setItem(key, "1")
  } catch {
    // A navegação privada pode recusar tanto a leitura como a escrita.
  }
  return true
}

function locate(selector: string) {
  const scope = selector.startsWith(".bc-header")
    ? document
    : document.querySelector("main.bc-content")
  return Array.from(scope?.querySelectorAll<HTMLElement>(selector) ?? []).find((el) => {
    const { width, height } = el.getBoundingClientRect()
    return width > 0 && height > 0 && getComputedStyle(el).visibility !== "hidden"
  })
}

function tourSteps(guide: Guide): GuideStep[] {
  const steps = guide.steps.filter(([target]) => locate(target))
  if (!steps.length) {
    steps.push([".bc-header > div:first-child", guide.title, guide.steps[0][2]])
  }
  steps.push([
    ".bc-header .mg-trigger",
    "Ajuda sempre à mão",
    "Use o ponto de interrogação para rever este tour ou procurar uma resposta na Central de ajuda.",
  ])
  return steps
}

type TourState = {
  steps: TourStep[]
  menu?: HTMLElement
  wasOpen?: boolean
  scrollTop?: number
  scrollX: number
  scrollY: number
  returnTo: HTMLElement | null
}

function Tour({
  tour,
  guide,
  close,
  finish,
}: {
  tour: TourState
  guide: Guide
  close: () => void
  finish: () => void
}) {
  const [index, setIndex] = useState(0)
  const { steps, menu } = tour
  const [selector, title, text, group] = steps[index]
  const dialog = useRef<HTMLDialogElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const last = index === steps.length - 1
  useLayoutEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => {
      modal.close()
      if (menu) {
        menu.style.removeProperty("--mg-clearance")
        menu.scrollTo?.({ top: tour.scrollTop ?? 0, behavior: "instant" })
      }
      tour.returnTo?.focus({ preventScroll: true })
      window.scrollTo({ left: tour.scrollX, top: tour.scrollY, behavior: "instant" })
    }
  }, [tour, menu])
  useLayoutEffect(() => {
    const target = menu
      ? menu.querySelector<HTMLElement>(selector)
      : (locate(selector) ?? locate(".bc-header .mg-trigger"))
    const panel = card.current!
    const ring = frame.current!
    const modal = dialog.current!
    if (!target) return
    function place() {
      if (!target?.isConnected) {
        ring.hidden = true
        return
      }
      ring.hidden = false
      const { clientWidth: w, clientHeight: h } = modal
      const { offsetWidth: pw, offsetHeight: ph } = panel
      const stacked = menu && w <= 900
      if (menu) {
        // A short screen may not fit the full navigation. Scroll only the
        // sidebar, leaving room for the explanation on mobile.
        const clearance = stacked ? ph + 32 : 0
        menu.style.setProperty("--mg-clearance", clearance + "px")
        const area = menu.getBoundingClientRect()
        const item = target.getBoundingClientRect()
        const end = Math.min(h, area.bottom) - clearance - 10
        if (item.top < area.top + 10)
          menu.scrollBy?.({ top: item.top - area.top - 10, behavior: "instant" })
        else if (item.bottom > end) menu.scrollBy?.({ top: item.bottom - end, behavior: "instant" })
      }
      const { left, right, top, bottom } = target.getBoundingClientRect()
      const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
      const x = clamp(left - 5, 3, w - 3)
      const y = clamp(top - 5, 3, h - 3)
      const width = clamp(right + 5 - x, 0, w - x - 3)
      const height = clamp(bottom + 5 - y, 0, h - y - 3)
      Object.assign(ring.style, {
        left: x + "px",
        top: y + "px",
        width: width + "px",
        height: height + "px",
      })
      const below = h - y - height
      const panelY = menu
        ? stacked
          ? h - ph - 12
          : y + (height - ph) / 2
        : below >= ph + 24 || below >= y
          ? y + height + 14
          : y - ph - 14
      const panelX = menu
        ? stacked
          ? (w - pw) / 2
          : menu.getBoundingClientRect().right + 16
        : x + (width - pw) / 2
      panel.style.left = clamp(panelX, 12, w - pw - 12) + "px"
      panel.style.top = clamp(panelY, 12, h - ph - 12) + "px"
    }
    panel.scrollTop = 0
    if (!menu) {
      target.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" })
      const rect = target.getBoundingClientRect()
      const space = modal.clientHeight - rect.bottom
      if (space < panel.offsetHeight + 30 && rect.top < panel.offsetHeight + 30) {
        window.scrollBy({ top: rect.top - 16, behavior: "instant" })
      }
    }
    place()
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place)
    observer?.observe(target)
    observer?.observe(panel)
    window.addEventListener("resize", place)
    window.addEventListener("scroll", place, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", place)
      window.removeEventListener("scroll", place, true)
    }
  }, [selector, menu])
  return (
    <dialog
      ref={dialog}
      className="mg-dialog mg-tour"
      data-menu={Boolean(menu)}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={close}
    >
      <div ref={frame} className="mg-ring" aria-hidden="true" />
      <div className="mg-panel" ref={card}>
        <div className="mg-heading">
          {menu ? (
            <label className="mg-eyebrow mg-jump">
              <PanelLeft size={17} aria-hidden />
              Tour do menu
              <ChevronDown size={15} aria-hidden />
              <select
                aria-label="Ir para outro módulo no tour"
                value={index}
                onChange={(e) => setIndex(Number(e.target.value))}
              >
                {steps.map(([id, name], i) => (
                  <option key={id} value={i}>
                    {i + 1}. {name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="mg-eyebrow">
              <Compass size={17} aria-hidden /> {guide.title}
            </span>
          )}
          <button type="button" className="mg-link" onClick={close}>
            Pular tour
          </button>
        </div>
        <div aria-live="polite" aria-atomic="true">
          <div className="mg-progress">
            <progress value={index + 1} max={steps.length} aria-label="Progresso do tour" />
            <span>
              {index + 1} de {steps.length}
            </span>
          </div>
          {menu && <span className="mg-category">{group}</span>}
          <h2 id={titleId}>{title}</h2>
          <p id={descriptionId}>{text}</p>
        </div>
        <div className="mg-actions">
          <button
            type="button"
            className="mg-link"
            disabled={index === 0}
            onClick={() => setIndex(index - 1)}
          >
            <ArrowLeft size={16} aria-hidden /> Voltar
          </button>
          <button
            type="button"
            className="mg-primary"
            onClick={last ? finish : () => setIndex(index + 1)}
          >
            {last ? (
              <>
                Concluir <Check size={16} aria-hidden />
              </>
            ) : (
              <>
                Avançar <ArrowRight size={16} aria-hidden />
              </>
            )}
          </button>
        </div>
      </div>
    </dialog>
  )
}

function HelpCenter({
  guide,
  guides,
  start,
  startMenu,
  close,
}: {
  guide?: Guide
  guides: Guide[]
  start: () => void
  startMenu?: () => void
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [query, setQuery] = useState("")
  useLayoutEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])
  const matches = guides.filter((item) => matchesGuide(item, query))
  return (
    <dialog ref={dialog} className="mg-dialog mg-help" aria-labelledby={titleId} onCancel={close}>
      <div className="mg-heading">
        <h2 id={titleId}>Central de ajuda</h2>
        <button type="button" className="mg-icon" aria-label="Fechar ajuda" onClick={close}>
          <X size={19} aria-hidden />
        </button>
      </div>
      {guide && (
        <div className="mg-start">
          <span>
            Você está em <strong>{guide.title}</strong>
          </span>
          <button type="button" className="mg-primary" onClick={start}>
            <Compass size={17} aria-hidden /> Ver tour
          </button>
        </div>
      )}
      {startMenu && (
        <button type="button" className="mg-link mg-help-menu" onClick={startMenu}>
          <PanelLeft size={18} aria-hidden /> Tour do menu <ArrowRight size={16} aria-hidden />
        </button>
      )}
      <label className="mg-search">
        <Search size={18} aria-hidden />
        <input
          type="search"
          aria-label="Buscar na ajuda"
          placeholder="Busque um módulo ou uma dúvida"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="mg-results" aria-live="polite">
        {matches.length
          ? query.trim()
            ? matches.length === 1
              ? "1 resultado"
              : matches.length + " resultados"
            : "Guias e perguntas frequentes"
          : "Nenhum guia encontrado. Tente outra palavra."}
      </div>
      {matches.map((item) => (
        <details key={item.id}>
          <summary>{item.title}</summary>
          <ol>
            {item.steps.map(([target, name, body]) => (
              <li key={target}>
                <strong>{name}</strong>
                <p>{body}</p>
              </li>
            ))}
          </ol>
          <aside>
            <strong>{item.faq[0]}</strong>
            <p>{item.faq[1]}</p>
          </aside>
          {guide === item ? (
            <button type="button" className="mg-link" onClick={start}>
              Rever tour <ArrowRight size={15} aria-hidden />
            </button>
          ) : (
            <a className="mg-link" href={item.route}>
              Abrir {item.title} <ArrowRight size={15} aria-hidden />
            </a>
          )}
        </details>
      ))}
    </dialog>
  )
}

function GuideControl({
  storageKey,
  guide,
  guides,
  page,
  organizationId,
  menuOpen,
  onMenuChange,
}: MenuProps & {
  storageKey: string
  guide?: Guide
  guides: Guide[]
  page: string
  organizationId: string
}) {
  const [offer, setOffer] = useState<boolean | undefined>(undefined)
  const [help, setHelp] = useState(false)
  const [tour, setTour] = useState<TourState | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  function start(navigation: boolean) {
    if (!guide || tour) return
    const focused = document.activeElement
    const origin = {
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      returnTo:
        focused instanceof HTMLElement &&
        focused !== document.body &&
        !focused.closest(".mg-offer, .mg-dialog")
          ? focused
          : trigger.current,
    }
    const menu =
      navigation && trigger.current?.closest(".bc-app")?.querySelector<HTMLElement>(".bc-sidebar")
    setHelp(false)
    setOffer(false)
    if (menu) {
      const scrollTop = menu.scrollTop
      // At mobile widths links are display:none until the menu opens.
      // Measure the rendered links after React commits that state change.
      if (onMenuChange && !menuOpen) flushSync(() => onMenuChange(true))
      const steps = sidebarSteps(menu, guides)
      if (steps.length) {
        setTour({ ...origin, menu, scrollTop, steps, wasOpen: menuOpen })
        return
      }
      if (!menuOpen) onMenuChange?.(false)
    }
    setTour({ ...origin, steps: tourSteps(guide) })
  }
  const launch = useEffectEvent((navigation: boolean) => start(navigation))
  useEffect(() => {
    if (!guide) return
    const id = window.requestAnimationFrame(() => {
      const first = firstVisit(storageKey)
      const url = new URL(window.location.href)
      if (page === "home" && url.searchParams.get("tour") === "1") {
        url.searchParams.delete("tour")
        window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash)
        launch(true)
      } else if (first) setOffer((current) => current ?? true)
    })
    function onStart(event: Event) {
      const detail = (event as CustomEvent).detail
      if (detail?.organizationId && detail.organizationId !== organizationId) return
      if (detail?.page && detail.page !== page) return
      launch(event.type === "branch:start-sidebar-tour" || page === "home")
    }
    window.addEventListener("branch:start-tour", onStart)
    window.addEventListener("branch:start-sidebar-tour", onStart)
    return () => {
      window.cancelAnimationFrame(id)
      window.removeEventListener("branch:start-tour", onStart)
      window.removeEventListener("branch:start-sidebar-tour", onStart)
    }
  }, [guide, organizationId, page, storageKey])
  function close() {
    if (tour?.menu && !tour.wasOpen) onMenuChange?.(false)
    setTour(null)
  }
  function finish() {
    close()
    window.dispatchEvent(
      new CustomEvent("branch:tour-complete", {
        detail: { page: tour?.menu ? "home" : page, organizationId },
      }),
    )
  }
  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="mg-icon mg-trigger"
        title="Central de ajuda"
        aria-label="Central de ajuda"
        aria-haspopup="dialog"
        onClick={() => {
          setOffer(false)
          setHelp(true)
        }}
      >
        <CircleHelp size={20} aria-hidden />
      </button>
      {offer && guide && !help && !tour && (
        <div className="mg-offer">
          <Compass size={18} aria-hidden />
          <span>
            Conheça <strong>{page === "home" ? "o menu" : guide.title}</strong>
          </span>
          <button type="button" className="mg-primary" onClick={() => start(page === "home")}>
            Ver tour
          </button>
          <button type="button" className="mg-link" onClick={() => setOffer(false)}>
            Pular
          </button>
        </div>
      )}
      {help && (
        <HelpCenter
          guide={guide}
          guides={guides}
          start={() => start(false)}
          startMenu={guide && onMenuChange ? () => start(true) : undefined}
          close={() => setHelp(false)}
        />
      )}
      {guide && tour && <Tour tour={tour} guide={guide} close={close} finish={finish} />}
    </>
  )
}

export function ModuleGuide({
  organizationId,
  userId,
  page,
  allowed,
  financeTab,
  menuOpen,
  onMenuChange,
}: GuideProps) {
  const id = currentGuideId(page, financeTab)
  const guides = visibleGuides(allowed)
  if (!userId || !organizationId || !guides.length) return null
  const guide = guides.find((item) => item.id === id)
  const key = "branch:guide:v1:" + JSON.stringify([organizationId, userId, id, Boolean(guide)])
  return (
    <GuideControl
      key={key + JSON.stringify(guides.map((g) => g.id))}
      storageKey={key}
      menuOpen={menuOpen}
      onMenuChange={onMenuChange}
      guide={guide}
      guides={guide ? [guide, ...guides.filter((item) => item !== guide)] : guides}
      page={page}
      organizationId={organizationId}
    />
  )
}
