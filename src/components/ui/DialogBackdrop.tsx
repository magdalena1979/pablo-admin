import { useEffect, useRef, type ReactNode } from "react"
import { dismissBackdropEvent } from "./dialog-dismiss"

export function DialogBackdrop({ children, onDismiss, dismissDisabled, className = "dialog-backdrop" }: {
  children: ReactNode
  onDismiss(): void
  dismissDisabled?: boolean
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const backdrop = ref.current
    if (!backdrop || dismissDisabled) return
    backdrop.addEventListener(dismissBackdropEvent, onDismiss)
    return () => backdrop.removeEventListener(dismissBackdropEvent, onDismiss)
  }, [onDismiss, dismissDisabled])

  return <div ref={ref} className={className} data-dialog-backdrop>{children}</div>
}
