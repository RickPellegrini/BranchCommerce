"use client"
import { LocalizedNumberInput } from "@/components/ui/localized-number-input"
import {
  cloneElement,
  isValidElement,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
} from "react"
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "outline" | "ghost" | "destructive" | "default"
  asChild?: boolean
  size?: "sm" | "lg" | "default"
  children?: ReactNode
}
export function Button({
  variant = "default",
  asChild,
  size = "default",
  className = "",
  children,
  ...props
}: ButtonProps) {
  const classes = `bc-button bc-button-${variant} bc-button-size-${size} ${className}`
  if (asChild && isValidElement(children)) {
    const child = children as ReactElement<{ className?: string }>
    return cloneElement(child, { className: `${classes} ${child.props.className ?? ""}` })
  }
  return (
    <button className={classes} {...props}>
      {children}
    </button>
  )
}
export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  if (props.type === "number")
    return <LocalizedNumberInput className={`bc-input ${className}`} {...props} />
  return <input className={`bc-input ${className}`} {...props} />
}
export function Section({
  title,
  description,
  icon,
  children,
}: {
  title: string
  description?: string
  icon?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="bc-panel">
      <div className="bc-panel-title">
        <h2 className={icon ? "bc-section-heading" : undefined}>
          {icon && <span className="bc-section-icon">{icon}</span>}
          {title}
        </h2>
        {description && <p>{description}</p>}
      </div>
      {children}
    </section>
  )
}
export function PageHeader({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="bc-page-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action}
    </div>
  )
}
