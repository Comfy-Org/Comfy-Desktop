const TABBABLE = 'button:not([disabled]), a[href], [tabindex="0"]'

export function trapTab(root: HTMLElement | undefined, e: KeyboardEvent): void {
  if (!root || e.key !== 'Tab') return
  const stops = [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (el) => el.offsetParent !== null
  )
  const first = stops[0]
  const last = stops[stops.length - 1]
  if (!first || !last) return
  const at = document.activeElement
  const inside = at instanceof Node && root.contains(at)
  if (e.shiftKey && (at === first || !inside)) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && (at === last || !inside)) {
    e.preventDefault()
    first.focus()
  }
}
