"use client"
import { useState, useEffect, useRef, useImperativeHandle, type ComponentProps } from "react"
import { normalizeDecimalInput, decimalValidation } from "@/lib/decimal-input"

export function LocalizedNumberInput({
  value,
  defaultValue,
  name,
  min,
  max,
  step,
  onChange,
  required,
  disabled,
  form,
  ref,
  ...props
}: ComponentProps<"input">) {
  const [internal, setInternal] = useState(String(defaultValue ?? ""))
  const canonical = String(value ?? internal).replace(",", ".")
  const display = canonical.replace(".", ",")
  const precision = step === "any" ? 12 : (String(step ?? 1).split(".")[1]?.length ?? 0)
  const minNumber = min === undefined ? undefined : Number(min)
  const maxNumber = max === undefined ? undefined : Number(max)
  const visible = useRef<HTMLInputElement | null>(null)
  useImperativeHandle(ref, () => visible.current!, [])
  useEffect(() => {
    visible.current?.setCustomValidity(decimalValidation(canonical, minNumber, maxNumber))
  }, [canonical, minNumber, maxNumber])
  useEffect(() => {
    const parent = visible.current?.form
    const reset = () => setInternal(String(defaultValue ?? ""))
    parent?.addEventListener("reset", reset)
    return () => parent?.removeEventListener("reset", reset)
  }, [defaultValue])
  return (
    <>
      <input
        {...props}
        type="text"
        lang="pt-BR"
        inputMode={precision ? "decimal" : "numeric"}
        ref={visible}
        form={form}
        required={required}
        disabled={disabled}
        value={display}
        onChange={(e) => {
          const next = normalizeDecimalInput(
            e.currentTarget.value,
            precision,
            minNumber === undefined || minNumber < 0,
          )
          if (next === null) {
            e.currentTarget.value = display
            return
          }
          setInternal(next)
          e.currentTarget.setCustomValidity(decimalValidation(next, minNumber, maxNumber))
          // Existing handlers and API payloads receive an ordinary JS decimal string.
          e.currentTarget.value = next
          onChange?.(e)
          e.currentTarget.value = next.replace(".", ",")
        }}
      />
      {name && (
        <input type="hidden" name={name} value={canonical} disabled={disabled} form={form} />
      )}
    </>
  )
}
