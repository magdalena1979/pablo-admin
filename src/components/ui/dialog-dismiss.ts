import { useEffect } from "react"

export const dismissBackdropEvent = "dismiss-dialog-backdrop"

function outside(element: Element, x: number, y: number) {
  const bounds = element.getBoundingClientRect()
  return x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom
}

function dismissTarget(event: MouseEvent) {
  const target = event.target
  if (!(target instanceof HTMLElement)) return null
  if (target.hasAttribute("data-dialog-backdrop")) return target
  if (!(target instanceof HTMLDialogElement) || !target.open || !outside(target, event.clientX, event.clientY)) return null
  if (!target.classList.contains("app-select-popup")) return target

  // A select has its own backdrop. A click outside both layers dismisses the containing modal.
  const parent = target.parentElement?.closest<HTMLElement>("dialog[open], [data-dialog-backdrop]")
  const card = parent instanceof HTMLDialogElement ? parent : parent?.firstElementChild
  return parent && card && outside(card, event.clientX, event.clientY) ? parent : null
}

export function useDialogDismiss() {
  useEffect(() => {
    let pressed: HTMLElement | null = null
    function pointerDown(event: PointerEvent) {
      pressed = event.isPrimary && event.button === 0 ? dismissTarget(event) : null
    }
    function clearPress() { pressed = null }
    function click(event: MouseEvent) {
      const target = dismissTarget(event)
      const shouldDismiss = target && target === pressed && event.detail > 0
      clearPress()
      if (!shouldDismiss) return
      event.stopPropagation()
      if (target instanceof HTMLDialogElement) {
        target.dispatchEvent(new Event("cancel", { cancelable: true }))
      } else {
        target.dispatchEvent(new Event(dismissBackdropEvent))
      }
    }

    window.addEventListener("pointerdown", pointerDown, true)
    window.addEventListener("pointercancel", clearPress, true)
    window.addEventListener("click", click, true)
    return () => {
      window.removeEventListener("pointerdown", pointerDown, true)
      window.removeEventListener("pointercancel", clearPress, true)
      window.removeEventListener("click", click, true)
    }
  }, [])
}
