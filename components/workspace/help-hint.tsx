"use client"

import { useEffect, useId, useRef, useState } from "react"
import { CircleHelp } from "lucide-react"

export function HelpHint({ label, children }: { label: string; children: string }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false)
    }
    document.addEventListener("pointerdown", outside)
    document.addEventListener("keydown", escape)
    return () => {
      document.removeEventListener("pointerdown", outside)
      document.removeEventListener("keydown", escape)
    }
  }, [open])
  return (
    <span className="bc-help" ref={root}>
      <button
        type="button"
        aria-label={`Ajuda: ${label}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <CircleHelp size={15} aria-hidden="true" />
      </button>
      <span id={id} className="bc-help-pop" hidden={!open}>
        {children}
      </span>
    </span>
  )
}
