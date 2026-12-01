const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), [role="radio"][tabindex="0"], input, [tabindex="0"]'

export function moveFocus(root: HTMLElement | undefined, e: KeyboardEvent): void {
  if (!root || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
  const stops = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.offsetParent !== null
  )
  const at = stops.indexOf(document.activeElement as HTMLElement)
  const next = stops[(at + (e.key === 'ArrowDown' ? 1 : -1) + stops.length) % stops.length]
  if (!next) return
  e.preventDefault()
  next.focus()
}
