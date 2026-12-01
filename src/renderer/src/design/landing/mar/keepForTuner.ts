export function keepForTuner(e: Event): void {
  const t = (e as CustomEvent<{ originalEvent?: Event }>).detail?.originalEvent?.target
  if (
    t instanceof Element &&
    t.closest("[aria-label='UI tuner'], [role='listbox'], [data-inspect-ui]")
  )
    e.preventDefault()
}
